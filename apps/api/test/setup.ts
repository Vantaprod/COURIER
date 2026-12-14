// Runs before any test file. Sets env vars that config.ts validates at module load.
// These are placeholders — no real DB connection is ever made (pool.query is mocked).
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://test:test@localhost:5432/test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_at_least_32_characters_long_xx';
process.env.PORT = process.env.PORT || '4000';
process.env.CORS_ORIGINS = process.env.CORS_ORIGINS || 'http://localhost:3000';
process.env.NODE_ENV = 'test';
import { beforeEach } from 'vitest';
import { resetRateLimitBuckets } from '../src/rate-limit.js';

// Reset rate-limit state before every test so counts don't accumulate across tests.
beforeEach(() => {
  resetRateLimitBuckets();
});