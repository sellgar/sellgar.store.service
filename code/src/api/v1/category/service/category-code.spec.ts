import 'reflect-metadata';
import { describe, expect, it, jest } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { createCategoryCode } from './category-code';
import { CreateCategoryCommand } from './command/create-category.command';

describe('Category code', () => {
  it.each([
    ['Электроника', 'elektronika'],
    ['Телефоны', 'telefony'],
    ['Смартфоны Xiaomi', 'smartfony-xiaomi'],
    ['  USB / Type-C !!! ', 'usb-type-c'],
    ['Ёжик и чай', 'yozhik-i-chay'],
    ['Café', 'cafe'],
    ['🔥', 'category'],
  ])('generates a stable URL segment for %s', (name, expected) => {
    expect(createCategoryCode(name)).toBe(expected);
  });

  it('limits generated codes without leaving a trailing dash', () => {
    const code = createCategoryCode('a'.repeat(255) + ' - ' + 'b'.repeat(20));
    expect(code.length).toBeLessThanOrEqual(256);
    expect(code).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  const input = {
    commandId: 'a36f05e5-c8c8-4d92-b5dd-2f9e537e4263',
    shopUuid: '4b4f8ced-78c1-41ed-80cc-901d540a0ba7',
    parentUuid: null,
    name: 'Название',
    description: null,
  };
  it.each([undefined, 'telefony', ' smartfony-xiaomi '])('accepts an optional explicit code %s', async (code) => {
    const command = plainToInstance(CreateCategoryCommand, { ...input, code }, { excludeExtraneousValues: true });
    expect(await validate(command)).toEqual([]);
    expect(command.code).toBe(code?.trim());
  });
  it.each([null, '', 'UPPER', 'телефоны', 'a/b', '.', '..', 'a b', '-a', 'a-', 'a--b', 'a'.repeat(257)])(
    'rejects an invalid explicit code %s',
    async (code) => {
      const command = plainToInstance(CreateCategoryCommand, { ...input, code }, { excludeExtraneousValues: true });
      expect((await validate(command)).some((error) => error.property === 'code')).toBe(true);
    },
  );
});
