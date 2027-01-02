import 'reflect-metadata';

import { beforeAll, afterAll, describe, expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { config } from 'dotenv';
import { DataSource } from 'typeorm';
import { OutboxWriter } from '@sellgar/outbox';

import { StoreDatabaseOptions } from '../src/database/store-database.options';
import { OrderReturnStock1796000000000 } from '../src/database/migrations/1796000000000-order-return-stock';
import { InventoryReservations1795824000000 } from '../src/database/migrations/1795824000000-inventory-reservations';
import { STORE_OUTBOX_OPTIONS } from '../src/integration/outbox/store-outbox.options';
import { CommandRequestRepository } from '../src/api/v1/store-product/repository/command-request.repository';
import { InventoryRepository } from '../src/api/v1/store-product/repository/inventory.repository';
import { StoreEventRepository } from '../src/api/v1/store-product/repository/store-event.repository';
import { CommandFactory } from '../src/api/v1/store-product/service/command/command.factory';
import { ReservationEventsRepository } from '../src/api/v1/reservation/repository/reservation-events.repository';
import { ReservationQueryRepository } from '../src/api/v1/reservation/repository/reservation-query.repository';
import { ReservationStockRepository } from '../src/api/v1/reservation/repository/reservation-stock.repository';
import { ReservationRepository } from '../src/api/v1/reservation/repository/reservation.repository';
import { ReserveCommand } from '../src/api/v1/reservation/service/command/reserve.command';
import { ReservationStateMachine } from '../src/api/v1/reservation/service/reservation-state-machine';
import { ReservationService } from '../src/api/v1/reservation/service/reservation.service';

config({ path: '.env', quiet: true });

describe('Order inventory reservations in PostgreSQL', () => {
  const schema = `store_reservation_test_${randomUUID().replace(/-/g, '')}`;
  let source: DataSource;
  let service: ReservationService;
  let events: ReservationEventsRepository;

  beforeAll(async () => {
    const control = await new DataSource({
      ...StoreDatabaseOptions.create(process.env),
      entities: [],
      migrations: [],
    }).initialize();
    await control.query(`CREATE SCHEMA "${schema}"`);
    await control.destroy();
    source = await new DataSource(
      StoreDatabaseOptions.create({ ...process.env, STORE_DATABASE_SCHEMA: schema }),
    ).initialize();
    await source.runMigrations();
    const runner = source.createQueryRunner();
    try {
      await new OrderReturnStock1796000000000().down(runner);
      await new InventoryReservations1795824000000().down(runner);
      await new InventoryReservations1795824000000().up(runner);
      await new OrderReturnStock1796000000000().up(runner);
    } finally {
      await runner.release();
    }
    await source.query("INSERT INTO currency(code,value) VALUES ('RUB','Рубль')");

    const commands = new CommandRequestRepository(source);
    const inventory = new InventoryRepository(
      commands,
      new StoreEventRepository(new OutboxWriter(STORE_OUTBOX_OPTIONS)),
    );
    const queries = new ReservationQueryRepository(source);
    events = new ReservationEventsRepository(new OutboxWriter(STORE_OUTBOX_OPTIONS));
    service = new ReservationService(
      new ReservationRepository(
        commands,
        queries,
        new ReservationStockRepository(),
        inventory,
        events,
        new ReservationStateMachine(),
      ),
      queries,
      new CommandFactory(),
    );
  });

  afterAll(async () => {
    if (source?.isInitialized) {
      await source.query(`DROP SCHEMA "${schema}" CASCADE`);
      await source.destroy();
    }
  });

  async function fixture(quantities = [5]): Promise<ReserveCommand> {
    const shopUuid = randomUUID(),
      productUuid = randomUUID(),
      variantUuid = randomUUID();
    const storeProductUuid = randomUUID(),
      offerUuid = randomUUID();
    await source.query("INSERT INTO shop_snapshot(shop_uuid,source_version,name) VALUES ($1,1,'Shop')", [shopUuid]);
    await source.query(
      "INSERT INTO product_snapshot(product_uuid,source_version,name,status) VALUES ($1,1,'Product','active')",
      [productUuid],
    );
    await source.query(
      "INSERT INTO variant_snapshot(variant_uuid,product_uuid,source_version,name,status) VALUES ($1,$2,1,'Variant','active')",
      [variantUuid, productUuid],
    );
    await source.query('INSERT INTO store_product(uuid,shop_uuid,product_uuid) VALUES ($1,$2,$3)', [
      storeProductUuid,
      shopUuid,
      productUuid,
    ]);
    await source.query(
      'INSERT INTO store_offer(uuid,store_product_uuid,product_uuid,variant_uuid) VALUES ($1,$2,$3,$4)',
      [offerUuid, storeProductUuid, productUuid, variantUuid],
    );

    const items = [];
    for (let index = 0; index < quantities.length; index++) {
      const recordUuid = randomUUID();
      await source.query('INSERT INTO accounting_record(uuid,offer_uuid,article,"order") VALUES ($1,$2,$3,$4)', [
        recordUuid,
        offerUuid,
        recordUuid,
        index,
      ]);
      await source.query('INSERT INTO record_inventory(record_uuid,quantity) VALUES ($1,$2)', [
        recordUuid,
        quantities[index],
      ]);
      await source.query("INSERT INTO price_history(record_uuid,value,currency_code) VALUES ($1,'125.50','RUB')", [
        recordUuid,
      ]);
      items.push({ recordUuid, quantity: 1 });
    }

    return { commandId: randomUUID(), reservationUuid: randomUUID(), orderUuid: randomUUID(), shopUuid, items };
  }

  async function stock(recordUuid: string) {
    const [row] = await source.query('SELECT quantity,reserved,version FROM record_inventory WHERE record_uuid=$1', [
      recordUuid,
    ]);
    return row;
  }

  it('reserves stock without changing price or physical quantity, with atomic movements and outbox', async () => {
    const command = await fixture();
    command.items[0].quantity = 3;
    const result = await service.reserve(command);
    expect(result).toMatchObject({
      uuid: command.reservationUuid,
      orderUuid: command.orderUuid,
      status: 'active',
      version: 1,
    });
    expect(result.items).toEqual([
      { ...command.items[0], acceptedQuantity: 0, releasedQuantity: 0, restockedQuantity: 0 },
    ]);
    expect(result).not.toHaveProperty('price');
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 5, reserved: 3, version: 2 });
    const [movement] = await source.query(
      'SELECT type,source_type,source_uuid,quantity_delta,reserved_delta FROM inventory_movement WHERE source_uuid=$1',
      [command.orderUuid],
    );
    expect(movement).toMatchObject({
      type: 'reserve',
      source_type: 'order',
      source_uuid: command.orderUuid,
      quantity_delta: 0,
      reserved_delta: 3,
    });
    const [event] = await source.query(
      `SELECT schema_version,payload FROM outbox_event WHERE event_type LIKE 'store.reservation.%' AND payload->>'uuid'=$1::text`,
      [command.reservationUuid],
    );
    expect(event.schema_version).toBe(1);
    expect(event.payload.status).toBe('active');
    expect((await service.get(command)).items).toEqual(result.items);
  });

  it('executes concurrent duplicates and reordered items only once', async () => {
    const command = await fixture([5, 5]);
    const results = await Promise.all([
      service.reserve(command),
      service.reserve({ ...command, items: [...command.items].reverse() }),
    ]);
    expect(results[0]).toEqual(results[1]);
    await service.reserve({ ...command, commandId: randomUUID() });
    for (const item of command.items) expect(await stock(item.recordUuid)).toMatchObject({ reserved: 1, version: 2 });
    const [{ count }] = await source.query(
      `SELECT count(*)::int AS count FROM outbox_event WHERE event_type LIKE 'store.reservation.%' AND payload->>'uuid'=$1::text`,
      [command.reservationUuid],
    );
    expect(count).toBe(1);
  });

  it('rejects another request under the same command or reservation and another reservation for the Order', async () => {
    const command = await fixture();
    await service.reserve(command);
    const changed = { ...command, items: [{ ...command.items[0], quantity: 2 }] };
    await expect(service.reserve(changed)).rejects.toThrow('another request');
    await expect(service.reserve({ ...changed, commandId: randomUUID() })).rejects.toThrow('different contents');
    await expect(
      service.reserve({ ...command, commandId: randomUUID(), reservationUuid: randomUUID() }),
    ).rejects.toThrow('another reservation');
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ reserved: 1, version: 2 });
  });

  it('gives the last unit to one competing Order only', async () => {
    const command = await fixture([1]);
    const competitor = { ...command, commandId: randomUUID(), orderUuid: randomUUID(), reservationUuid: randomUUID() };
    const results = await Promise.allSettled([service.reserve(command), service.reserve(competitor)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 1, reserved: 1, version: 2 });
  });

  it('does not reserve part of a basket when any requested quantity is unavailable', async () => {
    const command = await fixture([5, 0]);
    await expect(service.reserve(command)).rejects.toThrow('Insufficient');
    for (const item of command.items) expect(await stock(item.recordUuid)).toMatchObject({ reserved: 0, version: 1 });
    const [row] = await source.query('SELECT count(*)::int AS count FROM inventory_reservation WHERE uuid=$1', [
      command.reservationUuid,
    ]);
    expect(row.count).toBe(0);
  });

  it('rolls back inventory, history, command receipt and outbox when completion fails', async () => {
    const command = await fixture();
    const spy = jest.spyOn(events, 'changed').mockRejectedValueOnce(new Error('outbox unavailable'));
    try {
      await expect(service.reserve(command)).rejects.toThrow('outbox unavailable');
    } finally {
      spy.mockRestore();
    }
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ reserved: 0, version: 1 });
    for (const [table, column, uuid] of [
      ['inventory_reservation', 'uuid', command.reservationUuid],
      ['inventory_movement', 'source_uuid', command.orderUuid],
      ['command_request', 'command_id', command.commandId],
    ]) {
      const [{ count }] = await source.query(`SELECT count(*)::int AS count FROM ${table} WHERE ${column}=$1`, [uuid]);
      expect(count).toBe(0);
    }
  });

  it('releases only its own reservation exactly once', async () => {
    const command = await fixture();
    const other = { ...command, commandId: randomUUID(), reservationUuid: randomUUID(), orderUuid: randomUUID() };
    await service.reserve(command);
    await service.reserve(other);
    const release = { ...command, commandId: randomUUID() };
    const first = await service.release(release);
    expect(first.status).toBe('released');
    expect(await service.release(release)).toEqual(first);
    await service.release({ ...release, commandId: randomUUID() });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 5, reserved: 1, version: 4 });
    expect((await service.get(other)).status).toBe('active');
  });

  it('keeps a cancellation tombstone and rejects a late reserve with a different reservation id for the same Order', async () => {
    const command = await fixture();
    const result = await service.release({ ...command, commandId: randomUUID() });
    expect(result).toMatchObject({ status: 'released', items: [] });
    expect((await service.reserve(command)).status).toBe('released');
    await expect(
      service.reserve({ ...command, commandId: randomUUID(), reservationUuid: randomUUID() }),
    ).rejects.toThrow('another reservation');
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ reserved: 0, version: 1 });
  });

  it('settles accepted and refused quantities without double sale or release', async () => {
    const command = await fixture();
    command.items[0].quantity = 4;
    await service.reserve(command);
    const settle = {
      ...command,
      commandId: randomUUID(),
      items: [{ recordUuid: command.items[0].recordUuid, acceptedQuantity: 3, releasedQuantity: 1 }],
    };
    const result = await service.settle(settle);
    expect(result).toMatchObject({ status: 'settled', version: 2, items: [settle.items[0]] });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 2, reserved: 0, version: 4 });
    expect(await service.settle(settle)).toEqual(result);
    await service.settle({ ...settle, commandId: randomUUID() });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 2, reserved: 0, version: 4 });
    await expect(
      service.settle({
        ...settle,
        commandId: randomUUID(),
        items: [{ ...settle.items[0], acceptedQuantity: 2, releasedQuantity: 2 }],
      }),
    ).rejects.toThrow('another settlement');
    await expect(service.release({ ...command, commandId: randomUUID() })).rejects.toThrow('transition');
    expect((await service.reserve({ ...command, commandId: randomUUID() })).status).toBe('settled');
  });

  it('rejects incomplete, excessive or foreign settlement without changing inventory', async () => {
    const command = await fixture([5, 5]);
    await service.reserve(command);
    const lines = command.items.map((item) => ({
      recordUuid: item.recordUuid,
      acceptedQuantity: 1,
      releasedQuantity: 0,
    }));
    for (const items of [
      lines.slice(0, 1),
      [{ ...lines[0], acceptedQuantity: 2 }, lines[1]],
      [{ ...lines[0], recordUuid: randomUUID() }, lines[1]],
    ]) {
      await expect(service.settle({ ...command, commandId: randomUUID(), items })).rejects.toThrow();
    }
    for (const item of command.items)
      expect(await stock(item.recordUuid)).toMatchObject({ quantity: 5, reserved: 1, version: 2 });
  });

  it('serializes competing final settlement and release', async () => {
    const command = await fixture();
    await service.reserve(command);
    const results = await Promise.allSettled([
      service.settle({
        ...command,
        commandId: randomUUID(),
        items: [{ recordUuid: command.items[0].recordUuid, acceptedQuantity: 1, releasedQuantity: 0 }],
      }),
      service.release({ ...command, commandId: randomUUID() }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const current = await service.get(command);
    expect(await stock(command.items[0].recordUuid)).toMatchObject({
      quantity: current.status === 'settled' ? 4 : 5,
      reserved: 0,
      version: 3,
    });
  });

  it('rejects foreign shop and unavailable sales before reserving', async () => {
    const command = await fixture();
    await expect(service.reserve({ ...command, shopUuid: randomUUID() })).rejects.toThrow('this shop');
    await source.query(
      'UPDATE store_offer SET showing=false WHERE uuid=(SELECT offer_uuid FROM accounting_record WHERE uuid=$1)',
      [command.items[0].recordUuid],
    );
    await expect(service.reserve(command)).rejects.toThrow('unavailable');
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ reserved: 0, version: 1 });
  });

  it('does not expose or mutate another order/shop reservation', async () => {
    const command = await fixture();
    await service.reserve(command);
    await expect(service.get({ ...command, orderUuid: randomUUID() })).rejects.toThrow('not found');
    await expect(service.release({ ...command, commandId: randomUUID(), shopUuid: randomUUID() })).rejects.toThrow(
      'not found',
    );
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ reserved: 1, version: 2 });
  });
  it('releases selected units early without consuming the remaining stock, then settles only held units', async () => {
    const command = await fixture();
    command.items[0].quantity = 4;
    await service.reserve(command);
    const release = {
      ...command,
      commandId: randomUUID(),
      items: [{ recordUuid: command.items[0].recordUuid, quantity: 1 }],
    };
    await service.releaseItems(release);
    expect(await service.releaseItems(release)).toMatchObject({ status: 'active' });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 5, reserved: 3 });
    const rollbackRunner = source.createQueryRunner();
    try {
      await expect(new OrderReturnStock1796000000000().down(rollbackRunner)).rejects.toThrow('active partial release');
    } finally {
      await rollbackRunner.release();
    }
    await service.settle({
      ...command,
      commandId: randomUUID(),
      items: [{ recordUuid: command.items[0].recordUuid, acceptedQuantity: 2, releasedQuantity: 2 }],
    });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 3, reserved: 0 });
    await expect(service.releaseItems({ ...release, commandId: randomUUID() })).rejects.toThrow('available');
  });

  it('receives physical returned stock separately, exactly once, and never above delivered quantity', async () => {
    const command = await fixture();
    command.items[0].quantity = 2;
    await service.reserve(command);
    const receipt = {
      ...command,
      commandId: randomUUID(),
      items: [{ recordUuid: command.items[0].recordUuid, quantity: 1 }],
    };
    await expect(service.restock(receipt)).rejects.toThrow('available');
    await service.settle({
      ...command,
      commandId: randomUUID(),
      items: [{ recordUuid: command.items[0].recordUuid, acceptedQuantity: 2, releasedQuantity: 0 }],
    });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 3, reserved: 0 });
    await service.restock(receipt);
    await service.restock(receipt);
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 4, reserved: 0 });
    const rollbackRunner = source.createQueryRunner();
    try {
      await expect(new OrderReturnStock1796000000000().down(rollbackRunner)).rejects.toThrow('physical return');
    } finally {
      await rollbackRunner.release();
    }
    await expect(
      service.restock({ ...receipt, commandId: randomUUID(), items: [{ ...receipt.items[0], quantity: 2 }] }),
    ).rejects.toThrow('exceeds');
    await service.restock({ ...receipt, commandId: randomUUID() });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 5, reserved: 0 });
  });

  it('does not release already released units twice on full cancellation', async () => {
    const command = await fixture();
    command.items[0].quantity = 3;
    await service.reserve(command);
    await service.releaseItems({
      ...command,
      commandId: randomUUID(),
      items: [{ recordUuid: command.items[0].recordUuid, quantity: 2 }],
    });
    await service.release({ ...command, commandId: randomUUID() });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 5, reserved: 0 });
  });

  it('adds only the reservation difference, preserves physical stock until settlement, and receives returns', async () => {
    const command = await fixture();
    command.items[0].quantity = 2;
    await service.reserve(command);
    const adjustment = {
      ...command,
      commandId: randomUUID(),
      items: [{ ...command.items[0], quantity: 3 }],
    };
    const result = await service.adjust(adjustment);
    expect(result).toMatchObject({ status: 'active', version: 2, items: [{ quantity: 3, releasedQuantity: 0 }] });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 5, reserved: 3, version: 3 });
    expect(await service.adjust(adjustment)).toEqual(result);
    await expect(service.adjust({ ...adjustment, items: [{ ...adjustment.items[0], quantity: 4 }] })).rejects.toThrow(
      'another request',
    );
    await service.settle({
      ...command,
      commandId: randomUUID(),
      items: [{ recordUuid: command.items[0].recordUuid, acceptedQuantity: 3, releasedQuantity: 0 }],
    });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 2, reserved: 0 });
    await service.restock({
      ...command,
      commandId: randomUUID(),
      items: [{ ...command.items[0], quantity: 1 }],
    });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 3, reserved: 0 });
  });

  it('preserves cumulative reservations across decrease and increase before final settlement', async () => {
    const command = await fixture();
    command.items[0].quantity = 4;
    await service.reserve(command);
    await service.adjust({ ...command, commandId: randomUUID(), items: [{ ...command.items[0], quantity: 2 }] });
    const result = await service.adjust({
      ...command,
      commandId: randomUUID(),
      items: [{ ...command.items[0], quantity: 3 }],
    });
    expect(result.items[0]).toMatchObject({ quantity: 5, releasedQuantity: 2 });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 5, reserved: 3 });
    await service.settle({
      ...command,
      commandId: randomUUID(),
      items: [{ recordUuid: command.items[0].recordUuid, acceptedQuantity: 3, releasedQuantity: 2 }],
    });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 2, reserved: 0 });
  });

  it('does not check already held units or change versions, movements or events for the same target', async () => {
    const command = await fixture([2]);
    command.items[0].quantity = 2;
    const before = await service.reserve(command);
    const result = await service.adjust({ ...command, commandId: randomUUID() });
    expect(result).toEqual(before);
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 2, reserved: 2, version: 2 });
    const [movements] = await source.query(
      'SELECT count(*)::int AS count FROM inventory_movement WHERE source_uuid=$1',
      [command.orderUuid],
    );
    const [outbox] = await source.query(
      `SELECT count(*)::int AS count FROM outbox_event WHERE event_type LIKE 'store.reservation.%' AND payload->>'uuid'=$1::text`,
      [command.reservationUuid],
    );
    expect(movements.count).toBe(1);
    expect(outbox.count).toBe(1);
    await service.adjust({ ...command, commandId: randomUUID(), items: [{ ...command.items[0], quantity: 1 }] });
    await service.adjust({ ...command, commandId: randomUUID() });
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 2, reserved: 2 });
  });

  it('rolls back the entire mixed target when any addition is unavailable', async () => {
    const command = await fixture([5, 1]);
    const before = await service.reserve(command);
    const stocks = await Promise.all(command.items.map((item) => stock(item.recordUuid)));
    await expect(
      service.adjust({
        ...command,
        commandId: randomUUID(),
        items: [
          { ...command.items[0], quantity: 0 },
          { ...command.items[1], quantity: 2 },
        ],
      }),
    ).rejects.toThrow('Insufficient');
    expect(await service.get(command)).toEqual(before);
    expect(await Promise.all(command.items.map((item) => stock(item.recordUuid)))).toEqual(stocks);
    const [movements] = await source.query(
      'SELECT count(*)::int AS count FROM inventory_movement WHERE source_uuid=$1',
      [command.orderUuid],
    );
    expect(movements.count).toBe(2);
  });

  it('serializes mixed additions and reductions from different orders under one inventory lock order', async () => {
    const first = await fixture([3, 3]);
    const second = { ...first, commandId: randomUUID(), reservationUuid: randomUUID(), orderUuid: randomUUID() };
    await service.reserve(first);
    await service.reserve(second);
    const results = await Promise.all([
      service.adjust({
        ...first,
        commandId: randomUUID(),
        items: [
          { ...first.items[0], quantity: 2 },
          { ...first.items[1], quantity: 0 },
        ],
      }),
      service.adjust({
        ...second,
        commandId: randomUUID(),
        items: [
          { ...second.items[0], quantity: 0 },
          { ...second.items[1], quantity: 2 },
        ],
      }),
    ]);
    expect(results.map((result) => result.status)).toEqual(['active', 'active']);
    for (const item of first.items) expect(await stock(item.recordUuid)).toMatchObject({ quantity: 3, reserved: 2 });
  });

  it('rolls back adjustment inventory and cumulative quantities when its outbox write fails', async () => {
    const command = await fixture();
    const before = await service.reserve(command);
    const originalStock = await stock(command.items[0].recordUuid);
    const fail = jest.spyOn(events, 'changed').mockRejectedValueOnce(new Error('adjustment outbox unavailable'));
    try {
      await expect(
        service.adjust({ ...command, commandId: randomUUID(), items: [{ ...command.items[0], quantity: 2 }] }),
      ).rejects.toThrow('adjustment outbox unavailable');
    } finally {
      fail.mockRestore();
    }
    expect(await service.get(command)).toEqual(before);
    expect(await stock(command.items[0].recordUuid)).toEqual(originalStock);
  });

  it('adjusts all zero targets into a terminal release without releasing earlier reductions twice', async () => {
    const command = await fixture([5, 5]);
    command.items[0].quantity = 3;
    await service.reserve(command);
    await service.releaseItems({ ...command, commandId: randomUUID(), items: [{ ...command.items[0], quantity: 1 }] });
    const adjustment = {
      ...command,
      commandId: randomUUID(),
      items: command.items.map((item) => ({ ...item, quantity: 0 })),
    };
    const result = await service.adjust(adjustment);
    expect(result.status).toBe('released');
    for (const item of result.items) expect(item.quantity).toBe(item.releasedQuantity);
    for (const item of command.items) expect(await stock(item.recordUuid)).toMatchObject({ quantity: 5, reserved: 0 });
    expect(await service.adjust(adjustment)).toEqual(result);
    await expect(service.adjust({ ...adjustment, commandId: randomUUID() })).rejects.toThrow('transition');
  });

  it('allows reducing archived held stock but checks eligibility of added units', async () => {
    const command = await fixture();
    command.items[0].quantity = 2;
    await service.reserve(command);
    await source.query(`UPDATE store_product SET status='archived' WHERE shop_uuid=$1`, [command.shopUuid]);
    await service.adjust({ ...command, commandId: randomUUID(), items: [{ ...command.items[0], quantity: 1 }] });
    await expect(service.adjust({ ...command, commandId: randomUUID() })).rejects.toThrow('unavailable');
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 5, reserved: 1 });
  });

  it('rejects missing and new adjustment lines and adjustments after settlement', async () => {
    const command = await fixture([5, 5]);
    const before = await service.reserve(command);
    await expect(service.adjust({ ...command, commandId: randomUUID(), items: [command.items[0]] })).rejects.toThrow(
      'every existing',
    );
    await expect(
      service.adjust({
        ...command,
        commandId: randomUUID(),
        items: [command.items[0], { recordUuid: randomUUID(), quantity: 0 }],
      }),
    ).rejects.toThrow('every existing');
    expect(await service.get(command)).toEqual(before);
    await service.settle({
      ...command,
      commandId: randomUUID(),
      items: command.items.map((item) => ({
        recordUuid: item.recordUuid,
        acceptedQuantity: item.quantity,
        releasedQuantity: 0,
      })),
    });
    await expect(service.adjust({ ...command, commandId: randomUUID() })).rejects.toThrow('transition');
  });

  it('rejects cumulative reservation overflow without changing held stock', async () => {
    const command = await fixture([2147483647]);
    command.items[0].quantity = 2147483647;
    await service.reserve(command);
    await service.adjust({ ...command, commandId: randomUUID(), items: [{ ...command.items[0], quantity: 1 }] });
    const before = await service.get(command);
    await expect(
      service.adjust({ ...command, commandId: randomUUID(), items: [{ ...command.items[0], quantity: 2 }] }),
    ).rejects.toThrow('supported range');
    expect(await service.get(command)).toEqual(before);
    expect(await stock(command.items[0].recordUuid)).toMatchObject({ quantity: 2147483647, reserved: 1 });
  });
});
