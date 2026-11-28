import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { validateOrReject } from 'class-validator';
import { DataSource } from 'typeorm';

import { ReservationEntity } from '../entity/reservation.entity';
import { ReservationScopeCommand } from '../service/command/reservation-scope.command';

@Injectable()
export class ReservationQueryRepository {
  constructor(@InjectDataSource() private readonly source: DataSource) {}

  async get(scope: ReservationScopeCommand, manager = this.source.manager): Promise<ReservationEntity> {
    const [row] = await manager.query(
      `
      SELECT r.uuid,r.order_uuid AS "orderUuid",r.shop_uuid AS "shopUuid",r.status,r.version,
        r.created_at AS "createdAt",r.updated_at AS "updatedAt",
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'recordUuid',i.record_uuid,'quantity',i.quantity,
          'acceptedQuantity',i.accepted_quantity,'releasedQuantity',i.released_quantity,'restockedQuantity',i.restocked_quantity
        ) ORDER BY i.record_uuid) FROM inventory_reservation_item i WHERE i.reservation_uuid=r.uuid),'[]'::jsonb) AS items
      FROM inventory_reservation r WHERE r.uuid=$1 AND r.order_uuid=$2 AND r.shop_uuid=$3`,
      [scope.reservationUuid, scope.orderUuid, scope.shopUuid],
    );
    if (!row) throw new NotFoundException('Reservation not found');

    const result = plainToInstance(ReservationEntity, row, { excludeExtraneousValues: true });
    await validateOrReject(result);

    return result;
  }
}
