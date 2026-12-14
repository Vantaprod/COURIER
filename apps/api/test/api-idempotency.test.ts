import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
  type IdempotencyStore,
} from './mock-pool.js';

const TRACKING_CODE = 'CR-TEST-0001';
const TEST_DELIVERY_ID = '33333333-3333-4333-8333-333333333333';
const INITIAL_STATE = 'CONFIRMED';
const NEXT_STATE = 'SEARCHING_FOR_RIDER';

describe('API idempotency', () => {
  let app: FastifyInstance;
  let idemStore: IdempotencyStore;

  beforeEach(async () => {
    idemStore = new Map();
    const built = await buildApiApp();
    app = built.app;
    installPoolMock(
      {
        keyLookup: { partner: TEST_PARTNER },
        shipmentRows: [{
          deliveryId: TEST_DELIVERY_ID,
          state: INITIAL_STATE,
          riderId: null,
        }],
      },
      { idempotencyStore: idemStore },
    );
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  const VALID_BODY = JSON.stringify({ state: NEXT_STATE });

  function headers(key: string) {
    return {
      Authorization: `Bearer ${TEST_API_KEY}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    };
  }

  it('first call with Idempotency-Key succeeds without replay header', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/shipments/${TRACKING_CODE}/events`,
      headers: headers('idem-test-001'),
      payload: VALID_BODY,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['idempotent-replayed']).toBeUndefined();
    expect(res.json()).toMatchObject({
      state: NEXT_STATE,
      previousState: INITIAL_STATE,
    });
  });

  it('second call with same key and body replays cached response', async () => {
    const firstRes = await app.inject({
      method: 'POST',
      url: `/api/v1/shipments/${TRACKING_CODE}/events`,
      headers: headers('idem-test-002'),
      payload: VALID_BODY,
    });
    expect(firstRes.statusCode).toBe(200);

    const secondRes = await app.inject({
      method: 'POST',
      url: `/api/v1/shipments/${TRACKING_CODE}/events`,
      headers: headers('idem-test-002'),
      payload: VALID_BODY,
    });

    expect(secondRes.statusCode).toBe(200);
    expect(secondRes.headers['idempotent-replayed']).toBe('true');
    expect(secondRes.json()).toEqual(firstRes.json());
  });

  it('returns 422 when same key is reused with different body', async () => {
    await app.inject({
      method: 'POST',
      url: `/api/v1/shipments/${TRACKING_CODE}/events`,
      headers: headers('idem-test-003'),
      payload: VALID_BODY,
    });

    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/shipments/${TRACKING_CODE}/events`,
      headers: headers('idem-test-003'),
      payload: JSON.stringify({ state: 'CANCELLED' }),
    });

    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ error: 'IDEMPOTENCY_KEY_MISMATCH' });
  });

  it('different key runs handler fresh (no replay header)', async () => {
    await app.inject({
      method: 'POST',
      url: `/api/v1/shipments/${TRACKING_CODE}/events`,
      headers: headers('idem-key-A'),
      payload: VALID_BODY,
    });

    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/shipments/${TRACKING_CODE}/events`,
      headers: headers('idem-key-B'),
      payload: VALID_BODY,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['idempotent-replayed']).toBeUndefined();
  });
});