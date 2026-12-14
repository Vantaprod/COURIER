import { vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { pool } from '../src/db.js';
import { hashApiKey, type Partner } from '../src/api-v1.js';

export const TEST_API_KEY = 'cr_test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
export const TEST_API_KEY_HASH = hashApiKey(TEST_API_KEY);
export const TEST_API_KEY_PREFIX = TEST_API_KEY.slice(0, 16);

export const TEST_PARTNER: Partner = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Test Partner',
  email: 'test@partner.example',
  status: 'SANDBOX',
};

export const TEST_KEY_ID = '22222222-2222-4222-8222-222222222222';

export interface IdempotencyEntry {
  requestHash: string;
  statusCode: number | null;
  responseBody: unknown;
  completed: boolean;
}

export type IdempotencyStore = Map<string, IdempotencyEntry>;

export interface WebhookSubscription {
  id: string;
  partnerId: string;
  url: string;
  secret: string;
  events: string[];
  active: boolean;
  createdAt: Date;
}

export type WebhookStore = Map<string, WebhookSubscription>;

export interface WebhookDelivery {
  id: string;
  subscriptionId: string;
  eventId: string;
  payload: unknown;
  statusCode: number | null;
  attemptCount: number;
  nextRetryAt: Date | null;
  createdAt: Date;
  completedAt: Date | null;
}

export type WebhookDeliveryStore = Map<string, WebhookDelivery>;

