import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
} from './mock-pool.js';

const AUTH = `Bearer ${TEST_API_KEY}`;

const SHIPMENT_ROWS = [
  {
    deliveryId: '11111111-1111-4111-8111-111111111111',
    shipmentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    trackingCode: 'CR-ONE001',
    state: 'IN_TRANSIT',
    externalOrderReference: 'ORDER-1',
    description: 'Parcel one',
    pickupAddress: 'Pickup A',
    destinationAddress: 'Destination A',
    createdAt: '2026-01-02T10:00:00.000Z',
    updatedAt: '2026-01-02T12:00:00.000Z',
  },
  {
    deliveryId: '22222222-2222-4222-8222-222222222222',
    shipmentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    trackingCode: 'CR-TWO002',
    state: 'CREATED',
    externalOrderReference: null,
    description: 'Parcel two',
    pickupAddress: 'Pickup B',
    destinationAddress: 'Destination B',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T12:00:00.000Z',
  },
];

function findQueries(spy: ReturnType<typeof installPoolMock>) {
  const calls = spy.mock.calls.map((call) => ({ sql: String(call[0]), params: call[1] as unknown[] | undefined }));
  const count = calls.find((c) => c.sql.includes('SELECT count(*)::text AS count') && c.sql.includes('FROM shipments s'));
  const list = calls.find((c) => c.sql.includes('FROM shipments s') && c.sql.includes('ORDER BY s.created_at DESC'));
  return { calls, count, list };
}

describe('GET /api/v1/shipments pagination and filtering', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    const built = await buildApiApp();
    app = built.app;
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('uses default limit 25 / offset 0 and reports total + hasMore', async () => {
    const spy = installPoolMock({
      keyLookup: { partner: TEST_PARTNER },
      shipmentRows: SHIPMENT_ROWS,
      shipmentTotal: 10,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/shipments',
      headers: { Authorization: AUTH },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.shipments).toHaveLength(2);
    expect(body.pagination).toEqual({
      total: 10,
      limit: 25,
      offset: 0,
      hasMore: true,
    });

    const { count, list } = findQueries(spy);
    expect(count).toBeDefined();
    expect(count!.sql).toContain('s.partner_id = $1');
    // the list route reuses the count params array and appends limit/offset after
    // the count query runs; the spy holds the reference, so slice the trailing two
    expect(count!.params!.slice(0, -2)).toEqual([TEST_PARTNER.id]);

    expect(list).toBeDefined();
    expect(list!.sql).toContain('s.partner_id = $1');
    expect(list!.sql).toContain('LIMIT $2 OFFSET $3');
    expect(list!.params).toEqual([TEST_PARTNER.id, 25, 0]);
  });

  it('honors custom limit and offset and computes hasMore at the boundary', async () => {
    const spy = installPoolMock({
      keyLookup: { partner: TEST_PARTNER },
      shipmentRows: SHIPMENT_ROWS,
      shipmentTotal: 10,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/shipments?limit=2&offset=8',
      headers: { Authorization: AUTH },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().pagination).toEqual({
      total: 10,
      limit: 2,
      offset: 8,
      hasMore: false,
    });

    const { list } = findQueries(spy);
    expect(list!.params).toEqual([TEST_PARTNER.id, 2, 8]);
  });

  it('filters by status and shifts the limit/offset placeholders', async () => {
    const spy = installPoolMock({
      keyLookup: { partner: TEST_PARTNER },
      shipmentRows: SHIPMENT_ROWS,
      shipmentTotal: 4,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/shipments?status=IN_TRANSIT&limit=5&offset=10',
      headers: { Authorization: AUTH },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().pagination).toEqual({
      total: 4,
      limit: 5,
      offset: 10,
      hasMore: false,
    });

    const { count, list } = findQueries(spy);
    expect(count!.sql).toContain('d.state::text = $2');
    expect(count!.params!.slice(0, -2)).toEqual([TEST_PARTNER.id, 'IN_TRANSIT']);

    expect(list!.sql).toContain('d.state::text = $2');
    expect(list!.sql).toContain('LIMIT $3 OFFSET $4');
    expect(list!.params).toEqual([TEST_PARTNER.id, 'IN_TRANSIT', 5, 10]);
  });

  it('rejects invalid limit, offset, and non-numeric values with 400 INVALID_QUERY', async () => {
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } });

    const cases = [
      { query: 'limit=0', path: 'limit' },
      { query: 'limit=101', path: 'limit' },
      { query: 'offset=-1', path: 'offset' },
      { query: 'limit=abc', path: 'limit' },
    ];

    for (const c of cases) {
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/shipments?${c.query}`,
        headers: { Authorization: AUTH },
      });

      expect(res.statusCode).toBe(400);
      const body = res.json();
      expect(body.error).toBe('INVALID_QUERY');
      expect(Array.isArray(body.issues)).toBe(true);
      expect(body.issues.some((issue: { path: string }) => issue.path === c.path)).toBe(true);
    }
  });
});
