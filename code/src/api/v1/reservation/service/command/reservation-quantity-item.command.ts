import { Expose } from 'class-transformer';
import { IsInt, IsUUID, Max, Min } from 'class-validator';

export class ReservationQuantityItemCommand {
  @Expose() @IsUUID() recordUuid: string;
  @Expose() @IsInt() @Min(1) @Max(2147483647) quantity: number;
}
