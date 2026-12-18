'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import Link from 'next/link';
import CourierMap, { type MapPoint } from '../../components/CourierMap';
import { courierApi } from '../../lib/courier-api';
import { PageFrame } from '../components';
import RiderAdminPanel from './RiderAdminPanel';

interface DispatchDelivery {
  deliveryId: string;
  trackingCode: string;
  state: string;
  pickupAddress: string;
  destinationAddress: string;
  riderId: string | null;
  riderName: string | null;
  trackingEnabled: boolean;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  recordedAt: string | null;
}

interface DispatchRider {
  riderId: string;
  publicName: string;
  available: boolean;
  activeDeliveries: number;
  latitude: number | null;
  longitude: number | null;
  recordedAt: string | null;
}

interface DispatchOverview {
  deliveries: DispatchDelivery[];
  riders: DispatchRider[];
  locationRetentionDays: number;
}

export default function DispatchPage() {
  const [overview, setOverview] = useState<DispatchOverview | null>(null);
  const [error, setError] = useState('');
  const [selectedRiders, setSelectedRiders] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const [role, setRole] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await courierApi<DispatchOverview>('dispatch/overview');
    setOverview(result);
    setError('');
  }, []);

  useEffect(() => {
    let active = true;
    let socket: Socket | undefined;
    const start = async () => {
      try {
        const session = await courierApi<{ user: { role: string } }>('auth/me');
        if (!['ADMIN', 'DISPATCHER'].includes(session.user.role)) {
          throw new Error('Dispatch access is limited to authorized operations staff.');
        }
        setRole(session.user.role);
        await load();
        if (!active) return;
        const apiUrl =
          process.env.NEXT_PUBLIC_COURIER_SOCKET_URL || 'http://localhost:4000';
        socket = io(apiUrl, {
          transports: ['websocket', 'polling'],
          auth: (callback) => {
            void courierApi<{ token: string }>('auth/socket-token')
              .then(({ token }) => callback({ token }))
              .catch((authError: unknown) => {
                if (active) {
                  setError(authError instanceof Error ? authError.message : 'Dispatch auth failed.');
                }
                callback({ token: '' });
              });
          },
        });
        socket.on('connect', () => {
          socket?.emit('dispatch:subscribe', (result: { ok: boolean }) => {
            if (!result.ok && active) setError('Dispatch live feed is not authorized.');
          });
        });
        const refresh = () => {
          void load().catch((loadError: unknown) => {
            if (active) setError(loadError instanceof Error ? loadError.message : 'Dispatch refresh failed.');
          });
        };
        socket.on('dispatch:rider:location', refresh);
        socket.on('dispatch:delivery:event', refresh);
        socket.on('dispatch:rider:availability', refresh);
        socket.on('connect_error', (socketError) => {
          if (active) setError(`Live operations feed disconnected: ${socketError.message}`);
        });
        const timer = setInterval(refresh, 30_000);
        return () => clearInterval(timer);
      } catch (sessionError) {
        if (active) {
          setError(sessionError instanceof Error ? sessionError.message : 'Dispatch could not be loaded.');
        }
      }
    };

    let stopPolling: (() => void) | undefined;
    void start().then((cleanup) => {
      stopPolling = cleanup;
    });
    return () => {
      active = false;
      stopPolling?.();
      socket?.disconnect();
    };
  }, [load]);

  const points = useMemo<MapPoint[]>(() => {
    if (!overview) return [];
    const assigned = overview.deliveries.flatMap((delivery) => {
      if (!delivery.trackingEnabled || delivery.latitude === null || delivery.longitude === null) {
        return [];
      }
      return [{
        id: `${delivery.deliveryId}-${delivery.riderId}`,
        title: delivery.riderName
          ? `${delivery.riderName} · ${delivery.trackingCode}`
          : `Active delivery ${delivery.trackingCode}`,
        latitude: delivery.latitude,
        longitude: delivery.longitude,
        label: 'R',
        color: '#78c3ff',
      }];
    });
    const available = overview.riders.flatMap((rider) => {
      if (!rider.available || rider.latitude === null || rider.longitude === null) return [];
      return [{
        id: `available-${rider.riderId}`,
        title: `Available rider ${rider.publicName}`,
        latitude: rider.latitude,
        longitude: rider.longitude,
        label: 'A',
        color: '#a5e3bf',
      }];
    });
    return [...assigned, ...available];
  }, [overview]);

  async function startSearch(deliveryId: string) {
    setNotice('');
    try {
      await courierApi(`dispatch/deliveries/${deliveryId}/search`, { method: 'POST' });
      setNotice('Rider search started.');
      await load();
    } catch (actionError) {
      setNotice(actionError instanceof Error ? actionError.message : 'Could not start rider search.');
    }
  }

  async function assignRider(deliveryId: string) {
    const riderId = selectedRiders[deliveryId];
    if (!riderId) return;
    setNotice('');
    try {
      await courierApi(`dispatch/deliveries/${deliveryId}/assign`, {
        method: 'POST',
        body: JSON.stringify({ riderId }),
      });
      setNotice('Rider assigned.');
      await load();
    } catch (actionError) {
      setNotice(actionError instanceof Error ? actionError.message : 'Could not assign rider.');
    }
  }

  return (
    <PageFrame>
      <main>
        <section className="page-hero">
          <div className="container page-hero-inner">
            <span className="eyebrow">COURIER operations</span>
            <h1>Move the network forward.</h1>
            <p>Live rider and delivery visibility for authorized dispatch staff.</p>
          </div>
        </section>
        <section className="section dispatch-section">
          <div className="container">
            {error && <p className="tracking-error" role="alert">{error}</p>}
            {notice && <p className="form-message" role="status">{notice}</p>}
            {!overview ? (
              <p className="tracking-loading" role="status">Loading authorized operations data…</p>
            ) : (
              <>
                <CourierMap points={points} height={440} />
                <p className="tracking-note">
                  Only active, explicitly shared delivery locations are shown. Historical GPS is retained for {overview.locationRetentionDays} days by the configured policy.
                </p>
                <div className="dispatch-summary">
                  <article><span>Active deliveries</span><strong>{overview.deliveries.length}</strong></article>
                  <article><span>Available riders</span><strong>{overview.riders.filter((rider) => rider.available).length}</strong></article>
                  <article><span>Live rider locations</span><strong>{points.length}</strong></article>
                </div>
                <div className="dispatch-grid">
                  <section className="dispatch-panel">
                    <h2>Deliveries</h2>
                    {overview.deliveries.length === 0 && <p>No active deliveries.</p>}
                    {overview.deliveries.map((delivery) => (
                      <article className="dispatch-item" key={delivery.deliveryId}>
                        <div className="dispatch-item-heading">
                          <strong>{delivery.trackingCode}</strong>
                          <span>{delivery.state.replaceAll('_', ' ')}</span>
                        </div>
                        <p>{delivery.pickupAddress} to {delivery.destinationAddress}</p>
                        <p>
                          {delivery.riderName ? `Rider: ${delivery.riderName}` : 'No rider assigned'}
                          {delivery.trackingEnabled ? ' · sharing live' : ' · no live location'}
                          {delivery.recordedAt ? ` · updated ${new Date(delivery.recordedAt).toLocaleTimeString()}` : ''}
                        </p>
                        <div className="dispatch-actions">
                          {delivery.state === 'CREATED' && (
                            <button className="button button-secondary" onClick={() => void startSearch(delivery.deliveryId)} type="button">
                              Find a rider
                            </button>
                          )}
                          <select
                            aria-label={`Assign rider to ${delivery.trackingCode}`}
                            onChange={(event) => setSelectedRiders((current) => ({ ...current, [delivery.deliveryId]: event.target.value }))}
                            value={selectedRiders[delivery.deliveryId] || ''}
                          >
                            <option value="">Select a rider</option>
                            {overview.riders.map((rider) => (
                              <option key={rider.riderId} value={rider.riderId}>
                                {rider.publicName}{rider.available ? ' · available' : ''}
                              </option>
                            ))}
                          </select>
                          <button
                            className="button"
                            disabled={!selectedRiders[delivery.deliveryId]}
                            onClick={() => void assignRider(delivery.deliveryId)}
                            type="button"
                          >
                            Assign
                          </button>
                          <Link href={`/dispatch/deliveries/${delivery.deliveryId}`}>History</Link>
                        </div>
                      </article>
                    ))}
                  </section>
                  <section className="dispatch-panel">
                    <h2>Rider availability</h2>
                    {overview.riders.map((rider) => (
                      <article className="rider-row" key={rider.riderId}>
                        <span className={`rider-presence ${rider.available ? 'is-available' : ''}`} />
                        <div><strong>{rider.publicName}</strong><small>{rider.activeDeliveries} active deliveries</small></div>
                        <span>{rider.available ? 'Available' : 'Off duty'}</span>
                      </article>
                    ))}
                  </section>
                </div>
                {role === 'ADMIN' && (
                  <RiderAdminPanel onChanged={() => { void load(); }} />
                )}
              </>
            )}
          </div>
        </section>
      </main>
    </PageFrame>
  );
}
