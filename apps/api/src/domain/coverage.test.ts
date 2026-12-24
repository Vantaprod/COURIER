import { describe, it, expect } from 'vitest';
import { coverageAreaFor, isWithinPilotCoverage } from './coverage.js';

describe('pilot coverage', () => {
  it('accepts the pilot areas', () => {
    expect(coverageAreaFor(6.4281, 3.4219)).toBe('Victoria Island');
    expect(coverageAreaFor(6.455, 3.434)).toBe('Ikoyi');
    expect(coverageAreaFor(6.447, 3.472)).toBe('Lekki Phase 1');
    expect(coverageAreaFor(6.6018, 3.3515)).toBe('Ikeja');
  });

  it('rejects coordinates outside the pilot areas', () => {
    expect(isWithinPilotCoverage(9.0765, 7.3986)).toBe(false);
    expect(isWithinPilotCoverage(6.0, 3.0)).toBe(false);
  });
});