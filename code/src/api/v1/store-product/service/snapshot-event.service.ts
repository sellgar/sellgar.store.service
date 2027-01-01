import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { validateOrReject } from 'class-validator';

import { DataSource, EntityManager, In, LessThanOrEqual } from 'typeorm';

import { InboxEventModel } from '../model/inbox-event.model';
import { ProductSnapshotModel } from '../model/product-snapshot.model';
import { ShopSnapshotModel } from '../model/shop-snapshot.model';
import { SyncIssueModel } from '../model/sync-issue.model';
import { VariantSnapshotImageModel } from '../model/variant-snapshot-image.model';
import type { CatalogField } from '../model/catalog-field';
import { VariantSnapshotModel } from '../model/variant-snapshot.model';

import { IntegrationEventDto } from './dto/integration-event.dto';
import { ShopSnapshotPayloadDto } from './dto/shop-snapshot-payload.dto';
import { ProductSnapshotPayloadDto } from './dto/product-snapshot-payload.dto';
import { BrandSnapshotRepository } from '../repository/brand-snapshot.repository';
import { BrandSnapshotModel } from '../model/brand-snapshot.model';
import { BrandSnapshotPayloadDto } from './dto/brand-snapshot-payload.dto';
import { CatalogArchiveRepository } from '../repository/catalog-archive.repository';

type EventApplyStatus = 'processed' | 'ignored' | 'parked';

