import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { BrandSnapshotPayloadDto } from './brand-snapshot-payload.dto';
import { CatalogFieldEntity } from '../../entity/catalog-field.entity';
import { ProductSnapshotVariantDto } from './product-snapshot-variant.dto';

export class ProductSnapshotPayloadDto {
  @IsUUID()
  uuid: string;

  @IsString()
  @MinLength(1)
  @MaxLength(256)
  name: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  brandCode?: string;

  @IsOptional() @IsString() description?: string | null;
  @IsOptional() @ValidateNested() @Type(() => BrandSnapshotPayloadDto) brand?: BrandSnapshotPayloadDto | null;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CatalogFieldEntity)
  properties?: CatalogFieldEntity[];

  @IsIn(['active', 'archived'])
  status: 'active' | 'archived';

  @IsInt()
  @Min(1)
  version: number;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductSnapshotVariantDto)
  variants: ProductSnapshotVariantDto[];
}
