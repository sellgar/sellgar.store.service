import { Injectable } from '@nestjs/common';
import { instanceToPlain } from 'class-transformer';
import { EntityManager } from 'typeorm';
import { OutboxWriter } from '@sellgar/outbox';

@Injectable()
export class StoreEventRepository {
  constructor(private readonly outbox: OutboxWriter) {}

  product(manager: EntityManager, eventType: string, payload: object) {
    return this.outbox.add(manager, {
      eventType,
      schemaVersion: 3,
      payload: instanceToPlain(payload),
    });
  }

  inventory(manager: EntityManager, payload: object) {
    return this.outbox.add(manager, {
      eventType: 'store.inventory.updated',
      schemaVersion: 2,
      payload: instanceToPlain(payload),
    });
  }

  category(manager: EntityManager, eventType: string, payload: object) {
    return this.outbox.add(manager, {
      eventType,
      schemaVersion: 2,
      payload: instanceToPlain(payload),
    });
  }
}
