import { ConflictException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import { ReserveItemCommand } from '../service/command/reserve-item.command';

@Injectable()
export class ReservationStockRepository {
  async lockAvailable(
    manager: EntityManager,
    shopUuid: string,
    items: ReserveItemCommand[],
    inventoryRecordUuids = items.map((item) => item.recordUuid),
  ): Promise<void> {
    if (items.length === 0) {
      await this.lockHeld(manager, inventoryRecordUuids);
      return;
    }
    const recordUuids = items.map((item) => item.recordUuid).sort();
    const references: { productUuid: string; storeProductUuid: string; variantUuid: string; offerUuid: string }[] =
      await manager.query(
        `SELECT sp.product_uuid AS "productUuid",sp.uuid AS "storeProductUuid",
        so.variant_uuid AS "variantUuid",so.uuid AS "offerUuid"
        FROM accounting_record ar JOIN store_offer so ON so.uuid=ar.offer_uuid
        JOIN store_product sp ON sp.uuid=so.store_product_uuid
        WHERE ar.uuid=ANY($1::uuid[]) AND sp.shop_uuid=$2`,
        [recordUuids, shopUuid],
      );
    if (references.length !== items.length)
      throw new ConflictException('Reservation records do not belong to this shop');

    // Catalog writers lock Product before Store Product, and then Variant/Offer.
    await manager.query(
      'SELECT product_uuid FROM product_snapshot WHERE product_uuid=ANY($1::uuid[]) ORDER BY product_uuid FOR SHARE',
      [[...new Set(references.map((row) => row.productUuid))].sort()],
    );
    await manager.query('SELECT uuid FROM store_product WHERE uuid=ANY($1::uuid[]) ORDER BY uuid FOR SHARE', [
      [...new Set(references.map((row) => row.storeProductUuid))].sort(),
    ]);
    await manager.query(
      'SELECT variant_uuid FROM variant_snapshot WHERE variant_uuid=ANY($1::uuid[]) ORDER BY variant_uuid FOR SHARE',
      [[...new Set(references.map((row) => row.variantUuid))].sort()],
    );
    await manager.query('SELECT uuid FROM store_offer WHERE uuid=ANY($1::uuid[]) ORDER BY uuid FOR SHARE', [
      [...new Set(references.map((row) => row.offerUuid))].sort(),
    ]);
    await manager.query(
      'SELECT record_uuid FROM record_inventory WHERE record_uuid=ANY($1::uuid[]) ORDER BY record_uuid FOR UPDATE',
      [[...new Set(inventoryRecordUuids)].sort()],
    );

    const rows: { recordUuid: string; quantity: number; reserved: number; sellable: boolean }[] = await manager.query(
      `SELECT ar.uuid AS "recordUuid",ri.quantity,ri.reserved,
        (sp.status='active' AND sp.showing AND so.status='active' AND so.showing
          AND ps.status='active' AND vs.status='active') AS sellable
        FROM accounting_record ar JOIN store_offer so ON so.uuid=ar.offer_uuid
        JOIN store_product sp ON sp.uuid=so.store_product_uuid
        JOIN product_snapshot ps ON ps.product_uuid=sp.product_uuid
        JOIN variant_snapshot vs ON vs.variant_uuid=so.variant_uuid AND vs.product_uuid=sp.product_uuid
        JOIN record_inventory ri ON ri.record_uuid=ar.uuid
        WHERE ar.uuid=ANY($1::uuid[]) AND sp.shop_uuid=$2`,
      [recordUuids, shopUuid],
    );
    const byRecord = new Map(rows.map((row) => [row.recordUuid, row]));
    for (const item of items) {
      const row = byRecord.get(item.recordUuid);
      if (!row?.sellable) throw new ConflictException('Reservation record is unavailable');
      if (row.quantity - row.reserved < item.quantity) throw new ConflictException('Insufficient available stock');
    }
  }

  async lockHeld(manager: EntityManager, recordUuids: string[]): Promise<void> {
    await manager.query(
      'SELECT record_uuid FROM record_inventory WHERE record_uuid=ANY($1::uuid[]) ORDER BY record_uuid FOR UPDATE',
      [[...recordUuids].sort()],
    );
  }
}
