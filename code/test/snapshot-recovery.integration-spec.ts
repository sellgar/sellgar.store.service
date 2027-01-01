import { BrandSnapshotRepository } from '../src/api/v1/store-product/repository/brand-snapshot.repository';
import 'reflect-metadata';

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { ClientProxy, RmqContext } from '@nestjs/microservices';
import { plainToInstance } from 'class-transformer';
import { config } from 'dotenv';
import { of, throwError } from 'rxjs';
import { DataSource } from 'typeorm';

import { SnapshotEventController } from '../src/api/v1/store-product/controller/snapshot-event.controller';
import { ShopSyncService } from '../src/api/v1/store-product/service/shop-sync.service';
import { ShopSnapshotPayloadDto } from '../src/api/v1/store-product/service/dto/shop-snapshot-payload.dto';
import { CatalogSyncService } from '../src/api/v1/store-product/service/catalog-sync.service';
import { IntegrationEventDto } from '../src/api/v1/store-product/service/dto/integration-event.dto';
import { ProductSnapshotPayloadDto } from '../src/api/v1/store-product/service/dto/product-snapshot-payload.dto';
import { SnapshotEventService } from '../src/api/v1/store-product/service/snapshot-event.service';
import { StoreDatabaseOptions } from '../src/database/store-database.options';
import { catalogArchives } from './catalog-archives.fixture';

config({ path: '.env', quiet: true });

