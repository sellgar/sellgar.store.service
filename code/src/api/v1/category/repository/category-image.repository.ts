import { BadGatewayException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { OutboxWriter } from '@sellgar/outbox';
import { plainToInstance, Expose } from 'class-transformer';
import { IsInt, IsNotEmpty, IsString, IsUUID, MaxLength, Min, validateOrReject } from 'class-validator';
import { firstValueFrom, timeout } from 'rxjs';
import { EntityManager, In } from 'typeorm';

import { CategoryImageModel } from '../model/category-image.model';
import { CategoryImageCommand } from '../service/command/category-image.command';

class ImageSnapshot {
  @Expose() @IsUUID() uuid: string;
  @Expose() @IsString() @IsNotEmpty() @MaxLength(256) fileName: string;
  @Expose() @IsInt() @Min(1) version: number;
}

@Injectable()
export class CategoryImageRepository {
  constructor(
    @Inject('PRODUCT_COMMAND_SERVICE') private readonly product: ClientProxy,
    private readonly outbox: OutboxWriter,
  ) {}

  async replace(
    manager: EntityManager,
    categoryUuid: string,
    version: number,
    images: CategoryImageCommand[],
  ): Promise<void> {
    const previous = await manager.find(CategoryImageModel, {
      where: { categoryUuid },
      lock: { mode: 'pessimistic_write' },
    });
    const selected = new Set(images.map((image) => image.imageUuid.toLowerCase()));
    const rows: Partial<CategoryImageModel>[] = [];

    for (const [index, image] of images.entries()) {
      const current = previous.find((item) => item.imageUuid === image.imageUuid.toLowerCase());
      const response = current
        ? { uuid: current.imageUuid, fileName: current.fileName, version: current.sourceVersion }
        : await this.getImage(image.imageUuid);
      const snapshot = plainToInstance(ImageSnapshot, response, { excludeExtraneousValues: true });
      await validateOrReject(snapshot);
      if (snapshot.uuid.toLowerCase() !== image.imageUuid.toLowerCase())
        throw new BadGatewayException('Image response identifies another file');
      rows.push({
        categoryUuid,
        imageUuid: snapshot.uuid,
        fileName: current && current.sourceVersion > snapshot.version ? current.fileName : snapshot.fileName,
        sourceVersion: Math.max(current?.sourceVersion ?? 0, snapshot.version),
        sortOrder: image.sortOrder ?? index,
      });
    }
    const removed = previous.filter((image) => !selected.has(image.imageUuid)).map((image) => image.imageUuid);
    if (removed.length > 0) await manager.delete(CategoryImageModel, { categoryUuid, imageUuid: In(removed) });
    for (const row of rows)
      await manager.query(
        `
      INSERT INTO category_image(category_uuid,image_uuid,file_name,source_version,sort_order) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (category_uuid,image_uuid) DO UPDATE SET
        file_name=CASE WHEN EXCLUDED.source_version >= category_image.source_version THEN EXCLUDED.file_name ELSE category_image.file_name END,
        source_version=GREATEST(EXCLUDED.source_version,category_image.source_version), sort_order=EXCLUDED.sort_order
    `,
        [row.categoryUuid, row.imageUuid, row.fileName, row.sourceVersion, row.sortOrder],
      );
    if (removed.length > 0)
      await this.outbox.add(manager, {
        eventType: 'store.category.images.removed',
        aggregateType: 'category_images',
        aggregateId: categoryUuid,
        aggregateVersion: version,
        schemaVersion: 1,
        payload: { imageUuids: removed },
      });
  }
  private async getImage(uuid: string): Promise<unknown> {
    for (const delay of [0, 100, 200, 400, 800, 1000]) {
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        return await firstValueFrom(
          this.product.send({ cmd: 'catalog.v2.image.getByUuid' }, { uuid }).pipe(timeout(2000)),
        );
      } catch (error) {
        if ((error as { statusCode?: unknown } | null)?.statusCode !== 404) throw error;
      }
    }
    throw new NotFoundException('Изображение не найдено в реестре. Повторите загрузку.');
  }
}
