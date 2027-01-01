import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BrandSnapshotModel } from '../model/brand-snapshot.model';
import { BrandSnapshotImageModel } from '../model/brand-snapshot-image.model';
import { BrandSnapshotPayloadDto } from '../service/dto/brand-snapshot-payload.dto';

@Injectable()
export class BrandSnapshotRepository {
  async synchronize(manager: EntityManager, payload: BrandSnapshotPayloadDto): Promise<void> {
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`product_srv:brand:${payload.code}`]);
    const current = await manager.findOneBy(BrandSnapshotModel, { code: payload.code });
    if (current && current.sourceVersion > payload.version) return;
    await manager.upsert(
      BrandSnapshotModel,
      {
        code: payload.code,
        sourceVersion: payload.version,
        name: payload.name,
        description: payload.description,
        syncedAt: new Date(),
      },
      ['code'],
    );
    await manager.delete(BrandSnapshotImageModel, { brandCode: payload.code });
    if (payload.images[0])
      await manager.insert(BrandSnapshotImageModel, { ...payload.images[0], brandCode: payload.code });
  }
}
