// Hardcoded pricing model for the COURIER quotations engine.
// All amounts are in minor units (kobo for NGN).

export type ParcelSize = 'S' | 'M' | 'L' | 'XL';

export const PRICING = {
  currency: 'NGN',
  baseFeeMinor: 50_000,
  perKmMinor: 12_000,
  perKgMinor: 4_000,
  sizeMultipliersBps: {
    S: 10_000,
    M: 12_500,
    L: 16_000,
    XL: 20_000,
  } as Record<ParcelSize, number>,
  ttlSeconds: 24 * 60 * 60,
  minWeightKg: 0.01,
  maxWeightKg: 1000,
} as const;

export interface QuoteInput {
  distanceMeters: number;
  weightKg: number;
  size: string;
}

export interface QuoteBreakdown {
  currency: 'NGN';
  baseFeeMinor: number;
  distanceFeeMinor: number;
  weightFeeMinor: number;
  subtotalMinor: number;
  sizeMultiplierBps: number;
  totalMinor: number;
  distanceMeters: number;
  weightKg: number;
  size: string;
}

export class InvalidQuoteInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidQuoteInputError';
  }
}

export function calculateQuote(input: QuoteInput): QuoteBreakdown {
  if (!Number.isFinite(input.distanceMeters) || input.distanceMeters <= 0) {
    throw new InvalidQuoteInputError('distanceMeters must be a positive finite number.');
  }
  if (
    !Number.isFinite(input.weightKg) ||
    input.weightKg < PRICING.minWeightKg ||
    input.weightKg > PRICING.maxWeightKg
  ) {
    throw new InvalidQuoteInputError(
      `weightKg must be between ${PRICING.minWeightKg} and ${PRICING.maxWeightKg}.`,
    );
  }
  const multipliers = PRICING.sizeMultipliersBps as Record<string, number | undefined>;
  const multiplierBps = multipliers[input.size];
  if (multiplierBps === undefined) {
    throw new InvalidQuoteInputError(`Unknown parcel size: ${String(input.size)}.`);
  }

  const distanceKm = input.distanceMeters / 1000;
  const distanceFeeMinor = Math.round(distanceKm * PRICING.perKmMinor);
  const weightFeeMinor = Math.round(input.weightKg * PRICING.perKgMinor);
  const subtotalMinor = PRICING.baseFeeMinor + distanceFeeMinor + weightFeeMinor;
  const totalMinor = Math.round((subtotalMinor * multiplierBps) / 10_000);

  return {
    currency: PRICING.currency,
    baseFeeMinor: PRICING.baseFeeMinor,
    distanceFeeMinor,
    weightFeeMinor,
    subtotalMinor,
    sizeMultiplierBps: multiplierBps,
    totalMinor,
    distanceMeters: Math.round(input.distanceMeters),
    weightKg: input.weightKg,
    size: input.size,
  };
}