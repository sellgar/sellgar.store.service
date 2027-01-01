import { Expose } from 'class-transformer';
import { IsIn, IsString, MinLength, MaxLength, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
export class CategoryImageCommand {
  @Expose() @IsIn(['s3', 'external']) source: 's3' | 'external';
  @Expose() @IsString() @MinLength(1) @MaxLength(2048) path: string;
  @Expose() @IsString() @MinLength(1) @MaxLength(256) fileName: string;

  @Expose() @IsUUID() imageUuid: string;
  @Expose() @IsOptional() @IsInt() @Min(0) @Max(2147483647) sortOrder?: number;
}
