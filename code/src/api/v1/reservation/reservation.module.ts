import { Module } from '@nestjs/common';

import { CommandRequestRepository } from '../store-product/repository/command-request.repository';
import { InventoryRepository } from '../store-product/repository/inventory.repository';
import { StoreEventRepository } from '../store-product/repository/store-event.repository';
import { CommandFactory } from '../store-product/service/command/command.factory';
import { ReservationController } from './controller/reservation.controller';
import { ReservationEventsRepository } from './repository/reservation-events.repository';
import { ReservationQueryRepository } from './repository/reservation-query.repository';
import { ReservationStockRepository } from './repository/reservation-stock.repository';
import { ReservationRepository } from './repository/reservation.repository';
import { ReservationService } from './service/reservation.service';
import { ReservationStateMachine } from './service/reservation-state-machine';

@Module({
  controllers: [ReservationController],
  providers: [
    CommandFactory,
    CommandRequestRepository,
    StoreEventRepository,
    InventoryRepository,
    ReservationQueryRepository,
    ReservationEventsRepository,
    ReservationStockRepository,
    ReservationRepository,
    ReservationStateMachine,
    ReservationService,
  ],
})
export class ReservationModule {}
