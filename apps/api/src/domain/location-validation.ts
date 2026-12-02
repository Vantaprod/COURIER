export interface LocationEventInput {
  eventId: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  headingDegrees?: number;
  speedMetersPerSecond?: number;
  recordedAt: string;
}

export interface PreviousLocation {
  latitude: number;
  longitude: number;
  recordedAt: Date;
}

const MAX_ACCURACY_METERS = 200;
const MAX_FUTURE_SKEW_MS = 30_000;
const MAX_AGE_MS = 10 * 60_000;
const MAX_PLAUSIBLE_SPEED_MPS = 60;
const MIN_UPDATE_INTERVAL_MS = 1_000;

export function validateLocationEvent(
  event: LocationEventInput,
  now: Date,
  previous?: PreviousLocation,
): string | null {
  const recordedAt = new Date(event.recordedAt);
  if (Number.isNaN(recordedAt.getTime())) return 'Invalid recorded timestamp.';
  if (recordedAt.getTime() > now.getTime() + MAX_FUTURE_SKEW_MS) {
    return 'Location timestamp is too far in the future.';
  }
  if (recordedAt.getTime() < now.getTime() - MAX_AGE_MS) {
    return 'Location update is too old.';
  }
  if (event.accuracyMeters > MAX_ACCURACY_METERS) {
    return 'GPS accuracy is insufficient.';
  }
  if (
    event.headingDegrees !== undefined &&
    (event.headingDegrees < 0 || event.headingDegrees > 360)
  ) {
    return 'Heading must be between 0 and 360 degrees.';
  }
  if (
    event.speedMetersPerSecond !== undefined &&
    (event.speedMetersPerSecond < 0 || event.speedMetersPerSecond > MAX_PLAUSIBLE_SPEED_MPS)
  ) {
    return 'Reported speed is outside the permitted range.';
  }

  if (previous) {
    if (recordedAt.getTime() <= previous.recordedAt.getTime()) {
      return 'Location timestamp must advance beyond the previous update.';
    }

    const elapsedSeconds =
      (recordedAt.getTime() - previous.recordedAt.getTime()) / 1000;
    if (elapsedSeconds * 1000 < MIN_UPDATE_INTERVAL_MS) {
      return 'Location updates are arriving too frequently.';
    }
    const distanceMeters = distanceBetweenMeters(
      previous.latitude,
      previous.longitude,
      event.latitude,
      event.longitude,
    );
    if (elapsedSeconds > 0 && distanceMeters / elapsedSeconds > MAX_PLAUSIBLE_SPEED_MPS) {
      return 'Location movement exceeds the permitted speed.';
    }
  }

  return null;
}

function distanceBetweenMeters(
  latitudeA: number,
  longitudeA: number,
  latitudeB: number,
  longitudeB: number,
): number {
  const earthRadiusMeters = 6_371_000;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = toRadians(latitudeB - latitudeA);
  const longitudeDelta = toRadians(longitudeB - longitudeA);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(toRadians(latitudeA)) *
      Math.cos(toRadians(latitudeB)) *
      Math.sin(longitudeDelta / 2) ** 2;
  return earthRadiusMeters * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}
