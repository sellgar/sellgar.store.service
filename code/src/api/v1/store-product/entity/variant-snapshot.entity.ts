import { Expose, Type } from 'class-transformer';
import { IsUUID, IsDate, IsNumber, IsString, IsOptional, IsArray, ValidateNested } from 'class-validator';

import { CatalogFieldEntity } from './catalog-field.entity';
import { CatalogImageEntity } from './catalog-image.entity';

export class VariantSnapshotEntity {
  @Expose()
  @IsUUID()
  variantUuid: string;

  @Expose()
  @IsUUID()
  productUuid: string;

  @Expose()
  @IsNumber()
  sourceVersion: number;

  @Expose()
  @IsString()
  name: string;

  @Expose() @IsOptional() @IsString() description: string | null;
  @Expose()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CatalogFieldEntity)
  properties: CatalogFieldEntity[] = [];
  @Expose() @IsArray() @ValidateNested({ each: true }) @Type(() => CatalogImageEntity) images: CatalogImageEntity[] =
    [];

  @Expose()
  @IsString()
  status: string;

  @Expose()
  @IsDate()
  @Type(() => Date)
  syncedAt: Date;
}
