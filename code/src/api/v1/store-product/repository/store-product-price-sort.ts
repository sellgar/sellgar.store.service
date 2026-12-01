import { CursorOrder } from '@sellgar/pagination';
import { ObjectLiteral, SelectQueryBuilder } from 'typeorm';

export function applyStoreProductPriceSort<T extends ObjectLiteral>(
  builder: SelectQueryBuilder<T>,
  alias: 'storeProduct' | 'offer',
  direction: 'asc' | 'desc',
): CursorOrder[] {
  // Aggregate the same filtered records before selecting a cursor page.
  // A derived relation keeps the aggregate usable in keyset WHERE conditions.
  const prices = builder
    .clone()
    .select(`${alias}.uuid`, 'root_uuid')
    .addSelect(`${direction === 'asc' ? 'MIN' : 'MAX'}(current_price.value)`, 'value')
    .groupBy(`${alias}.uuid`)
    .orderBy();

  builder
    .leftJoin(`(${prices.getQuery()})`, 'price_sort', `price_sort.root_uuid = ${alias}.uuid`)
    .setParameters(prices.getParameters());

  return [
    { expression: 'CASE WHEN price_sort.value IS NULL THEN 1 ELSE 0 END', direction: 'ASC', type: 'integer' },
    { expression: 'COALESCE(price_sort.value, 0)', direction: direction === 'asc' ? 'ASC' : 'DESC', type: 'numeric' },
    { expression: `${alias}.uuid`, direction: direction === 'asc' ? 'DESC' : 'ASC', type: 'uuid' },
  ];
}
