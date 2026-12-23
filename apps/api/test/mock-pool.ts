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

export interface QuoteRecord {
  id: string;
  partnerId: string;
  pickupAddress: string;
  pickupLatitude: number;
  pickupLongitude: number;
  destinationAddress: string;
  destinationLatitude: number;
  destinationLongitude: number;
  weightKg: number;
  size: 'S' | 'M' | 'L' | 'XL';
  distanceMeters: number;
  durationSeconds: number;
  currency: string;
  baseFeeMinor: number;
  distanceFeeMinor: number;
  weightFeeMinor: number;
  subtotalMinor: number;
  sizeMultiplierBps: number;
  totalMinor: number;
  expiresAt: Date;
  acceptedAt: Date | null;
  acceptedShipmentId: string | null;
  createdAt: Date;
}

export type QuoteStore = Map<string, QuoteRecord>;

export interface AdminRiderRecord {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  createdAt: Date;
  publicName: string;
  vehicleLabel: string | null;
  available: boolean;
  activeDelivery: boolean;
}

export type AdminRiderStore = Map<string, AdminRiderRecord>;

export interface PartnerRecord {
  id: string;
  name: string;
  email: string;
  status: 'SANDBOX' | 'PRODUCTION' | 'SUSPENDED';
  createdAt?: Date;
}

export type PartnerStore = Map<string, PartnerRecord>;

export interface MockPoolResponses {
  keyLookup?: { partner: Partner; expiresAt?: Date | null; revokedAt?: Date | null; environment?: 'test' | 'live' } | null;
  shipmentRows?: Array<Record<string, unknown>>;
  shipmentTotal?: number;
  deliveryRows?: Array<Record<string, unknown>>;
  eventRows?: Array<Record<string, unknown>>;
  deliveryPartnerRows?: Array<{ partnerId: string | null; trackingCode: string }>;
}

