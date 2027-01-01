import { Expose, Type } from 'class-transformer';
import { IsArray, IsInt, IsString, Min, ValidateNested } from 'class-validator';
import { CatalogOptionExtraEntity } from './catalog-option-extra.entity';

export class CatalogOptionEntity {
  @Expose()
  @IsString()
  code: string;

  @Expose()
  @IsString()
  name: string;

  @Expose()
  @IsInt()
  @Min(0)
  sortOrder: number;

  @Expose()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CatalogOptionExtraEntity)
  extras: CatalogOptionExtraEntity[];
}
