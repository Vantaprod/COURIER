import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
} from './mock-pool.js';

const DELIVERY_ID = '77777777-7777-4777-8777-777777777777';
const SHIPMENT_ID = '88888888-8888-4888-8888-888888888888';
const AUTH = `Bearer ${TEST_API_KEY}`;

describe('Partner events proof requirement', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    const built = await buildApiApp();
    app = built.app;
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('rejects DELIVERED event when no proof-of-delivery row exists', async () => {
    installPoolMock({
      keyLookup: { partner: TEST_PARTNER },
      shipmentRows: [{
        deliveryId: DELIVERY_ID,
        state: 'RIDER_ARRIVED_AT_DESTINATION',
        riderId: null,
      }],
    });

    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/shipments/${SHIPMENT_ID}/events`,
      headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
      payload: JSON.stringify({ state: 'DELIVERED' }),
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'PROOF_REQUIRED' });
  });

  it('allows DELIVERED event when proof-of-delivery row exists', async () => {
    const proofStore = new Set<string>([DELIVERY_ID]);
    installPoolMock(
      {
        keyLookup: { partner: TEST_PARTNER },
        shipmentRows: [{
          deliveryId: DELIVERY_ID,
          state: 'RIDER_ARRIVED_AT_DESTINATION',
          riderId: null,
        }],
      },
      { proofStore },
    );

    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/shipments/${SHIPMENT_ID}/events`,
      headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
      payload: JSON.stringify({ state: 'DELIVERED' }),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      state: 'DELIVERED',
      previousState: 'RIDER_ARRIVED_AT_DESTINATION',
    });
  });
});
