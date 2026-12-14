import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
} from './mock-pool.js';

describe('API rate limiting', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.stubEnv('SANDBOX_RATE_LIMIT', '5');
    const built = await buildApiApp();
    app = built.app;
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } });
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('first request returns X-RateLimit headers with configured limit', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['x-ratelimit-limit']).toBe('5');
    expect(res.headers['x-ratelimit-remaining']).toBe('4');
    expect(res.headers['x-ratelimit-reset']).toMatch(/^\d+$/);
  });

  it('remaining count decrements to 0 on the 5th request', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/health',
        headers: { Authorization: `Bearer ${TEST_API_KEY}` },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['x-ratelimit-remaining']).toBe(String(4 - i));
    }
  });

  it('returns 429 with Retry-After after exceeding limit', async () => {
    // Exhaust the limit
    for (let i = 0; i < 5; i++) {
      await app.inject({
        method: 'GET',
        url: '/api/v1/health',
        headers: { Authorization: `Bearer ${TEST_API_KEY}` },
      });
    }

    // 6th request → 429
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });

    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ error: 'RATE_LIMIT_EXCEEDED', limit: 5 });
    expect(res.headers['retry-after']).toMatch(/^\d+$/);
  });
});