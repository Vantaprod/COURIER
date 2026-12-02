'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import CourierMap, { type MapPoint } from '../../../../components/CourierMap';
import { courierApi } from '../../../../lib/courier-api';
import { PageFrame } from '../../components';

interface DeliveryHistory {
  shipment: {
    trackingCode: string;
    pickupAddress: string;
    destinationAddress: string;
    pickupLatitude: number;
    pickupLongitude: number;
    destinationLatitude: number;
    destinationLongitude: number;
  };
  events: Array<{
    eventType: string;
    fromState: string | null;
    toState: string | null;
    details: Record<string, unknown>;
    recordedAt: string;
  }>;
  locationHistory: Array<{
    riderId: string;
    latitude: number;
    longitude: number;
    accuracyMeters: number;
    recordedAt: string;
  }>;
  handovers: Array<{
    fromRiderId: string;
    toRiderId: string;
    status: string;
    initiatedAt: string;
    confirmedAt: string | null;
  }>;
  retentionDays: number;
}

export default function DispatchDeliveryHistoryPage() {
  const { deliveryId } = useParams<{ deliveryId: string }>();
  const [history, setHistory] = useState<DeliveryHistory | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    courierApi<DeliveryHistory>(
      `dispatch/deliveries/${encodeURIComponent(deliveryId)}/history`,
    )
      .then((result) => {
        if (active) setHistory(result);
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'History could not be loaded.');
      });
    return () => {
      active = false;
    };
  }, [deliveryId]);

  const points = useMemo<MapPoint[]>(() => {
    if (!history) return [];
    return [
      {
        id: 'pickup',
        title: `Pickup: ${history.shipment.pickupAddress}`,
        latitude: history.shipment.pickupLatitude,
        longitude: history.shipment.pickupLongitude,
        label: 'P',
      },
      {
        id: 'destination',
        title: `Destination: ${history.shipment.destinationAddress}`,
        latitude: history.shipment.destinationLatitude,
        longitude: history.shipment.destinationLongitude,
        label: 'D',
        color: '#ff9a5d',
      },
    ];
  }, [history]);

  return (
    <PageFrame>
      <main className="section">
        <div className="container">
          <Link className="text-link" href="/dispatch">Back to dispatch</Link>
          {error && <p className="tracking-error" role="alert">{error}</p>}
          {!history ? (
            <p className="tracking-loading" role="status">Loading operational history…</p>
          ) : (
            <>
              <span className="eyebrow">Operational record</span>
              <h1 className="history-title">{history.shipment.trackingCode}</h1>
              <p className="tracking-note">
                Location history is visible only to authorized operations staff and retained for {history.retentionDays} days.
              </p>
              <CourierMap
                points={points}
                path={history.locationHistory}
                height={430}
              />
              <section className="history-panel">
                <h2>Delivery events</h2>
                {history.events.map((event, index) => (
                  <article className="history-row" key={`${event.eventType}-${event.recordedAt}-${index}`}>
                    <strong>{event.toState?.replaceAll('_', ' ') || event.eventType}</strong>
                    <time dateTime={event.recordedAt}>{new Date(event.recordedAt).toLocaleString()}</time>
                    {event.fromState && <span>{event.fromState.replaceAll('_', ' ')} to {event.toState?.replaceAll('_', ' ')}</span>}
                  </article>
                ))}
              </section>
              <section className="history-panel">
                <h2>Parcel custody handovers</h2>
                {history.handovers.length === 0 && <p>No rider-to-rider handovers recorded.</p>}
                {history.handovers.map((handover, index) => (
                  <article className="history-row" key={`${handover.initiatedAt}-${index}`}>
                    <strong>{handover.status}</strong>
                    <time dateTime={handover.initiatedAt}>{new Date(handover.initiatedAt).toLocaleString()}</time>
                    <span>Transfer confirmed: {handover.confirmedAt ? new Date(handover.confirmedAt).toLocaleString() : 'No'}</span>
                  </article>
                ))}
              </section>
            </>
          )}
        </div>
      </main>
    </PageFrame>
  );
}
