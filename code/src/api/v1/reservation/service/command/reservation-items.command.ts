import { Expose, Type } from 'class-transformer';
import { ArrayNotEmpty, ArrayUnique, IsArray, ValidateNested } from 'class-validator';

import { ReservationMutationCommand } from './reservation-mutation.command';
import { ReservationQuantityItemCommand } from './reservation-quantity-item.command';

export class ReservationItemsCommand extends ReservationMutationCommand {
  @Expose()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((item: ReservationQuantityItemCommand) => item.recordUuid)
  @ValidateNested({ each: true })
  @Type(() => ReservationQuantityItemCommand)
  items: ReservationQuantityItemCommand[];
}
