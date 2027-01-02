import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { CatalogSyncService } from '../service/catalog-sync.service';
import { SynchronizeProductDto } from './dto/synchronize-product.dto';

@Controller()
export class SnapshotEventController {
  constructor(private readonly catalogSync: CatalogSyncService) {}

  @MessagePattern({ cmd: 'store.catalog.synchronize' })
  synchronize(@Payload() dto: SynchronizeProductDto) {
    return this.catalogSync.synchronize(dto.productUuid);
  }
}
