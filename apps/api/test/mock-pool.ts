import { vi } from 'vitest';
import { pool } from '../src/db.js';
import { hashApiKey, type Partner } from '../src/api-v1.js';

export const TEST_API_KEY = 'cr_test_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
export const TEST_API_KEY_HASH = hashApiKey(TEST_API_KEY);
export const TEST_API_KEY_PREFIX = TEST_API_KEY.slice(0, 16);

export const TEST_PARTNER: Partner = {
  id: '11111111-1111-1111-1111-111111111111',
  name: 'Test Partner',
  email: 'test@partner.example',
  status: 'SANDBOX',
};

export const TEST_KEY_ID = '22222222-2222-2222-2222-222222222222';

type SqlMatcher = (sql: string) => boolean;

interface MockPoolResponses {
  /** Return row for partner_api_keys lookup (null = key not found → INVALID_API_KEY) */
  keyLookup?: { partner: Partner } | null;
}

/**
 * Installs a spy on pool.query that returns rows based on SQL content.
 * Call in beforeEach. Restore in afterEach with vi.restoreAllMocks().
 */
export function installPoolMock(responses: MockPoolResponses) {
  const spy = vi.spyOn(pool, 'query');

  const respond = (sql: string) => {
    // Partner API key lookup
    if (sql.includes('FROM partner_api_keys') && sql.includes('WHERE key_prefix')) {
      if (!responses.keyLookup) return { rows: [], rowCount: 0 };
      return {
        rows: [{
          id: TEST_KEY_ID,
          partner_id: responses.keyLookup.partner.id,
          key_hash: TEST_API_KEY_HASH,
        }],
        rowCount: 1,
      };
    }
    // UPDATE last_used_at
    if (sql.includes('UPDATE partner_api_keys') && sql.includes('last_used_at')) {
      return { rows: [], rowCount: 1 };
    }
    // Partner lookup
    if (sql.includes('FROM partners') && sql.includes('WHERE id')) {
      if (!responses.keyLookup) return { rows: [], rowCount: 0 };
      return { rows: [responses.keyLookup.partner], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };

  spy.mockImplementation(async (sql: unknown) => {
    return respond(String(sql)) as never;
  });

  return spy;
}

/**
 * Builds a Fastify instance with apiV1Plugin registered, ready for app.inject().
 * No listening, no real network.
 */
export async function buildApiApp() {
  const Fastify = (await import('fastify')).default;
  const { apiV1Plugin } = await import('../src/api-v1.js');

  const app = Fastify({ logger: false });
  const mockMaps = {
    geocode: vi.fn().mockRejectedValue(new Error('Google Maps provider is not configured.')),
    route: vi.fn().mockRejectedValue(new Error('Google Maps provider is not configured.')),
  };

  await app.register(apiV1Plugin, { prefix: '/api/v1', maps: mockMaps });
  await app.ready();

  return { app, mockMaps };
}