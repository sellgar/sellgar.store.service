import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { VariantSnapshotModel } from './variant-snapshot.model';

@Entity('variant_snapshot_image')
@Index('variant_snapshot_image_order_idx', ['variantUuid', 'sortOrder', 'imageUuid'])
@Check('variant_snapshot_image_source_ck', "source IN ('s3','external')")
@Check('variant_snapshot_image_path_ck', 'length(path)>0')
@Check('variant_snapshot_image_order_ck', 'sort_order >= 0')
export class VariantSnapshotImageModel {
  @PrimaryColumn('uuid', { name: 'variant_uuid' }) variantUuid: string;
  @PrimaryColumn('uuid', { name: 'image_uuid' }) imageUuid: string;
  @Column({ type: 'text' }) source: 's3' | 'external';
  @Column({ type: 'text' }) path: string;
  @Column({ name: 'file_name', type: 'varchar', length: 256 }) fileName: string;
  @Column({ name: 'sort_order', type: 'int' }) sortOrder: number;

  @ManyToOne(() => VariantSnapshotModel, (variant) => variant.images, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'variant_uuid',
    referencedColumnName: 'variantUuid',
    foreignKeyConstraintName: 'variant_snapshot_image_variant_fk',
  })
  variant: VariantSnapshotModel;
}