export interface InstallOptions {
  idempotencyStore?: IdempotencyStore;
  webhookStore?: WebhookStore;
  webhookDeliveryStore?: WebhookDeliveryStore;
  apiKeyStore?: ApiKeyStore;
  quoteStore?: QuoteStore;
  adminRiderStore?: AdminRiderStore;
  proofStore?: Set<string>;
  partnerStore?: PartnerStore;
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
  const quoteStore: QuoteStore = options?.quoteStore ?? new Map();
  const proofStore: Set<string> = options?.proofStore ?? new Set<string>();
  const partnerStore: PartnerStore = options?.partnerStore ?? new Map();
  const adminRiderStore: AdminRiderStore = options?.adminRiderStore ?? new Map();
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
    if (sql.includes('FROM app_users u') && sql.includes('JOIN rider_profiles rp')) {
      if (sql.includes('FOR UPDATE OF u, rp')) {
        const id = params?.[0] as string;
        const rec = adminRiderStore.get(id);
        if (!rec) return { rows: [], rowCount: 0 };
        return { rows: [{ id: rec.id, available: rec.available }], rowCount: 1 };
      }
      if (sql.includes('ORDER BY u.created_at DESC')) {
        const active = params?.[0] as boolean | null | undefined;
        const rows = Array.from(adminRiderStore.values())
          .filter((r) => active == null || r.isActive === active)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((r) => ({
            id: r.id, email: r.email, fullName: r.fullName, isActive: r.isActive,
            createdAt: r.createdAt, publicName: r.publicName,
            vehicleLabel: r.vehicleLabel, available: r.available,
          }));
        return { rows, rowCount: rows.length };
      }
      if (sql.includes("WHERE u.id = $1 AND u.role = 'RIDER'")) {
        const id = params?.[0] as string;
        const rec = adminRiderStore.get(id);
        if (!rec) return { rows: [], rowCount: 0 };
        return {
          rows: [{
            id: rec.id, email: rec.email, fullName: rec.fullName, isActive: rec.isActive,
            createdAt: rec.createdAt, publicName: rec.publicName,
            vehicleLabel: rec.vehicleLabel, available: rec.available,
          }],
          rowCount: 1,
        };
      }
    }
    if (sql.includes('SELECT 1 FROM delivery_assignments') && sql.includes('ended_at IS NULL')) {
      const id = params?.[0] as string;
      const rec = adminRiderStore.get(id);
      return rec?.activeDelivery
        ? { rows: [{ '?column?': 1 }], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    if (sql.includes('UPDATE app_users') && sql.includes('COALESCE($2, full_name)')) {
      const id = params?.[0] as string;
      const fullName = params?.[1] as string | null;
      const setActive = params?.[2] as boolean;
      const isActive = params?.[3] as boolean;
      const rec = adminRiderStore.get(id);
      if (!rec) return { rows: [], rowCount: 0 };
      if (fullName !== null) rec.fullName = fullName;
      if (setActive) rec.isActive = isActive;
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('UPDATE app_users SET is_active = false')) {
      const id = params?.[0] as string;
      const rec = adminRiderStore.get(id);
      if (rec) rec.isActive = false;
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('UPDATE rider_profiles') && sql.includes('COALESCE($2, public_name)')) {
      const id = params?.[0] as string;
      const publicName = params?.[1] as string | null;
      const setVehicle = params?.[2] as boolean;
      const vehicleLabel = params?.[3] as string | null;
      const deactivate = params?.[4] as boolean;
      const rec = adminRiderStore.get(id);
      if (!rec) return { rows: [], rowCount: 0 };
      if (publicName !== null) rec.publicName = publicName;
      if (setVehicle) rec.vehicleLabel = vehicleLabel;
      if (deactivate) rec.available = false;
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('UPDATE rider_profiles SET available = false')) {
      const id = params?.[0] as string;
      const rec = adminRiderStore.get(id);
      if (rec) rec.available = false;
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('UPDATE refresh_sessions')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO quotes')) {
      const partnerId = params?.[0] as string;
      const pickupAddress = params?.[1] as string;
      const pickupLongitude = params?.[2] as number;
      const pickupLatitude = params?.[3] as number;
      const destinationAddress = params?.[4] as string;
      const destinationLongitude = params?.[5] as number;
      const destinationLatitude = params?.[6] as number;
      const weightKg = params?.[7] as number;
      const size = params?.[8] as 'S' | 'M' | 'L' | 'XL';
      const distanceMeters = params?.[9] as number;
      const durationSeconds = params?.[10] as number;
      const currency = params?.[11] as string;
      const baseFeeMinor = params?.[12] as number;
      const distanceFeeMinor = params?.[13] as number;
      const weightFeeMinor = params?.[14] as number;
      const subtotalMinor = params?.[15] as number;
      const sizeMultiplierBps = params?.[16] as number;
      const totalMinor = params?.[17] as number;
      const expiresAt = params?.[18] as Date;
      const id = randomUUID();
      const createdAt = new Date();
      quoteStore.set(id, {
        id, partnerId, pickupAddress, pickupLatitude, pickupLongitude,
        destinationAddress, destinationLatitude, destinationLongitude,
        weightKg, size, distanceMeters, durationSeconds,
        currency, baseFeeMinor, distanceFeeMinor, weightFeeMinor,
        subtotalMinor, sizeMultiplierBps, totalMinor,
        expiresAt, acceptedAt: null, acceptedShipmentId: null, createdAt,
      });
      return { rows: [{ id, created_at: createdAt }], rowCount: 1 };
    }
    if (sql.includes('FROM quotes') && sql.includes('WHERE')) {
      const id = params?.[0] as string;
      const partnerId = params?.[1] as string;
      const rec = quoteStore.get(id);
      if (!rec || rec.partnerId !== partnerId) return { rows: [], rowCount: 0 };
      return {
        rows: [{
          id: rec.id,
          pickupAddress: rec.pickupAddress,
          pickupLatitude: rec.pickupLatitude,
          pickupLongitude: rec.pickupLongitude,
          destinationAddress: rec.destinationAddress,
          destinationLatitude: rec.destinationLatitude,
          destinationLongitude: rec.destinationLongitude,
          weightKg: rec.weightKg,
          size: rec.size,
          distanceMeters: rec.distanceMeters,
          durationSeconds: rec.durationSeconds,
          currency: rec.currency,
          baseFeeMinor: rec.baseFeeMinor,
          distanceFeeMinor: rec.distanceFeeMinor,
          weightFeeMinor: rec.weightFeeMinor,
          subtotalMinor: rec.subtotalMinor,
          sizeMultiplierBps: rec.sizeMultiplierBps,
          totalMinor: rec.totalMinor,
          expiresAt: rec.expiresAt,
          acceptedAt: rec.acceptedAt,
          acceptedShipmentId: rec.acceptedShipmentId,
          createdAt: rec.createdAt,
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('UPDATE quotes') && sql.includes('accepted_at = now()')) {
      const id = params?.[0] as string;
      const partnerId = params?.[1] as string;
      const shipmentId = params?.[2] as string;
      const rec = quoteStore.get(id);
      if (!rec || rec.partnerId !== partnerId) return { rows: [], rowCount: 0 };
      rec.acceptedAt = new Date();
      rec.acceptedShipmentId = shipmentId;
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO shipments')) {
      return { rows: [{ id: randomUUID() }], rowCount: 1 };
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
          environment: responses.keyLookup.environment ?? 'test',
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('INSERT INTO partner_api_keys')) {
      const partnerId = params?.[0] as string;
      const name = params?.[1] as string;
      const prefix = params?.[2] as string;
      const hash = params?.[3] as string;
      const environment = (params?.[4] as 'test' | 'live' | undefined) ?? 'test';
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
    if (sql.includes('SELECT id FROM partners') && sql.includes('lower(email)')) {
      const email = String(params?.[0] ?? '').toLowerCase();
      const found = Array.from(partnerStore.values()).find((p) => p.email.toLowerCase() === email);
      return found ? { rows: [{ id: found.id }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.includes('INSERT INTO partners')) {
      const name = params?.[0] as string;
      const email = String(params?.[1] ?? '').toLowerCase();
      const id = randomUUID();
      const createdAt = new Date();
      const rec: PartnerRecord = { id, name, email, status: 'SANDBOX', createdAt };
      partnerStore.set(id, rec);
      return { rows: [{ id, name, email, status: rec.status, createdAt }], rowCount: 1 };
    }
    if (sql.includes('FROM partners') && sql.includes('ORDER BY created_at DESC')) {
      const rows = Array.from(partnerStore.values())
        .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('SELECT status FROM partners') && sql.includes('FOR UPDATE')) {
      const id = params?.[0] as string;
      const rec = partnerStore.get(id);
      return rec ? { rows: [{ status: rec.status }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.includes('UPDATE partners') && sql.includes("SET status = 'PRODUCTION'")) {
      const id = params?.[0] as string;
      const rec = partnerStore.get(id);
      if (!rec) return { rows: [], rowCount: 0 };
      rec.status = 'PRODUCTION';
      return { rows: [rec], rowCount: 1 };
    }
    if (sql.includes('FROM partners') && sql.includes('WHERE id')) {
      const id = params?.[0] as string | undefined;
      if (id && partnerStore.has(id)) {
        return { rows: [partnerStore.get(id)!], rowCount: 1 };
      }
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
    if (sql.includes('FROM proof_of_delivery') && sql.includes('WHERE delivery_id = $1')) {
      const proofDeliveryId = params?.[0] as string;
      return proofStore.has(proofDeliveryId)
        ? { rows: [{ '?column?': 1 }], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM delivery_events')) {
      return { rows: eventRows, rowCount: eventRows.length };
    }
    if (sql.includes('INSERT INTO delivery_events')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('SELECT count(*)::text AS count') && sql.includes('FROM shipments s')) {
      const total = responses.shipmentTotal ?? shipmentRows.length;
      return { rows: [{ count: String(total) }], rowCount: 1 };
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