import { Expose } from 'class-transformer';
import { IsInt, IsNotEmpty, IsString, IsUUID, MaxLength, Min } from 'class-validator';

export class CategoryImageEntity {
  @Expose() @IsUUID() imageUuid: string;
  @Expose() @IsString() @IsNotEmpty() @MaxLength(256) fileName: string;
  @Expose() @IsInt() @Min(0) sortOrder: number;
}
