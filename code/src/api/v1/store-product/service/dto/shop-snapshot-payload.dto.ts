import { Expose } from 'class-transformer';
import { IsInt, IsString, IsUUID, Min } from 'class-validator';

export class ShopSnapshotPayloadDto {
  @Expose()
  @IsUUID()
  uuid: string;

  @Expose()
  @IsInt()
  @Min(1)
  version: number;

  @Expose()
  @IsString()
  name: string;
}
