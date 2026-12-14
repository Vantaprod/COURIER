import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { pool } from './db.js';
import type { DeliveryState } from './domain/delivery-state.js';

export const WEBHOOK_EVENTS = [
  'shipment.created',
  'shipment.confirmed',
  'shipment.assigned',
  'shipment.picked_up',
  'shipment.in_transit',
  'shipment.delivered',
  'shipment.failed',
  'shipment.cancelled',
  'shipment.returned',
  'shipment.location_updated',
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];

// Map destination state → webhook event type. Intermediate states not listed → no event.
const STATE_TO_EVENT: Partial<Record<DeliveryState, WebhookEventType>> = {
  CONFIRMED: 'shipment.confirmed',
  RIDER_ASSIGNED: 'shipment.assigned',
  PARCEL_PICKED_UP: 'shipment.picked_up',
  IN_TRANSIT: 'shipment.in_transit',
  DELIVERED: 'shipment.delivered',
  FAILED: 'shipment.failed',
  CANCELLED: 'shipment.cancelled',
  RETURNED: 'shipment.returned',
};

export function eventTypeForState(state: DeliveryState): WebhookEventType | null {
  return STATE_TO_EVENT[state] ?? null;
}

export interface EmitContext {
  deliveryId: string;
  eventType: WebhookEventType;
  data?: Record<string, unknown>;
}

/**
 * Emits one webhook event for a delivery: inserts a webhook_deliveries row
 * per active subscription whose events array includes eventType.
 *
 * Best-effort — always returns; internal errors are logged but never thrown.
 * Called after the state-change transaction has committed; a missed webhook
 * is recoverable via polling GET /shipments/:id.
 */
export async function emitWebhookEvent(ctx: EmitContext): Promise<void> {
  try {
    const lookup = await pool.query<{ partnerId: string | null; trackingCode: string }>(
      `SELECT s.partner_id AS "partnerId", s.tracking_code AS "trackingCode"
       FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
       WHERE d.id = $1`,
      [ctx.deliveryId],
    );
    const row = lookup.rows[0];
    if (!row || !row.partnerId) return; // customer-owned delivery → no partner to notify

    const eventId = `evt_${randomUUID()}`;
    const payload = {
      id: eventId,
      type: ctx.eventType,
      createdAt: new Date().toISOString(),
      data: {
        deliveryId: ctx.deliveryId,
        trackingCode: row.trackingCode,
        ...(ctx.data ?? {}),
      },
    };

    const subs = await pool.query<{ id: string }>(
      `SELECT id FROM webhook_subscriptions
       WHERE partner_id = $1 AND active = true AND $2 = ANY(events)`,
      [row.partnerId, ctx.eventType],
    );

    for (const sub of subs.rows) {
      await pool.query(
        `INSERT INTO webhook_deliveries
           (subscription_id, event_id, payload, next_retry_at)
         VALUES ($1, $2, $3::jsonb, now())
         ON CONFLICT (subscription_id, event_id) DO NOTHING`,
        [sub.id, eventId, JSON.stringify(payload)],
      );
    }
  } catch (error) {
    console.error('webhook emit failed', { ctx, error });
  }
}
// ---------- Signature verification (partner-facing helper) ----------

/**
 * Verifies a webhook signature produced by the worker.
 * Header format: "t=<unixSeconds>,v1=<hexHmacSha256>"
 * Signing formula: hmac_sha256(secret, `${t}.${rawBody}`)
 *
 * Includes a replay window (default 300s). Rejects timestamps outside it.
 * Uses timingSafeEqual for the digest comparison.
 */
export function verifyWebhookSignature(
  payload: string | Buffer,
  signatureHeader: string,
  secret: string,
  toleranceSeconds = 300,
): boolean {
  if (!signatureHeader) return false;
  let timestamp: number | null = null;
  let signature: string | null = null;
  for (const part of signatureHeader.split(',')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k === 't') timestamp = Number(v);
    if (k === 'v1') signature = v;
  }
  if (timestamp === null || signature === null) return false;
  if (!Number.isFinite(timestamp)) return false;

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;

  const body = typeof payload === 'string' ? payload : payload.toString('utf8');
  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'hex');
  const suppliedBuf = Buffer.from(signature, 'hex');
  if (expectedBuf.length !== suppliedBuf.length) return false;
  return timingSafeEqual(expectedBuf, suppliedBuf);
}