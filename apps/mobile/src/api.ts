import * as SecureStore from 'expo-secure-store';

const ACCESS_TOKEN_KEY = 'courier.access-token';
const REFRESH_TOKEN_KEY = 'courier.refresh-token';
const API_URL = process.env.EXPO_PUBLIC_API_URL;

export interface AuthSession {
  token: string;
  refreshToken: string;
  user: { id: string; email: string; fullName: string; role: string };
}

export class CourierApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'CourierApiError';
  }
}

function baseUrl() {
  if (!API_URL) {
    throw new Error('Set EXPO_PUBLIC_API_URL to the COURIER API address for this device.');
  }
  return API_URL.replace(/\/$/, '');
}

async function saveTokens(token: string, refreshToken: string) {
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_TOKEN_KEY, token),
    SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken),
  ]);
}

export async function login(email: string, password: string) {
  const response = await fetch(`${baseUrl()}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const result = await response.json();
  if (!response.ok) {
    throw new CourierApiError(result.message || 'Sign in failed.', response.status);
  }
  const session = result as AuthSession;
  await saveTokens(session.token, session.refreshToken);
  return session.user;
}

async function refreshAccessToken() {
  const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
  if (!refreshToken) throw new CourierApiError('Sign in again to continue.', 401);
  const response = await fetch(`${baseUrl()}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  });
  const result = await response.json();
  if (!response.ok) {
    await clearSession();
    throw new CourierApiError(result.message || 'Sign in again to continue.', response.status);
  }
  await saveTokens(result.token, result.refreshToken);
  return result.token as string;
}

async function sendRequest(path: string, init: RequestInit, token: string) {
  return fetch(`${baseUrl()}/${path.replace(/^\/+/, '')}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });
}

export async function courierApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  let token = await SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
  if (!token) token = await refreshAccessToken();
  let response = await sendRequest(path, init, token);
  if (response.status === 401) {
    token = await refreshAccessToken();
    response = await sendRequest(path, init, token);
  }
  const result = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    throw new CourierApiError(
      result?.message || `COURIER API request failed (${response.status}).`,
      response.status,
    );
  }
  return result as T;
}

export async function clearSession() {
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
    SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
  ]);
}

export async function logout() {
  const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
  if (refreshToken) {
    try {
      await courierApi('auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      });
    } finally {
      await clearSession();
    }
  } else {
    await clearSession();
  }
}
