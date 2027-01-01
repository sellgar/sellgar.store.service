import { Expose } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Min } from 'class-validator';

export class CatalogOptionExtraEntity {
  @Expose()
  @IsIn(['TEXT', 'COLOR', 'IMAGE'])
  type: 'TEXT' | 'COLOR' | 'IMAGE';

  @Expose()
  @IsInt()
  @Min(0)
  sortOrder: number;

  @Expose()
  @IsOptional()
  @IsIn(['TEXT', 'ICON'])
  textDisplay: 'TEXT' | 'ICON' | null;

  @Expose()
  @IsOptional()
  @IsString()
  valueText: string | null;

  @Expose()
  @IsOptional()
  @IsString()
  valueColor: string | null;

  @Expose()
  @IsOptional()
  @IsIn(['s3', 'external'])
  imageSource: 's3' | 'external' | null;

  @Expose()
  @IsOptional()
  @IsString()
  imagePath: string | null;
}
