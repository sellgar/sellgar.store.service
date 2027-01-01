import { Expose, Transform, Type } from 'class-transformer';
import { CategoryImageCommand } from './category-image.command';
import {
  IsArray,
  ArrayUnique,
  ValidateNested,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ArrayMaxSize,
} from 'class-validator';

export class CategoryFieldsCommand {
  @Expose()
  @ValidateIf((_object, value) => value !== undefined)
  @ArrayMaxSize(1)
  @IsArray()
  @ArrayUnique((image: CategoryImageCommand | null) =>
    typeof image?.imageUuid === 'string' ? image.imageUuid.toLowerCase() : image?.imageUuid,
  )
  @ValidateNested({ each: true })
  @Type(() => CategoryImageCommand)
  images?: CategoryImageCommand[];

  @Expose()
  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(256)
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  code?: string;

  @Expose()
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  parentUuid: string | null;

  @Expose()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  name: string;

  @Expose()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  description: string | null;
}
