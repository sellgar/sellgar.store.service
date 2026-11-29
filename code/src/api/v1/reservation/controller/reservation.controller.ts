import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';

import { ReservationItemsCommand } from '../service/command/reservation-items.command';
import { ReservationService } from '../service/reservation.service';
import { GetReservationDto } from './dto/get-reservation.dto';
import { ReleaseReservationDto } from './dto/release-reservation.dto';
import { ReserveDto } from './dto/reserve.dto';
import { SettleReservationDto } from './dto/settle-reservation.dto';
import { AdjustReservationDto } from './dto/adjust-reservation.dto';

@Controller()
export class ReservationController {
  constructor(private readonly service: ReservationService) {}

  @MessagePattern({ cmd: 'store.reservation.reserve' })
  reserve(@Payload() input: ReserveDto) {
    return this.service.reserve(input);
  }

  @MessagePattern({ cmd: 'store.reservation.releaseItems' })
  releaseItems(@Payload() input: ReservationItemsCommand) {
    return this.service.releaseItems(input);
  }

  @MessagePattern({ cmd: 'store.reservation.adjust' })
  adjust(@Payload() input: AdjustReservationDto) {
    return this.service.adjust(input);
  }

  @MessagePattern({ cmd: 'store.reservation.restock' })
  restock(@Payload() input: ReservationItemsCommand) {
    return this.service.restock(input);
  }

  @MessagePattern({ cmd: 'store.reservation.get' })
  get(@Payload() input: GetReservationDto) {
    return this.service.get(input);
  }

  @MessagePattern({ cmd: 'store.reservation.settle' })
  settle(@Payload() input: SettleReservationDto) {
    return this.service.settle(input);
  }

  @MessagePattern({ cmd: 'store.reservation.release' })
  release(@Payload() input: ReleaseReservationDto) {
    return this.service.release(input);
  }
}