export interface ApiKeyRecord {
  id: string;
  partnerId: string;
  name: string;
  prefix: string;
  hash: string;
  environment: 'test' | 'live';
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

export type ApiKeyStore = Map<string, ApiKeyRecord>;

export interface MockPoolResponses {
  keyLookup?: { partner: Partner; expiresAt?: Date | null; revokedAt?: Date | null } | null;
  shipmentRows?: Array<Record<string, unknown>>;
  deliveryRows?: Array<Record<string, unknown>>;
  eventRows?: Array<Record<string, unknown>>;
  deliveryPartnerRows?: Array<{ partnerId: string | null; trackingCode: string }>;
}

export interface InstallOptions {
  idempotencyStore?: IdempotencyStore;
  webhookStore?: WebhookStore;
  webhookDeliveryStore?: WebhookDeliveryStore;
  apiKeyStore?: ApiKeyStore;
}

export function installPoolMock(
  responses: MockPoolResponses,
  options?: InstallOptions,
) {
  const shipmentRows = responses.shipmentRows ?? [];
  const deliveryRows = responses.deliveryRows ?? [];
  const eventRows = responses.eventRows ?? [];
  const store: IdempotencyStore = options?.idempotencyStore ?? new Map();
  const deliveryPartnerRows = responses.deliveryPartnerRows ?? [];
  const webhookStore: WebhookStore = options?.webhookStore ?? new Map();
  const webhookDeliveryStore: WebhookDeliveryStore = options?.webhookDeliveryStore ?? new Map();
  const apiKeyStore: ApiKeyStore = options?.apiKeyStore ?? new Map();
  if (responses.keyLookup) {
    apiKeyStore.set(TEST_KEY_ID, {
      id: TEST_KEY_ID,
      partnerId: responses.keyLookup.partner.id,
      name: 'Test key',
      prefix: TEST_API_KEY_PREFIX,
      hash: TEST_API_KEY_HASH,
      environment: 'test',
      createdAt: new Date(),
      lastUsedAt: null,
      expiresAt: responses.keyLookup.expiresAt ?? null,
      revokedAt: responses.keyLookup.revokedAt ?? null,
    });
  }

  const respond = (sql: string, params?: unknown[]) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM partner_api_keys') && sql.includes('WHERE key_prefix')) {
      if (!responses.keyLookup) return { rows: [], rowCount: 0 };
      if (responses.keyLookup.expiresAt && new Date(responses.keyLookup.expiresAt) <= new Date()) {
        return { rows: [], rowCount: 0 };
      }
      if (responses.keyLookup.revokedAt) {
        return { rows: [], rowCount: 0 };
      }
      return {
        rows: [{
          id: TEST_KEY_ID,
          partner_id: responses.keyLookup.partner.id,
          key_hash: TEST_API_KEY_HASH,
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('INSERT INTO partner_api_keys')) {
      const partnerId = params?.[0] as string;
      const name = params?.[1] as string;
      const prefix = params?.[2] as string;
      const hash = params?.[3] as string;
      const environment = params?.[4] as 'test' | 'live';
      const expiresAt = (params?.[5] ?? null) as Date | null;
      const id = randomUUID();
      const createdAt = new Date();
      apiKeyStore.set(id, {
        id, partnerId, name, prefix, hash, environment,
        createdAt, lastUsedAt: null, expiresAt, revokedAt: null,
      });
      return { rows: [{ id, created_at: createdAt }], rowCount: 1 };
    }

    if (sql.includes('UPDATE partner_api_keys') && sql.includes('revoked_at = now()')) {
      const id = params?.[0] as string;
      const rec = apiKeyStore.get(id);
      if (!rec) return { rows: [], rowCount: 0 };
      if (sql.includes('partner_id = $2')) {
        const partnerId = params?.[1] as string;
        if (rec.partnerId !== partnerId) return { rows: [], rowCount: 0 };
      }
      if (rec.revokedAt !== null) return { rows: [], rowCount: 0 };
      rec.revokedAt = new Date();
      return sql.includes('RETURNING id')
        ? { rows: [{ id }], rowCount: 1 }
        : { rows: [], rowCount: 1 };
    }

    if (sql.includes('FROM partner_api_keys') && sql.includes('ORDER BY created_at DESC')) {
      const partnerId = params?.[0] as string;
      const rows = Array.from(apiKeyStore.values())
        .filter((k) => k.partnerId === partnerId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((k) => ({
          id: k.id,
          name: k.name,
          prefix: k.prefix,
          environment: k.environment,
          createdAt: k.createdAt,
          lastUsedAt: k.lastUsedAt,
          expiresAt: k.expiresAt,
          revokedAt: k.revokedAt,
        }));
      return { rows, rowCount: rows.length };
    }

    if (sql.includes('UPDATE partner_api_keys') && sql.includes('last_used_at')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM partners') && sql.includes('WHERE id')) {
      if (!responses.keyLookup) return { rows: [], rowCount: 0 };
      return { rows: [responses.keyLookup.partner], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO api_usage_logs')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM idempotency_keys') && sql.includes('WHERE partner_id')) {
      const partnerId = params?.[0] as string | undefined;
      const key = params?.[1] as string | undefined;
      if (!partnerId || !key) return { rows: [], rowCount: 0 };
      const entry = store.get(`${partnerId}:${key}`);
      if (!entry) return { rows: [], rowCount: 0 };
      return {
        rows: [{
          request_hash: entry.requestHash,
          status_code: entry.statusCode,
          response_body: entry.responseBody,
          completed_at: entry.completed ? new Date() : null,
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('INSERT INTO idempotency_keys')) {
      const partnerId = params?.[0] as string;
      const key = params?.[1] as string;
      const requestHash = params?.[2] as string;
      store.set(`${partnerId}:${key}`, {
        requestHash,
        statusCode: null,
        responseBody: null,
        completed: false,
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('UPDATE idempotency_keys')) {
      const partnerId = params?.[0] as string;
      const key = params?.[1] as string;
      const statusCode = params?.[2] as number;
      const responseBodyRaw = params?.[3] as string;
      const entry = store.get(`${partnerId}:${key}`);
      if (entry) {
        entry.statusCode = statusCode;
        try {
          entry.responseBody = JSON.parse(responseBodyRaw);
        } catch {
          entry.responseBody = responseBodyRaw;
        }
        entry.completed = true;
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('DELETE FROM idempotency_keys')) {
      const partnerId = params?.[0] as string;
      const key = params?.[1] as string;
      store.delete(`${partnerId}:${key}`);
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM delivery_events')) {
      return { rows: eventRows, rowCount: eventRows.length };
    }
    if (sql.includes('INSERT INTO delivery_events')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM shipments s') && sql.includes('JOIN deliveries d')) {
      return { rows: shipmentRows, rowCount: shipmentRows.length };
    }
    if (sql.includes('FROM deliveries d') && sql.includes('JOIN shipments s') && !sql.includes('"partnerId"')) {
      return { rows: deliveryRows, rowCount: deliveryRows.length };
    }

    if (sql.includes('INSERT INTO webhook_subscriptions')) {
      const partnerId = params?.[0] as string;
      const url = params?.[1] as string;
      const secret = params?.[2] as string;
      const events = params?.[3] as string[];
      const id = randomUUID();
      const createdAt = new Date();
      webhookStore.set(id, {
        id,
        partnerId,
        url,
        secret,
        events,
        active: true,
        createdAt,
      });
      return {
        rows: [{ id, created_at: createdAt }],
        rowCount: 1,
      };
    }

    if (sql.includes('DELETE FROM webhook_subscriptions')) {
      const id = params?.[0] as string;
      const partnerId = params?.[1] as string;
      const sub = webhookStore.get(id);
      if (sub && sub.partnerId === partnerId) {
        webhookStore.delete(id);
        return { rows: [{ id }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    if (sql.includes('SELECT 1 FROM webhook_subscriptions')) {
      const id = params?.[0] as string;
      const partnerId = params?.[1] as string;
      const sub = webhookStore.get(id);
      const found = sub && sub.partnerId === partnerId;
      return { rows: found ? [{ '?column?': 1 }] : [], rowCount: found ? 1 : 0 };
    }

    if (sql.includes('FROM webhook_subscriptions') && sql.includes('WHERE partner_id') && !sql.includes('ANY(events)')) {
      const partnerId = params?.[0] as string;
      const rows = Array.from(webhookStore.values())
        .filter((s) => s.partnerId === partnerId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((s) => ({
          id: s.id,
          url: s.url,
          events: s.events,
          active: s.active,
          createdAt: s.createdAt,
        }));
      return { rows, rowCount: rows.length };
    }

    if (sql.includes('"partnerId"') && sql.includes('"trackingCode"')) {
      return { rows: deliveryPartnerRows, rowCount: deliveryPartnerRows.length };
    }

    if (sql.includes('FROM webhook_subscriptions') && sql.includes('ANY(events)')) {
      const partnerId = params?.[0] as string;
      const eventType = params?.[1] as string;
      const rows = Array.from(webhookStore.values())
        .filter((s) => s.partnerId === partnerId && s.active && s.events.includes(eventType))
        .map((s) => ({ id: s.id }));
      return { rows, rowCount: rows.length };
    }

    if (sql.includes('INSERT INTO webhook_deliveries')) {
      const subscriptionId = params?.[0] as string;
      const eventId = params?.[1] as string;
      const payloadRaw = params?.[2] as string;
      let payload: unknown = payloadRaw;
      try { payload = JSON.parse(payloadRaw); } catch { /* keep raw */ }
      const key = `${subscriptionId}:${eventId}`;
      if (!webhookDeliveryStore.has(key)) {
        webhookDeliveryStore.set(key, {
          id: randomUUID(),
          subscriptionId,
          eventId,
          payload,
          statusCode: null,
          attemptCount: 0,
          nextRetryAt: new Date(),
          createdAt: new Date(),
          completedAt: null,
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes('FROM webhook_deliveries') && sql.includes('JOIN webhook_subscriptions')) {
      // Worker due-deliveries query
      const now = new Date();
      const rows = Array.from(webhookDeliveryStore.values())
        .filter((d) => d.completedAt === null)
        .filter((d) => d.nextRetryAt !== null && d.nextRetryAt <= now)
        .map((d) => {
          const sub = webhookStore.get(d.subscriptionId);
          return {
            id: d.id,
            subscriptionId: d.subscriptionId,
            eventId: d.eventId,
            payload: d.payload,
            attemptCount: d.attemptCount,
            url: sub?.url ?? '',
            secret: sub?.secret ?? '',
          };
        })
        .slice(0, 50);
      return { rows, rowCount: rows.length };
    }

    if (sql.includes('UPDATE webhook_deliveries')) {
      const id = params?.[params.length - 1] as string;
      for (const [, d] of webhookDeliveryStore) {
        if (d.id === id) {
          d.statusCode = params?.[0] as number | null;
          d.attemptCount = params?.[1] as number;
          if (String(sql).includes('completed_at = now()')) {
            d.completedAt = new Date();
          }
          if (String(sql).includes('next_retry_at = NULL')) {
            d.nextRetryAt = null;
          } else if (String(sql).includes('next_retry_at = now() +')) {
            const secs = Number(params?.[2]);
            if (Number.isFinite(secs)) d.nextRetryAt = new Date(Date.now() + secs * 1000);
          }
          break;
        }
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes('FROM webhook_deliveries')) {
      const subscriptionId = params?.[0] as string;
      const rows = Array.from(webhookDeliveryStore.values())
        .filter((d) => d.subscriptionId === subscriptionId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, 100)
        .map((d) => ({
          id: d.id,
          eventId: d.eventId,
          statusCode: d.statusCode,
          attemptCount: d.attemptCount,
          nextRetryAt: d.nextRetryAt,
          createdAt: d.createdAt,
          completedAt: d.completedAt,
        }));
      return { rows, rowCount: rows.length };
    }
    return { rows: [], rowCount: 0 };
  };

  const querySpy = vi
    .spyOn(pool, 'query')
    .mockImplementation(async (sql: unknown, params?: unknown) => {
      return respond(String(sql), params as unknown[] | undefined) as never;
    });

  const fakeClient = { query: querySpy, release: vi.fn() };
  vi.spyOn(pool, 'connect').mockResolvedValue(fakeClient as never);

  return querySpy;
}

export async function buildApiApp() {
  const Fastify = (await import('fastify')).default;
  const { apiV1Plugin } = await import('../src/api-v1.js');
  const { registerErrorHandler } = await import('../src/error-handler.js');
  const { registerHealthRoutes } = await import('../src/health.js');

  const app = Fastify({ logger: false });
  registerErrorHandler(app);
  registerHealthRoutes(app);

  const mockMaps = {
    geocode: vi.fn().mockRejectedValue(new Error('Google Maps provider is not configured.')),
    route: vi.fn().mockRejectedValue(new Error('Google Maps provider is not configured.')),
  };

  await app.register(apiV1Plugin, { prefix: '/api/v1', maps: mockMaps });
  await app.ready();

  return { app, mockMaps };
}