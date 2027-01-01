import { Column, Entity, OneToOne, PrimaryColumn } from 'typeorm';
import { BrandSnapshotImageModel } from './brand-snapshot-image.model';

@Entity('brand_snapshot')
export class BrandSnapshotModel {
  @PrimaryColumn({ type: 'varchar', length: 256 }) code: string;
  @Column({ name: 'source_version', type: 'int' }) sourceVersion: number;
  @Column({ type: 'varchar', length: 256 }) name: string;
  @Column({ type: 'text', nullable: true }) description: string | null;
  @Column({ name: 'synced_at', type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' }) syncedAt: Date;
  @OneToOne(() => BrandSnapshotImageModel, (image) => image.brand) image: BrandSnapshotImageModel | null;
  get images() {
    return this.image ? [this.image] : [];
  }
}
