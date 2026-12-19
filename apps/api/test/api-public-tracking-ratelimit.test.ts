import { describe, it, expect, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { registerErrorHandler } from '../src/error-handler.js';
import { registerPublicTrackingRoutes } from '../src/public-tracking.js';
import { installPoolMock } from './mock-pool.js';

const DELIVERY_ID = '33333333-3333-4333-8333-333333333333';
const URL_OK = '/api/v1/public/tracking/CR-ABC123';

async function buildRateLimitedApp(): Promise<FastifyInstance> {
  const Fastify = (await import('fastify')).default;
  const rateLimit = (await import('@fastify/rate-limit')).default;
  const app = Fastify({ logger: false, trustProxy: false });
  registerErrorHandler(app);
  await app.register(rateLimit, { global: false });
  registerPublicTrackingRoutes(app);
  await app.ready();
  return app;
}

function seedFound() {
  installPoolMock({
    shipmentRows: [{ deliveryId: DELIVERY_ID, state: 'IN_TRANSIT', trackingCode: 'CR-ABC123' }],
    eventRows: [],
  });
}

describe('public shipment tracking rate limit', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    vi.restoreAllMocks();
  });

  it('allows 20 requests per minute from one IP then returns 429 with retry-after', async () => {
    seedFound();
    app = await buildRateLimitedApp();

    for (let i = 0; i < 20; i++) {
      const res = await app.inject({
        method: 'GET',
        url: URL_OK,
        remoteAddress: '198.51.100.1',
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['x-ratelimit-limit']).toBe('20');
    }

    const blocked = await app.inject({
      method: 'GET',
      url: URL_OK,
      remoteAddress: '198.51.100.1',
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(blocked.json()).toBeTruthy();
  });

  it('keeps separate buckets per IP address', async () => {
    seedFound();
    app = await buildRateLimitedApp();

    for (let i = 0; i < 20; i++) {
      const res = await app.inject({
        method: 'GET',
        url: URL_OK,
        remoteAddress: '198.51.100.1',
      });
      expect(res.statusCode).toBe(200);
    }

    const blocked = await app.inject({
      method: 'GET',
      url: URL_OK,
      remoteAddress: '198.51.100.1',
    });
    expect(blocked.statusCode).toBe(429);

    const otherIp = await app.inject({
      method: 'GET',
      url: URL_OK,
      remoteAddress: '198.51.100.2',
    });
    expect(otherIp.statusCode).toBe(200);
  });

  it('counts 404 responses toward the same bucket', async () => {
    installPoolMock({ shipmentRows: [], eventRows: [] });
    app = await buildRateLimitedApp();

    for (let i = 0; i < 20; i++) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/public/tracking/CR-NOPE00',
        remoteAddress: '198.51.100.3',
      });
      expect(res.statusCode).toBe(404);
    }

    const blocked = await app.inject({
      method: 'GET',
      url: '/api/v1/public/tracking/CR-NOPE00',
      remoteAddress: '198.51.100.3',
    });
    expect(blocked.statusCode).toBe(429);
  });
});
