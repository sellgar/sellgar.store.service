import { MigrationInterface, QueryRunner } from 'typeorm';

export class OrderReturnStock1796000000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE inventory_reservation_item ADD COLUMN restocked_quantity integer NOT NULL DEFAULT 0
      CHECK (restocked_quantity >= 0 AND restocked_quantity <= accepted_quantity)`);
  }

  async down(runner: QueryRunner): Promise<void> {
    const [row] = await runner.query(
      `SELECT EXISTS(SELECT 1 FROM inventory_reservation_item i JOIN inventory_reservation r ON r.uuid=i.reservation_uuid
        WHERE i.restocked_quantity>0 OR (r.status='active' AND i.released_quantity>0)) AS present`,
    );
    if (row.present) throw new Error('Cannot remove physical return or active partial release history');
    await runner.query('ALTER TABLE inventory_reservation_item DROP COLUMN restocked_quantity');
  }
}
