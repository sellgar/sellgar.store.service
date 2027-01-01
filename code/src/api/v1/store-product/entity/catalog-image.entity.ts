import { Expose } from 'class-transformer';
import { IsIn, IsInt, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';

export class CatalogImageEntity {
  @Expose()
  @IsUUID()
  imageUuid: string;

  @Expose()
  @IsIn(['s3', 'external'])
  source: 's3' | 'external';

  @Expose()
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  path: string;

  @Expose()
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  fileName: string;

  @Expose()
  @IsInt()
  @Min(0)
  sortOrder: number;
}
