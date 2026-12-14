import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
  TEST_KEY_ID,
  type ApiKeyStore,
  type ApiKeyRecord,
} from './mock-pool.js';
import { hashApiKey } from '../src/api-v1.js';

const AUTH_HEADER = `Bearer ${TEST_API_KEY}`;

describe('API key rotation and expiry', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    const built = await buildApiApp();
    app = built.app;
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('rotation creates a new key, returns the secret once, and revokes the current key', async () => {
    const apiKeyStore: ApiKeyStore = new Map();
    installPoolMock(
      { keyLookup: { partner: TEST_PARTNER } },
      { apiKeyStore },
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/keys',
      headers: { Authorization: AUTH_HEADER, 'Content-Type': 'application/json' },
      payload: JSON.stringify({ name: 'Rotated', environment: 'test', revokeCurrent: true }),
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.key).toMatch(/^cr_test_/);
    expect(body.id).toBeTruthy();
    expect(body.prefix).toBe(body.key.slice(0, 16));
    expect(body.environment).toBe('test');

    const newRec = apiKeyStore.get(body.id);
    expect(newRec).toBeDefined();
    expect(newRec!.hash).toBe(hashApiKey(body.key));
    expect(newRec!.partnerId).toBe(TEST_PARTNER.id);
    expect(newRec!.revokedAt).toBeNull();

    const oldRec = apiKeyStore.get(TEST_KEY_ID);
    expect(oldRec).toBeDefined();
    expect(oldRec!.revokedAt).not.toBeNull();
  });

  it('rejects an expired API key with 401 INVALID_API_KEY', async () => {
    installPoolMock({
      keyLookup: {
        partner: TEST_PARTNER,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { Authorization: AUTH_HEADER },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'INVALID_API_KEY' });
  });

  it('rejects a revoked API key with 401 INVALID_API_KEY', async () => {
    installPoolMock({
      keyLookup: {
        partner: TEST_PARTNER,
        revokedAt: new Date(),
      },
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { Authorization: AUTH_HEADER },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'INVALID_API_KEY' });
  });

  it('GET /keys lists keys without exposing secret or hash', async () => {
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/keys',
      headers: { Authorization: AUTH_HEADER },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.keys)).toBe(true);
    expect(body.keys.length).toBeGreaterThanOrEqual(1);

    for (const k of body.keys) {
      expect(k).not.toHaveProperty('key');
      expect(k).not.toHaveProperty('key_hash');
      expect(k).not.toHaveProperty('keyHash');
      expect(k).not.toHaveProperty('hash');
      expect(k).not.toHaveProperty('secret');
      expect(k).not.toHaveProperty('fullKey');
      expect(k).toHaveProperty('id');
      expect(k).toHaveProperty('name');
      expect(k).toHaveProperty('prefix');
      expect(k).toHaveProperty('environment');
      expect(k).toHaveProperty('createdAt');
      expect(k).toHaveProperty('lastUsedAt');
      expect(k).toHaveProperty('expiresAt');
      expect(k).toHaveProperty('revokedAt');
    }
  });

  it('DELETE /keys/:id revokes own key (204) and rejects other partner keys (404)', async () => {
    const apiKeyStore: ApiKeyStore = new Map();
    const otherKey: ApiKeyRecord = {
      id: '99999999-9999-4999-8999-999999999999',
      partnerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      name: 'Other partner key',
      prefix: 'cr_test_other_',
      hash: 'other-hash-placeholder',
      environment: 'test',
      createdAt: new Date(),
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
    };
    apiKeyStore.set(otherKey.id, otherKey);

    installPoolMock(
      { keyLookup: { partner: TEST_PARTNER } },
      { apiKeyStore },
    );

    const otherRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/keys/${otherKey.id}`,
      headers: { Authorization: AUTH_HEADER },
    });
    expect(otherRes.statusCode).toBe(404);
    expect(otherRes.json()).toMatchObject({ error: 'NOT_FOUND' });
    expect(apiKeyStore.get(otherKey.id)!.revokedAt).toBeNull();

    const ownRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/keys/${TEST_KEY_ID}`,
      headers: { Authorization: AUTH_HEADER },
    });
    expect(ownRes.statusCode).toBe(204);
    expect(apiKeyStore.get(TEST_KEY_ID)!.revokedAt).not.toBeNull();
  });

  it('accepts an API key with a far-future expires_at', async () => {
    installPoolMock({
      keyLookup: {
        partner: TEST_PARTNER,
        expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      },
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { Authorization: AUTH_HEADER },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
  });
});