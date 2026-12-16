import { describe, expect, it } from 'vitest';
import { calculateQuote, InvalidQuoteInputError, PRICING } from './pricing.js';

describe('pricing', () => {
  it('calculates base + distance + weight with S multiplier (1.00x)', () => {
    const q = calculateQuote({ distanceMeters: 25000, weightKg: 5, size: 'S' });
    expect(q.currency).toBe('NGN');
    expect(q.baseFeeMinor).toBe(50_000);
    expect(q.distanceFeeMinor).toBe(300_000);
    expect(q.weightFeeMinor).toBe(20_000);
    expect(q.subtotalMinor).toBe(370_000);
    expect(q.sizeMultiplierBps).toBe(10_000);
    expect(q.totalMinor).toBe(370_000);
  });

  it('applies M, L, and XL multipliers correctly', () => {
    const m = calculateQuote({ distanceMeters: 25000, weightKg: 5, size: 'M' });
    const l = calculateQuote({ distanceMeters: 25000, weightKg: 5, size: 'L' });
    const xl = calculateQuote({ distanceMeters: 25000, weightKg: 5, size: 'XL' });
    expect(m.sizeMultiplierBps).toBe(PRICING.sizeMultipliersBps.M);
    expect(m.totalMinor).toBe(Math.round((370_000 * 12_500) / 10_000));
    expect(l.totalMinor).toBe(Math.round((370_000 * 16_000) / 10_000));
    expect(xl.totalMinor).toBe(Math.round((370_000 * 20_000) / 10_000));
  });

  it('rounds fractional distance and weight to whole kobo', () => {
    const q = calculateQuote({ distanceMeters: 1500, weightKg: 0.5, size: 'S' });
    expect(q.distanceFeeMinor).toBe(18_000);
    expect(q.weightFeeMinor).toBe(2_000);
    expect(q.subtotalMinor).toBe(70_000);
    expect(q.totalMinor).toBe(70_000);
  });

  it('rejects non-positive distance, out-of-range weight, and unknown size', () => {
    expect(() => calculateQuote({ distanceMeters: 0, weightKg: 1, size: 'S' })).toThrow(InvalidQuoteInputError);
    expect(() => calculateQuote({ distanceMeters: -5, weightKg: 1, size: 'S' })).toThrow(InvalidQuoteInputError);
    expect(() => calculateQuote({ distanceMeters: 1000, weightKg: 0, size: 'S' })).toThrow(InvalidQuoteInputError);
    expect(() => calculateQuote({ distanceMeters: 1000, weightKg: 2000, size: 'S' })).toThrow(InvalidQuoteInputError);
    expect(() => calculateQuote({ distanceMeters: 1000, weightKg: 1, size: 'XXL' })).toThrow(InvalidQuoteInputError);
  });
});