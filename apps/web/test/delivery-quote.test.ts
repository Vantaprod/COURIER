import { describe, expect, it } from 'vitest';
import {
  formatDistance,
  formatDuration,
  formatMinorAmount,
  formatQuoteSummary,
  formatSizeMultiplier,
  PARCEL_SIZES,
  type DeliveryQuote,
} from '../src/lib/delivery-quote';

describe('delivery-quote formatting', () => {
  it('formats NGN minor units with symbol and thousands separator', () => {
    expect(formatMinorAmount('NGN', 370_000)).toBe('₦3,700.00');
    expect(formatMinorAmount('NGN', 5)).toBe('₦0.05');
    expect(formatMinorAmount('NGN', 0)).toBe('₦0.00');
  });

  it('falls back to the currency code for unknown currencies', () => {
    expect(formatMinorAmount('XYZ', 100)).toBe('XYZ 1.00');
    expect(formatMinorAmount('USD', 2_500)).toBe('$25.00');
  });

  it('handles non-finite amounts without throwing', () => {
    expect(formatMinorAmount('NGN', Number.NaN)).toBe('₦0.00');
    expect(formatMinorAmount('NGN', Number.POSITIVE_INFINITY)).toBe('₦0.00');
  });

  it('formats size multipliers from basis points', () => {
    expect(formatSizeMultiplier(10_000)).toBe('×1.00');
    expect(formatSizeMultiplier(12_500)).toBe('×1.25');
    expect(formatSizeMultiplier(16_000)).toBe('×1.60');
    expect(formatSizeMultiplier(20_000)).toBe('×2.00');
  });

  it('formats distance below and above 1 km', () => {
    expect(formatDistance(900)).toBe('900 m');
    expect(formatDistance(1_000)).toBe('1.0 km');
    expect(formatDistance(25_000)).toBe('25.0 km');
  });

  it('formats duration in minutes and hours', () => {
    expect(formatDuration(90)).toBe('2 min');
    expect(formatDuration(3_600)).toBe('1 h 0 min');
    expect(formatDuration(5_400)).toBe('1 h 30 min');
  });

  it('exposes the four parcel sizes in canonical order', () => {
    expect(PARCEL_SIZES).toEqual(['S', 'M', 'L', 'XL']);
  });

  it('formats a full quote summary with one line per fee', () => {
    const quote: DeliveryQuote = {
      currency: 'NGN',
      weightKg: 5,
      size: 'M',
      distanceMeters: 25_000,
      durationSeconds: 1_800,
      breakdown: {
        baseFeeMinor: 50_000,
        distanceFeeMinor: 300_000,
        weightFeeMinor: 20_000,
        subtotalMinor: 370_000,
        sizeMultiplierBps: 12_500,
        totalMinor: 462_500,
      },
      totalMinor: 462_500,
      expiresAt: '2026-12-28T00:00:00.000Z',
    };
    const lines = formatQuoteSummary(quote);
    expect(lines).toContain('Base fee: ₦500.00');
    expect(lines).toContain('Distance: ₦3,000.00');
    expect(lines).toContain('Weight: ₦200.00');
    expect(lines).toContain('Subtotal: ₦3,700.00');
    expect(lines).toContain('Size M: ×1.25');
    expect(lines).toContain('Total: ₦4,625.00');
  });
});
