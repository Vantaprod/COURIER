import { createHmac } from 'node:crypto';
import { pool } from './db.js';

// 1m, 5m, 30m, 2h, 6h — after 5 failures give up
const RETRY_BACKOFF_SECONDS = [60, 300, 1800, 7200, 21600];
const MAX_ATTEMPTS = 5;
const FETCH_TIMEOUT_MS = 5000;

export interface PendingDelivery {
  id: string;
  subscriptionId: string;
  eventId: string;
  payload: unknown;
  attemptCount: number;
  url: string;
  secret: string;
}

function computeSignature(secret: string, timestampSeconds: number, rawBody: string): string {
  return createHmac('sha256', secret)
    .update(`${timestampSeconds}.${rawBody}`)
    .digest('hex');
}

/**
 * Attempts one delivery of one webhook row.
 * Updates webhook_deliveries state based on outcome:
 *   - 2xx: completed_at = now(), attempt_count++
 *   - failure + attempt_count < MAX: next_retry_at = now() + backoff[attempt-1]
 *   - failure + attempt_count >= MAX: next_retry_at = null (terminal, worker skips)
 */
export async function deliverOne(delivery: PendingDelivery): Promise<{
  succeeded: boolean;
  statusCode: number | null;
}> {
  const timestamp = Math.floor(Date.now() / 1000);
  const rawBody = JSON.stringify(delivery.payload);
  const signature = computeSignature(delivery.secret, timestamp, rawBody);
  const signatureHeader = `t=${timestamp},v1=${signature}`;

  let statusCode: number | null = null;
  let succeeded = false;

  try {
    const response = await fetch(delivery.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Courier-Signature': signatureHeader,
        'User-Agent': 'Courier-Webhook/1.0',
      },
      body: rawBody,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    statusCode = response.status;
    succeeded = response.status >= 200 && response.status < 300;
  } catch {
    // timeout, DNS, connection refused, TLS error — all treated as failed attempt
    statusCode = null;
    succeeded = false;
  }

  const nextAttempt = delivery.attemptCount + 1;

  if (succeeded) {
    await pool.query(
      `UPDATE webhook_deliveries
       SET status_code = $1, attempt_count = $2, completed_at = now()
       WHERE id = $3`,
      [statusCode, nextAttempt, delivery.id],
    );
  } else if (nextAttempt >= MAX_ATTEMPTS) {
    // Give up. next_retry_at = null → worker skips; row remains for inspection
    await pool.query(
      `UPDATE webhook_deliveries
       SET status_code = $1, attempt_count = $2, next_retry_at = NULL
       WHERE id = $3`,
      [statusCode, nextAttempt, delivery.id],
    );
  } else {
    const backoffSeconds = RETRY_BACKOFF_SECONDS[nextAttempt - 1];
    await pool.query(
      `UPDATE webhook_deliveries
       SET status_code = $1, attempt_count = $2,
           next_retry_at = now() + ($3 || ' seconds')::interval
       WHERE id = $4`,
      [statusCode, nextAttempt, String(backoffSeconds), delivery.id],
    );
  }

  return { succeeded, statusCode };
}

/**
 * Processes all currently-due webhook deliveries (up to 50 per call).
 * Called from a 5s interval in server.ts.
 *
 * Concurrency note: this is single-process. If you scale horizontally,
 * wrap the SELECT in a transaction with FOR UPDATE SKIP LOCKED so
 * multiple workers don't pick up the same row.
 */
export async function processWebhookDeliveries(): Promise<{ processed: number; succeeded: number; failed: number }> {
  const due = await pool.query<PendingDelivery>(
    `SELECT d.id,
            d.subscription_id AS "subscriptionId",
            d.event_id AS "eventId",
            d.payload,
            d.attempt_count AS "attemptCount",
            s.url,
            s.secret
     FROM webhook_deliveries d
     JOIN webhook_subscriptions s ON s.id = d.subscription_id
     WHERE d.completed_at IS NULL
       AND d.next_retry_at IS NOT NULL
       AND d.next_retry_at <= now()
     ORDER BY d.next_retry_at ASC
     LIMIT 50`,
  );

  let succeeded = 0;
  let failed = 0;

  for (const row of due.rows) {
    const outcome = await deliverOne(row);
    if (outcome.succeeded) succeeded++;
    else failed++;
  }

  return { processed: due.rows.length, succeeded, failed };
}