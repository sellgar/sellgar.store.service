import 'reflect-metadata';

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { ClientProxy } from '@nestjs/microservices';
import { plainToInstance } from 'class-transformer';
import { config } from 'dotenv';
import { of, throwError } from 'rxjs';
import { DataSource } from 'typeorm';

import { BrandSnapshotRepository } from '../src/api/v1/store-product/repository/brand-snapshot.repository';
import { CatalogSyncService } from '../src/api/v1/store-product/service/catalog-sync.service';
import { ShopSyncService } from '../src/api/v1/store-product/service/shop-sync.service';
import { ProductSnapshotPayloadDto } from '../src/api/v1/store-product/service/dto/product-snapshot-payload.dto';
import { SnapshotEventService } from '../src/api/v1/store-product/service/snapshot-event.service';
import { SnapshotRecoveryService } from '../src/api/v1/store-product/service/snapshot-recovery.service';
import { StoreDatabaseOptions } from '../src/database/store-database.options';
import { applySnapshot, catalogArchives } from './catalog-archives.fixture';

config({ path: '.env', quiet: true });

describe('Store snapshot recovery outside event execution', () => {
  const schema = `store_recovery_test_${randomUUID().replace(/-/g, '')}`;
  let control: DataSource;
  let source: DataSource;
  let snapshots: SnapshotEventService;
  const send = jest.fn<ClientProxy['send']>();

  beforeAll(async () => {
    control = await new DataSource({
      ...StoreDatabaseOptions.create(process.env),
      entities: [],
      migrations: [],
    }).initialize();
    await control.query(`CREATE SCHEMA "${schema}"`);
    source = await new DataSource(
      StoreDatabaseOptions.create({ ...process.env, STORE_DATABASE_SCHEMA: schema }),
    ).initialize();
    await source.runMigrations();
    snapshots = new SnapshotEventService(source, catalogArchives(source), new BrandSnapshotRepository());
  });

  afterAll(async () => {
    if (source?.isInitialized) await source.destroy();
    if (control?.isInitialized) {
      await control.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await control.destroy();
    }
  });

  it('retains the failed inbox record while separate recovery updates the projection', async () => {
    const productUuid = randomUUID();
    const payload = (version: number) => ({
      uuid: productUuid,
      version,
      name: 'Product',
      status: 'active',
      variants: [],
    });
    const event = {
      eventUuid: randomUUID(),
      producer: 'product_srv',
      eventType: 'product.updated',
      schemaVersion: 4,
      occurredAt: new Date().toISOString(),
      payload: payload(3),
    };
    await snapshots.synchronizeProduct(plainToInstance(ProductSnapshotPayloadDto, payload(1)));
    await expect(applySnapshot(snapshots, source, event)).rejects.toThrow('version gap');
    await source.query(
      `INSERT INTO inbox_event(event_uuid,producer,event_type,schema_version,occurred_at,payload,attempts) VALUES ($1,$2,$3,$4,$5,$6,1)`,
      [event.eventUuid, event.producer, event.eventType, event.schemaVersion, event.occurredAt, event.payload],
    );
    const client = { send } as unknown as ClientProxy;
    const recovery = new SnapshotRecoveryService(
      source,
      new CatalogSyncService(client, snapshots),
      new ShopSyncService(client, snapshots),
    );
    send.mockReturnValue(throwError(() => new Error('Product unavailable')));
    await recovery.runOnce();
    expect(
      (await source.query('SELECT source_version FROM product_snapshot WHERE product_uuid=$1', [productUuid]))[0]
        .source_version,
    ).toBe(1);
    send.mockReturnValue(of(payload(3)));
    await recovery.runOnce();
    expect(
      (await source.query('SELECT status FROM inbox_event WHERE event_uuid=$1', [event.eventUuid]))[0].status,
    ).toBe('pending');
    await applySnapshot(snapshots, source, event);
    await snapshots.synchronizeProduct(plainToInstance(ProductSnapshotPayloadDto, payload(2)));
    expect(
      (await source.query('SELECT source_version FROM product_snapshot WHERE product_uuid=$1', [productUuid]))[0]
        .source_version,
    ).toBe(3);
  });
});
