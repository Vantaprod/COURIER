import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
} from './mock-pool.js';

describe('API v1 authentication', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    const built = await buildApiApp();
    app = built.app;
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('returns 401 when no API key is provided', async () => {
    const spy = installPoolMock({ keyLookup: null });

    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'UNAUTHENTICATED' });
    // Auth should reject before any DB query
    expect(spy).not.toHaveBeenCalled();
  });

  it('returns 401 when API key is invalid (not found in DB)', async () => {
    installPoolMock({ keyLookup: null });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { Authorization: 'Bearer cr_test_this_key_does_not_exist_000000' },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'INVALID_API_KEY' });
  });

  it('returns 200 when API key is valid', async () => {
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(body.partner).toMatchObject({ id: TEST_PARTNER.id, name: TEST_PARTNER.name });
  });

  it('accepts x-api-key header as alternative to Authorization', async () => {
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { 'x-api-key': TEST_API_KEY },
    });

    expect(res.statusCode).toBe(200);
  });

  it('returns 401 before parsing body when auth fails on malformed JSON', async () => {
    // Regression test for the 400-bypass we fixed: auth is in onRequest,
    // so it runs before body parse. Malformed JSON + invalid key → 401, not 400.
    installPoolMock({ keyLookup: null });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/shipments/CR-TEST-0001/events',
      headers: {
        Authorization: 'Bearer cr_test_this_key_does_not_exist_000000',
        'Content-Type': 'application/json',
      },
      payload: 'not valid json',
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'INVALID_API_KEY' });
  });
});