@Injectable()
export class SnapshotEventService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly archives: CatalogArchiveRepository,
    private readonly brands: BrandSnapshotRepository,
  ) {}

  async apply(event: IntegrationEventDto) {
    return this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `${event.producer}:${event.aggregateType}:${event.aggregateId}`,
      ]);
      const existing = await manager.findOne(InboxEventModel, { where: { eventUuid: event.eventUuid } });

      if (existing?.status === 'processed' || existing?.status === 'ignored') {
        return existing.status;
      }

      if (existing?.status === 'parked') return 'parked';

      let status: EventApplyStatus = 'ignored';

      if (event.aggregateType === 'shop' && event.producer === 'shop_srv') {
        status = await this.applyShopEvent(manager, event);
      } else if (event.aggregateType === 'brand' && event.producer === 'product_srv' && event.schemaVersion === 1) {
        status = await this.applyBrandEvent(manager, event);
      } else if (
        event.aggregateType === 'product' &&
        event.producer === 'product_srv' &&
        [3, 4].includes(event.schemaVersion)
      ) {
        status = await this.applyProductEvent(manager, event);
      }

      await this.recordInboxEvent(manager, event, status, existing?.attempts ?? 0);

      return status;
    });
  }

  private async applyShopEvent(manager: EntityManager, event: IntegrationEventDto): Promise<EventApplyStatus> {
    const current = await manager.findOne(ShopSnapshotModel, { where: { shopUuid: event.aggregateId } });

    const preflightStatus = await this.checkVersion(manager, event, current?.sourceVersion);

    if (preflightStatus !== 'processed') {
      return preflightStatus;
    }

    await manager.upsert(
      ShopSnapshotModel,
      [
        {
          shopUuid: event.aggregateId,
          sourceVersion: event.aggregateVersion,
          name: this.stringPayload(event, 'name'),
          syncedAt: new Date(),
        },
      ],
      ['shopUuid'],
    );

    return 'processed';
  }

  async synchronizeShop(payload: ShopSnapshotPayloadDto): Promise<void> {
    await validateOrReject(payload, { whitelist: true });
    await this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`shop_srv:shop:${payload.uuid}`]);
      const current = await manager.findOneBy(ShopSnapshotModel, { shopUuid: payload.uuid });
      if (!current || current.sourceVersion <= payload.version)
        await manager.upsert(
          ShopSnapshotModel,
          { shopUuid: payload.uuid, sourceVersion: payload.version, name: payload.name, syncedAt: new Date() },
          ['shopUuid'],
        );

      const coveredVersion = Math.max(current?.sourceVersion ?? 0, payload.version);
      await manager.update(
        SyncIssueModel,
        {
          producer: 'shop_srv',
          aggregateType: 'shop',
          aggregateId: payload.uuid,
          receivedVersion: LessThanOrEqual(coveredVersion),
          status: 'open',
        },
        { status: 'resolved', resolvedAt: new Date() },
      );
      await manager.update(
        InboxEventModel,
        {
          producer: 'shop_srv',
          aggregateType: 'shop',
          aggregateId: payload.uuid,
          aggregateVersion: LessThanOrEqual(coveredVersion),
          status: 'parked',
        },
        { status: 'ignored', processedAt: new Date() },
      );
    });
  }

  private async applyProductEvent(manager: EntityManager, event: IntegrationEventDto): Promise<EventApplyStatus> {
    const payload = plainToInstance(ProductSnapshotPayloadDto, event.payload);
    await validateOrReject(payload, { whitelist: true });
    if (payload.uuid !== event.aggregateId || payload.version !== event.aggregateVersion) {
      throw new Error('Product event envelope does not match its payload');
    }

    const current = await manager.findOne(ProductSnapshotModel, { where: { productUuid: event.aggregateId } });

    const preflightStatus = await this.checkVersion(
      manager,
      event,
      current?.sourceProducer === 'product_srv' ? current.sourceVersion : undefined,
    );

    if (preflightStatus !== 'processed') {
      return preflightStatus;
    }

    if (payload.brand) await this.brands.synchronize(manager, payload.brand);
    await manager.upsert(
      ProductSnapshotModel,
      [
        {
          productUuid: event.aggregateId,
          sourceProducer: 'product_srv',
          sourceVersion: event.aggregateVersion,
          name: payload.name,
          description: payload.description,
          properties: payload.properties === undefined ? undefined : this.displayProperties(payload.properties),
          brandCode: payload.brandCode ?? current?.brandCode ?? null,
          status: payload.status,
          syncedAt: new Date(),
        },
      ],
      ['productUuid'],
    );

    if (payload.variants.some((variant) => variant.productUuid !== undefined && variant.productUuid !== payload.uuid))
      throw new Error('Variant event payload belongs to another product');

    if (payload.variants.length > 0) {
      await manager.upsert(
        VariantSnapshotModel,
        payload.variants.map((variant) => ({
          variantUuid: variant.uuid,
          productUuid: event.aggregateId,
          sourceVersion: event.aggregateVersion,
          name: variant.name,
          description: variant.description,
          properties: variant.properties === undefined ? undefined : this.displayProperties(variant.properties),
          status: variant.status,
          syncedAt: new Date(),
        })),
        ['variantUuid'],
      );
    }

    await this.replaceImages(manager, payload);
    await this.archives.apply(manager, payload);
    return 'processed';
  }

  async synchronizeProduct(payload: ProductSnapshotPayloadDto): Promise<void> {
    await validateOrReject(payload, { whitelist: true });
    await this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `product_srv:product:${payload.uuid}`,
      ]);
      const current = await manager.findOneBy(ProductSnapshotModel, { productUuid: payload.uuid });
      if (current?.sourceProducer === 'product_srv' && current.sourceVersion > payload.version) return;
      if (payload.brand) await this.brands.synchronize(manager, payload.brand);
      await manager.upsert(
        ProductSnapshotModel,
        {
          productUuid: payload.uuid,
          sourceProducer: 'product_srv',
          sourceVersion: payload.version,
          name: payload.name,
          description: payload.description,
          properties: payload.properties === undefined ? undefined : this.displayProperties(payload.properties),
          brandCode: payload.brandCode ?? current?.brandCode ?? null,
          status: payload.status,
          syncedAt: new Date(),
        },
        ['productUuid'],
      );
      if (payload.variants.some((variant) => variant.productUuid !== undefined && variant.productUuid !== payload.uuid))
        throw new Error('Variant snapshot belongs to another product');
      if (payload.variants.length)
        await manager.upsert(
          VariantSnapshotModel,
          payload.variants.map((variant) => ({
            variantUuid: variant.uuid,
            productUuid: payload.uuid,
            sourceVersion: payload.version,
            name: variant.name,
            description: variant.description,
            properties: variant.properties === undefined ? undefined : this.displayProperties(variant.properties),
            status: variant.status,
            syncedAt: new Date(),
          })),
          ['variantUuid'],
        );
      await this.replaceImages(manager, payload);
      await this.archives.apply(manager, payload);
      await manager.update(
        SyncIssueModel,
        {
          producer: 'product_srv',
          aggregateType: 'product',
          aggregateId: payload.uuid,
          receivedVersion: LessThanOrEqual(payload.version),
          status: 'open',
        },
        { status: 'resolved', resolvedAt: new Date() },
      );
      await manager.update(
        InboxEventModel,
        {
          producer: 'product_srv',
          aggregateType: 'product',
          aggregateId: payload.uuid,
          aggregateVersion: LessThanOrEqual(payload.version),
          status: 'parked',
        },
        { status: 'ignored', processedAt: new Date() },
      );
    });
  }

  private async applyBrandEvent(manager: EntityManager, event: IntegrationEventDto): Promise<EventApplyStatus> {
    const payload = plainToInstance(BrandSnapshotPayloadDto, event.payload);
    await validateOrReject(payload, { whitelist: true });
    if (payload.code !== event.aggregateId || payload.version !== event.aggregateVersion)
      throw new Error('Brand event envelope does not match its payload');
    const current = await manager.findOneBy(BrandSnapshotModel, { code: payload.code });
    const status = await this.checkVersion(manager, event, current?.sourceVersion);
    if (status !== 'processed') return status;
    await this.brands.synchronize(manager, payload);
    return 'processed';
  }

  async synchronizeBrand(payload: BrandSnapshotPayloadDto): Promise<void> {
    await validateOrReject(payload, { whitelist: true });
    await this.dataSource.transaction(async (manager) => {
      await this.brands.synchronize(manager, payload);
      await manager.update(
        SyncIssueModel,
        {
          producer: 'product_srv',
          aggregateType: 'brand',
          aggregateId: payload.code,
          receivedVersion: LessThanOrEqual(payload.version),
          status: 'open',
        },
        { status: 'resolved', resolvedAt: new Date() },
      );
      await manager.update(
        InboxEventModel,
        {
          producer: 'product_srv',
          aggregateType: 'brand',
          aggregateId: payload.code,
          aggregateVersion: LessThanOrEqual(payload.version),
          status: 'parked',
        },
        { status: 'ignored', processedAt: new Date() },
      );
    });
  }

  private displayProperties(fields: CatalogField[]): CatalogField[] {
    return fields
      .filter((field) => field.values.length > 0)
      .map((field) => ({
        ...field,
        property: {
          ...field.property,
          options: field.property.options.filter((option) =>
            field.values.some((value) => value.valueOptionCode === option.code),
          ),
        },
      }));
  }

  private async replaceImages(manager: EntityManager, payload: ProductSnapshotPayloadDto): Promise<void> {
    const variants = payload.variants.filter((variant) => variant.images !== undefined);
    if (variants.length === 0) return;
    await manager.delete(VariantSnapshotImageModel, { variantUuid: In(variants.map((variant) => variant.uuid)) });
    const images = variants.flatMap((variant) =>
      variant.images!.map((image) => ({ ...image, variantUuid: variant.uuid })),
    );
    if (images.length > 0) await manager.insert(VariantSnapshotImageModel, images);
  }

  private async checkVersion(
    manager: EntityManager,
    event: IntegrationEventDto,
    currentVersion?: number,
  ): Promise<EventApplyStatus> {
    if (currentVersion && event.aggregateVersion <= currentVersion) {
      return 'ignored';
    }

    const expectedVersion = currentVersion ? currentVersion + 1 : 1;

    if (event.aggregateVersion > expectedVersion) {
      await this.insertSyncIssue(manager, event, expectedVersion, 'version_gap');
      return 'parked';
    }

    return 'processed';
  }

  private async insertSyncIssue(
    manager: EntityManager,
    event: IntegrationEventDto,
    expectedVersion: number | null,
    reason: string,
  ) {
    const existing = await manager.findOne(SyncIssueModel, { where: { eventUuid: event.eventUuid, status: 'open' } });

    if (existing) {
      return;
    }

    await manager.insert(SyncIssueModel, {
      producer: event.producer,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      expectedVersion,
      receivedVersion: event.aggregateVersion,
      eventUuid: event.eventUuid,
      reason,
      payload: event.payload,
      status: 'open',
    });
  }

  private recordInboxEvent(
    manager: EntityManager,
    event: IntegrationEventDto,
    status: EventApplyStatus,
    attempts: number,
  ) {
    return manager.upsert(
      InboxEventModel,
      [
        {
          eventUuid: event.eventUuid,
          producer: event.producer,
          schemaVersion: event.schemaVersion,
          eventType: event.eventType,
          aggregateType: event.aggregateType,
          aggregateId: event.aggregateId,
          aggregateVersion: event.aggregateVersion,
          processedAt: status === 'processed' || status === 'ignored' ? new Date() : null,
          status,
          attempts: attempts + 1,
        },
      ],
      ['eventUuid'],
    );
  }

  private stringPayload(event: IntegrationEventDto, field: string) {
    return String(event.payload[field] ?? '');
  }
}
