// Pure helpers for the customer quote preview on /delivery/new.
// No network, no React — safe to unit-test.

export type ParcelSize = 'S' | 'M' | 'L' | 'XL';

export const PARCEL_SIZES: readonly ParcelSize[] = ['S', 'M', 'L', 'XL'];

export interface QuoteFeeBreakdown {
  baseFeeMinor: number;
  distanceFeeMinor: number;
  weightFeeMinor: number;
  subtotalMinor: number;
  sizeMultiplierBps: number;
  totalMinor: number;
}

export interface DeliveryQuote {
  currency: string;
  weightKg: number;
  size: ParcelSize;
  distanceMeters: number;
  durationSeconds: number;
  breakdown: QuoteFeeBreakdown;
  totalMinor: number;
  expiresAt: string;
}

export interface DeliveryQuoteResponse {
  quote: DeliveryQuote;
  pickup: { address: string; latitude: number; longitude: number };
  destination: { address: string; latitude: number; longitude: number };
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  NGN: '₦',
  USD: '$',
  EUR: '€',
  GBP: '£',
};

export function formatMinorAmount(currency: string, minor: number): string {
  const code = (currency || '').toUpperCase();
  const symbol = CURRENCY_SYMBOLS[code] ?? (code ? code + ' ' : '');
  const safe = Number.isFinite(minor) ? minor : 0;
  const major = safe / 100;
  return symbol + major.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatSizeMultiplier(basisPoints: number): string {
  return '×' + (basisPoints / 10_000).toFixed(2);
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '0 m';
  if (meters < 1000) return Math.round(meters) + ' m';
  return (meters / 1000).toFixed(1) + ' km';
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0 min';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return mins + ' min';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h + ' h ' + m + ' min';
}

export function formatQuoteSummary(quote: DeliveryQuote): string[] {
  const b = quote.breakdown;
  const c = quote.currency;
  return [
    'Base fee: ' + formatMinorAmount(c, b.baseFeeMinor),
    'Distance: ' + formatMinorAmount(c, b.distanceFeeMinor),
    'Weight: ' + formatMinorAmount(c, b.weightFeeMinor),
    'Subtotal: ' + formatMinorAmount(c, b.subtotalMinor),
    'Size ' + quote.size + ': ' + formatSizeMultiplier(b.sizeMultiplierBps),
    'Total: ' + formatMinorAmount(c, quote.totalMinor),
  ];
}
