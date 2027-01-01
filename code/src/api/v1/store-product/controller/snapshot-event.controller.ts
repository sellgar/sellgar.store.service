import { Controller } from '@nestjs/common';
import { Ctx, EventPattern, MessagePattern, Payload, RmqContext } from '@nestjs/microservices';

import { IntegrationEventDto } from '../service/dto/integration-event.dto';
import { CatalogSyncService } from '../service/catalog-sync.service';
import { ShopSyncService } from '../service/shop-sync.service';
import { SynchronizeProductDto } from './dto/synchronize-product.dto';
import { SnapshotEventService } from '../service/snapshot-event.service';

@Controller()
export class SnapshotEventController {
  constructor(
    private readonly snapshotEventService: SnapshotEventService,
    private readonly catalogSync: CatalogSyncService,
    private readonly shopSync: ShopSyncService,
  ) {}

  @EventPattern<string>('shop.created')
  applyShopCreatedEvent(@Payload() event: IntegrationEventDto, @Ctx() context: RmqContext) {
    return this.apply(event, context);
  }

  @EventPattern<string>('shop.updated')
  applyShopUpdatedEvent(@Payload() event: IntegrationEventDto, @Ctx() context: RmqContext) {
    return this.apply(event, context);
  }

  @EventPattern<string>('brand.created')
  applyBrandCreatedEvent(@Payload() event: IntegrationEventDto, @Ctx() context: RmqContext) {
    return this.apply(event, context);
  }

  @EventPattern<string>('brand.updated')
  applyBrandUpdatedEvent(@Payload() event: IntegrationEventDto, @Ctx() context: RmqContext) {
    return this.apply(event, context);
  }

  @EventPattern<string>('product.created')
  applyProductCreatedEvent(@Payload() event: IntegrationEventDto, @Ctx() context: RmqContext) {
    return this.apply(event, context);
  }

  @EventPattern<string>('product.updated')
  applyProductUpdatedEvent(@Payload() event: IntegrationEventDto, @Ctx() context: RmqContext) {
    return this.apply(event, context);
  }

  @MessagePattern({ cmd: 'store.catalog.synchronize' })
  synchronize(@Payload() dto: SynchronizeProductDto) {
    return this.catalogSync.synchronize(dto.productUuid);
  }

  private async apply(event: IntegrationEventDto, context: RmqContext) {
    const channel = context.getChannelRef();
    const message = context.getMessage();
    try {
      const status = await this.snapshotEventService.apply(event);

      if (
        status === 'parked' &&
        event.producer === 'product_srv' &&
        event.aggregateType === 'product' &&
        [3, 4].includes(event.schemaVersion)
      ) {
        await this.catalogSync.synchronize(event.aggregateId);
      }

      if (
        status === 'parked' &&
        event.producer === 'product_srv' &&
        event.aggregateType === 'brand' &&
        event.schemaVersion === 1
      )
        await this.catalogSync.synchronizeBrand(event.aggregateId);

      if (status === 'parked' && event.producer === 'shop_srv' && event.aggregateType === 'shop')
        await this.shopSync.synchronize(event.aggregateId, event.aggregateVersion);

      channel.ack(message);
    } catch (error) {
      channel.nack(message, false, true);
      throw error;
    }
  }
}
