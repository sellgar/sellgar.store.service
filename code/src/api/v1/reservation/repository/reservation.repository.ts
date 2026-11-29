import { ConflictException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { EntityManager } from 'typeorm';

import { InventoryMovementType } from '../../store-product/enum/inventory-movement-type.enum';
import { CommandRequestRepository } from '../../store-product/repository/command-request.repository';
import { InventoryRepository } from '../../store-product/repository/inventory.repository';
import { ReservationEntity } from '../entity/reservation.entity';
import { ReservationEvent } from '../enum/reservation-event.enum';
import { ReservationStatus } from '../enum/reservation-status.enum';
import { ReserveCommand } from '../service/command/reserve.command';
import { ReservationMutationCommand } from '../service/command/reservation-mutation.command';
import { SettleReservationCommand } from '../service/command/settle-reservation.command';
import { ReservationItemsCommand } from '../service/command/reservation-items.command';
import { AdjustReservationCommand } from '../service/command/adjust-reservation.command';
import { ReservationStateMachine } from '../service/reservation-state-machine';
import { ReservationEventsRepository } from './reservation-events.repository';
import { ReservationQueryRepository } from './reservation-query.repository';
import { ReservationStockRepository } from './reservation-stock.repository';

@Injectable()
export class ReservationRepository {
  constructor(
    private readonly commands: CommandRequestRepository,
    private readonly queries: ReservationQueryRepository,
    private readonly stock: ReservationStockRepository,
    private readonly inventory: InventoryRepository,
    private readonly events: ReservationEventsRepository,
    private readonly machine: ReservationStateMachine,
  ) {}

  reserve(command: ReserveCommand): Promise<ReservationEntity> {
    const items = command.items
      .map((item) => ({ recordUuid: item.recordUuid, quantity: item.quantity }))
      .sort((left, right) => left.recordUuid.localeCompare(right.recordUuid));
    const hash = createHash('sha256').update(JSON.stringify(items)).digest('hex');
    const request = { ...command, items };

    return this.commands.execute(request, 'store.reservation.reserve', ReservationEntity, async (manager) => {
      await this.lock(manager, command);
      const [existing] = await manager.query('SELECT request_hash FROM inventory_reservation WHERE uuid=$1', [
        command.reservationUuid,
      ]);
      if (existing) {
        const current = await this.queries.get(command, manager);
        if (existing.request_hash !== null && existing.request_hash !== hash)
          throw new ConflictException('Reservation has different contents');

        return current;
      }
      const [sameOrder] = await manager.query('SELECT 1 FROM inventory_reservation WHERE order_uuid=$1', [
        command.orderUuid,
      ]);
      if (sameOrder) throw new ConflictException('Order already has another reservation');

      await this.stock.lockAvailable(manager, command.shopUuid, items);
      const status = this.machine.transition(null, ReservationEvent.RESERVE);
      await manager.query(
        `INSERT INTO inventory_reservation(uuid,order_uuid,shop_uuid,status,request_hash)
        VALUES ($1,$2,$3,$4,$5)`,
        [command.reservationUuid, command.orderUuid, command.shopUuid, status, hash],
      );
      for (const item of items) {
        await manager.query(
          `INSERT INTO inventory_reservation_item(reservation_uuid,record_uuid,quantity)
          VALUES ($1,$2,$3)`,
          [command.reservationUuid, item.recordUuid, item.quantity],
        );
        await this.inventory.applyReservationMovement(
          manager,
          item.recordUuid,
          item.quantity,
          InventoryMovementType.RESERVE,
          command.orderUuid,
        );
      }

      return this.complete(manager, command);
    });
  }

  adjust(command: AdjustReservationCommand): Promise<ReservationEntity> {
    const items = [...command.items].sort((left, right) => left.recordUuid.localeCompare(right.recordUuid));
    const request = { ...command, items };

    return this.commands.execute(request, 'store.reservation.adjust', ReservationEntity, async (manager) => {
      await this.lock(manager, command);
      const current = await this.queries.get(command, manager);
      this.machine.transition(current.status, ReservationEvent.ADJUST);
      if (
        items.length !== current.items.length ||
        items.some((item, index) => item.recordUuid !== current.items[index].recordUuid)
      )
        throw new ConflictException('Adjustment must cover every existing reservation line');

      const changes = items
        .map((item, index) => {
          const original = current.items[index];
          const delta = item.quantity - (original.quantity - original.releasedQuantity);
          if (original.quantity + Math.max(delta, 0) > 2147483647)
            throw new ConflictException('Cumulative reservation quantity exceeds the supported range');
          return { recordUuid: item.recordUuid, delta };
        })
        .filter((item) => item.delta !== 0);
      const status = items.every((item) => item.quantity === 0)
        ? this.machine.transition(current.status, ReservationEvent.RELEASE)
        : current.status;
      if (changes.length === 0 && status === current.status) return current;

      const additions = changes
        .filter((item) => item.delta > 0)
        .map((item) => ({ recordUuid: item.recordUuid, quantity: item.delta }));
      await this.stock.lockAvailable(
        manager,
        command.shopUuid,
        additions,
        changes.map((item) => item.recordUuid),
      );
      for (const item of changes) {
        await this.inventory.applyReservationMovement(
          manager,
          item.recordUuid,
          Math.abs(item.delta),
          item.delta > 0 ? InventoryMovementType.RESERVE : InventoryMovementType.RELEASE,
          command.orderUuid,
        );
        await manager.query(
          `UPDATE inventory_reservation_item SET quantity=quantity+$3,released_quantity=released_quantity+$4
          WHERE reservation_uuid=$1 AND record_uuid=$2`,
          [command.reservationUuid, item.recordUuid, Math.max(item.delta, 0), Math.max(-item.delta, 0)],
        );
      }
      await this.updateStatus(manager, command.reservationUuid, status);
      return this.complete(manager, command);
    });
  }

  settle(command: SettleReservationCommand): Promise<ReservationEntity> {
    const items = [...command.items].sort((left, right) => left.recordUuid.localeCompare(right.recordUuid));
    const request = { ...command, items };

    return this.commands.execute(request, 'store.reservation.settle', ReservationEntity, async (manager) => {
      await this.lock(manager, command);
      const current = await this.queries.get(command, manager);
      const status = this.machine.transition(current.status, ReservationEvent.SETTLE);
      if (items.length !== current.items.length)
        throw new ConflictException('Settlement must cover the entire reservation');

      for (let index = 0; index < items.length; index++) {
        const item = items[index];
        const original = current.items[index];
        if (
          item.recordUuid !== original.recordUuid ||
          item.acceptedQuantity + item.releasedQuantity !== original.quantity ||
          item.releasedQuantity < original.releasedQuantity
        )
          throw new ConflictException('Settlement quantities differ from the reservation');
        if (
          current.status === ReservationStatus.SETTLED &&
          (item.acceptedQuantity !== original.acceptedQuantity || item.releasedQuantity !== original.releasedQuantity)
        )
          throw new ConflictException('Reservation has another settlement');
      }
      if (current.status === status) return current;

      await this.stock.lockHeld(
        manager,
        items.map((item) => item.recordUuid),
      );
      for (let index = 0; index < items.length; index++) {
        const item = items[index];
        const newlyReleased = item.releasedQuantity - current.items[index].releasedQuantity;
        if (item.acceptedQuantity > 0)
          await this.inventory.applyReservationMovement(
            manager,
            item.recordUuid,
            item.acceptedQuantity,
            InventoryMovementType.SALE,
            command.orderUuid,
          );
        if (newlyReleased > 0)
          await this.inventory.applyReservationMovement(
            manager,
            item.recordUuid,
            newlyReleased,
            InventoryMovementType.RELEASE,
            command.orderUuid,
          );
        await manager.query(
          `UPDATE inventory_reservation_item SET accepted_quantity=$3,released_quantity=$4
          WHERE reservation_uuid=$1 AND record_uuid=$2`,
          [command.reservationUuid, item.recordUuid, item.acceptedQuantity, item.releasedQuantity],
        );
      }
      await this.updateStatus(manager, command.reservationUuid, status);

      return this.complete(manager, command);
    });
  }

  release(command: ReservationMutationCommand): Promise<ReservationEntity> {
    return this.commands.execute(command, 'store.reservation.release', ReservationEntity, async (manager) => {
      await this.lock(manager, command);
      const [existing] = await manager.query('SELECT status FROM inventory_reservation WHERE uuid=$1', [
        command.reservationUuid,
      ]);
      const status = this.machine.transition(existing?.status ?? null, ReservationEvent.RELEASE);
      if (!existing) {
        const [sameOrder] = await manager.query('SELECT 1 FROM inventory_reservation WHERE order_uuid=$1', [
          command.orderUuid,
        ]);
        if (sameOrder) throw new ConflictException('Order already has another reservation');

        await manager.query(
          `INSERT INTO inventory_reservation(uuid,order_uuid,shop_uuid,status)
          VALUES ($1,$2,$3,$4)`,
          [command.reservationUuid, command.orderUuid, command.shopUuid, status],
        );

        return this.complete(manager, command);
      }

      const current = await this.queries.get(command, manager);
      if (current.status === status) return current;

      await this.stock.lockHeld(
        manager,
        current.items.map((item) => item.recordUuid),
      );
      for (const item of current.items) {
        if (item.quantity === item.releasedQuantity) continue;
        await this.inventory.applyReservationMovement(
          manager,
          item.recordUuid,
          item.quantity - item.releasedQuantity,
          InventoryMovementType.RELEASE,
          command.orderUuid,
        );
      }
      await manager.query(
        'UPDATE inventory_reservation_item SET released_quantity=quantity WHERE reservation_uuid=$1',
        [command.reservationUuid],
      );
      await this.updateStatus(manager, command.reservationUuid, status);

      return this.complete(manager, command);
    });
  }

  releaseItems(command: ReservationItemsCommand): Promise<ReservationEntity> {
    return this.mutateItems(command, 'releaseItems');
  }

  restock(command: ReservationItemsCommand): Promise<ReservationEntity> {
    return this.mutateItems(command, 'restock');
  }

  private mutateItems(command: ReservationItemsCommand, kind: 'releaseItems' | 'restock'): Promise<ReservationEntity> {
    const items = [...command.items].sort((a, b) => a.recordUuid.localeCompare(b.recordUuid));
    const request = { ...command, items };
    return this.commands.execute(request, `store.reservation.${kind}`, ReservationEntity, async (manager) => {
      await this.lock(manager, command);
      const current = await this.queries.get(command, manager);
      if (current.status !== (kind === 'restock' ? ReservationStatus.SETTLED : ReservationStatus.ACTIVE))
        throw new ConflictException('Reservation is not available for this operation');
      await this.stock.lockHeld(
        manager,
        items.map((item) => item.recordUuid),
      );
      for (const item of items) {
        const original = current.items.find((entry) => entry.recordUuid === item.recordUuid);
        const available =
          original &&
          (kind === 'restock'
            ? original.acceptedQuantity - original.restockedQuantity
            : original.quantity - original.releasedQuantity);
        if (!original || item.quantity > available!)
          throw new ConflictException('Operation exceeds the remaining reservation quantities');
        if (kind === 'restock') {
          await this.inventory.receiveOrderReturn(manager, item.recordUuid, item.quantity, command.orderUuid);
          await manager.query(
            'UPDATE inventory_reservation_item SET restocked_quantity=restocked_quantity+$3 WHERE reservation_uuid=$1 AND record_uuid=$2',
            [command.reservationUuid, item.recordUuid, item.quantity],
          );
        } else {
          await this.inventory.applyReservationMovement(
            manager,
            item.recordUuid,
            item.quantity,
            InventoryMovementType.RELEASE,
            command.orderUuid,
          );
          await manager.query(
            'UPDATE inventory_reservation_item SET released_quantity=released_quantity+$3 WHERE reservation_uuid=$1 AND record_uuid=$2',
            [command.reservationUuid, item.recordUuid, item.quantity],
          );
        }
      }
      await this.updateStatus(manager, command.reservationUuid, current.status);
      return this.complete(manager, command);
    });
  }

  private async updateStatus(manager: EntityManager, uuid: string, status: ReservationStatus): Promise<void> {
    await manager.query(
      `UPDATE inventory_reservation SET status=$2,version=version+1,updated_at=CURRENT_TIMESTAMP
      WHERE uuid=$1`,
      [uuid, status],
    );
  }

  private async lock(manager: EntityManager, command: ReservationMutationCommand): Promise<void> {
    // Also protects cancellation before creation and one reservation per Order.
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      `store.reservation.order:${command.orderUuid}`,
    ]);
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      `store.reservation:${command.reservationUuid}`,
    ]);
  }

  private async complete(manager: EntityManager, command: ReservationMutationCommand): Promise<ReservationEntity> {
    const result = await this.queries.get(command, manager);
    await this.events.changed(manager, result);

    return result;
  }
}
