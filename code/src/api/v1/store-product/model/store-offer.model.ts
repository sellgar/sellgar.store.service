import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryColumn,
  Generated,
  UpdateDateColumn,
} from 'typeorm';

import { AccountingRecordModel } from './accounting-record.model';
import { StoreProductModel } from './store-product.model';
import { StoreOfferStatus } from '../enum/store-offer-status.enum';
import { VariantSnapshotModel } from './variant-snapshot.model';

@Index(['storeProductUuid', 'variantUuid'], { unique: true })
@Entity('store_offer')
@Index('store_offer_cursor_idx', { synchronize: false })
@Index('store_offer_updated_cursor_idx', { synchronize: false })
export class StoreOfferModel {
  @Generated('uuid')
  @PrimaryColumn('uuid', { name: 'uuid', default: () => 'gen_random_uuid()' })
  uuid: string;

  @Column({ name: 'version', type: 'int', default: 1 })
  version: number;

  @Column({ name: 'store_product_uuid', type: 'uuid' })
  storeProductUuid: string;

  @Column({ name: 'product_uuid', type: 'uuid' })
  productUuid: string;

  @JoinColumn([
    { name: 'store_product_uuid', referencedColumnName: 'uuid' },
    { name: 'product_uuid', referencedColumnName: 'productUuid' },
  ])
  @ManyToOne(() => StoreProductModel, (storeProduct) => storeProduct.offers, { onDelete: 'CASCADE' })
  storeProduct: StoreProductModel;

  @Index()
  @Column({ name: 'variant_uuid', type: 'uuid' })
  variantUuid: string;

  @JoinColumn([
    { name: 'product_uuid', referencedColumnName: 'productUuid' },
    { name: 'variant_uuid', referencedColumnName: 'variantUuid' },
  ])
  @ManyToOne(() => VariantSnapshotModel, { onDelete: 'RESTRICT' })
  variantSnapshot: VariantSnapshotModel;

  @Column({ name: 'status', type: 'enum', enum: StoreOfferStatus, default: StoreOfferStatus.ACTIVE })
  status: StoreOfferStatus;

  @Column({ name: 'showing', type: 'boolean', default: true })
  showing: boolean;

  @OneToMany(() => AccountingRecordModel, (record) => record.offer)
  records: AccountingRecordModel[];

  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamp',
    comment: 'дата создания',
    default: () => 'CURRENT_TIMESTAMP',
  })
  createdAt: Date;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamp',
    comment: 'дата обновления',
    default: () => 'CURRENT_TIMESTAMP',
    onUpdate: 'CURRENT_TIMESTAMP',
  })
  updatedAt: Date;
}
