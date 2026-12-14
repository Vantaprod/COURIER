import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Partner } from './api-v1.js';

interface Bucket {
  count: number;
  resetAt: number;
}

const WINDOW_MS = 60_000;
function getSandboxLimit(): number {
  const env = Number(process.env.SANDBOX_RATE_LIMIT);
  return Number.isFinite(env) && env > 0 ? env : 60;
}

function getProductionLimit(): number {
  const env = Number(process.env.PRODUCTION_RATE_LIMIT);
  return Number.isFinite(env) && env > 0 ? env : 600;
}

const buckets = new Map<string, Bucket>();

// Clean up expired buckets every minute to prevent memory growth.
const cleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}, 60_000);
cleanup.unref();

export function registerPartnerRateLimit(app: FastifyInstance): void {
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const partner = (request as FastifyRequest & { partner?: Partner | null }).partner;
    if (!partner) return; // auth will have rejected already

    const limit = partner.status === 'PRODUCTION' ? getProductionLimit() : getSandboxLimit();
    const now = Date.now();

    let bucket = buckets.get(partner.id);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + WINDOW_MS };
      buckets.set(partner.id, bucket);
    }

    bucket.count += 1;

    const remaining = Math.max(0, limit - bucket.count);
    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    reply.header('X-RateLimit-Limit', String(limit));
    reply.header('X-RateLimit-Remaining', String(remaining));
    reply.header('X-RateLimit-Reset', String(Math.floor(bucket.resetAt / 1000)));

    if (bucket.count > limit) {
      reply.header('Retry-After', String(resetSeconds));
      return reply.code(429).send({
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Rate limit of ${limit} requests per minute exceeded. Retry in ${resetSeconds}s.`,
        retryAfter: resetSeconds,
        limit,
      });
    }
  });
}

/**
 * Test helper: reset all buckets. Not called in production.
 * Used by tests to start from a clean state.
 */
export function resetRateLimitBuckets(): void {
  buckets.clear();
}