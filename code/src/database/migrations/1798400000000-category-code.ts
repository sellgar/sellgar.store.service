import { MigrationInterface, QueryRunner } from 'typeorm';

export class CategoryCode1798400000000 implements MigrationInterface {
  name = 'CategoryCode1798400000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query('ALTER TABLE category ADD COLUMN code varchar(256)');
    const categories: { uuid: string; shop_uuid: string; parent_uuid: string | null; name: string }[] =
      await runner.query('SELECT uuid, shop_uuid, parent_uuid, name FROM category ORDER BY created_at, uuid');
    const siblings = new Map<string, Set<string>>();
    for (const category of categories) {
      const scope = `${category.shop_uuid}/${category.parent_uuid ?? ''}`;
      const used = siblings.get(scope) ?? new Set<string>();
      const base = this.backfillCode(category.name);
      let code = base;
      if (used.has(code)) code = `${base.slice(0, 219).replace(/-+$/, '')}-${category.uuid}`;
      // An explicitly UUID-shaped name can coincide with another generated suffix.
      let suffix = 2;
      while (used.has(code)) code = `category-${category.uuid}-${suffix++}`;
      used.add(code);
      siblings.set(scope, used);
      await runner.query('UPDATE category SET code = $1 WHERE uuid = $2', [code, category.uuid]);
    }
    // The old application may still insert rows between migration and rollout.
    await runner.query('ALTER TABLE category ALTER COLUMN code SET DEFAULT gen_random_uuid()');
    await runner.query('ALTER TABLE category ALTER COLUMN code SET NOT NULL');
    await runner.query(
      "ALTER TABLE category ADD CONSTRAINT category_code_ck CHECK (code ~ '^[a-z0-9]+(-[a-z0-9]+)*$')",
    );
    await runner.query(
      'CREATE UNIQUE INDEX category_root_code_uq ON category (shop_uuid, code) WHERE parent_uuid IS NULL',
    );
    await runner.query(
      'CREATE UNIQUE INDEX category_sibling_code_uq ON category (shop_uuid, parent_uuid, code) WHERE parent_uuid IS NOT NULL',
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const [result]: { exists: boolean }[] = await runner.query('SELECT EXISTS(SELECT 1 FROM category) AS exists');
    if (result.exists) throw new Error('Нельзя удалить сохранённые коды существующих категорий обратной миграцией.');
    await runner.query('DROP INDEX category_sibling_code_uq');
    await runner.query('DROP INDEX category_root_code_uq');
    await runner.query('ALTER TABLE category DROP CONSTRAINT category_code_ck');
    await runner.query('ALTER TABLE category DROP COLUMN code');
  }

  // Frozen migration logic must not depend on future changes in the live service.
  private backfillCode(name: string): string {
    const letters: Readonly<Record<string, string>> = {
      а: 'a',
      б: 'b',
      в: 'v',
      г: 'g',
      д: 'd',
      е: 'e',
      ё: 'yo',
      ж: 'zh',
      з: 'z',
      и: 'i',
      й: 'y',
      к: 'k',
      л: 'l',
      м: 'm',
      н: 'n',
      о: 'o',
      п: 'p',
      р: 'r',
      с: 's',
      т: 't',
      у: 'u',
      ф: 'f',
      х: 'h',
      ц: 'ts',
      ч: 'ch',
      ш: 'sh',
      щ: 'sch',
      ъ: '',
      ы: 'y',
      ь: '',
      э: 'e',
      ю: 'yu',
      я: 'ya',
    };
    return (
      Array.from(name.toLowerCase(), (letter) => letters[letter] ?? letter)
        .join('')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 256)
        .replace(/-+$/g, '') || 'category'
    );
  }
}
