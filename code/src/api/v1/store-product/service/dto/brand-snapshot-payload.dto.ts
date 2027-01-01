import { ArrayMaxSize, IsArray, IsInt, Min } from 'class-validator';
import { CatalogBrandEntity } from '../../entity/catalog-brand.entity';

export class BrandSnapshotPayloadDto extends CatalogBrandEntity {
  @IsInt() @Min(1) version: number;
  @IsArray() @ArrayMaxSize(1) declare images: CatalogBrandEntity['images'];
}
