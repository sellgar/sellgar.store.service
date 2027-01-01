import { Expose } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsString, IsUUID, MaxLength, Min } from 'class-validator';

export class CategoryImageEntity {
  @Expose() @IsIn(['s3', 'external']) source: 's3' | 'external';
  @Expose() @IsString() @IsNotEmpty() @MaxLength(2048) path: string;

  @Expose() @IsUUID() imageUuid: string;
  @Expose() @IsString() @IsNotEmpty() @MaxLength(256) fileName: string;
  @Expose() @IsInt() @Min(0) sortOrder: number;
}
