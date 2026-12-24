export interface CoverageBox {
  name: string;
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

// Approximate pilot coverage boxes for Lagos. Refine with precise polygons later.
export const PILOT_COVERAGE: CoverageBox[] = [
  { name: 'Victoria Island', minLat: 6.405, maxLat: 6.445, minLng: 3.33, maxLng: 3.435 },
  { name: 'Ikoyi', minLat: 6.445, maxLat: 6.48, minLng: 3.425, maxLng: 3.465 },
  { name: 'Lekki Phase 1', minLat: 6.43, maxLat: 6.49, minLng: 3.465, maxLng: 3.55 },
  { name: 'Ikeja', minLat: 6.55, maxLat: 6.65, minLng: 3.28, maxLng: 3.4 },
];

export function coverageAreaFor(latitude: number, longitude: number): string | null {
  const match = PILOT_COVERAGE.find(
    (box) =>
      latitude >= box.minLat &&
      latitude < box.maxLat &&
      longitude >= box.minLng &&
      longitude < box.maxLng,
  );
  return match ? match.name : null;
}

export function isWithinPilotCoverage(latitude: number, longitude: number): boolean {
  return coverageAreaFor(latitude, longitude) !== null;
}