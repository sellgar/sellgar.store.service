import { Inject, Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { plainToInstance } from 'class-transformer';
import { firstValueFrom, timeout } from 'rxjs';

import { ShopSnapshotPayloadDto } from './dto/shop-snapshot-payload.dto';
import { SnapshotEventService } from './snapshot-event.service';

@Injectable()
export class ShopSyncService {
  constructor(
    @Inject('SHOP_COMMAND_SERVICE') private readonly shopClient: ClientProxy,
    private readonly snapshots: SnapshotEventService,
  ) {}

  async synchronize(shopUuid: string, minimumVersion: number): Promise<void> {
    const result = await firstValueFrom(
      this.shopClient.send({ cmd: 'shop.getByUuid' }, { uuid: shopUuid }).pipe(timeout(10000)),
    );
    const payload = plainToInstance(ShopSnapshotPayloadDto, result, { excludeExtraneousValues: true });
    if (payload.uuid !== shopUuid) throw new Error('Shop response identifies another shop');
    if (payload.version < minimumVersion) throw new Error('Shop snapshot does not cover the received event');

    await this.snapshots.synchronizeShop(payload);
  }
}
