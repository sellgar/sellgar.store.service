import { Injectable } from '@nestjs/common';
import { instanceToPlain } from 'class-transformer';
import { EntityManager } from 'typeorm';
import { OutboxWriter } from '@sellgar/outbox';

import { ReservationEntity } from '../entity/reservation.entity';

@Injectable()
export class ReservationEventsRepository {
  constructor(private readonly writer: OutboxWriter) {}

  changed(manager: EntityManager, reservation: ReservationEntity): Promise<unknown> {
    return this.writer.add(manager, {
      aggregateType: 'inventory_reservation',
      aggregateId: reservation.uuid,
      aggregateVersion: reservation.version,
      eventType: `store.reservation.${reservation.status}`,
      schemaVersion: 1,
      payload: instanceToPlain(reservation),
    });
  }
}
