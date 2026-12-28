'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { courierApi } from '../../../lib/courier-api';
import {
  formatDistance,
  formatDuration,
  formatMinorAmount,
  formatQuoteSummary,
  PARCEL_SIZES,
  type DeliveryQuote,
  type DeliveryQuoteResponse,
  type ParcelSize,
} from '../../../lib/delivery-quote';
import { PageFrame } from '../../components';

interface CreatedDelivery {
  deliveryId: string;
  trackingCode: string;
  state: string;
}

export default function NewDeliveryPage() {
  const [pickupAddress, setPickupAddress] = useState('');
  const [destinationAddress, setDestinationAddress] = useState('');
  const [description, setDescription] = useState('');
  const [pickupContactName, setPickupContactName] = useState('');
  const [pickupContactPhone, setPickupContactPhone] = useState('');
  const [destinationContactName, setDestinationContactName] = useState('');
  const [destinationContactPhone, setDestinationContactPhone] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [size, setSize] = useState<ParcelSize>('M');
  const [quote, setQuote] = useState<DeliveryQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [delivery, setDelivery] = useState<CreatedDelivery | null>(null);
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function getQuote() {
    if (pickupAddress.trim().length < 5 || destinationAddress.trim().length < 5) {
      setMessage('Enter pickup and destination addresses (at least 5 characters each).');
      return;
    }
    const weight = Number(weightKg);
    if (!weightKg.trim() || !Number.isFinite(weight) || weight <= 0) {
      setMessage('Enter the parcel weight in kilograms.');
      return;
    }
    setQuoting(true);
    setMessage('');
    try {
      const result = await courierApi<DeliveryQuoteResponse>('deliveries/quote', {
        method: 'POST',
        body: JSON.stringify({
          pickupAddress,
          destinationAddress,
          weightKg: weight,
          size,
        }),
      });
      setQuote(result.quote);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Price could not be calculated.');
    } finally {
      setQuoting(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setMessage('');
    try {
      const quoteInputs = weightKg.trim() ? { weightKg: Number(weightKg), size } : {};
      const result = await courierApi<CreatedDelivery>('deliveries', {
        method: 'POST',
        body: JSON.stringify({
          pickupAddress,
          destinationAddress,
          description: description || undefined,
          pickupContactName: pickupContactName || undefined,
          pickupContactPhone: pickupContactPhone || undefined,
          destinationContactName: destinationContactName || undefined,
          destinationContactPhone: destinationContactPhone || undefined,
          deliveryInstructions: deliveryInstructions || undefined,
          ...quoteInputs,
        }),
      });
      setDelivery(result);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Delivery could not be created.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PageFrame>
      <main>
        <section className="page-hero">
          <div className="container page-hero-inner">
            <span className="eyebrow">Create a delivery</span>
            <h1>Start a clearer journey.</h1>
            <p>Enter pickup and destination addresses. COURIER will geocode them using the configured maps provider.</p>
          </div>
        </section>
        <section className="section">
          <div className="container">
            {delivery ? (
              <div className="status-panel created-delivery">
                <span className="eyebrow">Delivery created</span>
                <h2>{delivery.trackingCode}</h2>
                <p>Status: {delivery.state}. A rider has not been assigned yet.</p>
                <Link
                  className="button"
                  href={`/track?trackingCode=${encodeURIComponent(delivery.trackingCode)}`}
                >
                  Open tracking
                </Link>
              </div>
            ) : (
              <form className="status-panel form-grid delivery-form" onSubmit={submit}>
                <label className="field field-full">
                  <span>Pickup address</span>
                  <input
                    autoComplete="street-address"
                    maxLength={500}
                    minLength={5}
                    onChange={(event) => { setPickupAddress(event.target.value); setQuote(null); }}
                    required
                    value={pickupAddress}
                  />
                </label>
                <label className="field field-full">
                  <span>Destination address</span>
                  <input
                    autoComplete="shipping street-address"
                    maxLength={500}
                    minLength={5}
                    onChange={(event) => { setDestinationAddress(event.target.value); setQuote(null); }}
                    required
                    value={destinationAddress}
                  />
                </label>
                <label className="field">
                  <span>Weight (kg)</span>
                  <input
                    inputMode="decimal"
                    max={1000}
                    min={0.01}
                    onChange={(event) => { setWeightKg(event.target.value); setQuote(null); }}
                    placeholder="e.g. 5"
                    step={0.01}
                    type="number"
                    value={weightKg}
                  />
                </label>
                <label className="field">
                  <span>Parcel size</span>
                  <select
                    onChange={(event) => { setSize(event.target.value as ParcelSize); setQuote(null); }}
                    value={size}
                  >
                    {PARCEL_SIZES.map((value) => (
                      <option key={value} value={value}>{value}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Parcel description</span>
                  <input
                    maxLength={500}
                    onChange={(event) => setDescription(event.target.value)}
                    value={description}
                  />
                </label>
                <label className="field">
                  <span>Delivery instructions</span>
                  <input
                    maxLength={1000}
                    onChange={(event) => setDeliveryInstructions(event.target.value)}
                    value={deliveryInstructions}
                  />
                </label>
                <label className="field">
                  <span>Pickup contact name</span>
                  <input
                    maxLength={120}
                    onChange={(event) => setPickupContactName(event.target.value)}
                    value={pickupContactName}
                  />
                </label>
                <label className="field">
                  <span>Pickup contact phone</span>
                  <input
                    autoComplete="tel"
                    maxLength={16}
                    onChange={(event) => setPickupContactPhone(event.target.value)}
                    pattern="^\+?[1-9]\d{6,14}$"
                    placeholder="+14155552671"
                    value={pickupContactPhone}
                  />
                </label>
                <label className="field">
                  <span>Delivery contact name</span>
                  <input
                    maxLength={120}
                    onChange={(event) => setDestinationContactName(event.target.value)}
                    value={destinationContactName}
                  />
                </label>
                <label className="field">
                  <span>Delivery contact phone</span>
                  <input
                    autoComplete="tel"
                    maxLength={16}
                    onChange={(event) => setDestinationContactPhone(event.target.value)}
                    pattern="^\+?[1-9]\d{6,14}$"
                    placeholder="+14155552671"
                    value={destinationContactPhone}
                  />
                </label>
                <button
                  className="button button-outline field-full"
                  disabled={quoting || submitting}
                  onClick={() => void getQuote()}
                  type="button"
                >
                  {quoting ? 'Getting price...' : 'Get price'}
                </button>
                {quote && (
                  <div className="field-full" style={{ padding: 16, border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface)' }}>
                    <span className="eyebrow">Estimated price</span>
                    <p style={{ margin: '8px 0', fontSize: 22, fontWeight: 800, color: 'var(--navy)' }}>
                      {formatMinorAmount(quote.currency, quote.totalMinor)}
                    </p>
                    <p style={{ margin: 0, color: 'var(--muted)', fontSize: 12 }}>
                      {formatDistance(quote.distanceMeters)} · {formatDuration(quote.durationSeconds)} · {quote.weightKg} kg · Size {quote.size}
                    </p>
                    <ul style={{ margin: '12px 0 0', paddingLeft: 18, color: 'var(--muted)', fontSize: 13 }}>
                      {formatQuoteSummary(quote).map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="form-message field-full" role="status" aria-live="polite">{message}</p>
                <button className="button field-full" disabled={submitting} type="submit">
                  {submitting ? 'Creating delivery…' : 'Create delivery'}
                </button>
                <p className="delivery-terms field-full">
                  Creating a delivery does not confirm payment or rider availability. No live location is shared until a rider is assigned and explicitly starts location sharing.
                </p>
              </form>
            )}
          </div>
        </section>
      </main>
    </PageFrame>
  );
}
