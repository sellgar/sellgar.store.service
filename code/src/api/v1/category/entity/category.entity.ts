import { Expose, Transform, Type } from 'class-transformer';
import { CategoryImageEntity } from './category-image.entity';
import {
  IsArray,
  ValidateNested,
  IsDateString,
  IsInt,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class CategoryEntity {
  @Expose()
  @Transform(({ value }) => (value === undefined ? [] : value))
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CategoryImageEntity)
  images: CategoryImageEntity[];

  @Expose()
  @IsUUID()
  uuid: string;

  @Expose()
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(256)
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  code: string;

  @Expose()
  @IsInt()
  @Min(1)
  version: number;

  @Expose()
  @IsUUID()
  shopUuid: string;

  @Expose()
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  parentUuid: string | null;

  @Expose()
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  name: string;

  @Expose()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  description: string | null;

  @Expose()
  @IsInt()
  @Min(0)
  sortOrder: number;

  @Expose()
  @IsDateString()
  createdAt: string;

  @Expose()
  @IsDateString()
  updatedAt: string;
}
