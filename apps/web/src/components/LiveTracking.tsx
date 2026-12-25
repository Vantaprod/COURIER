'use client';

import { useEffect, useMemo, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { courierApi } from '../lib/courier-api';
import CourierMap, { type MapPoint } from './CourierMap';
import { stateLabels, type DeliveryState } from '../lib/delivery-states';

interface TrackingData {
  deliveryId: string;
  trackingCode: string;
  state: DeliveryState;
  pickup: { address: string; latitude: number; longitude: number };
  destination: { address: string; latitude: number; longitude: number };
  rider: { publicName: string | null; vehicle: string | null } | null;
  location: {
    latitude: number;
    longitude: number;
    accuracyMeters: number;
    recordedAt: string;
    stale: boolean;
  } | null;
  route: { distanceMeters: number; durationSeconds: number; encodedPolyline: string } | null;
  routeTarget: 'PICKUP' | 'DESTINATION';
  routeUnavailableReason?: string;
  trackingActive: boolean;
  events: Array<{
    eventType: string;
    fromState: DeliveryState | null;
    toState: DeliveryState | null;
    recordedAt: string;
  }>;
}

interface LiveTrackingProps {
  trackingCode: string;
}

const EXCEPTIONAL_STATES: DeliveryState[] = [
  'CANCELLED',
  'FAILED',
  'RETURN_REQUESTED',
  'RETURN_IN_TRANSIT',
  'RETURNED',
  'DELIVERY_DISPUTED',
];

function displayDistance(meters: number) {
  return meters >= 1000
    ? `${(meters / 1000).toFixed(1)} km`
    : `${Math.round(meters)} m`;
}

function displayDuration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes >= 60
    ? `${Math.floor(minutes / 60)} hr ${minutes % 60} min`
    : `${minutes} min`;
}

