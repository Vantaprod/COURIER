import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { NextRequest } from 'next/server';
import { POST as loginPOST } from '../src/app/api/auth/login/route';
import { POST as logoutPOST } from '../src/app/api/auth/logout/route';
import { POST as registerPOST } from '../src/app/api/auth/register/route';
import { GET as courierGET, POST as courierPOST } from '../src/app/api/courier/[...path]/route';
import { GET as publicTrackingGET } from '../src/app/api/public-tracking/[code]/route';
import { POST as partnerSignupPOST } from '../src/app/api/partners/signup/route';

const cookieJar = vi.hoisted(() => new Map<string, string>());

interface CookieCall {
  name: string;
  value: string;
  options?: Record<string, unknown>;
}

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieJar.get(name);
      return value === undefined ? undefined : { name, value };
    },
  }),
}));

vi.mock('next/server', () => {
  class MockNextRequest {}
  class MockNextResponse extends Response {
    cookieCalls: CookieCall[];
    cookies: {
      set: (name: string, value: string, options?: Record<string, unknown>) => void;
      get: (name: string) => { value: string } | undefined;
    };

    constructor(body?: BodyInit | null, init?: ResponseInit) {
      super(body, init);
      const calls: CookieCall[] = [];
      this.cookieCalls = calls;
      this.cookies = {
        set: (name, value, options) => {
          calls.push({ name, value, options });
        },
        get: (name) => {
          const found = calls.find((call) => call.name === name);
          return found ? { value: found.value } : undefined;
        },
      };
    }

    static json(body: unknown, init?: ResponseInit) {
      const headers = new Headers(init?.headers);
      headers.set('content-type', 'application/json');
      return new MockNextResponse(JSON.stringify(body), {
        status: init?.status ?? 200,
        headers,
      });
    }
  }

  return { NextResponse: MockNextResponse, NextRequest: MockNextRequest };
});

const API_BASE = 'http://localhost:4000';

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

function makeRequest(
  url: string,
  options: { method?: string; body?: string; headers?: Record<string, string> } = {},
): NextRequest {
  const queryIndex = url.indexOf('?');
  const search = queryIndex === -1 ? '' : url.slice(queryIndex);
  return {
    method: options.method ?? 'GET',
    headers: new Headers(options.headers ?? {}),
    nextUrl: { search },
    text: async () => options.body ?? '',
  } as unknown as NextRequest;
}

function cookieCallsOf(response: Response): CookieCall[] {
  return (response as unknown as { cookieCalls: CookieCall[] }).cookieCalls;
}

beforeEach(() => {
  cookieJar.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('courier proxy route', () => {
  it('returns 401 when no session cookies are present', async () => {
    const fetchMock = installFetch();

    const res = await courierGET(makeRequest('/api/courier/dispatch/overview'), {
      params: Promise.resolve({ path: ['dispatch', 'overview'] }),
    });

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'UNAUTHENTICATED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards the access token, path, query and body to the API', async () => {
    cookieJar.set('courier_access', 'access-1');
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(jsonResponse({ shipments: [], pagination: { total: 0 } }));

    const res = await courierPOST(
      makeRequest('/api/courier/dispatch/deliveries/abc/assign?force=1', {
        method: 'POST',
        body: '{"riderId":"r1"}',
        headers: { 'content-type': 'application/json' },
      }),
      { params: Promise.resolve({ path: ['dispatch', 'deliveries', 'abc', 'assign'] }) },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ shipments: [], pagination: { total: 0 } });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(API_BASE + '/dispatch/deliveries/abc/assign?force=1');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe('{"riderId":"r1"}');
    expect(init?.headers).toEqual({
      Authorization: 'Bearer access-1',
      'Content-Type': 'application/json',
    });
  });

  it('does not send a body for GET requests', async () => {
    cookieJar.set('courier_access', 'access-1');
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }));

    await courierGET(makeRequest('/api/courier/auth/me'), {
      params: Promise.resolve({ path: ['auth', 'me'] }),
    });

    const [, init] = fetchMock.mock.calls[0];
    expect(init?.method).toBe('GET');
    expect(init?.body).toBeUndefined();
    expect(init?.headers).toEqual({ Authorization: 'Bearer access-1' });
  });

  it('refreshes an expired access token and rotates the cookies', async () => {
    cookieJar.set('courier_refresh', 'refresh-1');
    const fetchMock = installFetch();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ token: 'fresh-access', refreshToken: 'fresh-refresh' }))
      .mockResolvedValueOnce(jsonResponse({ deliveries: [] }));

    const res = await courierGET(makeRequest('/api/courier/dispatch/overview'), {
      params: Promise.resolve({ path: ['dispatch', 'overview'] }),
    });

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [refreshUrl, refreshInit] = fetchMock.mock.calls[0];
    expect(refreshUrl).toBe(API_BASE + '/auth/refresh');
    expect(refreshInit?.method).toBe('POST');
    expect(JSON.parse(String(refreshInit?.body))).toEqual({ refreshToken: 'refresh-1' });

    const [upstreamUrl, upstreamInit] = fetchMock.mock.calls[1];
    expect(upstreamUrl).toBe(API_BASE + '/dispatch/overview');
    expect(upstreamInit?.headers).toEqual({ Authorization: 'Bearer fresh-access' });

    const calls = cookieCallsOf(res);
    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'courier_access', value: 'fresh-access' }),
        expect.objectContaining({ name: 'courier_refresh', value: 'fresh-refresh' }),
      ]),
    );
  });

  it('returns 401 when the refresh token is rejected', async () => {
    cookieJar.set('courier_refresh', 'stale-refresh');
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'INVALID_REFRESH' }, 401));

    const res = await courierGET(makeRequest('/api/courier/auth/me'), {
      params: Promise.resolve({ path: ['auth', 'me'] }),
    });

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'UNAUTHENTICATED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns 503 when the upstream API is unreachable', async () => {
    cookieJar.set('courier_access', 'access-1');
    const fetchMock = installFetch();
    fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

    const res = await courierGET(makeRequest('/api/courier/auth/me'), {
      params: Promise.resolve({ path: ['auth', 'me'] }),
    });

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'API_UNAVAILABLE' });
  });
});

