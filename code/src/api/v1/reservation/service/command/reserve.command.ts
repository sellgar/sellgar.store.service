import { Expose, Type } from 'class-transformer';
import { ArrayNotEmpty, ArrayUnique, IsArray, ValidateNested } from 'class-validator';

import { ReserveItemCommand } from './reserve-item.command';
import { ReservationMutationCommand } from './reservation-mutation.command';

export class ReserveCommand extends ReservationMutationCommand {
  @Expose()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((item: ReserveItemCommand) => item.recordUuid)
  @ValidateNested({ each: true })
  @Type(() => ReserveItemCommand)
  items: ReserveItemCommand[];
}
