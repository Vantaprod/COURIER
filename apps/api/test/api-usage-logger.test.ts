import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
} from './mock-pool.js';

describe('API usage logger', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    const built = await buildApiApp();
    app = built.app;
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('records an INSERT into api_usage_logs on authenticated request', async () => {
    const spy = installPoolMock({ keyLookup: { partner: TEST_PARTNER } });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });

    expect(res.statusCode).toBe(200);

    const insertCalls = spy.mock.calls.filter((call) =>
      String(call[0]).includes('INSERT INTO api_usage_logs'),
    );
    expect(insertCalls.length).toBe(1);

    const params = insertCalls[0][1] as unknown[];
    expect(params[0]).toBe(TEST_PARTNER.id);
    expect(String(params[1])).toContain('health');
    expect(params[2]).toBe('GET');
    expect(params[3]).toBe(200);
    expect(typeof params[4]).toBe('number');
    expect(params[4] as number).toBeGreaterThanOrEqual(0);
  });

  it('does not record usage on unauthenticated request', async () => {
    const spy = installPoolMock({ keyLookup: null });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
    });

    expect(res.statusCode).toBe(401);

    const insertCalls = spy.mock.calls.filter((call) =>
      String(call[0]).includes('INSERT INTO api_usage_logs'),
    );
    expect(insertCalls.length).toBe(0);
  });
});