describe('public tracking proxy route', () => {
  it('forwards the encoded tracking code without credentials and passes status/body through', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(jsonResponse({ trackingCode: 'CR-ABC123', state: 'IN_TRANSIT', timeline: [] }));

    const res = await publicTrackingGET(makeRequest('/api/public-tracking/CR-ABC123'), {
      params: Promise.resolve({ code: 'CR-ABC123' }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ trackingCode: 'CR-ABC123', state: 'IN_TRANSIT', timeline: [] });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(API_BASE + '/api/v1/public/tracking/CR-ABC123');
    expect(init).toEqual({ cache: 'no-store' });
  });

  it('passes 404 through unchanged', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'NOT_FOUND', message: 'Tracking code not found.' }, 404));

    const res = await publicTrackingGET(makeRequest('/api/public-tracking/CR-NOPE00'), {
      params: Promise.resolve({ code: 'CR-NOPE00' }),
    });

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: 'NOT_FOUND' });
  });

  it('returns 503 when the API is unreachable', async () => {
    const fetchMock = installFetch();
    fetchMock.mockRejectedValueOnce(new Error('down'));

    const res = await publicTrackingGET(makeRequest('/api/public-tracking/CR-ABC123'), {
      params: Promise.resolve({ code: 'CR-ABC123' }),
    });

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'API_UNAVAILABLE' });
  });
});

