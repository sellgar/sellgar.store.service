import { Unique } from 'typeorm';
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

import { StoreProductCategoryModel } from './store-product-category.model';
import { StoreOfferModel } from './store-offer.model';
import { StoreProductStatus } from '../enum/store-product-status.enum';
import { ProductSnapshotModel } from './product-snapshot.model';
import { ShopSnapshotModel } from './shop-snapshot.model';

@Index(['uuid', 'productUuid'], { unique: true })
@Entity('store_product')
@Unique('store_product_uuid_shop_uq', ['uuid', 'shopUuid'])
@Index('store_product_cursor_idx', { synchronize: false })
@Index('store_product_shop_cursor_idx', { synchronize: false })
@Index('store_product_updated_cursor_idx', { synchronize: false })
@Index('store_product_shop_updated_cursor_idx', { synchronize: false })
export class StoreProductModel {
  @OneToMany(() => StoreProductCategoryModel, (link) => link.storeProduct)
  categoryLinks: StoreProductCategoryModel[];

  @Generated('uuid')
  @PrimaryColumn('uuid', { name: 'uuid', default: () => 'gen_random_uuid()' })
  uuid: string;

  @Column({ name: 'version', type: 'int', default: 1 })
  version: number;

  @Index()
  @Column({ name: 'shop_uuid', type: 'uuid' })
  shopUuid: string;

  @Index()
  @Column({ name: 'product_uuid', type: 'uuid' })
  productUuid: string;

  @JoinColumn({
    name: 'product_uuid',
    referencedColumnName: 'productUuid',
    foreignKeyConstraintName: 'store_product_product_fk',
  })
  @ManyToOne(() => ProductSnapshotModel, { onDelete: 'RESTRICT' })
  product: ProductSnapshotModel;

  @JoinColumn({
    name: 'shop_uuid',
    referencedColumnName: 'shopUuid',
    foreignKeyConstraintName: 'store_product_shop_fk',
  })
  @ManyToOne(() => ShopSnapshotModel, { onDelete: 'RESTRICT' })
  shop: ShopSnapshotModel;

  @Column({ name: 'status', type: 'enum', enum: StoreProductStatus, default: StoreProductStatus.ACTIVE })
  status: StoreProductStatus;

  @Column({ name: 'showing', type: 'boolean', default: true })
  showing: boolean;

  @OneToMany(() => StoreOfferModel, (offer) => offer.storeProduct)
  offers: StoreOfferModel[];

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
