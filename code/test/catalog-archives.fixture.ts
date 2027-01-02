import { DataSource } from 'typeorm';
import { CursorPagination } from '@sellgar/pagination';
import { eventEnvelope, OutboxWriter } from '@sellgar/outbox';

import { STORE_OUTBOX_OPTIONS } from '../src/integration/outbox/store-outbox.options';
import { CatalogArchiveRepository } from '../src/api/v1/store-product/repository/catalog-archive.repository';
import { StoreProductQueryRepository } from '../src/api/v1/store-product/repository/store-product-query.repository';
import { StoreProductCategoryRepository } from '../src/api/v1/store-product/repository/store-product-category.repository';
import { StoreEventRepository } from '../src/api/v1/store-product/repository/store-event.repository';

export function catalogArchives(source: DataSource): CatalogArchiveRepository {
  return new CatalogArchiveRepository(
    new StoreProductQueryRepository(
      source,
      new StoreProductCategoryRepository(),
      new CursorPagination('test-pagination-key-at-least-32-bytes'),
    ),
    new StoreEventRepository(new OutboxWriter(STORE_OUTBOX_OPTIONS)),
  );
}

/** The domain handler joins the transaction opened by the common inbox worker. */
export async function applySnapshot(
  snapshots: import('../src/api/v1/store-product/service/snapshot-event.service').SnapshotEventService,
  source: DataSource,
  input: unknown,
): Promise<void> {
  const event = eventEnvelope(JSON.parse(JSON.stringify(input)));
  await snapshots.validate(event);
  await source.transaction((manager) => snapshots.apply(manager, event));
}
