function getTimeoutMs(): number {
  const env = Number(process.env.MAPS_TIMEOUT_MS);
  return Number.isFinite(env) && env > 0 ? env : 5_000;
}

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface GeocodedPlace extends Coordinates {
  formattedAddress: string;
  providerPlaceId: string;
}

export interface RouteEstimate {
  distanceMeters: number;
  durationSeconds: number;
  encodedPolyline: string;
}

export interface MapsProvider {
  geocode(address: string): Promise<GeocodedPlace>;
  route(origin: Coordinates, destination: Coordinates): Promise<RouteEstimate>;
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError' || error.name === 'AbortError';
}

async function fetchWithTimeout(url: string | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(getTimeoutMs()) });
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new Error('Google Maps provider timed out.');
    }
    throw error;
  }
}

export class GoogleMapsProvider implements MapsProvider {
  constructor(private readonly apiKey?: string) {}

  async geocode(address: string): Promise<GeocodedPlace> {
    const key = this.requireKey();
    const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    url.searchParams.set('address', address);
    url.searchParams.set('key', key);
    const response = await fetchWithTimeout(url);
    if (!response.ok) throw new Error(`Google geocoding request failed: ${response.status}`);
    const payload = (await response.json()) as {
      status: string;
      results?: Array<{
        formatted_address: string;
        place_id: string;
        geometry: { location: { lat: number; lng: number } };
      }>;
    };
    const place = payload.results?.[0];
    if (payload.status !== 'OK' || !place) {
      throw new Error(`Address could not be geocoded (${payload.status}).`);
    }
    return {
      latitude: place.geometry.location.lat,
      longitude: place.geometry.location.lng,
      formattedAddress: place.formatted_address,
      providerPlaceId: place.place_id,
    };
  }

  async route(origin: Coordinates, destination: Coordinates): Promise<RouteEstimate> {
    const key = this.requireKey();
    const response = await fetchWithTimeout(
      'https://routes.googleapis.com/directions/v2:computeRoutes',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask':
            'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
        },
        body: JSON.stringify({
          origin: {
            location: {
              latLng: {
                latitude: origin.latitude,
                longitude: origin.longitude,
              },
            },
          },
          destination: {
            location: {
              latLng: {
                latitude: destination.latitude,
                longitude: destination.longitude,
              },
            },
          },
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
        }),
      },
    );
    if (!response.ok) throw new Error(`Google route request failed: ${response.status}`);
    const payload = (await response.json()) as {
      routes?: Array<{
        distanceMeters: number;
        duration: string;
        polyline: { encodedPolyline: string };
      }>;
    };
    const route = payload.routes?.[0];
    if (!route) throw new Error('No route was returned by the maps provider.');
    return {
      distanceMeters: route.distanceMeters,
      durationSeconds: Number.parseInt(route.duration.replace(/s$/, ''), 10),
      encodedPolyline: route.polyline.encodedPolyline,
    };
  }

  private requireKey(): string {
    if (!this.apiKey) throw new Error('Google Maps provider is not configured.');
    return this.apiKey;
  }
}