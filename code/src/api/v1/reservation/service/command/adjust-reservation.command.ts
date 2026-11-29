import { Expose, Type } from 'class-transformer';
import { ArrayNotEmpty, ArrayUnique, IsArray, ValidateNested } from 'class-validator';

import { AdjustReservationItemCommand } from './adjust-reservation-item.command';
import { ReservationMutationCommand } from './reservation-mutation.command';

export class AdjustReservationCommand extends ReservationMutationCommand {
  @Expose()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((item: AdjustReservationItemCommand) => item.recordUuid)
  @ValidateNested({ each: true })
  @Type(() => AdjustReservationItemCommand)
  items: AdjustReservationItemCommand[];
}
