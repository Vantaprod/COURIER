import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
} from './mock-pool.js';

describe('API v1 tenant isolation', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    const built = await buildApiApp();
    app = built.app;
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('GET /shipments/:id returns 404 when partner has no access', async () => {
    // Authorized partner, but the shipment lookup returns no rows
    // (simulates: shipment exists but belongs to another partner)
    installPoolMock({
      keyLookup: { partner: TEST_PARTNER },
      shipmentRows: [],
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/shipments/CR-TEST-0001',
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'NOT_FOUND' });
  });

  it('GET /shipments/:id/tracking returns 404 when partner has no access', async () => {
    installPoolMock({
      keyLookup: { partner: TEST_PARTNER },
      shipmentRows: [],
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/shipments/CR-TEST-0001/tracking',
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'NOT_FOUND' });
  });

  it('POST /shipments/:id/events returns 404 when partner has no access', async () => {
    installPoolMock({
      keyLookup: { partner: TEST_PARTNER },
      shipmentRows: [],
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/shipments/CR-TEST-0001/events',
      headers: {
        Authorization: `Bearer ${TEST_API_KEY}`,
        'Content-Type': 'application/json',
      },
      payload: JSON.stringify({ state: 'CONFIRMED' }),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'NOT_FOUND' });
  });

  it('POST /driver/location returns 403 when partner has no access to delivery', async () => {
    installPoolMock({
      keyLookup: { partner: TEST_PARTNER },
      deliveryRows: [],
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/driver/location',
      headers: {
        Authorization: `Bearer ${TEST_API_KEY}`,
        'Content-Type': 'application/json',
      },
      payload: JSON.stringify({
        eventId: randomUUID(),
        deliveryId: randomUUID(),
        riderId: randomUUID(),
        latitude: 37.422,
        longitude: -122.084,
        accuracyMeters: 10,
        recordedAt: new Date().toISOString(),
      }),
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: 'FORBIDDEN' });
  });

  it('GET /shipments/:id query filters by partner_id and passes the partner id as param', async () => {
    // Regression: verify the SQL WHERE clause includes partner_id = $1
    // and the parameter array contains the authenticated partner's ID.
    const spy = installPoolMock({
      keyLookup: { partner: TEST_PARTNER },
      shipmentRows: [],
    });

    await app.inject({
      method: 'GET',
      url: '/api/v1/shipments/CR-TEST-0001',
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });

    const shipmentQueries = spy.mock.calls.filter((call) => {
      const sql = String(call[0]);
      return sql.includes('FROM shipments s') && sql.includes('JOIN deliveries d');
    });

    expect(shipmentQueries.length).toBeGreaterThan(0);
    const sql = String(shipmentQueries[0][0]);
    expect(sql).toContain('partner_id = $1');

    const params = shipmentQueries[0][1] as unknown[];
    expect(params[0]).toBe(TEST_PARTNER.id);
  });
});