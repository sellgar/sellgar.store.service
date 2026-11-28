import { Expose, Transform } from 'class-transformer';
import { IsUUID } from 'class-validator';

import { ReservationScopeCommand } from './reservation-scope.command';

export class ReservationMutationCommand extends ReservationScopeCommand {
  @Expose()
  @Transform(({ value }) => (typeof value === 'string' ? value.toLowerCase() : value))
  @IsUUID()
  commandId: string;
}
