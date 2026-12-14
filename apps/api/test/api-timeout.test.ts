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
  it('geocode times out at 5s and throws the expected error', async () => {
    vi.useFakeTimers();
    const origFetch = globalThis.fetch;
    (globalThis as { fetch: typeof fetch }).fetch = ((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      })
    ) as typeof fetch;

    try {
      const provider = new GoogleMapsProvider('fake-key');
      const promise = provider.geocode('123 Test St');
      await vi.advanceTimersByTimeAsync(5000);
      await expect(promise).rejects.toThrow('Google Maps provider timed out.');
    } finally {
      (globalThis as { fetch: typeof fetch }).fetch = origFetch;
      vi.useRealTimers();
    }
  });

  it('route times out at 5s and throws the expected error', async () => {
    vi.useFakeTimers();
    const origFetch = globalThis.fetch;
    (globalThis as { fetch: typeof fetch }).fetch = ((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      })
    ) as typeof fetch;

    try {
      const provider = new GoogleMapsProvider('fake-key');
      const promise = provider.route(
        { latitude: 37.422, longitude: -122.084 },
        { latitude: 37.331, longitude: -122.03 },
      );
      await vi.advanceTimersByTimeAsync(5000);
      await expect(promise).rejects.toThrow('Google Maps provider timed out.');
    } finally {
      (globalThis as { fetch: typeof fetch }).fetch = origFetch;
      vi.useRealTimers();
    }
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