import { Check, Column, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryColumn } from 'typeorm';

import { ProductSnapshotModel } from './product-snapshot.model';

import { VariantSnapshotImageModel } from './variant-snapshot-image.model';
import type { CatalogField } from './catalog-field';

@Entity('variant_snapshot')
@Check('variant_snapshot_properties_array_ck', "jsonb_typeof(properties)='array'")
@Index(['productUuid', 'variantUuid'], { unique: true })
export class VariantSnapshotModel {
  @PrimaryColumn('uuid', { name: 'variant_uuid' })
  variantUuid: string;

  @Index()
  @Column({ name: 'product_uuid', type: 'uuid' })
  productUuid: string;

  @JoinColumn({
    name: 'product_uuid',
    referencedColumnName: 'productUuid',
    foreignKeyConstraintName: 'variant_snapshot_product_fk',
  })
  @ManyToOne(() => ProductSnapshotModel, (product) => product.variants, { onDelete: 'RESTRICT' })
  product: ProductSnapshotModel;

  @Column({ name: 'source_version', type: 'int' })
  sourceVersion: number;

  @Column({ name: 'name', type: 'varchar', length: 256 })
  name: string;

  @Column({ type: 'text', nullable: true }) description: string | null;
  @Column({ type: 'jsonb', default: [] }) properties: CatalogField[];
  @OneToMany(() => VariantSnapshotImageModel, (image) => image.variant) images: VariantSnapshotImageModel[];

  @Column({ name: 'status', type: 'varchar', length: 64 })
  status: string;

  @Column({ name: 'synced_at', type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  syncedAt: Date;
}
