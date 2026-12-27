import { describe, expect, it, jest } from '@jest/globals';
import { CategoryService } from './category.service';
import { CommandFactory } from '../../store-product/service/command/command.factory';

describe('Category command result compatibility', () => {
  const input = {
    commandId: 'a36f05e5-c8c8-4d92-b5dd-2f9e537e4263',
    shopUuid: '4b4f8ced-78c1-41ed-80cc-901d540a0ba7',
    parentUuid: null,
    name: 'Название',
    description: null,
  };

  it('adds code to an old cached result without changing its historical fields or version', async () => {
    const old = { uuid: input.shopUuid, name: 'Прежнее имя', version: 1 };
    const reader = {
      getByUuid: jest.fn(async () => ({ uuid: old.uuid, name: 'Новое имя', version: 9, code: 'pervaya' })),
    };
    const writer = { create: jest.fn(async () => ({ ...old })) };
    const service = new CategoryService(reader as never, writer as never, new CommandFactory());
    expect(await service.create(input)).toEqual({ ...old, code: 'pervaya' });
    expect(old).not.toHaveProperty('code');
  });

  it('does not re-read or replace an already versioned command result', async () => {
    const result = { uuid: input.shopUuid, name: 'Имя', version: 1, code: 'imya' };
    const reader = { getByUuid: jest.fn() };
    const writer = { create: jest.fn(async () => result) };
    const service = new CategoryService(reader as never, writer as never, new CommandFactory());
    expect(await service.create(input)).toBe(result);
    expect(reader.getByUuid).not.toHaveBeenCalled();
  });
});
