import { describe, it, expect, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { registerErrorHandler } from '../src/error-handler.js';
import { registerPublicTrackingRoutes } from '../src/public-tracking.js';
import { installPoolMock } from './mock-pool.js';

const DELIVERY_ID = '33333333-3333-4333-8333-333333333333';

async function buildPublicApp(): Promise<FastifyInstance> {
  const Fastify = (await import('fastify')).default;
  const app = Fastify({ logger: false });
  registerErrorHandler(app);
  registerPublicTrackingRoutes(app);
  await app.ready();
  return app;
}

describe('public shipment tracking', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    if (app) await app.close();
    vi.restoreAllMocks();
  });

  it('returns tracking code, state, and timeline without authentication', async () => {
    installPoolMock({
      shipmentRows: [{ deliveryId: DELIVERY_ID, state: 'IN_TRANSIT', trackingCode: 'CR-ABC123' }],
      eventRows: [
        { eventType: 'DELIVERY_CREATED', fromState: null, toState: 'CREATED', recordedAt: new Date('2026-01-01T10:00:00Z') },
        { eventType: 'DELIVERY_STATE_CHANGED', fromState: 'CREATED', toState: 'IN_TRANSIT', recordedAt: new Date('2026-01-01T12:00:00Z') },
      ],
    });
    app = await buildPublicApp();

    const res = await app.inject({ method: 'GET', url: '/api/v1/public/tracking/CR-ABC123' });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['state', 'timeline', 'trackingCode']);
    expect(body.trackingCode).toBe('CR-ABC123');
    expect(body.state).toBe('IN_TRANSIT');
    expect(body.timeline).toHaveLength(2);
    expect(body.timeline[0]).toMatchObject({ eventType: 'DELIVERY_CREATED', fromState: null, toState: 'CREATED' });
    expect(body.timeline[1]).toMatchObject({ fromState: 'CREATED', toState: 'IN_TRANSIT' });
  });

  it('never exposes addresses, contacts, coordinates, rider identity, or internal ids', async () => {
    installPoolMock({
      shipmentRows: [{ deliveryId: DELIVERY_ID, state: 'DELIVERED', trackingCode: 'CR-PRIV01' }],
      eventRows: [],
    });
    app = await buildPublicApp();

    const res = await app.inject({ method: 'GET', url: '/api/v1/public/tracking/CR-PRIV01' });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['state', 'timeline', 'trackingCode']);
    for (const forbidden of ['pickupAddress', 'destinationAddress', 'pickup', 'destination', 'rider', 'latitude', 'longitude', 'deliveryId', 'shipmentId']) {
      expect(body).not.toHaveProperty(forbidden);
    }
  });

  it('normalizes lowercase codes to uppercase before lookup', async () => {
    const spy = installPoolMock({
      shipmentRows: [{ deliveryId: DELIVERY_ID, state: 'CREATED', trackingCode: 'CR-ABC123' }],
      eventRows: [],
    });
    app = await buildPublicApp();

    const res = await app.inject({ method: 'GET', url: '/api/v1/public/tracking/cr-abc123' });

    expect(res.statusCode).toBe(200);
    const lookup = spy.mock.calls.find(
      (call) => String(call[0]).includes('FROM shipments s') && String(call[0]).includes('JOIN deliveries d'),
    );
    expect(lookup?.[1]).toEqual(['CR-ABC123']);
  });

  it('returns 404 when the tracking code does not exist', async () => {
    installPoolMock({ shipmentRows: [], eventRows: [] });
    app = await buildPublicApp();

    const res = await app.inject({ method: 'GET', url: '/api/v1/public/tracking/CR-NOPE00' });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'NOT_FOUND' });
  });

  it('returns 400 for malformed tracking codes', async () => {
    installPoolMock({});
    app = await buildPublicApp();

    const tooLong = await app.inject({ method: 'GET', url: '/api/v1/public/tracking/' + 'A'.repeat(41) });
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json()).toMatchObject({ error: 'INVALID_TRACKING_CODE' });

    const badChars = await app.inject({ method: 'GET', url: '/api/v1/public/tracking/CR_BAD!' });
    expect(badChars.statusCode).toBe(400);
  });
});
