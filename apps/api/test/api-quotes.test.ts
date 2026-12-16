import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
  type QuoteStore,
  type QuoteRecord,
} from './mock-pool.js';

const AUTH = `Bearer ${TEST_API_KEY}`;

const VALID_BODY = JSON.stringify({
  pickupAddress: 'Victoria Island, Lagos',
  destinationAddress: 'Ikeja, Lagos',
  weightKg: 5,
  size: 'M',
});

function makeQuote(overrides: Partial<QuoteRecord> = {}): QuoteRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    partnerId: TEST_PARTNER.id,
    pickupAddress: 'A',
    pickupLatitude: 6.5,
    pickupLongitude: 3.4,
    destinationAddress: 'B',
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

describe('API quotations', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    const built = await buildApiApp();
    app = built.app;
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('POST /quotes returns 201 with a complete breakdown', async () => {
    const built = await buildApiApp();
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
    const quoteStore: QuoteStore = new Map();
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } }, { quoteStore });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
      payload: VALID_BODY,
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.id).toBeTruthy();
    expect(body.currency).toBe('NGN');
    expect(body.breakdown).toMatchObject({
      baseFeeMinor: 50_000,
      distanceFeeMinor: 300_000,
      weightFeeMinor: 20_000,
      subtotalMinor: 370_000,
      sizeMultiplierBps: 12_500,
      totalMinor: 462_500,
    });
    expect(quoteStore.size).toBe(1);
  });

  it('POST /quotes returns 400 for invalid payload', async () => {
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
      payload: JSON.stringify({
        pickupAddress: 'a',
        destinationAddress: 'b',
        weightKg: 5,
        size: 'XXL',
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('INVALID_REQUEST');
  });

  it('POST /quotes returns 503 when maps provider is not configured', async () => {
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
      payload: VALID_BODY,
    });

    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBe('MAPS_PROVIDER_NOT_CONFIGURED');
  });

  it('GET /quotes/:id returns own quote and 404 for another partner', async () => {
    const quoteStore: QuoteStore = new Map();
    const own = makeQuote({ id: '11111111-1111-4111-8111-111111111111' });
    const other = makeQuote({
      id: '22222222-2222-4222-8222-222222222222',
      partnerId: 'other-partner-id',
    });
    quoteStore.set(own.id, own);
    quoteStore.set(other.id, other);
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } }, { quoteStore });

    const ownRes = await app.inject({
      method: 'GET',
      url: `/api/v1/quotes/${own.id}`,
      headers: { Authorization: AUTH },
    });
    expect(ownRes.statusCode).toBe(200);
    expect(ownRes.json().id).toBe(own.id);

    const otherRes = await app.inject({
      method: 'GET',
      url: `/api/v1/quotes/${other.id}`,
      headers: { Authorization: AUTH },
    });
    expect(otherRes.statusCode).toBe(404);
  });

  it('POST /quotes/:id/accept creates shipment and marks quote accepted', async () => {
    const quoteStore: QuoteStore = new Map();
    const quote = makeQuote({ id: '33333333-3333-4333-8333-333333333333' });
    quoteStore.set(quote.id, quote);
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } }, { quoteStore });

    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/quotes/${quote.id}/accept`,
      headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
      payload: JSON.stringify({
        description: 'Parcel contents',
        externalOrderReference: 'ORDER-1',
      }),
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.quoteId).toBe(quote.id);
    expect(body.trackingCode).toMatch(/^CR-/);
    expect(body.state).toBe('CREATED');
    expect(quoteStore.get(quote.id)!.acceptedAt).not.toBeNull();
    expect(quoteStore.get(quote.id)!.acceptedShipmentId).toBeTruthy();
  });

  it('POST /quotes/:id/accept returns 409 for expired or already-accepted quotes', async () => {
    const quoteStore: QuoteStore = new Map();
    const expired = makeQuote({
      id: '44444444-4444-4444-8444-444444444444',
      expiresAt: new Date(Date.now() - 60000),
    });
    const accepted = makeQuote({
      id: '55555555-5555-4555-8555-555555555555',
      acceptedAt: new Date(),
      acceptedShipmentId: '66666666-6666-4666-8666-666666666666',
    });
    quoteStore.set(expired.id, expired);
    quoteStore.set(accepted.id, accepted);
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } }, { quoteStore });

    const expiredRes = await app.inject({
      method: 'POST',
      url: `/api/v1/quotes/${expired.id}/accept`,
      headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
      payload: '{}',
    });
    expect(expiredRes.statusCode).toBe(409);
    expect(expiredRes.json().error).toBe('QUOTE_EXPIRED');

    const acceptedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/quotes/${accepted.id}/accept`,
      headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
      payload: '{}',
    });
    expect(acceptedRes.statusCode).toBe(409);
    expect(acceptedRes.json().error).toBe('ALREADY_ACCEPTED');
  });
});