import { Expose, Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';

import { CatalogImageEntity } from './catalog-image.entity';

export class CatalogBrandEntity {
  @Expose()
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  code: string;

  @Expose()
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  name: string;

  @Expose()
  @IsOptional()
  @IsString()
  description: string | null;

  @Expose()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CatalogImageEntity)
  images: CatalogImageEntity[];
}
