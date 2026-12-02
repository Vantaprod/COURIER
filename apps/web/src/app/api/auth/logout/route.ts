import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

const apiUrl = process.env.COURIER_API_URL || 'http://localhost:4000';

export async function POST() {
  const cookieStore = await cookies();
  const accessToken = cookieStore.get('courier_access')?.value;
  const refreshToken = cookieStore.get('courier_refresh')?.value;

  if (accessToken && refreshToken) {
    try {
      await fetch(`${apiUrl}/auth/logout`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refreshToken }),
        cache: 'no-store',
      });
    } catch {
      const response = NextResponse.json(
        { error: 'API_UNAVAILABLE', message: 'Could not revoke the server session.' },
        { status: 503 },
      );
      return clearCookies(response);
    }
  }

  return clearCookies(new NextResponse(null, { status: 204 }));
}

function clearCookies(response: NextResponse) {
  response.cookies.set('courier_access', '', { httpOnly: true, path: '/', maxAge: 0 });
  response.cookies.set('courier_refresh', '', { httpOnly: true, path: '/', maxAge: 0 });
  return response;
}
