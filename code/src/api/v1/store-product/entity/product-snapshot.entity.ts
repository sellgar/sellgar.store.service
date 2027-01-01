import { Expose, Type } from 'class-transformer';
import { IsUUID, IsDate, IsNumber, IsString, IsOptional, IsArray, ValidateNested } from 'class-validator';

import { CatalogFieldEntity } from './catalog-field.entity';
import { CatalogBrandEntity } from './catalog-brand.entity';

export class ProductSnapshotEntity {
  @Expose()
  @IsString()
  sourceProducer: string;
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
  @Expose() @IsOptional() @ValidateNested() @Type(() => CatalogBrandEntity) brand: CatalogBrandEntity | null;

  @Expose()
  @IsString()
  status: string;

  @Expose()
  @IsDate()
  @Type(() => Date)
  syncedAt: Date;
}
