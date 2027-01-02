import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { validateOrReject } from 'class-validator';
import { EventContractError, EventEnvelope } from '@sellgar/outbox';

import { DataSource, EntityManager, In } from 'typeorm';

import { ProductSnapshotModel } from '../model/product-snapshot.model';
import { ShopSnapshotModel } from '../model/shop-snapshot.model';
import { VariantSnapshotImageModel } from '../model/variant-snapshot-image.model';
import type { CatalogField } from '../model/catalog-field';
import { VariantSnapshotModel } from '../model/variant-snapshot.model';

import { ShopSnapshotPayloadDto } from './dto/shop-snapshot-payload.dto';
import { ProductSnapshotPayloadDto } from './dto/product-snapshot-payload.dto';
import { BrandSnapshotRepository } from '../repository/brand-snapshot.repository';
import { BrandSnapshotModel } from '../model/brand-snapshot.model';
import { BrandSnapshotPayloadDto } from './dto/brand-snapshot-payload.dto';
import { CatalogArchiveRepository } from '../repository/catalog-archive.repository';

type EventApplyStatus = 'processed' | 'ignored';

@Injectable()
export class SnapshotEventService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly archives: CatalogArchiveRepository,
    private readonly brands: BrandSnapshotRepository,
  ) {}

  async validate(event: EventEnvelope): Promise<void> {
    try {
      if (
        ['shop.created', 'shop.updated'].includes(event.eventType) &&
        event.producer === 'shop_srv' &&
        event.schemaVersion === 3
      ) {
        await validateOrReject(plainToInstance(ShopSnapshotPayloadDto, event.payload), { whitelist: true });
      } else if (
        ['brand.created', 'brand.updated'].includes(event.eventType) &&
        event.producer === 'product_srv' &&
        event.schemaVersion === 1
      ) {
        await validateOrReject(plainToInstance(BrandSnapshotPayloadDto, event.payload), { whitelist: true });
      } else if (
        ['product.created', 'product.updated'].includes(event.eventType) &&
        event.producer === 'product_srv' &&
        event.schemaVersion === 4
      ) {
        const payload = plainToInstance(ProductSnapshotPayloadDto, event.payload);
        await validateOrReject(payload, { whitelist: true });
        if (
          payload.variants.some((variant) => variant.productUuid !== undefined && variant.productUuid !== payload.uuid)
        )
          throw new EventContractError('Variant snapshot belongs to another product');
      } else throw new EventContractError('Unsupported Store projection contract');
    } catch (error) {
      if (Array.isArray(error)) throw new EventContractError('Invalid Store projection payload');
      throw error;
    }
  }

  async apply(manager: EntityManager, event: EventEnvelope): Promise<void> {
    if (event.eventType === 'shop.created' || event.eventType === 'shop.updated') {
      await this.applyShopEvent(manager, event);
    } else if (event.eventType === 'brand.created' || event.eventType === 'brand.updated') {
      await this.applyBrandEvent(manager, event);
    } else {
      await this.applyProductEvent(manager, event);
    }
  }

  private async applyShopEvent(manager: EntityManager, event: EventEnvelope): Promise<EventApplyStatus> {
    const payload = plainToInstance(ShopSnapshotPayloadDto, event.payload);
    await validateOrReject(payload, { whitelist: true });
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`shop_srv:shop:${payload.uuid}`]);
    const current = await manager.findOne(ShopSnapshotModel, { where: { shopUuid: payload.uuid } });

    const preflightStatus = this.checkVersion(payload.version, current?.sourceVersion);

    if (preflightStatus !== 'processed') {
      return preflightStatus;
    }

    await manager.upsert(
      ShopSnapshotModel,
      [
        {
          shopUuid: payload.uuid,
          sourceVersion: payload.version,
          name: payload.name,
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
    });
  }

  private async applyProductEvent(manager: EntityManager, event: EventEnvelope): Promise<EventApplyStatus> {
    const payload = plainToInstance(ProductSnapshotPayloadDto, event.payload);
    await validateOrReject(payload, { whitelist: true });
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      `product_srv:product:${payload.uuid}`,
    ]);
    const current = await manager.findOne(ProductSnapshotModel, { where: { productUuid: payload.uuid } });

    const preflightStatus = this.checkVersion(
      payload.version,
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
    });
  }

  private async applyBrandEvent(manager: EntityManager, event: EventEnvelope): Promise<EventApplyStatus> {
    const payload = plainToInstance(BrandSnapshotPayloadDto, event.payload);
    await validateOrReject(payload, { whitelist: true });
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`product_srv:brand:${payload.code}`]);
    const current = await manager.findOneBy(BrandSnapshotModel, { code: payload.code });
    const status = this.checkVersion(payload.version, current?.sourceVersion);
    if (status !== 'processed') return status;
    await this.brands.synchronize(manager, payload);
    return 'processed';
  }

  async synchronizeBrand(payload: BrandSnapshotPayloadDto): Promise<void> {
    await validateOrReject(payload, { whitelist: true });
    await this.dataSource.transaction(async (manager) => {
      await this.brands.synchronize(manager, payload);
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

  private checkVersion(incoming: number, currentVersion = 0): EventApplyStatus {
    if (incoming <= currentVersion) return 'ignored';
    if (incoming > currentVersion + 1) throw new Error(`Projection version gap: expected ${currentVersion + 1}`);
    return 'processed';
  }
}
