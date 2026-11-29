import { ConflictException } from '@nestjs/common';

import { ReservationEvent } from '../enum/reservation-event.enum';
import { ReservationStatus } from '../enum/reservation-status.enum';

export class ReservationStateMachine {
  transition(status: ReservationStatus | null, event: ReservationEvent): ReservationStatus {
    switch (event) {
      case ReservationEvent.RESERVE:
        return status ?? ReservationStatus.ACTIVE;
      case ReservationEvent.ADJUST:
        if (status === ReservationStatus.ACTIVE) return ReservationStatus.ACTIVE;
        break;
      case ReservationEvent.RELEASE:
        if (status !== ReservationStatus.SETTLED) return ReservationStatus.RELEASED;
        break;
      case ReservationEvent.SETTLE:
        if (status === ReservationStatus.ACTIVE || status === ReservationStatus.SETTLED)
          return ReservationStatus.SETTLED;
        break;
    }

    throw new ConflictException('Reservation transition is not allowed');
  }
}
