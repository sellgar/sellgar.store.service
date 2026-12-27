import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { CategoryModel } from './category.model';

@Entity('category_image')
@Index('category_image_image_idx', ['imageUuid'])
@Check('category_image_order_ck', 'sort_order >= 0')
@Check('category_image_source_version_ck', 'source_version >= 1')
export class CategoryImageModel {
  @PrimaryColumn({ name: 'category_uuid', type: 'uuid' }) categoryUuid: string;
  @PrimaryColumn({ name: 'image_uuid', type: 'uuid' }) imageUuid: string;
  @Column({ name: 'file_name', type: 'varchar', length: 256 }) fileName: string;
  @Column({ name: 'source_version', type: 'int' }) sourceVersion: number;
  @Column({ name: 'sort_order', type: 'int', default: 0 }) sortOrder: number;
  @ManyToOne(() => CategoryModel, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'category_uuid',
    referencedColumnName: 'uuid',
    foreignKeyConstraintName: 'category_image_category_fk',
  })
  category: CategoryModel;
}
