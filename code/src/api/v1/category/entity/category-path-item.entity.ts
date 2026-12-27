import { Expose } from 'class-transformer';
import { IsNotEmpty, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class CategoryPathItemEntity {
  @Expose()
  @IsUUID()
  uuid: string;

  @Expose()
  @IsString()
  @MaxLength(256)
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  code: string;

  @Expose()
  @IsString()
  @IsNotEmpty()
  name: string;
}
