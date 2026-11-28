import { Expose, Type } from 'class-transformer';
import { ArrayNotEmpty, ArrayUnique, IsArray, ValidateNested } from 'class-validator';

import { ReservationMutationCommand } from './reservation-mutation.command';
import { SettleReservationItemCommand } from './settle-reservation-item.command';

export class SettleReservationCommand extends ReservationMutationCommand {
  @Expose()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((item: SettleReservationItemCommand) => item.recordUuid)
  @ValidateNested({ each: true })
  @Type(() => SettleReservationItemCommand)
  items: SettleReservationItemCommand[];
}
