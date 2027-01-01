import { Check, Column, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryColumn } from 'typeorm';

import { BrandSnapshotModel } from './brand-snapshot.model';
import type { CatalogField } from './catalog-field';
import { VariantSnapshotModel } from './variant-snapshot.model';

@Entity('product_snapshot')
@Check('product_snapshot_properties_array_ck', "jsonb_typeof(properties)='array'")
@Index('product_snapshot_brand_idx', ['brandCode'])
export class ProductSnapshotModel {
  @PrimaryColumn('uuid', { name: 'product_uuid' })
  productUuid: string;

  @Column({ name: 'source_producer', type: 'varchar', length: 128, default: 'product_srv' })
  sourceProducer: string;

  @Column({ name: 'source_version', type: 'int' })
  sourceVersion: number;

  @Column({ name: 'name', type: 'varchar', length: 256 })
  name: string;

  @Column({ name: 'brand_code', type: 'varchar', length: 256, nullable: true })
  brandCode: string | null;

  @Column({ type: 'text', nullable: true }) description: string | null;
  @ManyToOne(() => BrandSnapshotModel, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'brand_code',
    referencedColumnName: 'code',
    foreignKeyConstraintName: 'product_snapshot_brand_fk',
  })
  brand: BrandSnapshotModel | null;
  @Column({ type: 'jsonb', default: [] }) properties: CatalogField[];

  @OneToMany(() => VariantSnapshotModel, (variant) => variant.product)
  variants: VariantSnapshotModel[];

  @Column({ name: 'status', type: 'varchar', length: 64 })
  status: string;

  @Column({ name: 'synced_at', type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  syncedAt: Date;
}
