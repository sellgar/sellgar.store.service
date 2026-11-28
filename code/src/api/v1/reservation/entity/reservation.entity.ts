import { Expose, Type } from 'class-transformer';
import { IsArray, IsDate, IsEnum, IsInt, IsUUID, Min, ValidateNested } from 'class-validator';

import { ReservationStatus } from '../enum/reservation-status.enum';
import { ReservationItemEntity } from './reservation-item.entity';

export class ReservationEntity {
  @Expose()
  @IsUUID()
  uuid: string;

  @Expose()
  @IsUUID()
  orderUuid: string;

  @Expose()
  @IsUUID()
  shopUuid: string;

  @Expose()
  @IsEnum(ReservationStatus)
  status: ReservationStatus;

  @Expose()
  @IsInt()
  @Min(1)
  version: number;

  @Expose()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReservationItemEntity)
  items: ReservationItemEntity[];

  @Expose()
  @IsDate()
  @Type(() => Date)
  createdAt: Date;

  @Expose()
  @IsDate()
  @Type(() => Date)
  updatedAt: Date;
}
