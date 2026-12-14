import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { GoogleMapsProvider } from '../src/maps/provider.js';
import {
  buildApiApp,
  installPoolMock,
  TEST_API_KEY,
  TEST_PARTNER,
} from './mock-pool.js';

describe('Provider timeout', () => {
  let origFetch: typeof fetch;

  beforeEach(() => {
    origFetch = globalThis.fetch;
    vi.stubEnv('MAPS_TIMEOUT_MS', '200');
    (globalThis as { fetch: typeof fetch }).fetch = ((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      })
    ) as typeof fetch;
  });

  afterEach(() => {
    (globalThis as { fetch: typeof fetch }).fetch = origFetch;
    vi.unstubAllEnvs();
  });

  it('geocode times out and throws the expected error', async () => {
    const provider = new GoogleMapsProvider('fake-key');
    await expect(provider.geocode('123 Test St')).rejects.toThrow('Google Maps provider timed out.');
  });

  it('route times out and throws the expected error', async () => {
    const provider = new GoogleMapsProvider('fake-key');
    await expect(
      provider.route(
        { latitude: 37.422, longitude: -122.084 },
        { latitude: 37.331, longitude: -122.03 },
      ),
    ).rejects.toThrow('Google Maps provider timed out.');
  });
});

describe('503 mapping for provider timeout', () => {
  let app: FastifyInstance;
  let mockMaps: { geocode: ReturnType<typeof vi.fn>; route: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    const built = await buildApiApp();
    app = built.app;
    mockMaps = built.mockMaps as typeof mockMaps;
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('POST /shipments returns 503 MAPS_PROVIDER_TIMEOUT when provider throws timeout', async () => {
    installPoolMock({ keyLookup: { partner: TEST_PARTNER } });
    mockMaps.geocode.mockRejectedValue(new Error('Google Maps provider timed out.'));

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/shipments',
      headers: {
        Authorization: `Bearer ${TEST_API_KEY}`,
        'Content-Type': 'application/json',
      },
      payload: JSON.stringify({
        pickupAddress: '1600 Amphitheatre Pkwy, Mountain View, CA',
        destinationAddress: '1 Infinite Loop, Cupertino, CA',
      }),
    });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: 'MAPS_PROVIDER_TIMEOUT' });
  });
});