import { Check, Column, Entity, Index, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { CategoryModel } from './category.model';

@Entity('category_image')
@Index('category_image_owner_uq', ['categoryUuid'], { unique: true })
@Check('category_image_source_ck', "source IN ('s3','external')")
@Check('category_image_path_ck', 'length(path)>0')
@Check('category_image_order_ck', 'sort_order >= 0')
export class CategoryImageModel {
  @PrimaryColumn({ name: 'category_uuid', type: 'uuid' }) categoryUuid: string;
  @PrimaryColumn({ name: 'image_uuid', type: 'uuid' }) imageUuid: string;
  @Column({ name: 'file_name', type: 'varchar', length: 256 }) fileName: string;
  @Column({ type: 'text' }) source: 's3' | 'external';
  @Column({ type: 'text' }) path: string;
  @Column({ name: 'sort_order', type: 'int', default: 0 }) sortOrder: number;
  @OneToOne(() => CategoryModel, (category) => category.image, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'category_uuid',
    referencedColumnName: 'uuid',
    foreignKeyConstraintName: 'category_image_category_fk',
  })
  category: CategoryModel;
}
