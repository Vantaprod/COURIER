import { NextRequest, NextResponse } from 'next/server';

const apiUrl = process.env.COURIER_API_URL || 'http://localhost:4000';

export async function POST(request: NextRequest) {
  let upstream: Response;
  try {
    upstream = await fetch(`${apiUrl}/api/v1/partners/signup`, {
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

  const body = await upstream.text();
  return new NextResponse(body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}