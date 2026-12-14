import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
} from './mock-pool.js';

describe('API error envelope', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    const built = await buildApiApp();
    app = built.app;
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('returns 400 with requestId on malformed JSON', async () => {
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/shipments/CR-TEST-0001/events',
      headers: {
        Authorization: `Bearer ${TEST_API_KEY}`,
        'Content-Type': 'application/json',
      },
      payload: 'not valid json',
    });

    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error).toBe('FST_ERR_CTP_INVALID_JSON_BODY');
    expect(typeof body.message).toBe('string');
    expect(body.requestId).toMatch(/^req-\d+$/);
  });

  it('returns 400 with requestId on empty JSON body', async () => {
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/shipments/CR-TEST-0001/events',
      headers: {
        Authorization: `Bearer ${TEST_API_KEY}`,
        'Content-Type': 'application/json',
      },
      payload: '',
    });

    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error).toBe('FST_ERR_CTP_EMPTY_JSON_BODY');
    expect(typeof body.message).toBe('string');
    expect(body.requestId).toMatch(/^req-\d+$/);
  });
});