import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { courierApi } from '../src/lib/courier-api';

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type FetchMock = Mock<FetchFn>;

function installFetch(): FetchMock {
  const mock = vi.fn<FetchFn>();
  vi.stubGlobal('fetch', mock);
  return mock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('courierApi', () => {
  it('calls the /api/courier proxy with same-origin credentials and no-store cache', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }),
    );

    const result = await courierApi<{ ok: boolean }>('dispatch/overview');

    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/courier/dispatch/overview');
    expect(init).toEqual({ cache: 'no-store', credentials: 'same-origin', headers: {} });
  });

  it('sends JSON content type and merges custom headers when a body is provided', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ rider: null }), { status: 200, headers: { 'content-type': 'application/json' } }),
    );

    await courierApi('admin/riders/abc', {
      method: 'PATCH',
      body: JSON.stringify({ isActive: false }),
      headers: { 'X-Request-Id': 'req-1' },
    });

    const [, init] = fetchMock.mock.calls[0];
    expect(init?.method).toBe('PATCH');
    expect(init?.body).toBe('{"isActive":false}');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json', 'X-Request-Id': 'req-1' });
  });

  it('throws the API error message on non-2xx responses', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: 'RIDER_HAS_ACTIVE_DELIVERY', message: 'Cannot deactivate a rider with an active delivery.' }),
        { status: 409, headers: { 'content-type': 'application/json' } },
      ),
    );

    await expect(
      courierApi('admin/riders/abc', { method: 'PATCH', body: '{}' }),
    ).rejects.toThrow('Cannot deactivate a rider with an active delivery.');
  });

  it('falls back to a generic message when the error body is not JSON', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(
      new Response('upstream exploded', { status: 500, headers: { 'content-type': 'text/plain' } }),
    );

    await expect(courierApi('dispatch/overview')).rejects.toThrow('COURIER API request failed (500).');
  });

  it('returns null for 204 No Content responses', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await courierApi('admin/riders/abc', { method: 'DELETE' });

    expect(result).toBeNull();
  });
});
