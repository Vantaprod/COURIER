import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
  type WebhookStore,
  type WebhookDeliveryStore,
} from './mock-pool.js';
import { emitWebhookEvent } from '../src/webhooks.js';

const SUB_ID = 'sub-0001';
const DELIVERY_ID = '33333333-3333-4333-8333-333333333333';

function makeSub(events: string[]) {
  return {
    id: SUB_ID,
    partnerId: TEST_PARTNER.id,
    url: 'https://partner.example/webhooks',
    secret: 'whsec_test',
    events,
    active: true,
    createdAt: new Date(),
  };
}

describe('emitWebhookEvent (unit)', () => {
  let webhookStore: WebhookStore;
  let webhookDeliveryStore: WebhookDeliveryStore;

  beforeEach(() => {
    webhookStore = new Map();
    webhookDeliveryStore = new Map();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('inserts one delivery row per matching subscription', async () => {
    webhookStore.set(SUB_ID, makeSub(['shipment.delivered']));
    installPoolMock(
      { deliveryPartnerRows: [{ partnerId: TEST_PARTNER.id, trackingCode: 'CR-TEST-0001' }] },
      { webhookStore, webhookDeliveryStore },
    );

    await emitWebhookEvent({
      deliveryId: DELIVERY_ID,
      eventType: 'shipment.delivered',
      data: { state: 'DELIVERED' },
    });

    expect(webhookDeliveryStore.size).toBe(1);
    const delivery = Array.from(webhookDeliveryStore.values())[0];
    expect(delivery.subscriptionId).toBe(SUB_ID);
    const payload = delivery.payload as { type: string; data: Record<string, unknown> };
    expect(payload.type).toBe('shipment.delivered');
    expect(payload.data.trackingCode).toBe('CR-TEST-0001');
    expect(payload.data.deliveryId).toBe(DELIVERY_ID);
    expect(payload.data.state).toBe('DELIVERED');
  });

  it('does not insert when delivery has no partner (customer-owned)', async () => {
    webhookStore.set(SUB_ID, makeSub(['shipment.delivered']));
    installPoolMock(
      { deliveryPartnerRows: [] },
      { webhookStore, webhookDeliveryStore },
    );

    await emitWebhookEvent({
      deliveryId: DELIVERY_ID,
      eventType: 'shipment.delivered',
    });

    expect(webhookDeliveryStore.size).toBe(0);
  });

  it('does not insert when no subscription matches the event type', async () => {
    webhookStore.set(SUB_ID, makeSub(['shipment.created'])); // not delivered
    installPoolMock(
      { deliveryPartnerRows: [{ partnerId: TEST_PARTNER.id, trackingCode: 'CR-TEST-0001' }] },
      { webhookStore, webhookDeliveryStore },
    );

    await emitWebhookEvent({
      deliveryId: DELIVERY_ID,
      eventType: 'shipment.delivered',
    });

    expect(webhookDeliveryStore.size).toBe(0);
  });
});

describe('webhook emission via API endpoints', () => {
  let app: FastifyInstance;
  let webhookStore: WebhookStore;
  let webhookDeliveryStore: WebhookDeliveryStore;

  beforeEach(async () => {
    webhookStore = new Map();
    webhookDeliveryStore = new Map();
    const built = await buildApiApp();
    app = built.app;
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

  it('POST /events CONFIRMED emits shipment.confirmed', async () => {
    webhookStore.set(SUB_ID, makeSub(['shipment.confirmed']));
    installPoolMock(
      {
        keyLookup: { partner: TEST_PARTNER },
        shipmentRows: [{ deliveryId: DELIVERY_ID, state: 'CREATED', riderId: null }],
        deliveryPartnerRows: [{ partnerId: TEST_PARTNER.id, trackingCode: 'CR-TEST-0001' }],
      },
      { webhookStore, webhookDeliveryStore },
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/shipments/CR-TEST-0001/events',
      headers: authHeaders(),
      payload: JSON.stringify({ state: 'CONFIRMED' }),
    });

    expect(res.statusCode).toBe(200);
    expect(webhookDeliveryStore.size).toBe(1);
    const delivery = Array.from(webhookDeliveryStore.values())[0];
    const payload = delivery.payload as { type: string; data: Record<string, unknown> };
    expect(payload.type).toBe('shipment.confirmed');
    expect(payload.data.state).toBe('CONFIRMED');
    expect(payload.data.previousState).toBe('CREATED');
  });

  it('POST /events SEARCHING_FOR_RIDER (intermediate) emits nothing', async () => {
    webhookStore.set(SUB_ID, makeSub(['shipment.confirmed', 'shipment.assigned', 'shipment.delivered']));
    installPoolMock(
      {
        keyLookup: { partner: TEST_PARTNER },
        shipmentRows: [{ deliveryId: DELIVERY_ID, state: 'CONFIRMED', riderId: null }],
        deliveryPartnerRows: [{ partnerId: TEST_PARTNER.id, trackingCode: 'CR-TEST-0001' }],
      },
      { webhookStore, webhookDeliveryStore },
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/shipments/CR-TEST-0001/events',
      headers: authHeaders(),
      payload: JSON.stringify({ state: 'SEARCHING_FOR_RIDER' }),
    });

    expect(res.statusCode).toBe(200);
    expect(webhookDeliveryStore.size).toBe(0);
  });
});