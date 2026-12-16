-- Migration 009: Quotations engine
-- Partner-scoped price quotes. Pricing constants are hardcoded in
-- apps/api/src/domain/pricing.ts (NGN, minor units / kobo).

CREATE TABLE quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  pickup_address text NOT NULL,
  pickup_point geometry(Point, 4326) NOT NULL,
  destination_address text NOT NULL,
  destination_point geometry(Point, 4326) NOT NULL,
  weight_kg numeric(10, 2) NOT NULL CHECK (weight_kg > 0 AND weight_kg <= 1000),
  size text NOT NULL CHECK (size IN ('S', 'M', 'L', 'XL')),
  distance_meters integer NOT NULL CHECK (distance_meters > 0),
  duration_seconds integer NOT NULL CHECK (duration_seconds > 0),
  currency text NOT NULL,
  base_fee_minor bigint NOT NULL,
  distance_fee_minor bigint NOT NULL,
  weight_fee_minor bigint NOT NULL,
  subtotal_minor bigint NOT NULL,
  size_multiplier_bps integer NOT NULL,
  total_minor bigint NOT NULL,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_shipment_id uuid REFERENCES shipments(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX quotes_partner_created ON quotes(partner_id, created_at DESC);
CREATE INDEX quotes_pending_expiry ON quotes(expires_at) WHERE accepted_at IS NULL;