import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from '@jest/globals';

import { ReservationEvent } from '../enum/reservation-event.enum';
import { ReservationStatus } from '../enum/reservation-status.enum';
import { ReservationStateMachine } from './reservation-state-machine';

describe('Reservation FSM', () => {
  const machine = new ReservationStateMachine();

  it.each([
    [null, ReservationEvent.RESERVE, ReservationStatus.ACTIVE],
    [null, ReservationEvent.RELEASE, ReservationStatus.RELEASED],
    [ReservationStatus.ACTIVE, ReservationEvent.RESERVE, ReservationStatus.ACTIVE],
    [ReservationStatus.ACTIVE, ReservationEvent.ADJUST, ReservationStatus.ACTIVE],
    [ReservationStatus.ACTIVE, ReservationEvent.SETTLE, ReservationStatus.SETTLED],
    [ReservationStatus.ACTIVE, ReservationEvent.RELEASE, ReservationStatus.RELEASED],
    [ReservationStatus.SETTLED, ReservationEvent.RESERVE, ReservationStatus.SETTLED],
    [ReservationStatus.SETTLED, ReservationEvent.SETTLE, ReservationStatus.SETTLED],
    [ReservationStatus.RELEASED, ReservationEvent.RESERVE, ReservationStatus.RELEASED],
    [ReservationStatus.RELEASED, ReservationEvent.RELEASE, ReservationStatus.RELEASED],
  ])('%s + %s → %s', (status, event, expected) => {
    expect(machine.transition(status as ReservationStatus | null, event as ReservationEvent)).toBe(expected);
  });

  it.each([
    [null, ReservationEvent.SETTLE],
    [null, ReservationEvent.ADJUST],
    [ReservationStatus.SETTLED, ReservationEvent.ADJUST],
    [ReservationStatus.RELEASED, ReservationEvent.ADJUST],
    [ReservationStatus.RELEASED, ReservationEvent.SETTLE],
    [ReservationStatus.SETTLED, ReservationEvent.RELEASE],
  ])('rejects %s + %s', (status, event) => {
    expect(() => machine.transition(status as ReservationStatus | null, event as ReservationEvent)).toThrow(
      ConflictException,
    );
  });
});
