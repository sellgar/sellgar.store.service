import { describe, expect, it, jest } from '@jest/globals';

import { CatalogSyncService } from '../service/catalog-sync.service';
import { SnapshotEventController } from './snapshot-event.controller';

describe(SnapshotEventController.name, () => {
  it('delegates explicit synchronization to the separate recovery service', async () => {
    const synchronize = jest.fn<CatalogSyncService['synchronize']>();
    const controller = new SnapshotEventController({ synchronize } as unknown as CatalogSyncService);
    const productUuid = '11111111-1111-4111-8111-111111111111';
    synchronize.mockResolvedValue({ productUuid, version: 7 });

    await expect(controller.synchronize({ productUuid })).resolves.toEqual({ productUuid, version: 7 });

    expect(synchronize).toHaveBeenCalledWith(productUuid);
  });
});
