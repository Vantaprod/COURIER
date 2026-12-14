import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../src/db.js';
import { buildApiApp, installPoolMock } from './mock-pool.js';

describe('ops health endpoints', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    const built = await buildApiApp();
    app = built.app;
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('GET /healthz returns 200 without auth', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('GET /readyz returns 200 when DB SELECT 1 succeeds', async () => {
    // Default installPoolMock falls through to { rows: [], rowCount: 0 }
    // for unmatched queries — SELECT 1 doesn't throw, so readyz is 200.
    installPoolMock({});

    const res = await app.inject({ method: 'GET', url: '/readyz' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ready' });
  });

  it('GET /readyz returns 503 when DB query rejects', async () => {
    const spy = installPoolMock({});
    // Override for exactly the next call (readyz's SELECT 1)
    spy.mockImplementationOnce(() => Promise.reject(new Error('connection refused')));

    const res = await app.inject({ method: 'GET', url: '/readyz' });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'not_ready' });
  });

  it('GET /healthz does NOT require an API key (no partner context)', async () => {
    // No installPoolMock → real pool would be hit if any query ran.
    // healthz must not query at all. This also proves the endpoint is
    // outside the apiV1Plugin auth preHandler scope.
    const res = await app.inject({ method: 'GET', url: '/healthz' });

    expect(res.statusCode).toBe(200);
  });
});