import { Expose, Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDefined, IsInt, IsString, Min, ValidateNested } from 'class-validator';
import { CatalogPropertyEntity } from './catalog-property.entity';
import { CatalogValueEntity } from './catalog-value.entity';
import type { CatalogField } from '../model/catalog-field';

export class CatalogFieldEntity implements CatalogField {
  @Expose()
  @IsString()
  propertyCode: string;

  @Expose()
  @IsBoolean()
  required: boolean;

  @Expose()
  @IsBoolean()
  multiple: boolean;

  @Expose()
  @IsInt()
  @Min(0)
  sortOrder: number;

  @Expose()
  @ValidateNested()
  @IsDefined()
  @Type(() => CatalogPropertyEntity)
  property: CatalogPropertyEntity;

  @Expose()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CatalogValueEntity)
  values: CatalogValueEntity[];
}
