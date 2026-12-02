import * as Crypto from 'expo-crypto';
import * as Location from 'expo-location';
import * as Network from 'expo-network';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import * as TaskManager from 'expo-task-manager';
import { courierApi, CourierApiError } from './api';

export const LOCATION_TASK = 'courier-active-location';
const SESSION_KEY = 'courier.location-session';
const QUEUE_KEY = 'courier.location-queue-key';
const LOCATION_MAX_AGE_MS = 10 * 60 * 1000;

export type LocationScope = 'DELIVERY' | 'AVAILABILITY';

export interface LocationSession {
  scope: LocationScope;
  deliveryId?: string;
}

interface QueuedLocation {
  eventId: string;
  scope: LocationScope;
  deliveryId?: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  headingDegrees?: number;
  speedMetersPerSecond?: number;
  recordedAt: string;
  deviceStatus: string;
  networkStatus: string;
}

let databasePromise: Promise<SQLite.SQLiteDatabase> | undefined;

async function locationDatabase() {
  if (!databasePromise) {
    databasePromise = (async () => {
      const database = await SQLite.openDatabaseAsync('courier-location.db');
      let key = await SecureStore.getItemAsync(QUEUE_KEY);
      if (!key) {
        key = Crypto.randomUUID();
        await SecureStore.setItemAsync(QUEUE_KEY, key);
      }
      await database.execAsync(`PRAGMA key = '${key.replace(/'/g, "''")}';`);
      await database.execAsync(`
        CREATE TABLE IF NOT EXISTS queued_locations (
          event_id TEXT PRIMARY KEY NOT NULL,
          recorded_at TEXT NOT NULL,
          event_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS queued_locations_time
          ON queued_locations(recorded_at);
      `);
      return database;
    })();
  }
  return databasePromise;
}

async function flushQueue() {
  const database = await locationDatabase();
  const queue = await database.getAllAsync<{
    event_id: string;
    recorded_at: string;
    event_json: string;
  }>(
    'SELECT event_id, recorded_at, event_json FROM queued_locations ORDER BY recorded_at ASC LIMIT 100',
  );
  const now = Date.now();
  for (const queued of queue) {
    if (now - new Date(queued.recorded_at).getTime() > LOCATION_MAX_AGE_MS) {
      await database.runAsync('DELETE FROM queued_locations WHERE event_id = ?', queued.event_id);
      continue;
    }
    try {
      await courierApi('rider/locations', {
        method: 'POST',
        body: queued.event_json,
      });
      await database.runAsync('DELETE FROM queued_locations WHERE event_id = ?', queued.event_id);
    } catch (error) {
      if (error instanceof CourierApiError && [403, 409, 422].includes(error.status)) {
        await database.runAsync('DELETE FROM queued_locations WHERE event_id = ?', queued.event_id);
        if (error.status === 403 || error.status === 409) {
          await SecureStore.deleteItemAsync(SESSION_KEY);
          if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
            await Location.stopLocationUpdatesAsync(LOCATION_TASK);
          }
          return;
        }
        continue;
      }
      throw error;
    }
  }
}

export async function recordLocation(
  location: Location.LocationObject,
  session: LocationSession,
) {
  const network = await Network.getNetworkStateAsync();
  const event: QueuedLocation = {
    eventId: Crypto.randomUUID(),
    scope: session.scope,
    ...(session.deliveryId ? { deliveryId: session.deliveryId } : {}),
    latitude: location.coords.latitude,
    longitude: location.coords.longitude,
    accuracyMeters: location.coords.accuracy ?? 1000,
    ...(location.coords.heading !== null && location.coords.heading !== undefined
      ? { headingDegrees: location.coords.heading }
      : {}),
    ...(location.coords.speed !== null && location.coords.speed !== undefined
      ? { speedMetersPerSecond: Math.max(0, location.coords.speed) }
      : {}),
    recordedAt: new Date(location.timestamp).toISOString(),
    deviceStatus: `location-permission-granted:${Location.Accuracy.High}`,
    networkStatus:
      network.isConnected === true
        ? 'online'
        : network.isConnected === false
          ? 'offline'
          : 'unknown',
  };
  const database = await locationDatabase();
  await database.runAsync(
    `INSERT OR IGNORE INTO queued_locations (event_id, recorded_at, event_json)
     VALUES (?, ?, ?)`,
    event.eventId,
    event.recordedAt,
    JSON.stringify(event),
  );
  await database.runAsync(
    `DELETE FROM queued_locations
     WHERE recorded_at < ?`,
    new Date(Date.now() - LOCATION_MAX_AGE_MS).toISOString(),
  );
  await flushQueue();
}

TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    console.error('COURIER background location task failed:', error.message);
    return;
  }
  const sessionValue = await SecureStore.getItemAsync(SESSION_KEY);
  if (!sessionValue) return;
  const session = JSON.parse(sessionValue) as LocationSession;
  const locations = (data as { locations?: Location.LocationObject[] } | undefined)?.locations;
  if (!locations?.length) return;
  for (const location of locations) {
    try {
      await recordLocation(location, session);
    } catch (uploadError) {
      console.warn(
        'COURIER GPS is queued and will retry when connectivity returns:',
        uploadError instanceof Error ? uploadError.message : 'network unavailable',
      );
      return;
    }
  }
});

export async function requestLocationPermissions() {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (!foreground.granted) {
    throw new Error('Location permission is required before going on duty.');
  }
  const background = await Location.requestBackgroundPermissionsAsync();
  return { backgroundGranted: background.granted };
}

export async function startLocationUpdates(
  session: LocationSession,
  backgroundGranted: boolean,
) {
  await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
  if (!backgroundGranted) {
    return false;
  }

  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  }
  const isDelivery = session.scope === 'DELIVERY';
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: isDelivery ? Location.Accuracy.High : Location.Accuracy.Balanced,
    timeInterval: isDelivery ? 10_000 : 60_000,
    distanceInterval: isDelivery ? 25 : 100,
    deferredUpdatesInterval: isDelivery ? 30_000 : 120_000,
    deferredUpdatesDistance: isDelivery ? 40 : 150,
    pausesUpdatesAutomatically: !isDelivery,
    showsBackgroundLocationIndicator: true,
    activityType: Location.ActivityType.AutomotiveNavigation,
    foregroundService: {
      notificationTitle: 'COURIER location sharing is on',
      notificationBody:
        isDelivery
          ? 'Your location is shared with this delivery and authorized operations.'
          : 'Your availability location is shared with authorized dispatch.',
      killServiceOnDestroy: false,
    },
  });
  return true;
}

export async function stopLocationUpdates() {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  }
  await SecureStore.deleteItemAsync(SESSION_KEY);
}

export async function flushQueuedLocations() {
  await flushQueue();
}

export function locationOptions(scope: LocationScope): Location.LocationOptions {
  return {
    accuracy: scope === 'DELIVERY' ? Location.Accuracy.High : Location.Accuracy.Balanced,
    timeInterval: scope === 'DELIVERY' ? 10_000 : 60_000,
    distanceInterval: scope === 'DELIVERY' ? 25 : 100,
  };
}
