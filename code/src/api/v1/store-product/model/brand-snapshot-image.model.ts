import { Check, Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { BrandSnapshotModel } from './brand-snapshot.model';

@Entity('brand_snapshot_image')
@Check('brand_snapshot_image_source_ck', "source IN ('s3','external')")
@Check('brand_snapshot_image_path_ck', 'length(path)>0')
export class BrandSnapshotImageModel {
  @PrimaryColumn({ name: 'brand_code', type: 'varchar', length: 256 }) brandCode: string;
  @Column({ name: 'image_uuid', type: 'uuid' }) imageUuid: string;
  @Column({ type: 'text' }) source: 's3' | 'external';
  @Column({ type: 'text' }) path: string;
  @Column({ name: 'file_name', type: 'varchar', length: 256 }) fileName: string;
  @Column({ name: 'sort_order', type: 'int', default: 0 }) sortOrder: number;
  @OneToOne(() => BrandSnapshotModel, (brand) => brand.image, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'brand_code',
    referencedColumnName: 'code',
    foreignKeyConstraintName: 'brand_snapshot_image_brand_fk',
  })
  brand: BrandSnapshotModel;
}
