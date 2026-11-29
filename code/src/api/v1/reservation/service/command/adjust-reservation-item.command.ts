import { Expose, Transform } from 'class-transformer';
import { IsInt, IsUUID, Max, Min } from 'class-validator';

export class AdjustReservationItemCommand {
  @Expose()
  @Transform(({ value }) => (typeof value === 'string' ? value.toLowerCase() : value))
  @IsUUID()
  recordUuid: string;

  @Expose()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  quantity: number;
}
