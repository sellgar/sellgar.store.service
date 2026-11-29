import { Injectable } from '@nestjs/common';

import { CommandFactory } from '../../store-product/service/command/command.factory';
import { ReservationQueryRepository } from '../repository/reservation-query.repository';
import { ReservationRepository } from '../repository/reservation.repository';
import { ReservationItemsCommand } from './command/reservation-items.command';
import { ReserveCommand } from './command/reserve.command';
import { ReservationMutationCommand } from './command/reservation-mutation.command';
import { ReservationScopeCommand } from './command/reservation-scope.command';
import { SettleReservationCommand } from './command/settle-reservation.command';
import { AdjustReservationCommand } from './command/adjust-reservation.command';

@Injectable()
export class ReservationService {
  constructor(
    private readonly repository: ReservationRepository,
    private readonly queries: ReservationQueryRepository,
    private readonly commands: CommandFactory,
  ) {}

  async reserve(input: ReserveCommand) {
    return this.repository.reserve(await this.commands.create(ReserveCommand, input));
  }

  async adjust(input: AdjustReservationCommand) {
    return this.repository.adjust(await this.commands.create(AdjustReservationCommand, input));
  }

  async releaseItems(input: ReservationItemsCommand) {
    return this.repository.releaseItems(await this.commands.create(ReservationItemsCommand, input));
  }

  async restock(input: ReservationItemsCommand) {
    return this.repository.restock(await this.commands.create(ReservationItemsCommand, input));
  }

  async get(input: ReservationScopeCommand) {
    return this.queries.get(await this.commands.create(ReservationScopeCommand, input));
  }

  async settle(input: SettleReservationCommand) {
    return this.repository.settle(await this.commands.create(SettleReservationCommand, input));
  }

  async release(input: ReservationMutationCommand) {
    return this.repository.release(await this.commands.create(ReservationMutationCommand, input));
  }
}
