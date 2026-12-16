import { NextResponse } from 'next/server';

const apiUrl = process.env.COURIER_API_URL || 'http://localhost:4000';

export async function GET(
  _request: Request,
  context: { params: Promise<{ code: string }> },
) {
  const { code } = await context.params;
  let upstream: Response;
  try {
    upstream = await fetch(
      `${apiUrl}/api/v1/public/tracking/${encodeURIComponent(code)}`,
      { cache: 'no-store' },
    );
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
