import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { EntityManager } from 'typeorm';
import { RecordInventoryEntity } from '../entity';
import { RecordInventoryModel } from '../model/record-inventory.model';
import { InventoryMovementModel } from '../model/inventory-movement.model';
import { InventoryMovementType } from '../enum/inventory-movement-type.enum';
import { InventoryMovementSourceType } from '../enum/inventory-movement-source-type.enum';
import { InventoryMovementCommand } from '../service/command/inventory-movement.command';
import { CommandRequestRepository } from './command-request.repository';
import { StoreEventRepository } from './store-event.repository';

@Injectable()
export class InventoryRepository {
  constructor(
    private readonly commands: CommandRequestRepository,
    private readonly events: StoreEventRepository,
  ) {}

  apply(command: InventoryMovementCommand, type: InventoryMovementType): Promise<RecordInventoryEntity> {
    return this.commands.execute(command, `store.inventory.${type}`, RecordInventoryEntity, async (manager) => {
      const inventory = await manager.findOne(RecordInventoryModel, {
        where: { recordUuid: command.recordUuid },
        lock: { mode: 'pessimistic_write' },
      });
      if (!inventory) throw new BadRequestException('Accounting record inventory is missing');
      if (inventory.version !== command.expectedVersion)
        throw new ConflictException('Accounting record inventory version conflict');
      const deltas = this.deltas(type, command.quantity, inventory.quantity);

      return this.write(manager, inventory, deltas, {
        recordUuid: command.recordUuid,
        type,
        sourceType:
          type === InventoryMovementType.ADJUSTMENT
            ? InventoryMovementSourceType.CORRECTION
            : InventoryMovementSourceType.MANUAL,
        sourceUuid: command.sourceUuid,
        reason: command.reason,
        createdBy: command.createdBy,
      });
    });
  }

  async applyReservationMovement(
    manager: EntityManager,
    recordUuid: string,
    quantity: number,
    type: InventoryMovementType,
    orderUuid: string,
  ): Promise<RecordInventoryEntity> {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 2147483647)
      throw new BadRequestException('Invalid reservation quantity');
    if (![InventoryMovementType.RESERVE, InventoryMovementType.RELEASE, InventoryMovementType.SALE].includes(type))
      throw new BadRequestException('Unsupported reservation movement');

    const inventory = await manager.findOne(RecordInventoryModel, {
      where: { recordUuid },
      lock: { mode: 'pessimistic_write' },
    });
    if (!inventory) throw new BadRequestException('Accounting record inventory is missing');

    return this.write(
      manager,
      inventory,
      {
        quantity: type === InventoryMovementType.SALE ? -quantity : 0,
        reserved: type === InventoryMovementType.RESERVE ? quantity : -quantity,
      },
      { recordUuid, type, sourceType: InventoryMovementSourceType.ORDER, sourceUuid: orderUuid },
    );
  }

  async receiveOrderReturn(
    manager: EntityManager,
    recordUuid: string,
    quantity: number,
    orderUuid: string,
  ): Promise<RecordInventoryEntity> {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 2147483647)
      throw new BadRequestException('Invalid return quantity');
    const inventory = await manager.findOne(RecordInventoryModel, {
      where: { recordUuid },
      lock: { mode: 'pessimistic_write' },
    });
    if (!inventory) throw new BadRequestException('Accounting record inventory is missing');
    return this.write(
      manager,
      inventory,
      { quantity, reserved: 0 },
      {
        recordUuid,
        type: InventoryMovementType.RECEIPT,
        sourceType: InventoryMovementSourceType.ORDER,
        sourceUuid: orderUuid,
        reason: 'Physical receipt of returned order items',
      },
    );
  }

  private async write(
    manager: EntityManager,
    inventory: RecordInventoryModel,
    deltas: { quantity: number; reserved: number },
    movement: Partial<InventoryMovementModel>,
  ): Promise<RecordInventoryEntity> {
    const quantity = inventory.quantity + deltas.quantity;
    const reserved = inventory.reserved + deltas.reserved;
    if (quantity < 0 || reserved < 0 || reserved > quantity)
      throw new BadRequestException('Inventory movement creates invalid stock state');

    await manager.update(
      RecordInventoryModel,
      { uuid: inventory.uuid, version: inventory.version },
      {
        quantity,
        reserved,
        version: () => 'version + 1',
      },
    );
    await manager.insert(InventoryMovementModel, {
      ...movement,
      quantityDelta: deltas.quantity,
      reservedDelta: deltas.reserved,
    });
    const result = plainToInstance(
      RecordInventoryEntity,
      await manager.findOneByOrFail(RecordInventoryModel, { uuid: inventory.uuid }),
      { excludeExtraneousValues: true },
    );
    await this.events.add(manager, 'record_inventory', result.uuid, result.version, 'store.inventory.updated', result);

    return result;
  }

  private deltas(type: InventoryMovementType, quantity: number, current: number) {
    switch (type) {
      case InventoryMovementType.RECEIPT:
        return { quantity, reserved: 0 };
      case InventoryMovementType.WRITE_OFF:
        return { quantity: -quantity, reserved: 0 };
      case InventoryMovementType.ADJUSTMENT:
        return { quantity: quantity - current, reserved: 0 };
      default:
        throw new BadRequestException('Unsupported inventory operation');
    }
  }
}
