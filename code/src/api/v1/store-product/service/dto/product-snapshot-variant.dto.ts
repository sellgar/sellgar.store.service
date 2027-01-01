import { IsArray, IsIn, IsOptional, ValidateNested, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

import { Type } from 'class-transformer';
import { CatalogFieldEntity } from '../../entity/catalog-field.entity';
import { CatalogImageEntity } from '../../entity/catalog-image.entity';

export class ProductSnapshotVariantDto {
  @IsOptional()
  @IsUUID()
  productUuid?: string;
  @IsUUID()
  uuid: string;

  @IsString()
  @MinLength(1)
  @MaxLength(256)
  name: string;

  @IsOptional() @IsString() description?: string | null;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CatalogFieldEntity)
  properties?: CatalogFieldEntity[];
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CatalogImageEntity)
  images?: CatalogImageEntity[];

  @IsIn(['active', 'archived'])
  status: 'active' | 'archived';
}
