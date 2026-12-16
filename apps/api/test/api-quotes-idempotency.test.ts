import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
  type IdempotencyStore,
  type QuoteStore,
  type QuoteRecord,
} from './mock-pool.js';

const AUTH = 'Bearer ' + TEST_API_KEY;

const QUOTE_BODY = JSON.stringify({
  pickupAddress: 'Victoria Island, Lagos',
  destinationAddress: 'Ikeja, Lagos',
  weightKg: 5,
  size: 'M',
});

const DIFFERENT_QUOTE_BODY = JSON.stringify({
  pickupAddress: 'Victoria Island, Lagos',
  destinationAddress: 'Ikeja, Lagos',
  weightKg: 7,
  size: 'M',
});

function seedQuote(overrides: Partial<QuoteRecord> = {}): QuoteRecord {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    partnerId: TEST_PARTNER.id,
    pickupAddress: 'Pickup Street',
    pickupLatitude: 6.5,
    pickupLongitude: 3.4,
    destinationAddress: 'Destination Avenue',
    destinationLatitude: 6.6,
    destinationLongitude: 3.5,
    weightKg: 5,
    size: 'S',
    distanceMeters: 25000,
    durationSeconds: 1800,
    currency: 'NGN',
    baseFeeMinor: 50000,
    distanceFeeMinor: 300000,
    weightFeeMinor: 20000,
    subtotalMinor: 370000,
    sizeMultiplierBps: 10000,
    totalMinor: 370000,
    expiresAt: new Date(Date.now() + 3600000),
    acceptedAt: null,
    acceptedShipmentId: null,
    createdAt: new Date(),
    ...overrides,
  };
}

describe('API quotations idempotency', () => {
  let app: FastifyInstance;
  let built: Awaited<ReturnType<typeof buildApiApp>>;

  beforeEach(async () => {
    built = await buildApiApp();
    app = built.app;
    built.mockMaps.geocode.mockImplementation(async (addr: string) => ({
      latitude: 6.5244,
      longitude: 3.3792,
      formattedAddress: addr,
      providerPlaceId: 'place-1',
    }));
    built.mockMaps.route.mockResolvedValue({
      distanceMeters: 25000,
      durationSeconds: 1800,
      encodedPolyline: 'abc',
    });
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('replays a cached quote for the same Idempotency-Key and body', async () => {
    const quoteStore: QuoteStore = new Map();
    const idempotencyStore: IdempotencyStore = new Map();
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } }, { quoteStore, idempotencyStore });

    const headers = {
      Authorization: AUTH,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'quote-replay-001',
    };

    const first = await app.inject({ method: 'POST', url: '/api/v1/quotes', headers, payload: QUOTE_BODY });
    expect(first.statusCode).toBe(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const second = await app.inject({ method: 'POST', url: '/api/v1/quotes', headers, payload: QUOTE_BODY });
    expect(second.statusCode).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.json()).toEqual(first.json());
    expect(quoteStore.size).toBe(1);
    // geocode runs only for the first (real) execution — 2 addresses
    expect(built.mockMaps.geocode).toHaveBeenCalledTimes(2);
  });

  it('returns 422 when the same Idempotency-Key is reused with a different body', async () => {
    const quoteStore: QuoteStore = new Map();
    const idempotencyStore: IdempotencyStore = new Map();
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } }, { quoteStore, idempotencyStore });

    const headers = {
      Authorization: AUTH,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'quote-mismatch-001',
    };

    const first = await app.inject({ method: 'POST', url: '/api/v1/quotes', headers, payload: QUOTE_BODY });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({ method: 'POST', url: '/api/v1/quotes', headers, payload: DIFFERENT_QUOTE_BODY });
    expect(second.statusCode).toBe(422);
    expect(second.json()).toMatchObject({ error: 'IDEMPOTENCY_KEY_MISMATCH' });
    expect(quoteStore.size).toBe(1);
  });

  it('replays quote acceptance without creating a second shipment', async () => {
    const quote = seedQuote();
    const quoteStore: QuoteStore = new Map([[quote.id, quote]]);
    const idempotencyStore: IdempotencyStore = new Map();
    const spy = installPoolMock({ keyLookup: { partner: TEST_PARTNER } }, { quoteStore, idempotencyStore });

    const headers = {
      Authorization: AUTH,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'accept-replay-001',
    };
    const payload = JSON.stringify({ externalOrderReference: 'ORDER-1' });
    const url = '/api/v1/quotes/' + quote.id + '/accept';

    const first = await app.inject({ method: 'POST', url, headers, payload });
    expect(first.statusCode).toBe(201);
    expect(first.json().trackingCode).toMatch(/^CR-/);

    const second = await app.inject({ method: 'POST', url, headers, payload });
    expect(second.statusCode).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.json()).toEqual(first.json());

    const shipmentInserts = spy.mock.calls.filter((call) => String(call[0]).includes('INSERT INTO shipments'));
    expect(shipmentInserts).toHaveLength(1);
    expect(quoteStore.get(quote.id)!.acceptedAt).not.toBeNull();
  });

  it('creates distinct quotes when no Idempotency-Key header is sent', async () => {
    const quoteStore: QuoteStore = new Map();
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } }, { quoteStore });

    const headers = { Authorization: AUTH, 'Content-Type': 'application/json' };

    const first = await app.inject({ method: 'POST', url: '/api/v1/quotes', headers, payload: QUOTE_BODY });
    const second = await app.inject({ method: 'POST', url: '/api/v1/quotes', headers, payload: QUOTE_BODY });

    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    expect(second.headers['idempotent-replayed']).toBeUndefined();
    expect(first.json().id).not.toBe(second.json().id);
    expect(quoteStore.size).toBe(2);
  });
});
