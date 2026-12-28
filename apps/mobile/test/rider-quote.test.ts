import { describe, expect, it } from 'vitest';
import { formatQuotedTotal } from '../src/lib/helpers';

describe('formatQuotedTotal', () => {
  it('formats NGN minor units with symbol and thousands separator', () => {
    expect(formatQuotedTotal('NGN', 370_000)).toBe('₦3,700.00');
    expect(formatQuotedTotal('NGN', 5)).toBe('₦0.05');
    expect(formatQuotedTotal('NGN', 0)).toBe('₦0.00');
  });

  it('falls back to the currency code for unknown currencies', () => {
    expect(formatQuotedTotal('XYZ', 100)).toBe('XYZ 1.00');
    expect(formatQuotedTotal('USD', 2_500)).toBe('$25.00');
  });

  it('guards non-finite amounts', () => {
    expect(formatQuotedTotal('NGN', Number.NaN)).toBe('₦0.00');
    expect(formatQuotedTotal('NGN', Number.POSITIVE_INFINITY)).toBe('₦0.00');
  });
});
