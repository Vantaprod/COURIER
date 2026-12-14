import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
  type WebhookStore,
} from './mock-pool.js';

describe('API v1 webhook subscriptions', () => {
  let app: FastifyInstance;
  let webhookStore: WebhookStore;

  beforeEach(async () => {
    webhookStore = new Map();
    const built = await buildApiApp();
    app = built.app;
    installPoolMock(
      { keyLookup: { partner: TEST_PARTNER } },
      { webhookStore },
    );
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  function authHeaders() {
    return {
      Authorization: `Bearer ${TEST_API_KEY}`,
      'Content-Type': 'application/json',
    };
  }

  it('POST /webhooks creates subscription and returns secret once', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks',
      headers: authHeaders(),
      payload: JSON.stringify({
        url: 'https://partner.example/webhooks',
        events: ['shipment.created', 'shipment.delivered'],
      }),
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.id).toBeTruthy();
    expect(body.url).toBe('https://partner.example/webhooks');
    expect(body.events).toEqual(['shipment.created', 'shipment.delivered']);
    expect(body.secret).toMatch(/^whsec_/);
    expect(body.note).toContain('cannot be retrieved');
    expect(webhookStore.size).toBe(1);
  });

  it('GET /webhooks lists subscriptions without exposing secrets', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks',
      headers: authHeaders(),
      payload: JSON.stringify({
        url: 'https://partner.example/webhooks',
        events: ['shipment.delivered'],
      }),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/webhooks',
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.webhooks).toHaveLength(1);
    expect(body.webhooks[0].secret).toBeUndefined();
    expect(body.webhooks[0].url).toBe('https://partner.example/webhooks');
    expect(body.webhooks[0].active).toBe(true);
  });

  it('DELETE /webhooks/:id removes own subscription', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks',
      headers: authHeaders(),
      payload: JSON.stringify({
        url: 'https://partner.example/webhooks',
        events: ['shipment.created'],
      }),
    });
    const id = created.json().id;

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/v1/webhooks/${id}`,
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });

    expect(res.statusCode).toBe(204);
    expect(webhookStore.size).toBe(0);
  });

  it('DELETE /webhooks/:id returns 404 for another partner subscription', async () => {
    webhookStore.set('sub-other', {
      id: 'sub-other',
      partnerId: '99999999-9999-4999-8999-999999999999',
      url: 'https://other.example/webhooks',
      secret: 'whsec_other',
      events: ['shipment.created'],
      active: true,
      createdAt: new Date(),
    });

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/v1/webhooks/sub-other',
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });

    expect(res.statusCode).toBe(404);
    expect(webhookStore.size).toBe(1); // unchanged
  });

  it('POST /webhooks rejects non-HTTPS url with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks',
      headers: authHeaders(),
      payload: JSON.stringify({
        url: 'http://example.com/webhooks',
        events: ['shipment.created'],
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('INVALID_REQUEST');
  });

  it('POST /webhooks rejects empty events array with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks',
      headers: authHeaders(),
      payload: JSON.stringify({
        url: 'https://partner.example/webhooks',
        events: [],
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('INVALID_REQUEST');
  });

  it('GET /webhooks/:id/deliveries returns empty list for new subscription', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks',
      headers: authHeaders(),
      payload: JSON.stringify({
        url: 'https://partner.example/webhooks',
        events: ['shipment.created'],
      }),
    });
    const id = created.json().id;

    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/webhooks/${id}/deliveries`,
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().deliveries).toEqual([]);
  });
});