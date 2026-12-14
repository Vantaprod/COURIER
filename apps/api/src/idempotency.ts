import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { pool } from './db.js';
import type { Partner } from './api-v1.js';

const HEADER = 'idempotency-key';
const MAX_KEY_LENGTH = 255;

function hashRequest(method: string, path: string, body: unknown): string {
  const canonical = JSON.stringify({ method, path, body: body ?? null });
  return createHash('sha256').update(canonical).digest('hex');
}

function getKey(request: FastifyRequest): string | null {
  const raw = request.headers[HEADER];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_KEY_LENGTH) return null;
  return trimmed;
}

/**
 * Register idempotency hooks on the given Fastify instance.
 * Must be called INSIDE the scope where routes are defined
 * (i.e. from apiV1Plugin), not as a separate plugin — otherwise
 * Fastify encapsulation prevents the hooks from seeing the routes.
 */
export function registerIdempotencyHooks(app: FastifyInstance): void {
  app.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.method !== 'POST' && request.method !== 'PUT' && request.method !== 'PATCH') {
      return;
    }

    const key = getKey(request);
    if (!key) return;

    const partner = request.partner as Partner | null;
    if (!partner) return;

    const requestHash = hashRequest(request.method, request.url, request.body);

    const existing = await pool.query<{
      request_hash: string;
      status_code: number | null;
      response_body: unknown;
      completed_at: Date | null;
    }>(
      `SELECT request_hash, status_code, response_body, completed_at
       FROM idempotency_keys
       WHERE partner_id = $1 AND key = $2`,
      [partner.id, key],
    );

    const row = existing.rows[0];

    if (row) {
      if (row.completed_at === null) {
        reply.code(409).send({
          error: 'IDEMPOTENCY_IN_FLIGHT',
          message: 'A request with this Idempotency-Key is currently in progress.',
        });
        return;
      }
      if (row.request_hash !== requestHash) {
        reply.code(422).send({
          error: 'IDEMPOTENCY_KEY_MISMATCH',
          message: 'This Idempotency-Key was used previously with a different request body.',
        });
        return;
      }
      reply
        .code(row.status_code ?? 200)
        .header('Idempotent-Replayed', 'true')
        .send(row.response_body);
      return;
    }

    await pool.query(
      `INSERT INTO idempotency_keys (partner_id, key, request_hash, method, path)
       VALUES ($1, $2, $3, $4, $5)`,
      [partner.id, key, requestHash, request.method, request.url],
    );

    (request as FastifyRequest & { idempotencyKey?: string }).idempotencyKey = key;
  });

  app.addHook('onSend', async (request, reply, payload) => {
    const key = (request as FastifyRequest & { idempotencyKey?: string }).idempotencyKey;
    if (!key) return payload;

    const partner = request.partner as Partner | null;
    if (!partner) return payload;

    const status = reply.statusCode;

    if (status >= 500) {
      await pool.query(
        `DELETE FROM idempotency_keys WHERE partner_id = $1 AND key = $2`,
        [partner.id, key],
      );
      return payload;
    }

    let parsedBody: unknown = payload;
    if (typeof payload === 'string') {
      try { parsedBody = JSON.parse(payload); } catch { /* keep raw string */ }
    }

    await pool.query(
      `UPDATE idempotency_keys
       SET status_code = $3, response_body = $4::jsonb, completed_at = now()
       WHERE partner_id = $1 AND key = $2`,
      [partner.id, key, status, JSON.stringify(parsedBody ?? null)],
    );

    return payload;
  });
}