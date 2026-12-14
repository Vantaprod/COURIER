import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { pool } from './db.js';
import type { Partner } from './api-v1.js';

/**
 * Records one row per authenticated API request in api_usage_logs.
 * Fires in onResponse (after the response is sent), so it does not add
 * latency for the client. Failures are logged but never propagated.
 *
 * Only authenticated requests are logged — auth failures have no
 * partner_id and would violate the table's NOT NULL constraint. Those
 * are visible in Fastify's structured logs instead.
 */
export function registerUsageLogger(app: FastifyInstance): void {
  app.addHook('onResponse', async (request: FastifyRequest, reply: FastifyReply) => {
    const partner = (request as FastifyRequest & { partner?: Partner | null }).partner;
    if (!partner) return;

    // Prefer the route template (e.g. "/shipments/:id") over the concrete URL,
    // so usage analytics aggregate by endpoint type rather than per ID.
    const endpoint =
      (request as FastifyRequest & { routeOptions?: { url?: string } }).routeOptions?.url ??
      request.url.split('?')[0];
    const method = request.method;
    const statusCode = reply.statusCode;
    const durationMs = Math.max(0, Math.round(reply.elapsedTime));

    try {
      await pool.query(
        `INSERT INTO api_usage_logs
           (partner_id, endpoint, method, status_code, duration_ms)
         VALUES ($1, $2, $3, $4, $5)`,
        [partner.id, endpoint, method, statusCode, durationMs],
      );
    } catch (error) {
      request.log.error({ err: error }, 'failed to record API usage');
    }
  });
}