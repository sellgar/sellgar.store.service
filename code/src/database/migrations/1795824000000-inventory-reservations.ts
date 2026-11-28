import { MigrationInterface, QueryRunner } from 'typeorm';

export class InventoryReservations1795824000000 implements MigrationInterface {
  name = 'InventoryReservations1795824000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE inventory_reservation (
      uuid uuid PRIMARY KEY,
      order_uuid uuid NOT NULL UNIQUE,
      shop_uuid uuid NOT NULL REFERENCES shop_snapshot(shop_uuid) ON DELETE RESTRICT,
      status varchar(16) NOT NULL CHECK (status IN ('active','settled','released')),
      version integer NOT NULL DEFAULT 1 CHECK (version > 0),
      request_hash varchar(64),
      created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (request_hash IS NOT NULL OR status='released')
    )`);
    await runner.query(`CREATE TABLE inventory_reservation_item (
      reservation_uuid uuid NOT NULL REFERENCES inventory_reservation(uuid) ON DELETE RESTRICT,
      record_uuid uuid NOT NULL REFERENCES accounting_record(uuid) ON DELETE RESTRICT,
      quantity integer NOT NULL CHECK (quantity > 0),
      accepted_quantity integer NOT NULL DEFAULT 0 CHECK (accepted_quantity >= 0),
      released_quantity integer NOT NULL DEFAULT 0 CHECK (released_quantity >= 0),
      PRIMARY KEY (reservation_uuid,record_uuid),
      CHECK (accepted_quantity::bigint + released_quantity::bigint <= quantity)
    )`);
    await runner.query('CREATE INDEX inventory_reservation_shop_idx ON inventory_reservation(shop_uuid)');
    await runner.query('CREATE INDEX inventory_reservation_item_record_idx ON inventory_reservation_item(record_uuid)');
  }

  async down(runner: QueryRunner): Promise<void> {
    const [{ exists }] = await runner.query('SELECT EXISTS(SELECT 1 FROM inventory_reservation) AS exists');
    if (exists) throw new Error('Cannot drop inventory reservations while reservation history exists');

    await runner.query('DROP TABLE inventory_reservation_item');
    await runner.query('DROP TABLE inventory_reservation');
  }
}
