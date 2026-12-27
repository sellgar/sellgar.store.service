import { Injectable, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { CategoryEntity } from '../entity/category.entity';
import { CategoryImageModel } from '../model/category-image.model';
import { DataSource, In } from 'typeorm';

import { ShopSnapshotModel } from '../../store-product/model/shop-snapshot.model';
import { CategoryModel } from '../model/category.model';

@Injectable()
export class CategoryRepository {
  constructor(private readonly source: DataSource) {}

  async getByUuid(uuid: string): Promise<CategoryEntity> {
    const category = await this.source.getRepository(CategoryModel).findOneBy({ uuid });
    if (!category) throw new NotFoundException('Категория не найдена.');
    category.images = await this.source.manager.find(CategoryImageModel, {
      where: { categoryUuid: uuid },
      order: { sortOrder: 'ASC', imageUuid: 'ASC' },
    });
    return plainToInstance(
      CategoryEntity,
      { ...category, createdAt: category.createdAt.toISOString(), updatedAt: category.updatedAt.toISOString() },
      { excludeExtraneousValues: true },
    );
  }

  async getAll(shopUuid: string): Promise<CategoryModel[]> {
    const shopExists = await this.source.getRepository(ShopSnapshotModel).existsBy({ shopUuid });
    if (!shopExists) throw new NotFoundException('Shop not found');

    const categories = await this.source.getRepository(CategoryModel).find({
      where: { shopUuid },
      order: { sortOrder: 'ASC', uuid: 'ASC' },
    });
    const images =
      categories.length === 0
        ? []
        : await this.source.manager.find(CategoryImageModel, {
            where: { categoryUuid: In(categories.map((category) => category.uuid)) },
            order: { sortOrder: 'ASC', imageUuid: 'ASC' },
          });
    for (const category of categories) category.images = images.filter((image) => image.categoryUuid === category.uuid);
    return categories;
  }
}
