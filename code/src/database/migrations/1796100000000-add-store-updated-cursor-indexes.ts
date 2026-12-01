import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddStoreUpdatedCursorIndexes1796100000000 implements MigrationInterface {
  name = 'AddStoreUpdatedCursorIndexes1796100000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query('CREATE INDEX store_product_updated_cursor_idx ON store_product (updated_at DESC, uuid ASC)');
    await runner.query(
      'CREATE INDEX store_product_shop_updated_cursor_idx ON store_product (shop_uuid, updated_at DESC, uuid ASC)',
    );
    await runner.query('CREATE INDEX store_offer_updated_cursor_idx ON store_offer (updated_at DESC, uuid ASC)');
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP INDEX store_offer_updated_cursor_idx');
    await runner.query('DROP INDEX store_product_shop_updated_cursor_idx');
    await runner.query('DROP INDEX store_product_updated_cursor_idx');
  }
}
