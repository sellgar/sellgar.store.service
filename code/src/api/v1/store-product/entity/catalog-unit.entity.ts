import { Expose } from 'class-transformer';
import { IsOptional, IsString } from 'class-validator';

export class CatalogUnitEntity {
  @Expose()
  @IsString()
  code: string;

  @Expose()
  @IsString()
  name: string;

  @Expose()
  @IsString()
  symbol: string;

  @Expose()
  @IsOptional()
  @IsString()
  description: string | null;
}
