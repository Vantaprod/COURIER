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

const PROGRESS_PATH: DeliveryState[] = [
  'CREATED',
  'PAYMENT_PENDING',
  'CONFIRMED',
  'SEARCHING_FOR_RIDER',
  'RIDER_ASSIGNED',
  'RIDER_EN_ROUTE_TO_PICKUP',
  'RIDER_ARRIVED_AT_PICKUP',
  'PARCEL_PICKED_UP',
  'IN_TRANSIT',
  'RIDER_ARRIVED_AT_DESTINATION',
  'DELIVERED',
];

const EXCEPTIONAL_STATES: DeliveryState[] = [
  'CANCELLED',
  'FAILED',
  'RETURN_REQUESTED',
  'RETURN_IN_TRANSIT',
  'RETURNED',
  'DELIVERY_DISPUTED',
];

const STAGES: Array<{ label: string; milestone: DeliveryState }> = [
  { label: 'Booked', milestone: 'CREATED' },
  { label: 'Rider assigned', milestone: 'RIDER_ASSIGNED' },
  { label: 'In transit', milestone: 'PARCEL_PICKED_UP' },
  { label: 'Delivered', milestone: 'DELIVERED' },
];

function stageReached(state: DeliveryState, milestone: DeliveryState): boolean {
  const stateIdx = PROGRESS_PATH.indexOf(state);
  const milestoneIdx = PROGRESS_PATH.indexOf(milestone);
  if (stateIdx === -1 || milestoneIdx === -1) return false;
  return stateIdx >= milestoneIdx;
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

  const exceptional = EXCEPTIONAL_STATES.includes(data.state);
  const stages = STAGES.map((stage) => ({
    ...stage,
    done: !exceptional && stageReached(data.state, stage.milestone),
  }));
  const completedCount = stages.filter((s) => s.done).length;
  const percent = Math.round((completedCount / STAGES.length) * 100);

  return (
    <section className="live-tracking" aria-label="Public shipment tracking">
      <div className="live-tracking-heading">
        <div>
          <span className="eyebrow">SHIPMENT STATUS</span>
          <h2>{stateLabels[data.state] ?? data.state}</h2>
          <p>
            Tracking reference: <strong>{data.trackingCode}</strong>
          </p>
        </div>
        <span className={'status-pill' + (exceptional ? '' : ' is-active')}>
          {exceptional ? 'Needs attention' : data.state === 'DELIVERED' ? 'Completed' : 'In progress'}
        </span>
      </div>

      {!exceptional && (
        <div className="tracking-progress" aria-label="Shipment progress">
          <div
            className="tracking-progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={STAGES.length}
            aria-valuenow={completedCount}
            aria-label={`Shipment progress: ${completedCount} of ${STAGES.length} stages complete`}
          >
            <div className="tracking-progress-fill" style={{ width: `${percent}%` }} />
          </div>
          <ol className="tracking-progress-steps">
            {stages.map((stage) => (
              <li key={stage.milestone} className={stage.done ? 'tracking-step is-done' : 'tracking-step'}>
                <span className="tracking-step-dot" aria-hidden="true" />
                <span className="tracking-step-label">{stage.label}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {exceptional && (
        <p className="tracking-exception" role="status">
          This shipment needs operator attention. Contact COURIER support for details.
        </p>
      )}

      {data.timeline.length === 0 ? (
        <p className="tracking-empty">No tracking events recorded yet. Updates will appear here as the shipment moves.</p>
      ) : (
        <ol className="delivery-timeline">
          {data.timeline.map((event, index) => (
            <li key={`${event.eventType}-${event.recordedAt}-${index}`}>
              <span className="timeline-dot" />
              <span>{event.toState ? (stateLabels[event.toState] ?? event.toState) : event.eventType}</span>
              <time dateTime={event.recordedAt}>{new Date(event.recordedAt).toLocaleString()}</time>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
