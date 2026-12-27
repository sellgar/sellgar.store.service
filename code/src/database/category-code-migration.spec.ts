import { describe, expect, it, jest } from '@jest/globals';
import { CategoryCode1798400000000 } from './migrations/1798400000000-category-code';

describe('Category code migration', () => {
  it('backfills readable sibling-unique codes without changing category identity or versions', async () => {
    const rows = [
      { uuid: 'a36f05e5-c8c8-4d92-b5dd-2f9e537e4263', shop_uuid: 'shop', parent_uuid: null, name: 'Тест' },
      { uuid: 'db092a9e-5c24-40b1-9265-b98f53b1b010', shop_uuid: 'shop', parent_uuid: null, name: 'Тест!' },
      { uuid: '4b4f8ced-78c1-41ed-80cc-901d540a0ba7', shop_uuid: 'shop', parent_uuid: 'parent', name: 'Тест' },
      { uuid: '75760608-1344-4eba-a909-6c1cef78fc13', shop_uuid: 'other', parent_uuid: null, name: 'Тест' },
    ];
    const query = jest.fn(async (sql: string) => (sql.startsWith('SELECT uuid') ? rows : []));
    await new CategoryCode1798400000000().up({ query } as never);
    const writes = query.mock.calls.filter(([sql]) => sql.startsWith('UPDATE')) as unknown as [
      string,
      [string, string],
    ][];
    expect(writes.map(([, args]) => args[0])).toEqual(['test', `test-${rows[1].uuid}`, 'test', 'test']);
    expect(writes.every(([sql]) => sql === 'UPDATE category SET code = $1 WHERE uuid = $2')).toBe(true);
    expect(query).toHaveBeenCalledWith('ALTER TABLE category ALTER COLUMN code SET DEFAULT gen_random_uuid()');
    expect(query).toHaveBeenCalledWith('ALTER TABLE category ALTER COLUMN code SET NOT NULL');
    expect(query.mock.calls.filter(([sql]) => sql.startsWith('CREATE UNIQUE INDEX'))).toHaveLength(2);
  });

  it('protects stored routing codes from a destructive reverse migration', async () => {
    const query = jest.fn(async () => [{ exists: true }]);
    await expect(new CategoryCode1798400000000().down({ query } as never)).rejects.toThrow(/сохранённые коды/);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
