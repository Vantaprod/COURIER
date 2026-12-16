import { describe, it, expect, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { registerErrorHandler } from '../src/error-handler.js';
import { registerOpenApiRoutes } from '../src/openapi.js';

async function buildOpenApiApp(): Promise<FastifyInstance> {
  const Fastify = (await import('fastify')).default;
  const app = Fastify({ logger: false });
  registerErrorHandler(app);
  registerOpenApiRoutes(app);
  await app.ready();
  return app;
}

describe('OpenAPI spec', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    if (app) await app.close();
    vi.restoreAllMocks();
  });

  it('serves GET /api/v1/openapi.json without auth', async () => {
    app = await buildOpenApiApp();

    const res = await app.inject({ method: 'GET', url: '/api/v1/openapi.json' });

    expect(res.statusCode).toBe(200);
    const doc = res.json();
    expect(doc.openapi).toMatch(/^3\.1\./);
    expect(doc.info.title).toBe('COURIER API');
    expect(typeof doc.paths).toBe('object');
    expect(doc.components.securitySchemes.partnerApiKey).toBeDefined();
  });

  it('documents every partner route, public tracking, and ops endpoints', async () => {
    app = await buildOpenApiApp();

    const res = await app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
    const { paths } = res.json();

    expect(paths['/api/v1/health'].get).toBeDefined();
    expect(paths['/api/v1/partners/me'].get).toBeDefined();
    expect(paths['/api/v1/keys'].get).toBeDefined();
    expect(paths['/api/v1/keys'].post).toBeDefined();
    expect(paths['/api/v1/keys/{id}'].delete).toBeDefined();
    expect(paths['/api/v1/quotes'].post).toBeDefined();
    expect(paths['/api/v1/quotes/{id}'].get).toBeDefined();
    expect(paths['/api/v1/quotes/{id}/accept'].post).toBeDefined();
    expect(paths['/api/v1/shipments'].get).toBeDefined();
    expect(paths['/api/v1/shipments'].post).toBeDefined();
    expect(paths['/api/v1/shipments/{id}'].get).toBeDefined();
    expect(paths['/api/v1/shipments/{id}/tracking'].get).toBeDefined();
    expect(paths['/api/v1/shipments/{id}/events'].post).toBeDefined();
    expect(paths['/api/v1/shipments/{id}/cancel'].post).toBeDefined();
    expect(paths['/api/v1/shipments/{id}/proof-of-delivery'].get).toBeDefined();
    expect(paths['/api/v1/shipments/{id}/proof-of-delivery'].post).toBeDefined();
    expect(paths['/api/v1/driver/location'].post).toBeDefined();
    expect(paths['/api/v1/webhooks'].get).toBeDefined();
    expect(paths['/api/v1/webhooks'].post).toBeDefined();
    expect(paths['/api/v1/webhooks/{id}'].delete).toBeDefined();
    expect(paths['/api/v1/webhooks/{id}/deliveries'].get).toBeDefined();
    expect(paths['/api/v1/public/tracking/{trackingCode}'].get).toBeDefined();
    expect(paths['/healthz'].get).toBeDefined();
    expect(paths['/readyz'].get).toBeDefined();
  });

  it('marks partner API operations as partnerApiKey-secured and public tracking as anonymous', async () => {
    app = await buildOpenApiApp();

    const res = await app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
    const { paths, components } = res.json();

    expect(components.securitySchemes.partnerApiKey).toMatchObject({ type: 'apiKey', in: 'header', name: 'x-api-key' });
    expect(paths['/api/v1/quotes'].post.security).toEqual([{ partnerApiKey: [] }]);
    expect(paths['/api/v1/keys'].post.security).toEqual([{ partnerApiKey: [] }]);
    expect(paths['/api/v1/public/tracking/{trackingCode}'].get.security).toBeUndefined();
    expect(paths['/healthz'].get.security).toBeUndefined();
  });
});
