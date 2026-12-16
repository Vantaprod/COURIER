'use client';

import { useEffect, useState } from 'react';
import { stateLabels, type DeliveryState } from '../lib/delivery-states';

interface PublicTrackingData {
  trackingCode: string;
  state: DeliveryState;
  timeline: Array<{
    eventType: string;
    fromState: DeliveryState | null;
    toState: DeliveryState | null;
    recordedAt: string;
  }>;
}

export default function PublicTracking({ trackingCode }: { trackingCode: string }) {
  const [data, setData] = useState<PublicTrackingData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetch(`/api/public-tracking/${encodeURIComponent(trackingCode)}`, { cache: 'no-store' })
      .then(async (response) => {
        const result = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(result?.message || `Tracking request failed (${response.status}).`);
        }
        if (active) setData(result as PublicTrackingData);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Tracking could not be loaded.');
        }
      });
    return () => {
      active = false;
    };
  }, [trackingCode]);

  if (error) {
    return <p className="tracking-error" role="alert">{error}</p>;
  }
  if (!data) {
    return <p className="tracking-loading" role="status">Loading tracking status...</p>;
  }

  return (
    <section className="live-tracking" aria-label="Public shipment tracking">
      <div className="live-tracking-heading">
        <div>
          <span className="eyebrow">SHIPMENT STATUS</span>
          <h2>{stateLabels[data.state] ?? data.state}</h2>
          <p>Tracking reference: <strong>{data.trackingCode}</strong></p>
        </div>
      </div>
      <ol className="delivery-timeline">
        {data.timeline.map((event, index) => (
          <li key={`${event.eventType}-${event.recordedAt}-${index}`}>
            <span className="timeline-dot" />
            <span>{event.toState ? (stateLabels[event.toState] ?? event.toState) : event.eventType}</span>
            <time dateTime={event.recordedAt}>{new Date(event.recordedAt).toLocaleString()}</time>
          </li>
        ))}
      </ol>
    </section>
  );
}
