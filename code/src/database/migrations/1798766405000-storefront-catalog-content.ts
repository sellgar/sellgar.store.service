import { MigrationInterface, QueryRunner } from 'typeorm';

export class StorefrontCatalogContent1798766405000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE product_snapshot
      ADD COLUMN description text,
      ADD COLUMN brand jsonb,
      ADD COLUMN properties jsonb NOT NULL DEFAULT '[]'::jsonb,
      ADD CONSTRAINT product_snapshot_properties_array_ck CHECK(jsonb_typeof(properties)='array')`);
    await runner.query(`ALTER TABLE variant_snapshot
      ADD COLUMN description text,
      ADD COLUMN properties jsonb NOT NULL DEFAULT '[]'::jsonb,
      ADD CONSTRAINT variant_snapshot_properties_array_ck CHECK(jsonb_typeof(properties)='array')`);
    await runner.query(`CREATE TABLE variant_snapshot_image (
      variant_uuid uuid NOT NULL REFERENCES variant_snapshot(variant_uuid) ON DELETE CASCADE,
      image_uuid uuid NOT NULL,
      source text NOT NULL CHECK(source IN ('s3','external')),
      path text NOT NULL CHECK(length(path)>0),
      file_name varchar(256) NOT NULL,
      sort_order integer NOT NULL CHECK(sort_order>=0),
      PRIMARY KEY(variant_uuid,image_uuid))`);
    await runner.query(
      'CREATE INDEX variant_snapshot_image_order_idx ON variant_snapshot_image(variant_uuid,sort_order,image_uuid)',
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE variant_snapshot_image');
    await runner.query('ALTER TABLE variant_snapshot DROP COLUMN properties, DROP COLUMN description');
    await runner.query(
      'ALTER TABLE product_snapshot DROP COLUMN properties, DROP COLUMN brand, DROP COLUMN description',
    );
  }
}
