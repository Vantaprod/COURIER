import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';

const apiUrl = process.env.COURIER_API_URL || 'http://localhost:4000';

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

interface RefreshedTokens {
  token: string;
  refreshToken: string;
}

async function proxy(request: NextRequest, context: RouteContext) {
  const cookieStore = await cookies();
  let accessToken = cookieStore.get('courier_access')?.value;
  const refreshToken = cookieStore.get('courier_refresh')?.value;
  let rotated: RefreshedTokens | null = null;

  if (!accessToken && refreshToken) {
    try {
      const refreshed = await fetch(`${apiUrl}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
        cache: 'no-store',
      });
      if (refreshed.ok) {
        rotated = (await refreshed.json()) as RefreshedTokens;
        accessToken = rotated.token;
      }
    } catch {
      return NextResponse.json(
        { error: 'API_UNAVAILABLE', message: 'The COURIER API is unavailable.' },
        { status: 503 },
      );
    }
  }

  if (!accessToken) {
    return NextResponse.json(
      { error: 'UNAUTHENTICATED', message: 'Sign in to continue.' },
      { status: 401 },
    );
  }

  const { path } = await context.params;
  const pathname = path.map((segment) => encodeURIComponent(segment)).join('/');
  const body =
    request.method === 'GET' || request.method === 'HEAD'
      ? undefined
      : await request.text();
  let upstream: Response;
  try {
    upstream = await fetch(`${apiUrl}/${pathname}${request.nextUrl.search}`, {
      method: request.method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { 'Content-Type': request.headers.get('content-type') || 'application/json' } : {}),
      },
      body,
      cache: 'no-store',
    });
  } catch {
    return NextResponse.json(
      { error: 'API_UNAVAILABLE', message: 'The COURIER API is unavailable.' },
      { status: 503 },
    );
  }

  const response = new NextResponse(await upstream.arrayBuffer(), {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
      'Cache-Control': 'no-store',
    },
  });
  if (rotated) setSessionCookies(response, rotated);
  return response;
}

function setSessionCookies(response: NextResponse, tokens: RefreshedTokens) {
  const secure = process.env.NODE_ENV === 'production';
  response.cookies.set('courier_access', tokens.token, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 15 * 60,
  });
  response.cookies.set('courier_refresh', tokens.refreshToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60,
  });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
