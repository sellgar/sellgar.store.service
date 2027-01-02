import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CatalogSyncService } from './catalog-sync.service';
import { ShopSyncService } from './shop-sync.service';

@Injectable()
export class SnapshotRecoveryService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SnapshotRecoveryService.name);
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<void>;
  private stopped = false;

  constructor(
    private readonly source: DataSource,
    private readonly catalog: CatalogSyncService,
    private readonly shops: ShopSyncService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => this.tick(), 5000);
    this.tick();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.pending;
  }

  private tick(): void {
    if (this.pending || this.stopped) return;
    this.pending = this.runOnce()
      .catch(() => this.logger.warn('Snapshot recovery will retry'))
      .finally(() => {
        this.pending = undefined;
      });
  }

  async runOnce(): Promise<void> {
    const events: { event_type: string; payload: { uuid: string; code: string; version: number } }[] = await this.source
      .query(`
      SELECT event_type,payload FROM inbox_event WHERE status='pending' AND attempts>0
        AND event_type IN ('shop.created','shop.updated','brand.created','brand.updated','product.created','product.updated')
      ORDER BY position LIMIT 50`);
    const seen = new Set<string>();
    for (const event of events) {
      if (this.stopped) return;
      const key = `${event.event_type.split('.')[0]}:${event.payload.uuid ?? event.payload.code}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        if (event.event_type === 'shop.created' || event.event_type === 'shop.updated')
          await this.shops.synchronize(event.payload.uuid, event.payload.version);
        else if (event.event_type === 'brand.created' || event.event_type === 'brand.updated')
          await this.catalog.synchronizeBrand(event.payload.code);
        else await this.catalog.synchronize(event.payload.uuid);
      } catch {
        this.logger.warn('Authoritative snapshot unavailable; pending event retained');
      }
    }
  }
}
