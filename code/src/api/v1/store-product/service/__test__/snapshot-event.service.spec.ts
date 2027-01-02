import 'reflect-metadata';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { EventContractError, EventEnvelope } from '@sellgar/outbox';
import { DataSource, EntityManager } from 'typeorm';
import { ProductSnapshotModel } from '../../model/product-snapshot.model';
import { VariantSnapshotModel } from '../../model/variant-snapshot.model';
import { BrandSnapshotRepository } from '../../repository/brand-snapshot.repository';
import { CatalogArchiveRepository } from '../../repository/catalog-archive.repository';
import { SnapshotEventService } from '../snapshot-event.service';

describe('Store snapshot application in the inbox transaction', () => {
  const productUuid = '11111111-1111-4111-8111-111111111111';
  const variantUuid = '22222222-2222-4222-8222-222222222222';
  const manager = {
    query: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    findOne: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    upsert: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  };
  const source = { transaction: jest.fn() };
  const archives = { apply: jest.fn() };
  const service = new SnapshotEventService(
    source as unknown as DataSource,
    archives as unknown as CatalogArchiveRepository,
    {} as BrandSnapshotRepository,
  );
  const event: EventEnvelope = {
    eventUuid: '33333333-3333-4333-8333-333333333333',
    producer: 'product_srv',
    eventType: 'product.updated',
    schemaVersion: 4,
    occurredAt: '2027-01-02T12:00:00.000Z',
    payload: {
      uuid: productUuid,
      name: 'Майка',
      brandCode: 'test-brand',
      status: 'active',
      version: 2,
      variants: [{ uuid: variantUuid, name: 'Синяя', status: 'active' }],
    },
  };

  beforeEach(() => {
    jest.resetAllMocks();
    manager.findOne.mockResolvedValue({ sourceProducer: 'product_srv', sourceVersion: 1 });
  });

  it('writes product and variant with the supplied transaction, without a nested transaction', async () => {
    await service.validate(event);
    await service.apply(manager as unknown as EntityManager, event);
    expect(source.transaction).not.toHaveBeenCalled();
    expect(manager.upsert).toHaveBeenCalledWith(
      ProductSnapshotModel,
      [expect.objectContaining({ productUuid, sourceVersion: 2, name: 'Майка' })],
      ['productUuid'],
    );
    expect(manager.upsert).toHaveBeenCalledWith(
      VariantSnapshotModel,
      [expect.objectContaining({ variantUuid, productUuid, sourceVersion: 2 })],
      ['variantUuid'],
    );
  });

  it('leaves a version gap to the inbox retry without writing a projection', async () => {
    await expect(
      service.apply(manager as unknown as EntityManager, { ...event, payload: { ...event.payload, version: 3 } }),
    ).rejects.toThrow('Projection version gap');
    expect(manager.upsert).not.toHaveBeenCalled();
    expect(archives.apply).not.toHaveBeenCalled();
  });

  it('does not regress a newer projection', async () => {
    manager.findOne.mockResolvedValue({ sourceProducer: 'product_srv', sourceVersion: 3 });
    await service.apply(manager as unknown as EntityManager, event);
    expect(manager.upsert).not.toHaveBeenCalled();
  });

  it('rejects foreign variant identity during pure acceptance validation', async () => {
    await expect(
      service.validate({
        ...event,
        payload: {
          ...event.payload,
          variants: [{ uuid: variantUuid, productUuid: variantUuid, name: 'Foreign', status: 'active' }],
        },
      }),
    ).rejects.toBeInstanceOf(EventContractError);
    expect(manager.query).not.toHaveBeenCalled();
  });
});
