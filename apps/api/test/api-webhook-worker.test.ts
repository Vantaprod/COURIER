import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { deliverOne, processWebhookDeliveries } from '../src/webhook-worker.js';
import { verifyWebhookSignature } from '../src/webhooks.js';
import {
  installPoolMock,
  TEST_PARTNER,
  type WebhookStore,
  type WebhookDeliveryStore,
} from './mock-pool.js';

const SUB_ID = 'sub-0001';
const DELIVERY_ID = 'd-0001';
const SECRET = 'whsec_test_secret_for_signing';

function makeDelivery(overrides: Partial<{ attemptCount: number; nextRetryAt: Date | null; completedAt: Date | null }> = {}) {
  return {
    id: DELIVERY_ID,
    subscriptionId: SUB_ID,
    eventId: 'evt_test_1',
    payload: {
      id: 'evt_test_1',
      type: 'shipment.delivered',
      createdAt: '2026-12-14T17:00:00.000Z',
      data: { deliveryId: '33333333-3333-4333-8333-333333333333', trackingCode: 'CR-TEST-0001' },
    },
    statusCode: null,
    attemptCount: overrides.attemptCount ?? 0,
    nextRetryAt: overrides.nextRetryAt === undefined ? new Date(Date.now() - 1000) : overrides.nextRetryAt,
    createdAt: new Date(),
    completedAt: overrides.completedAt === undefined ? null : overrides.completedAt,
  };
}

function makeSub(events = ['shipment.delivered']) {
  return {
    id: SUB_ID,
    partnerId: TEST_PARTNER.id,
    url: 'https://partner.example/webhooks',
    secret: SECRET,
    events,
    active: true,
    createdAt: new Date(),
  };
}

