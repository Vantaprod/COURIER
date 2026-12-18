'use client';

import { useCallback, useEffect, useState } from 'react';
import { courierApi } from '../../lib/courier-api';

interface AdminRider {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  createdAt: string;
  publicName: string;
  vehicleLabel: string | null;
  available: boolean;
}

interface RiderAdminPanelProps {
  onChanged?: () => void | Promise<void>;
}

type Filter = 'all' | 'active' | 'inactive';

export default function RiderAdminPanel({ onChanged }: RiderAdminPanelProps) {
  const [riders, setRiders] = useState<AdminRider[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');

  const load = useCallback(async () => {
    const result = await courierApi<{ riders: AdminRider[] }>('admin/riders');
    setRiders(result.riders);
  }, []);

  useEffect(() => {
    let active = true;
    courierApi<{ riders: AdminRider[] }>('admin/riders')
      .then((result) => {
        if (!active) return;
        setRiders(result.riders);
        setLoading(false);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        setError(loadError instanceof Error ? loadError.message : 'Riders could not be loaded.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function toggleActive(rider: AdminRider) {
    setBusyId(rider.id);
    setFeedback('');
    setError('');
    try {
      await courierApi('admin/riders/' + rider.id, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !rider.isActive }),
      });
      setFeedback(rider.isActive ? 'Rider deactivated.' : 'Rider reactivated.');
      await load();
      await onChanged?.();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Rider could not be updated.');
    } finally {
      setBusyId(null);
    }
  }

  async function deleteRider(rider: AdminRider) {
    if (!window.confirm('Delete rider ' + rider.fullName + '? This soft-deletes the account and revokes sessions.')) {
      return;
    }
    setBusyId(rider.id);
    setFeedback('');
    setError('');
    try {
      await courierApi('admin/riders/' + rider.id, { method: 'DELETE' });
      setFeedback('Rider deleted.');
      await load();
      await onChanged?.();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Rider could not be deleted.');
    } finally {
      setBusyId(null);
    }
  }

  const visible = riders.filter((rider) => {
    if (filter === 'active') return rider.isActive;
    if (filter === 'inactive') return !rider.isActive;
    return true;
  });

  return (
    <section className="dispatch-panel" style={{ marginTop: 24 }}>
      <h2>Rider administration</h2>
      <p className="tracking-note">
        Admin-only. Deactivating or deleting a rider revokes their sessions and frees availability.
      </p>
      {error && <p className="tracking-error" role="alert">{error}</p>}
      {feedback && <p className="form-message" role="status">{feedback}</p>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
        {(['all', 'active', 'inactive'] as Filter[]).map((value) => (
          <button
            key={value}
            className={filter === value ? 'button' : 'button button-outline'}
            onClick={() => setFilter(value)}
            type="button"
          >
            {value === 'all' ? 'All' : value === 'active' ? 'Active' : 'Inactive'}
          </button>
        ))}
      </div>
      {loading ? (
        <p className="tracking-loading" role="status">Loading riders...</p>
      ) : visible.length === 0 ? (
        <p>No riders match this filter.</p>
      ) : (
        visible.map((rider) => (
          <article
            className="rider-row"
            key={rider.id}
            style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 0', borderBottom: '1px solid rgba(7,27,73,.08)' }}
          >
            <span className={'rider-presence ' + (rider.available ? 'is-available' : '')} />
            <div style={{ flex: 1, minWidth: 200 }}>
              <strong>{rider.fullName}</strong> <span>{rider.isActive ? 'Active' : 'Inactive'}</span>
              <div><small>{rider.email}</small></div>
              <div>
                <small>
                  {rider.publicName}
                  {rider.vehicleLabel ? ' - ' + rider.vehicleLabel : ''}
                  {rider.available ? ' - available' : ''}
                </small>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="button button-secondary"
                disabled={busyId === rider.id}
                onClick={() => void toggleActive(rider)}
                type="button"
              >
                {rider.isActive ? 'Deactivate' : 'Reactivate'}
              </button>
              <button
                className="button button-outline"
                disabled={busyId === rider.id}
                onClick={() => void deleteRider(rider)}
                type="button"
              >
                Delete
              </button>
            </div>
          </article>
        ))
      )}
    </section>
  );
}
