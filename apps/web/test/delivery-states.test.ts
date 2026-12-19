import { describe, expect, it } from 'vitest';
import { stateLabels } from '../src/lib/delivery-states';

describe('delivery state labels', () => {
  it('defines a non-empty human label for every delivery state', () => {
    expect(Object.keys(stateLabels)).toHaveLength(17);
    for (const label of Object.values(stateLabels)) {
      expect(label.length).toBeGreaterThan(0);
    }
    expect(stateLabels.CREATED).toBe('Delivery created');
    expect(stateLabels.IN_TRANSIT).toBe('On the way to destination');
    expect(stateLabels.DELIVERED).toBe('Delivered');
    expect(stateLabels.RETURNED).toBe('Returned');
    expect(stateLabels.DELIVERY_DISPUTED).toBe('Delivery under review');
  });
});
