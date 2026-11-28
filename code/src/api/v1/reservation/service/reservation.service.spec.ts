import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { CommandFactory } from '../../store-product/service/command/command.factory';
import { ReserveCommand } from './command/reserve.command';
import { ReservationService } from './reservation.service';

describe('Reservation command boundary', () => {
  const reserve = jest.fn(async (command: ReserveCommand) => command);
  const service = new ReservationService({ reserve } as never, {} as never, new CommandFactory());
  const input = (): ReserveCommand => ({
    commandId: randomUUID(),
    reservationUuid: randomUUID(),
    orderUuid: randomUUID(),
    shopUuid: randomUUID(),
    items: [{ recordUuid: randomUUID(), quantity: 1 }],
  });

  beforeEach(() => reserve.mockClear());

  it.each([0, -1, 1.5, 2147483648, '1', null])('rejects invalid quantity %s before storage', async (quantity) => {
    const command = input();
    command.items[0].quantity = quantity as number;
    await expect(service.reserve(command)).rejects.toThrow();
    expect(reserve).not.toHaveBeenCalled();
  });

  it('rejects empty or duplicate records, including case variations of the same UUID', async () => {
    const command = input();
    await expect(service.reserve({ ...command, items: [] })).rejects.toThrow();
    await expect(service.reserve({ ...command, items: [command.items[0], command.items[0]] })).rejects.toThrow();
    await expect(
      service.reserve({
        ...command,
        items: [
          command.items[0],
          {
            ...command.items[0],
            recordUuid: command.items[0].recordUuid.toUpperCase(),
          },
        ],
      }),
    ).rejects.toThrow();
    expect(reserve).not.toHaveBeenCalled();
  });

  it('normalizes UUID identity and never passes client pricing into reservation', async () => {
    const command = input();
    const payload = {
      ...command,
      orderUuid: command.orderUuid.toUpperCase(),
      items: [{ ...command.items[0], price: '0.01' }],
      price: '0.01',
    };
    const result = await service.reserve(payload);
    expect(result.orderUuid).toBe(command.orderUuid);
    expect(result).not.toHaveProperty('price');
    expect(result.items[0]).not.toHaveProperty('price');
  });
});
