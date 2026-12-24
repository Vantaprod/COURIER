-- Migration 010: Customer quote snapshots on shipments + parcel attributes

ALTER TABLE shipments
  ADD COLUMN parcel_weight_kg numeric(10,2) CHECK (parcel_weight_kg IS NULL OR (parcel_weight_kg > 0 AND parcel_weight_kg <= 1000)),
  ADD COLUMN parcel_size text CHECK (parcel_size IS NULL OR parcel_size IN ('S', 'M', 'L', 'XL')),
  ADD COLUMN quoted_currency text,
  ADD COLUMN quoted_base_fee_minor bigint,
  ADD COLUMN quoted_distance_fee_minor bigint,
  ADD COLUMN quoted_weight_fee_minor bigint,
  ADD COLUMN quoted_subtotal_minor bigint,
  ADD COLUMN quoted_size_multiplier_bps integer,
  ADD COLUMN quoted_total_minor bigint,
  ADD COLUMN quoted_distance_meters integer,
  ADD COLUMN quoted_duration_seconds integer,
  ADD COLUMN quoted_at timestamptz;