import { NextRequest, NextResponse } from 'next/server';

const apiUrl = process.env.COURIER_API_URL || 'http://localhost:4000';

export async function POST(request: NextRequest) {
  let upstream: Response;
  try {
    upstream = await fetch(`${apiUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: await request.text(),
      cache: 'no-store',
    });
  } catch {
    return NextResponse.json(
      { error: 'API_UNAVAILABLE', message: 'The COURIER API is unavailable.' },
      { status: 503 },
    );
  }

  const result = await upstream.json();
  if (!upstream.ok) {
    return NextResponse.json(result, { status: upstream.status });
  }

  const response = NextResponse.json({ user: result.user }, { status: 201 });
  const secure = process.env.NODE_ENV === 'production';
  response.cookies.set('courier_access', result.token, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 15 * 60,
  });
  response.cookies.set('courier_refresh', result.refreshToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60,
  });
  return response;
}
