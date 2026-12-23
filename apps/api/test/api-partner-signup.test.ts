import { describe, it, expect, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { registerErrorHandler } from '../src/error-handler.js';
import { registerPartnerSignupRoutes } from '../src/partner-signup.js';
import { registerAdminPartnerRoutes } from '../src/admin-partners.js';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
  type PartnerStore,
  type ApiKeyStore,
} from './mock-pool.js';

type TestRole = 'CUSTOMER' | 'RIDER' | 'DISPATCHER' | 'ADMIN';

async function buildSignupApp(): Promise<FastifyInstance> {
  const Fastify = (await import('fastify')).default;
  const rateLimit = (await import('@fastify/rate-limit')).default;
  const app = Fastify({ logger: false });
  await app.register(rateLimit, { global: false });
  registerErrorHandler(app);
  registerPartnerSignupRoutes(app);
  await app.ready();
  return app;
}

async function buildAdminPartnerApp(role: TestRole = 'ADMIN'): Promise<FastifyInstance> {
  const Fastify = (await import('fastify')).default;
  const app = Fastify({ logger: false });
  registerErrorHandler(app);
  app.decorateRequest('principal', null);
  const requireRoles = (...roles: TestRole[]) =>
    async (request: { principal?: unknown }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
      request.principal = { id: 'admin-1', email: 'admin@example.com', fullName: 'Admin', role };
      if (!roles.includes(role)) {
        reply.code(403).send({ error: 'FORBIDDEN', message: 'This action is not permitted.' });
      }
    };
  registerAdminPartnerRoutes(app, { requireRoles: requireRoles as never });
  await app.ready();
  return app;
}

describe('partner signup', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    if (app) await app.close();
    vi.restoreAllMocks();
  });

  it('creates a sandbox partner with a hashed test key returned once', async () => {
    const partnerStore: PartnerStore = new Map();
    const apiKeyStore: ApiKeyStore = new Map();
    installPoolMock({}, { partnerStore, apiKeyStore });
    app = await buildSignupApp();

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/partners/signup',
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify({ name: 'Acme Logistics', email: 'ops@acme.test' }),
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.partner).toMatchObject({
      name: 'Acme Logistics',
      email: 'ops@acme.test',
      status: 'SANDBOX',
    });
    expect(body.apiKey).toMatch(/^cr_test_/);
    expect(body.environment).toBe('test');
    expect(body.keyPrefix).toBe(body.apiKey.slice(0, 16));
    expect(body.note).toContain('cannot be retrieved again');
    expect(partnerStore.size).toBe(1);
    const keyRecord = Array.from(apiKeyStore.values())[0]!;
    expect(keyRecord.hash).not.toBe(body.apiKey);
    expect(keyRecord.hash).toHaveLength(64);
    expect(keyRecord.environment).toBe('test');
  });

  it('rejects duplicate partner emails safely', async () => {
    const partnerStore: PartnerStore = new Map();
    installPoolMock({}, { partnerStore });
    app = await buildSignupApp();

    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/partners/signup',
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify({ name: 'Acme Logistics', email: 'ops@acme.test' }),
    });
    expect(first.statusCode).toBe(201);

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/v1/partners/signup',
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify({ name: 'Acme Duplicate', email: 'OPS@ACME.TEST' }),
    });

    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ error: 'PARTNER_EMAIL_IN_USE' });
    expect(partnerStore.size).toBe(1);
  });

  it('validates signup payloads', async () => {
    installPoolMock({}, { partnerStore: new Map() });
    app = await buildSignupApp();

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/partners/signup',
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify({ name: 'A', email: 'not-an-email' }),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'INVALID_REQUEST' });
  });
});

describe('admin partner approval', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    if (app) await app.close();
    vi.restoreAllMocks();
  });

  it('lists partners and approves a sandbox partner for production', async () => {
    const partnerId = '11111111-1111-4111-8111-111111111111';
    const partnerStore: PartnerStore = new Map([
      [partnerId, {
        id: partnerId,
        name: 'Acme Logistics',
        email: 'ops@acme.test',
        status: 'SANDBOX',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      }],
    ]);
    installPoolMock({}, { partnerStore });
    app = await buildAdminPartnerApp('ADMIN');

    const list = await app.inject({ method: 'GET', url: '/admin/partners' });
    expect(list.statusCode).toBe(200);
    expect(list.json().partners[0]).toMatchObject({ id: partnerId, status: 'SANDBOX' });

    const approved = await app.inject({
      method: 'POST',
      url: `/admin/partners/${partnerId}/approve`,
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().partner).toMatchObject({ id: partnerId, status: 'PRODUCTION' });
    expect(partnerStore.get(partnerId)!.status).toBe('PRODUCTION');
  });

  it('returns 403 for non-admin roles', async () => {
    installPoolMock({}, { partnerStore: new Map() });
    app = await buildAdminPartnerApp('DISPATCHER');

    const res = await app.inject({ method: 'GET', url: '/admin/partners' });
    expect(res.statusCode).toBe(403);
  });
});

describe('production partner key gate', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    if (app) await app.close();
    vi.restoreAllMocks();
  });

  it('rejects live key creation for sandbox partners', async () => {
    const built = await buildApiApp();
    app = built.app;
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/keys',
      headers: {
        Authorization: `Bearer ${TEST_API_KEY}`,
        'Content-Type': 'application/json',
      },
      payload: JSON.stringify({ environment: 'live' }),
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: 'PRODUCTION_APPROVAL_REQUIRED' });
  });

  it('rejects live keys presented by sandbox partners', async () => {
    const built = await buildApiApp();
    app = built.app;
    installPoolMock({ keyLookup: { partner: TEST_PARTNER, environment: 'live' } });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'INVALID_API_KEY' });
  });
});