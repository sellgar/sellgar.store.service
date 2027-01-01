import { BadRequestException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { CategoryImageModel } from '../model/category-image.model';
import { CategoryImageCommand } from '../service/command/category-image.command';

@Injectable()
export class CategoryImageRepository {
  async replace(
    manager: EntityManager,
    categoryUuid: string,
    _version: number,
    images: CategoryImageCommand[],
  ): Promise<void> {
    if (images.length > 1) throw new BadRequestException('Category has at most one image');
    for (const image of images) {
      if (
        image.source === 's3' &&
        /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?:images|files)\/[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(image.path)
      )
        continue;
      if (image.source === 'external') {
        try {
          const url = new URL(image.path);
          if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) continue;
        } catch {}
      }
      throw new BadRequestException('Invalid image source or path');
    }
    await manager.delete(CategoryImageModel, { categoryUuid });
    if (images[0]) await manager.insert(CategoryImageModel, { ...images[0], categoryUuid, sortOrder: 0 });
  }
}
