import { Expose, Type } from 'class-transformer';
import { IsArray, IsIn, IsOptional, IsString, ValidateNested } from 'class-validator';
import { CatalogUnitEntity } from './catalog-unit.entity';
import { CatalogOptionEntity } from './catalog-option.entity';

export class CatalogPropertyEntity {
  @Expose()
  @IsString()
  code: string;

  @Expose()
  @IsString()
  name: string;

  @Expose()
  @IsIn(['TEXT', 'INTEGER', 'DECIMAL', 'BOOLEAN', 'DATE', 'OPTIONS'])
  kind: 'TEXT' | 'INTEGER' | 'DECIMAL' | 'BOOLEAN' | 'DATE' | 'OPTIONS';

  @Expose()
  @IsOptional()
  @IsString()
  description: string | null;

  @Expose()
  @IsOptional()
  @IsString()
  unitCode: string | null;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => CatalogUnitEntity)
  unit: CatalogUnitEntity | null;

  @Expose()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CatalogOptionEntity)
  options: CatalogOptionEntity[];
}