export default function LiveTracking({ trackingCode }: LiveTrackingProps) {
  const [tracking, setTracking] = useState<TrackingData | null>(null);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState('');

  useEffect(() => {
    let active = true;
    let socket: Socket | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;

    const load = async () => {
      const result = await courierApi<TrackingData>(
        `tracking/${encodeURIComponent(trackingCode)}`,
      );
      if (active) {
        setTracking(result);
        setUpdatedAt(new Date().toISOString());
        setError('');
      }
      return result;
    };

    const connect = async () => {
      try {
        const initialTracking = await load();
        const apiUrl =
          process.env.NEXT_PUBLIC_COURIER_SOCKET_URL || 'http://localhost:4000';
        socket = io(apiUrl, {
          transports: ['websocket', 'polling'],
          reconnection: true,
          auth: (callback) => {
            void courierApi<{ token: string }>('auth/socket-token')
              .then(({ token }) => callback({ token }))
              .catch((socketError: unknown) => {
                if (active) {
                  setError(
                    socketError instanceof Error
                      ? socketError.message
                      : 'Unable to authorize live tracking.',
                  );
                }
                callback({ token: '' });
              });
          },
        });
        socket.on('connect', () => {
          socket?.emit(
            'tracking:subscribe',
            { deliveryId: initialTracking.deliveryId },
            (result: { ok: boolean; error?: string }) => {
              if (!result.ok && active) {
                setError('You are not authorized to view this delivery.');
              }
            },
          );
        });
        socket.on('rider:location', (location: TrackingData['location']) => {
          if (!active || !location) return;
          setTracking((current) =>
            current
              ? { ...current, location, trackingActive: !location.stale }
              : current,
          );
          setUpdatedAt(new Date().toISOString());
        });
        socket.on(
          'delivery:event',
          (event: { state?: DeliveryState; recordedAt?: string; event?: string }) => {
            if (!active) return;
            if (
              event.state === 'DELIVERED' ||
              event.state === 'CANCELLED' ||
              event.state === 'RETURNED'
            ) {
              if (timer) clearInterval(timer);
            }
            setTracking((current) =>
              current && event.state
                ? {
                    ...current,
                    state: event.state,
                    trackingActive:
                      event.state === 'DELIVERED' ? false : current.trackingActive,
                    events: [
                      ...current.events,
                      {
                        eventType: event.event || 'DELIVERY_STATE_CHANGED',
                        fromState: current.state,
                        toState: event.state,
                        recordedAt: event.recordedAt || new Date().toISOString(),
                      },
                    ],
                  }
                : current,
            );
          },
        );
        socket.on('tracking:sharing', (event: { sharingEnabled: boolean }) => {
          if (active) {
            setTracking((current) =>
              current
                ? { ...current, trackingActive: event.sharingEnabled }
                : current,
            );
          }
        });
        socket.on('connect_error', (socketError) => {
          if (active) setError(`Live updates disconnected: ${socketError.message}`);
        });
        timer = setInterval(() => {
          void load().catch((loadError: unknown) => {
            if (active) {
              setError(loadError instanceof Error ? loadError.message : 'Tracking refresh failed.');
            }
          });
        }, 30_000);
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Tracking could not be loaded.');
        }
      }
    };

    void connect();
    return () => {
      active = false;
      if (timer) clearInterval(timer);
      socket?.disconnect();
    };
  }, [trackingCode]);

  const points = useMemo<MapPoint[]>(() => {
    if (!tracking) return [];
    const result: MapPoint[] = [
      {
        id: 'pickup',
        title: `Pickup: ${tracking.pickup.address}`,
        latitude: tracking.pickup.latitude,
        longitude: tracking.pickup.longitude,
        label: 'P',
      },
      {
        id: 'destination',
        title: `Destination: ${tracking.destination.address}`,
        latitude: tracking.destination.latitude,
        longitude: tracking.destination.longitude,
        label: 'D',
        color: '#ff6b16',
      },
    ];
    if (tracking.location) {
      result.push({
        id: 'rider',
        title: tracking.rider?.publicName
          ? `Rider ${tracking.rider.publicName}`
          : 'Assigned rider',
        latitude: tracking.location.latitude,
        longitude: tracking.location.longitude,
        label: 'R',
        color: '#60a5fa',
      });
    }
    return result;
  }, [tracking]);

  if (error && !tracking) {
    return <p className="tracking-error" role="alert">{error}</p>;
  }
  if (!tracking) return <p className="tracking-loading" role="status">Loading authorized delivery data…</p>;

  return (
    <section className="live-tracking" aria-label="Live shipment tracking">
      <div className="live-tracking-heading">
        <div>
          <span className="eyebrow">LIVE DELIVERY</span>
          <div className="live-tracking-title-row">
            <h2>{stateLabels[tracking.state]}</h2>
            <span
              className={
                'status-pill' +
                (EXCEPTIONAL_STATES.includes(tracking.state) ? '' : ' is-active')
              }
            >
              {tracking.state === 'DELIVERED'
                ? 'Completed'
                : EXCEPTIONAL_STATES.includes(tracking.state)
                  ? 'Needs attention'
                  : 'In progress'}
            </span>
          </div>
          <p>Tracking reference: <strong>{tracking.trackingCode}</strong></p>
        </div>
        <span className={`live-status ${tracking.trackingActive ? 'is-live' : ''}`}>
          {tracking.trackingActive ? 'LIVE UPDATES' : 'LIVE LOCATION PAUSED'}
        </span>
      </div>
      {error && <p className="tracking-error" role="status">{error}</p>}
      {tracking.location?.stale && (
        <p className="tracking-stale" role="status">
          Rider location may be out of date. Last update{' '}
          {new Date(tracking.location.recordedAt).toLocaleTimeString()}.
        </p>
      )}
      <CourierMap points={points} encodedPolyline={tracking.route?.encodedPolyline} height={390} />
      <div className="tracking-facts">
        <div><span>Pickup</span><strong>{tracking.pickup.address}</strong></div>
        <div><span>Destination</span><strong>{tracking.destination.address}</strong></div>
        <div><span>Assigned rider</span><strong>{tracking.rider?.publicName || 'Not assigned yet'}</strong></div>
        <div><span>Last location update</span><strong>{tracking.location ? new Date(tracking.location.recordedAt).toLocaleTimeString() : 'No location received'}</strong></div>
        {tracking.route && (
          <>
            <div><span>Distance remaining</span><strong>{displayDistance(tracking.route.distanceMeters)}</strong></div>
            <div><span>Provider ETA</span><strong>{displayDuration(tracking.route.durationSeconds)}</strong></div>
          </>
        )}
      </div>
      {tracking.routeUnavailableReason && (
        <p className="tracking-note" role="status">
          Route and ETA are unavailable because the maps provider is not configured.
        </p>
      )}
      {tracking.events.length === 0 ? (
        <p className="tracking-empty" role="status">
          No tracking events recorded yet. Updates will appear here as the delivery moves.
        </p>
      ) : (
        <ol className="delivery-timeline">
          {tracking.events.map((event, index) => (
            <li key={`${event.eventType}-${event.recordedAt}-${index}`}>
              <span className="timeline-dot" />
              <span>{event.toState ? stateLabels[event.toState] : event.eventType}</span>
              <time dateTime={event.recordedAt}>{new Date(event.recordedAt).toLocaleString()}</time>
            </li>
          ))}
        </ol>
      )}
      <p className="tracking-note">
        Live parcel location reflects the assigned carrier&apos;s device, not a GPS tracker inside the parcel.
      </p>
      {updatedAt && <p className="tracking-updated">Screen updated {new Date(updatedAt).toLocaleTimeString()}</p>}
    </section>
  );
}