describe('deliverOne (unit)', () => {
  let webhookStore: WebhookStore;
  let webhookDeliveryStore: WebhookDeliveryStore;
  let origFetch: typeof fetch;

  beforeEach(() => {
    webhookStore = new Map();
    webhookDeliveryStore = new Map();
    origFetch = globalThis.fetch;
  });

  afterEach(() => {
    (globalThis as { fetch: typeof fetch }).fetch = origFetch;
    vi.restoreAllMocks();
  });

  it('marks completed on 2xx response and increments attempt_count', async () => {
    const delivery = makeDelivery();
    webhookStore.set(SUB_ID, makeSub());
    webhookDeliveryStore.set(`${SUB_ID}:${delivery.eventId}`, delivery);
    installPoolMock({}, { webhookStore, webhookDeliveryStore });

    (globalThis as { fetch: typeof fetch }).fetch = vi.fn().mockResolvedValue(new Response('ok', { status: 200 })) as typeof fetch;

    const result = await deliverOne({
      id: DELIVERY_ID,
      subscriptionId: SUB_ID,
      eventId: delivery.eventId,
      payload: delivery.payload,
      attemptCount: 0,
      url: 'https://partner.example/webhooks',
      secret: SECRET,
    });

    expect(result.succeeded).toBe(true);
    expect(result.statusCode).toBe(200);
    expect(delivery.completedAt).not.toBeNull();
    expect(delivery.attemptCount).toBe(1);
    expect(delivery.statusCode).toBe(200);
  });

  it('schedules retry with 60s backoff on 500 response (attempt 1)', async () => {
    const delivery = makeDelivery();
    webhookStore.set(SUB_ID, makeSub());
    webhookDeliveryStore.set(`${SUB_ID}:${delivery.eventId}`, delivery);
    installPoolMock({}, { webhookStore, webhookDeliveryStore });

    (globalThis as { fetch: typeof fetch }).fetch = vi.fn().mockResolvedValue(new Response('err', { status: 500 })) as typeof fetch;

    const before = Date.now();
    const result = await deliverOne({
      id: DELIVERY_ID,
      subscriptionId: SUB_ID,
      eventId: delivery.eventId,
      payload: delivery.payload,
      attemptCount: 0,
      url: 'https://partner.example/webhooks',
      secret: SECRET,
    });

    expect(result.succeeded).toBe(false);
    expect(result.statusCode).toBe(500);
    expect(delivery.completedAt).toBeNull();
    expect(delivery.attemptCount).toBe(1);
    expect(delivery.nextRetryAt).not.toBeNull();
    // 60s from now (± a few seconds)
    expect(delivery.nextRetryAt!.getTime()).toBeGreaterThan(before + 55_000);
    expect(delivery.nextRetryAt!.getTime()).toBeLessThan(before + 65_000);
  });

  it('gives up after 5 attempts (next_retry_at = null)', async () => {
    const delivery = makeDelivery({ attemptCount: 4 });
    webhookStore.set(SUB_ID, makeSub());
    webhookDeliveryStore.set(`${SUB_ID}:${delivery.eventId}`, delivery);
    installPoolMock({}, { webhookStore, webhookDeliveryStore });

    (globalThis as { fetch: typeof fetch }).fetch = vi.fn().mockResolvedValue(new Response('err', { status: 500 })) as typeof fetch;

    const result = await deliverOne({
      id: DELIVERY_ID,
      subscriptionId: SUB_ID,
      eventId: delivery.eventId,
      payload: delivery.payload,
      attemptCount: 4,
      url: 'https://partner.example/webhooks',
      secret: SECRET,
    });

    expect(result.succeeded).toBe(false);
    expect(delivery.attemptCount).toBe(5);
    expect(delivery.nextRetryAt).toBeNull();
    expect(delivery.completedAt).toBeNull();
  });

  it('signs payload with HMAC-SHA256 of timestamp.body in X-Courier-Signature header', async () => {
    const delivery = makeDelivery();
    webhookStore.set(SUB_ID, makeSub());
    webhookDeliveryStore.set(`${SUB_ID}:${delivery.eventId}`, delivery);
    installPoolMock({}, { webhookStore, webhookDeliveryStore });

    const fetchSpy = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    (globalThis as { fetch: typeof fetch }).fetch = fetchSpy as typeof fetch;

    await deliverOne({
      id: DELIVERY_ID,
      subscriptionId: SUB_ID,
      eventId: delivery.eventId,
      payload: delivery.payload,
      attemptCount: 0,
      url: 'https://partner.example/webhooks',
      secret: SECRET,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://partner.example/webhooks');
    expect(init.method).toBe('POST');

    const headers = init.headers as Record<string, string>;
    const sigHeader = headers['X-Courier-Signature'];
    expect(sigHeader).toBeDefined();

    // Parse: t=<unix>,v1=<hex>
    const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sigHeader);
    expect(match).not.toBeNull();
    const timestamp = match![1];
    const providedSig = match![2];

    // Independently compute HMAC over `${timestamp}.${body}`
    const body = init.body as string;
    const expectedSig = createHmac('sha256', SECRET).update(`${timestamp}.${body}`).digest('hex');

    expect(providedSig).toBe(expectedSig);
  });
});

describe('processWebhookDeliveries (batch)', () => {
  let webhookStore: WebhookStore;
  let webhookDeliveryStore: WebhookDeliveryStore;
  let origFetch: typeof fetch;

  beforeEach(() => {
    webhookStore = new Map();
    webhookDeliveryStore = new Map();
    origFetch = globalThis.fetch;
  });

  afterEach(() => {
    (globalThis as { fetch: typeof fetch }).fetch = origFetch;
    vi.restoreAllMocks();
  });

  it('processes due rows and skips future-scheduled or completed ones', async () => {
    const due = makeDelivery();
    const future = makeDelivery({ nextRetryAt: new Date(Date.now() + 300_000) });
    future.id = 'd-future';
    future.eventId = 'evt_future';
    const completed = makeDelivery({ completedAt: new Date() });
    completed.id = 'd-completed';
    completed.eventId = 'evt_completed';

    webhookStore.set(SUB_ID, makeSub());
    webhookDeliveryStore.set(`${SUB_ID}:${due.eventId}`, due);
    webhookDeliveryStore.set(`${SUB_ID}:${future.eventId}`, future);
    webhookDeliveryStore.set(`${SUB_ID}:${completed.eventId}`, completed);
    installPoolMock({}, { webhookStore, webhookDeliveryStore });

    (globalThis as { fetch: typeof fetch }).fetch = vi.fn().mockResolvedValue(new Response('ok', { status: 200 })) as typeof fetch;

    const result = await processWebhookDeliveries();

    expect(result.processed).toBe(1);
    expect(result.succeeded).toBe(1);
    expect(result.failed).toBe(0);
    expect(due.completedAt).not.toBeNull();
    // Future and completed rows untouched
    expect(future.attemptCount).toBe(0);
    expect(completed.completedAt).not.toBeNull();
  });
});

describe('verifyWebhookSignature (partner-side helper)', () => {
  const SECRET = 'whsec_test_secret_for_signing';
  const body = JSON.stringify({ id: 'evt_1', type: 'shipment.delivered', data: {} });

  function sign(timestampSeconds: number): string {
    const sig = createHmac('sha256', SECRET).update(`${timestampSeconds}.${body}`).digest('hex');
    return `t=${timestampSeconds},v1=${sig}`;
  }

  it('returns true for a valid signature', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(verifyWebhookSignature(body, sign(now), SECRET)).toBe(true);
  });

  it('returns false for a tampered payload', () => {
    const now = Math.floor(Date.now() / 1000);
    const tamperedBody = body.replace('shipment.delivered', 'shipment.cancelled');
    expect(verifyWebhookSignature(tamperedBody, sign(now), SECRET)).toBe(false);
  });

  it('returns false for an expired timestamp (>5 min)', () => {
    const old = Math.floor(Date.now() / 1000) - 600;
    expect(verifyWebhookSignature(body, sign(old), SECRET)).toBe(false);
  });

  it('returns false for a malformed header', () => {
    expect(verifyWebhookSignature(body, 'not-a-valid-header', SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, '', SECRET)).toBe(false);
  });
});