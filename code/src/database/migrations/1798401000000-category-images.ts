import { MigrationInterface, QueryRunner } from 'typeorm';

export class CategoryImages1798401000000 implements MigrationInterface {
  name = 'CategoryImages1798401000000';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE category_image (
      category_uuid uuid NOT NULL, image_uuid uuid NOT NULL,
      file_name varchar(256) NOT NULL, source_version integer NOT NULL, sort_order integer NOT NULL DEFAULT 0,
      CONSTRAINT category_image_pkey PRIMARY KEY (category_uuid, image_uuid),
      CONSTRAINT category_image_category_fk FOREIGN KEY (category_uuid) REFERENCES category(uuid) ON DELETE RESTRICT,
      CONSTRAINT category_image_order_ck CHECK (sort_order >= 0),
      CONSTRAINT category_image_source_version_ck CHECK (source_version >= 1)
    )`);
    await runner.query('CREATE INDEX category_image_image_idx ON category_image (image_uuid)');
  }
  async down(runner: QueryRunner): Promise<void> {
    const [row] = await runner.query('SELECT EXISTS(SELECT 1 FROM category_image) AS occupied');
    if (row.occupied) throw new Error('Нельзя удалить сохранённые изображения категорий обратной миграцией.');
    await runner.query('DROP TABLE category_image');
  }
}
