import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  canTransition,
  isLocationSharingState,
  isTerminalState,
} from './delivery-state.js';
import { validateLocationEvent } from './location-validation.js';

describe('delivery lifecycle', () => {
  it('accepts valid progress and return transitions', () => {
    expect(canTransition('CONFIRMED', 'SEARCHING_FOR_RIDER')).toBe(true);
    expect(canTransition('IN_TRANSIT', 'RIDER_ARRIVED_AT_DESTINATION')).toBe(true);
    expect(canTransition('FAILED', 'RETURN_REQUESTED')).toBe(true);
    expect(isLocationSharingState('IN_TRANSIT')).toBe(true);
    expect(isLocationSharingState('DELIVERED')).toBe(false);
    expect(isTerminalState('CANCELLED')).toBe(true);
  });

  it('rejects skipping required custody steps and reopening terminal deliveries', () => {
    expect(canTransition('RIDER_ASSIGNED', 'DELIVERED')).toBe(false);
    expect(canTransition('DELIVERED', 'IN_TRANSIT')).toBe(false);
    expect(() => assertTransition('RIDER_ASSIGNED', 'DELIVERED')).toThrow(
      'Invalid delivery transition',
    );
  });
});

describe('GPS event validation', () => {
  const now = new Date('2026-01-01T12:00:00.000Z');
  const validEvent = {
    eventId: '4c4a49fa-9fd8-4d15-a5b1-b91ae4c7fce0',
    latitude: 51.5074,
    longitude: -0.1278,
    accuracyMeters: 10,
    recordedAt: '2026-01-01T11:59:50.000Z',
  };

  it('accepts fresh, accurate GPS events', () => {
    expect(validateLocationEvent(validEvent, now)).toBeNull();
  });

  it('rejects stale timestamps, poor accuracy, and replayed movement', () => {
    expect(
      validateLocationEvent(
        { ...validEvent, recordedAt: '2026-01-01T11:00:00.000Z' },
        now,
      ),
    ).toContain('too old');
    expect(
      validateLocationEvent({ ...validEvent, accuracyMeters: 250 }, now),
    ).toContain('accuracy');
    expect(
      validateLocationEvent(
        validEvent,
        now,
        {
          latitude: 51.5074,
          longitude: -0.1278,
          recordedAt: new Date('2026-01-01T11:59:55.000Z'),
        },
      ),
    ).toContain('must advance');
  });

  it('rejects implausible coordinate jumps', () => {
    expect(
      validateLocationEvent(
        { ...validEvent, latitude: 52.0 },
        now,
        {
          latitude: 51.5074,
          longitude: -0.1278,
          recordedAt: new Date('2026-01-01T11:59:40.000Z'),
        },
      ),
    ).toContain('exceeds');
  });
});