describe('auth proxy routes', () => {
  it('login stores session cookies and returns only the user', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        token: 'access-login',
        refreshToken: 'refresh-login',
        user: { id: 'u1', email: 'ops@example.com', fullName: 'Ops', role: 'ADMIN' },
      }),
    );

    const res = await loginPOST(
      makeRequest('/api/auth/login', {
        method: 'POST',
        body: '{"email":"ops@example.com","password":"correct horse battery staple"}',
        headers: { 'content-type': 'application/json' },
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      user: { id: 'u1', email: 'ops@example.com', fullName: 'Ops', role: 'ADMIN' },
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(API_BASE + '/auth/login');
    expect(init?.body).toBe('{"email":"ops@example.com","password":"correct horse battery staple"}');

    const calls = cookieCallsOf(res);
    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'courier_access',
          value: 'access-login',
          options: expect.objectContaining({ httpOnly: true, path: '/' }),
        }),
        expect.objectContaining({ name: 'courier_refresh', value: 'refresh-login' }),
      ]),
    );
  });

  it('login propagates API errors without setting cookies', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' }, 401));

    const res = await loginPOST(
      makeRequest('/api/auth/login', {
        method: 'POST',
        body: '{"email":"a@b.c","password":"wrong"}',
        headers: { 'content-type': 'application/json' },
      }),
    );

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'INVALID_CREDENTIALS' });
    expect(cookieCallsOf(res)).toHaveLength(0);
  });

  it('login returns 503 when the API is unreachable', async () => {
    const fetchMock = installFetch();
    fetchMock.mockRejectedValueOnce(new Error('down'));

    const res = await loginPOST(
      makeRequest('/api/auth/login', {
        method: 'POST',
        body: '{}',
        headers: { 'content-type': 'application/json' },
      }),
    );

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'API_UNAVAILABLE' });
  });

  it('register creates an account, sets cookies and returns 201', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          token: 'access-reg',
          refreshToken: 'refresh-reg',
          user: { id: 'u2', email: 'new@example.com', fullName: 'New User', role: 'CUSTOMER' },
        },
        201,
      ),
    );

    const res = await registerPOST(
      makeRequest('/api/auth/register', {
        method: 'POST',
        body: '{"email":"new@example.com","password":"correct horse battery staple","fullName":"New User"}',
        headers: { 'content-type': 'application/json' },
      }),
    );

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      user: { id: 'u2', email: 'new@example.com', fullName: 'New User', role: 'CUSTOMER' },
    });
    expect(cookieCallsOf(res)).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'courier_access', value: 'access-reg' })]),
    );
  });

  it('logout revokes the upstream session and clears cookies', async () => {
    cookieJar.set('courier_access', 'access-logout');
    cookieJar.set('courier_refresh', 'refresh-logout');
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const res = await logoutPOST();

    expect(res.status).toBe(204);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(API_BASE + '/auth/logout');
    expect(init?.headers).toEqual({
      Authorization: 'Bearer access-logout',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(String(init?.body))).toEqual({ refreshToken: 'refresh-logout' });

    const calls = cookieCallsOf(res);
    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'courier_access', value: '', options: expect.objectContaining({ maxAge: 0 }) }),
        expect.objectContaining({ name: 'courier_refresh', value: '', options: expect.objectContaining({ maxAge: 0 }) }),
      ]),
    );
  });

  it('logout clears cookies even when the API is unreachable', async () => {
    cookieJar.set('courier_access', 'access-logout');
    cookieJar.set('courier_refresh', 'refresh-logout');
    const fetchMock = installFetch();
    fetchMock.mockRejectedValueOnce(new Error('down'));

    const res = await logoutPOST();

    expect(res.status).toBe(503);
    expect(cookieCallsOf(res)).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'courier_access', value: '' })]),
    );
  });

  it('logout without cookies returns 204 and never calls the API', async () => {
    const fetchMock = installFetch();

    const res = await logoutPOST();

    expect(res.status).toBe(204);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(cookieCallsOf(res)).toHaveLength(2);
  });
});

describe('partner signup proxy route', () => {
  it('forwards the signup payload and returns the one-time key response', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        partner: { id: 'p1', name: 'Acme', email: 'ops@acme.test', status: 'SANDBOX' },
        apiKey: 'cr_test_abc',
        keyPrefix: 'cr_test_abc',
        environment: 'test',
      }, 201),
    );

    const res = await partnerSignupPOST(
      makeRequest('/api/partners/signup', {
        method: 'POST',
        body: '{"name":"Acme","email":"ops@acme.test"}',
        headers: { 'content-type': 'application/json' },
      }),
    );

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ apiKey: 'cr_test_abc', environment: 'test' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(API_BASE + '/api/v1/partners/signup');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(init?.body).toBe('{"name":"Acme","email":"ops@acme.test"}');
  });

  it('passes duplicate email 409 through', async () => {
    const fetchMock = installFetch();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: 'PARTNER_EMAIL_IN_USE', message: 'A partner already uses this email address.' }, 409),
    );

    const res = await partnerSignupPOST(
      makeRequest('/api/partners/signup', {
        method: 'POST',
        body: '{"name":"Acme","email":"ops@acme.test"}',
        headers: { 'content-type': 'application/json' },
      }),
    );

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'PARTNER_EMAIL_IN_USE' });
  });

  it('returns 503 when the API is unreachable', async () => {
    const fetchMock = installFetch();
    fetchMock.mockRejectedValueOnce(new Error('down'));

    const res = await partnerSignupPOST(
      makeRequest('/api/partners/signup', {
        method: 'POST',
        body: '{}',
        headers: { 'content-type': 'application/json' },
      }),
    );

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'API_UNAVAILABLE' });
  });
});
