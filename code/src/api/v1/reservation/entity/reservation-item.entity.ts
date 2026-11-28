import { Expose } from 'class-transformer';
import { IsInt, IsUUID, Max, Min } from 'class-validator';

export class ReservationItemEntity {
  @Expose()
  @IsUUID()
  recordUuid: string;

  @Expose()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  quantity: number;

  @Expose()
  @IsInt()
  @Min(0)
  acceptedQuantity: number;

  @Expose()
  @IsInt()
  @Min(0)
  releasedQuantity: number;

  @Expose()
  @IsInt()
  @Min(0)
  restockedQuantity: number;
}
