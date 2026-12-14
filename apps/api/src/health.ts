import type { FastifyInstance } from 'fastify';
import { pool } from './db.js';

/**
 * Registers ops endpoints at the Fastify root (NOT under /api/v1).
 * No authentication — load balancers and orchestrators don't carry
 * partner API keys. Neither endpoint is rate-limited by the partner
 * limiter (which is scoped to apiV1Plugin).
 */
export function registerHealthRoutes(app: FastifyInstance): void {
  /**
   * Liveness probe. Returns 200 as long as the process is up and
   * the event loop is responsive. Does not check downstream deps —
   * use /readyz for that. Orchestrators should NOT restart on this
   * returning 200 (obviously) but SHOULD restart on a hang.
   */
  app.get('/healthz', async () => ({ status: 'ok' }));

  /**
   * Readiness probe. Verifies the DB is reachable. Returns 503 if
   * not — orchestrator should take this instance out of the LB pool.
   */
  app.get('/readyz', async (request, reply) => {
    try {
      await pool.query('SELECT 1');
      return { status: 'ready' };
    } catch (error) {
      request.log.error(error, 'readiness check failed');
      return reply.code(503).send({ status: 'not_ready' });
    }
  });
}