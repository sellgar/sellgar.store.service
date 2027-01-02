import { describe, expect, it, jest } from '@jest/globals';
import { DataSource } from 'typeorm';
import { CatalogSyncService } from '../catalog-sync.service';
import { ShopSyncService } from '../shop-sync.service';
import { SnapshotRecoveryService } from '../snapshot-recovery.service';

describe('Store snapshot recovery outside the inbox transaction', () => {
  it('continues after an owner failure, deduplicates subjects, and never completes inbox records', async () => {
    const query = jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue([
      { event_type: 'product.updated', payload: { uuid: 'failed-product', version: 3 } },
      { event_type: 'product.updated', payload: { uuid: 'failed-product', version: 4 } },
      { event_type: 'shop.updated', payload: { uuid: 'shop', version: 2 } },
      { event_type: 'brand.updated', payload: { code: 'brand', version: 2 } },
    ]);
    const synchronize = jest.fn<(...args: unknown[]) => Promise<unknown>>().mockRejectedValue(new Error('Unavailable'));
    const synchronizeBrand = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    const synchronizeShop = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    const recovery = new SnapshotRecoveryService(
      { query } as unknown as DataSource,
      { synchronize, synchronizeBrand } as unknown as CatalogSyncService,
      { synchronize: synchronizeShop } as unknown as ShopSyncService,
    );
    await recovery.runOnce();
    expect(synchronize).toHaveBeenCalledTimes(1);
    expect(synchronizeShop).toHaveBeenCalledWith('shop', 2);
    expect(synchronizeBrand).toHaveBeenCalledWith('brand');
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain("status='pending' AND attempts>0");
  });
});
