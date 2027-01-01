import { MigrationInterface, QueryRunner } from 'typeorm';

export class StoreBrandProjection1798766406000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE brand_snapshot (
      code varchar(256) PRIMARY KEY, source_version integer NOT NULL,
      name varchar(256) NOT NULL, description text, synced_at timestamp NOT NULL DEFAULT now())`);
    await runner.query(`CREATE TABLE brand_snapshot_image (
      brand_code varchar(256) PRIMARY KEY CONSTRAINT brand_snapshot_image_brand_fk REFERENCES brand_snapshot(code) ON DELETE CASCADE,
      image_uuid uuid NOT NULL, source text NOT NULL CONSTRAINT brand_snapshot_image_source_ck CHECK(source IN ('s3','external')),
      path text NOT NULL CONSTRAINT brand_snapshot_image_path_ck CHECK(length(path)>0), file_name varchar(256) NOT NULL, sort_order integer NOT NULL DEFAULT 0)`);
    await runner.query(`INSERT INTO brand_snapshot(code,source_version,name,description)
      SELECT DISTINCT ON (brand_code) brand_code,0,brand->>'name',brand->>'description'
      FROM product_snapshot WHERE brand_code IS NOT NULL AND brand->>'name' IS NOT NULL ORDER BY brand_code,source_version DESC`);
    await runner.query(
      'ALTER TABLE product_snapshot DROP COLUMN brand, ADD CONSTRAINT product_snapshot_brand_fk FOREIGN KEY(brand_code) REFERENCES brand_snapshot(code) ON DELETE RESTRICT',
    );
    await runner.query(
      'ALTER TABLE variant_snapshot_image RENAME CONSTRAINT variant_snapshot_image_variant_uuid_fkey TO variant_snapshot_image_variant_fk',
    );
    await runner.query(
      'ALTER TABLE variant_snapshot_image RENAME CONSTRAINT variant_snapshot_image_source_check TO variant_snapshot_image_source_ck',
    );
    await runner.query(
      'ALTER TABLE variant_snapshot_image RENAME CONSTRAINT variant_snapshot_image_path_check TO variant_snapshot_image_path_ck',
    );
    await runner.query(
      'ALTER TABLE variant_snapshot_image RENAME CONSTRAINT variant_snapshot_image_sort_order_check TO variant_snapshot_image_order_ck',
    );
    for (const table of ['inbox_event', 'sync_issue']) {
      await runner.query(
        `ALTER TABLE ${table} ALTER COLUMN aggregate_uuid TYPE varchar(256) USING aggregate_uuid::text`,
      );
      await runner.query(`ALTER TABLE ${table} RENAME COLUMN aggregate_uuid TO aggregate_id`);
    }
    await runner.query('DROP INDEX IF EXISTS "IDX_28fa7da1fdfe2df753bcff092a"');
    await runner.query(
      'CREATE INDEX inbox_event_aggregate_idx ON inbox_event(aggregate_type,aggregate_id,aggregate_version)',
    );
  }
  async down(): Promise<void> {
    throw new Error('Restore the pre-migration backup to recover the previous aggregate identifier contract');
  }
}
