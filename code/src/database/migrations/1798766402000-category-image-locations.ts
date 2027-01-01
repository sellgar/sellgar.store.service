import { MigrationInterface, QueryRunner } from 'typeorm';
import { stageFileLocations } from './support/file-locations';

export class CategoryImageLocations1798766402000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await stageFileLocations(runner);
    const [multiple] = await runner.query(
      'SELECT count(*)::int AS n FROM (SELECT category_uuid FROM category_image GROUP BY category_uuid HAVING count(*)>1) x',
    );
    if (multiple.n)
      throw new Error(
        'Category image migration requires at most one image per category; existing rows were not changed',
      );
    await runner.query('ALTER TABLE category_image ADD COLUMN source text, ADD COLUMN path text');
    await runner.query(
      "UPDATE category_image link SET source='s3',path=f.path FROM legacy_file_location f WHERE f.uuid=link.image_uuid",
    );
    const [missing] = await runner.query('SELECT count(*)::int AS n FROM category_image WHERE path IS NULL');
    if (missing.n) throw new Error('File location manifest does not cover category images');
    await runner.query(`ALTER TABLE category_image ALTER COLUMN source SET NOT NULL, ALTER COLUMN path SET NOT NULL,
      ADD CONSTRAINT category_image_source_ck CHECK(source IN ('s3','external')), ADD CONSTRAINT category_image_path_ck CHECK(length(path)>0), DROP COLUMN source_version`);
    await runner.query('DROP INDEX IF EXISTS category_image_image_idx');
    await runner.query('CREATE UNIQUE INDEX category_image_owner_uq ON category_image(category_uuid)');
    await runner.query(
      "DELETE FROM sync_issue WHERE event_uuid IN (SELECT event_uuid FROM inbox_event WHERE producer='file_srv')",
    );
    await runner.query("DELETE FROM inbox_event WHERE producer='file_srv'");
  }
  async down(): Promise<void> {
    throw new Error('Restore the pre-migration backup to recover retired File projections');
  }
}
