import { Expose } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
export class CategoryImageCommand {
  @Expose() @IsUUID() imageUuid: string;
  @Expose() @IsOptional() @IsInt() @Min(0) @Max(2147483647) sortOrder?: number;
}
