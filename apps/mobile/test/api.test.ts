import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { clearSession, courierApi, CourierApiError, login, logout } from '../src/api';

const secureStore = vi.hoisted(() => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));

vi.mock('expo-secure-store', () => secureStore);

const API_URL = 'http://api.test';
const ACCESS_KEY = 'courier.access-token';
const REFRESH_KEY = 'courier.refresh-token';

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type FetchMock = Mock<FetchFn>;

function installFetch(): FetchMock {
  const mock = vi.fn<FetchFn>();
  vi.stubGlobal('fetch', mock);
  return mock;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  secureStore.getItemAsync.mockReset();
  secureStore.setItemAsync.mockReset();
  secureStore.deleteItemAsync.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('login', () => {
  it('stores the session tokens and returns the user on success', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(jsonResponse({
      token: 'access-1',
      refreshToken: 'refresh-1',
      user: { id: 'u1', email: 'rider@example.com', fullName: 'Rider', role: 'RIDER' },
    }));

    const user = await login('rider@example.com', 'hunter2');

    expect(user).toEqual({ id: 'u1', email: 'rider@example.com', fullName: 'Rider', role: 'RIDER' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(API_URL + '/auth/login');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({ email: 'rider@example.com', password: 'hunter2' }));
    expect(secureStore.setItemAsync).toHaveBeenCalledWith(ACCESS_KEY, 'access-1');
    expect(secureStore.setItemAsync).toHaveBeenCalledWith(REFRESH_KEY, 'refresh-1');
  });

  it('throws CourierApiError with the API message on failure', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'Invalid email or password.' }, 401));

    await expect(login('rider@example.com', 'wrong')).rejects.toMatchObject({
      name: 'CourierApiError',
      status: 401,
      message: 'Invalid email or password.',
    });
    expect(secureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it('throws CourierApiError with a generic message when the API omits one', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 500));

    await expect(login('rider@example.com', 'pw')).rejects.toMatchObject({
      name: 'CourierApiError',
      status: 500,
      message: 'Sign in failed.',
    });
  });

  it('propagates network failures from fetch', async () => {
    const fetchMock = installFetch();
    fetchMock.mockRejectedValueOnce(new Error('network down'));

    await expect(login('rider@example.com', 'pw')).rejects.toThrow('network down');
  });
});

describe('courierApi', () => {
  it('attaches the stored access token and returns the JSON body', async () => {
    secureStore.getItemAsync.mockResolvedValueOnce('access-token');
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }));

    const result = await courierApi<{ ok: boolean }>('health');

    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(API_URL + '/health');
    expect(init?.headers).toEqual({ Authorization: 'Bearer access-token' });
  });

  it('returns null for 204 No Content responses', async () => {
    secureStore.getItemAsync.mockResolvedValueOnce('access-token');
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await courierApi('rider/availability', { method: 'POST' });

    expect(result).toBeNull();
  });

  it('refreshes on 401 and retries once with the new token', async () => {
    secureStore.getItemAsync
      .mockResolvedValueOnce('stale-token')
      .mockResolvedValueOnce('refresh-token');
    const fetchMock = installFetch();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ error: 'UNAUTHENTICATED' }, 401))
      .mockResolvedValueOnce(jsonResponse({ token: 'fresh-token', refreshToken: 'fresh-refresh' }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    const result = await courierApi<{ ok: boolean }>('health');

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [, retryInit] = fetchMock.mock.calls[2];
    expect(retryInit?.headers).toEqual({ Authorization: 'Bearer fresh-token' });
    expect(secureStore.setItemAsync).toHaveBeenCalledWith(ACCESS_KEY, 'fresh-token');
    expect(secureStore.setItemAsync).toHaveBeenCalledWith(REFRESH_KEY, 'fresh-refresh');
  });

  it('refreshes before the first request when no access token is stored', async () => {
    secureStore.getItemAsync
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('refresh-token');
    const fetchMock = installFetch();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ token: 'fresh-token', refreshToken: 'fresh-refresh' }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    await courierApi('health');

    const [firstUrl, firstInit] = fetchMock.mock.calls[0];
    expect(firstUrl).toBe(API_URL + '/auth/refresh');
    expect(firstInit?.method).toBe('POST');
    expect(JSON.parse(String(firstInit?.body))).toEqual({ refreshToken: 'refresh-token' });
  });

  it('clears the session and throws when refresh fails', async () => {
    secureStore.getItemAsync
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('refresh-token');
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'Session expired.' }, 401));

    await expect(courierApi('health')).rejects.toMatchObject({
      name: 'CourierApiError',
      status: 401,
      message: 'Session expired.',
    });
    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith(ACCESS_KEY);
    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith(REFRESH_KEY);
  });

  it('throws CourierApiError with the API message on non-2xx responses', async () => {
    secureStore.getItemAsync.mockResolvedValueOnce('access-token');
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'Rider not found.' }, 404));

    await expect(courierApi('rider/profile')).rejects.toMatchObject({
      name: 'CourierApiError',
      status: 404,
      message: 'Rider not found.',
    });
  });

  it('throws CourierApiError with a generic message when the body is not JSON', async () => {
    secureStore.getItemAsync.mockResolvedValueOnce('access-token');
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(new Response('gateway timeout', { status: 504 }));

    await expect(courierApi('health')).rejects.toMatchObject({
      name: 'CourierApiError',
      status: 504,
      message: 'COURIER API request failed (504).',
    });
  });
});

describe('logout', () => {
  it('posts the refresh token and clears the session', async () => {
    secureStore.getItemAsync
      .mockResolvedValueOnce('refresh-token')
      .mockResolvedValueOnce('access-token');
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await logout();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(API_URL + '/auth/logout');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ refreshToken: 'refresh-token' });
    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith(ACCESS_KEY);
    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith(REFRESH_KEY);
  });

  it('clears the session without calling the API when no refresh token is stored', async () => {
    secureStore.getItemAsync.mockResolvedValueOnce(null);
    const fetchMock = installFetch();

    await logout();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith(ACCESS_KEY);
    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith(REFRESH_KEY);
  });
});

describe('clearSession', () => {
  it('deletes both stored tokens', async () => {
    await clearSession();

    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith(ACCESS_KEY);
    expect(secureStore.deleteItemAsync).toHaveBeenCalledWith(REFRESH_KEY);
  });
});