describe('Product snapshot recovery in PostgreSQL', () => {
  const schema = `store_recovery_test_${randomUUID().replace(/-/g, '')}`;
  const productUuid = randomUUID();
  const whiteUuid = randomUUID();
  const blackUuid = randomUUID();
  let control: DataSource;
  let source: DataSource;
  let snapshots: SnapshotEventService;
  let controller: SnapshotEventController;
  const send = jest.fn<ClientProxy['send']>();
  const shopSend = jest.fn<ClientProxy['send']>();
  const ack = jest.fn();
  const nack = jest.fn();
  const message = {};
  const context = new RmqContext([message, { ack, nack }, 'product.updated']);
  const payload = (version: number) =>
    plainToInstance(ProductSnapshotPayloadDto, {
      uuid: productUuid,
      version,
      name: 'Кроссовки',
      status: 'active',
      variants: [
        { uuid: whiteUuid, name: 'Белые', status: 'active' },
        ...(version >= 6 ? [{ uuid: blackUuid, name: 'Чёрные', status: 'active' }] : []),
      ],
    });
  const event = (version: number) =>
    plainToInstance(IntegrationEventDto, {
      eventUuid: randomUUID(),
      eventType: 'product.updated',
      producer: 'product_srv',
      aggregateType: 'product',
      aggregateId: productUuid,
      aggregateVersion: version,
      schemaVersion: 3,
      occurredAt: new Date().toISOString(),
      payload: payload(version),
    });

  beforeAll(async () => {
    control = await new DataSource({
      ...StoreDatabaseOptions.create(process.env),
      entities: [],
      migrations: [],
    }).initialize();
    await control.query(`CREATE SCHEMA "${schema}"`);
    source = await new DataSource(
      StoreDatabaseOptions.create({
        ...process.env,
        STORE_DATABASE_SCHEMA: schema,
      }),
    ).initialize();
    await source.runMigrations();
    snapshots = new SnapshotEventService(source, catalogArchives(source), new BrandSnapshotRepository());
    const sync = new CatalogSyncService({ send } as unknown as ClientProxy, snapshots);
    controller = new SnapshotEventController(
      snapshots,
      sync,
      new ShopSyncService({ send: shopSend } as unknown as ClientProxy, snapshots),
    );
  });

  afterAll(async () => {
    if (source?.isInitialized) await source.destroy();
    if (control?.isInitialized) {
      await control.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await control.destroy();
    }
  });

  it('recovers 6,7,5 delivery, retries failed recovery and ignores duplicates without regression', async () => {
    await snapshots.synchronizeProduct(payload(4));
    const sixth = event(6);
    const seventh = event(7);
    send.mockReturnValue(throwError(() => new Error('Product unavailable')));

    await expect(controller.applyProductUpdatedEvent(sixth, context)).rejects.toThrow('Product unavailable');
    await expect(controller.applyProductUpdatedEvent(seventh, context)).rejects.toThrow('Product unavailable');
    expect(ack).not.toHaveBeenCalled();
    expect(nack).toHaveBeenCalledTimes(2);

    await controller.applyProductUpdatedEvent(event(5), context);
    send.mockReturnValue(of(payload(7)));
    await controller.applyProductUpdatedEvent(sixth, context);
    await controller.applyProductUpdatedEvent(seventh, context);
    await controller.applyProductUpdatedEvent(sixth, context);
    await controller.applyProductUpdatedEvent(event(5), context);
    await snapshots.synchronizeProduct(payload(4));

    expect(send).toHaveBeenCalledTimes(3);
    expect(ack).toHaveBeenCalledTimes(5);
    expect(
      (await source.query('SELECT source_version FROM product_snapshot WHERE product_uuid = $1', [productUuid]))[0]
        .source_version,
    ).toBe(7);
    expect(await source.query('SELECT name, source_version FROM variant_snapshot ORDER BY name')).toEqual([
      { name: 'Белые', source_version: 7 },
      { name: 'Чёрные', source_version: 7 },
    ]);
    expect(await source.query('SELECT status FROM sync_issue ORDER BY received_version')).toEqual([
      { status: 'resolved' },
      { status: 'resolved' },
    ]);
    expect(await source.query("SELECT event_uuid FROM inbox_event WHERE status = 'parked'")).toEqual([]);
  });
  it('recovers Shop gaps before ACK, retries after a predecessor, and never regresses a newer snapshot', async () => {
    ack.mockClear();
    nack.mockClear();
    const shopUuid = randomUUID();
    const payload = (version: number) => ({ uuid: shopUuid, version, name: `Shop ${version}` });
    const event = (version: number) =>
      plainToInstance(IntegrationEventDto, {
        eventUuid: randomUUID(),
        eventType: 'shop.updated',
        producer: 'shop_srv',
        aggregateType: 'shop',
        aggregateId: shopUuid,
        aggregateVersion: version,
        schemaVersion: 3,
        occurredAt: new Date().toISOString(),
        payload: payload(version),
      });
    await controller.applyShopCreatedEvent(event(1), context);
    const third = event(3);
    shopSend.mockReturnValue(throwError(() => new Error('Shop unavailable')));
    await expect(controller.applyShopUpdatedEvent(third, context)).rejects.toThrow('Shop unavailable');
    expect(ack).toHaveBeenCalledTimes(1);
    await controller.applyShopUpdatedEvent(event(2), context);
    shopSend.mockReturnValue(of(payload(2)));
    await expect(controller.applyShopUpdatedEvent(third, context)).rejects.toThrow('does not cover');
    shopSend.mockReturnValue(of({ ...payload(3), uuid: randomUUID() }));
    await expect(controller.applyShopUpdatedEvent(third, context)).rejects.toThrow('another shop');
    expect(ack).toHaveBeenCalledTimes(2);
    shopSend.mockReturnValue(of(payload(3)));
    await controller.applyShopUpdatedEvent(third, context);
    await controller.applyShopUpdatedEvent(third, context);
    expect(nack).toHaveBeenCalledTimes(3);
    expect(shopSend).toHaveBeenCalledTimes(4);
    expect(shopSend).toHaveBeenLastCalledWith({ cmd: 'shop.getByUuid' }, { uuid: shopUuid });
    expect(await source.query('SELECT name,source_version FROM shop_snapshot WHERE shop_uuid=$1', [shopUuid])).toEqual([
      { name: 'Shop 3', source_version: 3 },
    ]);
    expect(await source.query('SELECT status FROM sync_issue WHERE aggregate_id=$1', [shopUuid])).toEqual([
      { status: 'resolved' },
    ]);
    expect(
      await source.query("SELECT event_uuid FROM inbox_event WHERE aggregate_id=$1 AND status='parked'", [shopUuid]),
    ).toEqual([]);
    await snapshots.synchronizeShop(plainToInstance(ShopSnapshotPayloadDto, payload(4)));
    await snapshots.synchronizeShop(plainToInstance(ShopSnapshotPayloadDto, payload(3)));
    expect(
      (await source.query('SELECT source_version FROM shop_snapshot WHERE shop_uuid=$1', [shopUuid]))[0].source_version,
    ).toBe(4);
  });
});
