import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventEnvelope, InboxHandler, InboxHandlerRegistry } from '@sellgar/outbox';
import { EntityManager } from 'typeorm';
import { SnapshotEventService } from './snapshot-event.service';

@Injectable()
export class SnapshotEventsHandler implements InboxHandler, OnModuleInit {
  constructor(
    private readonly registry: InboxHandlerRegistry,
    private readonly snapshots: SnapshotEventService,
  ) {}

  onModuleInit(): void {
    for (const type of [
      'shop.created',
      'shop.updated',
      'brand.created',
      'brand.updated',
      'product.created',
      'product.updated',
    ])
      this.registry.register(type, this);
  }

  validate(event: EventEnvelope): Promise<void> {
    return this.snapshots.validate(event);
  }

  apply(manager: EntityManager, event: EventEnvelope): Promise<void> {
    return this.snapshots.apply(manager, event);
  }
}
