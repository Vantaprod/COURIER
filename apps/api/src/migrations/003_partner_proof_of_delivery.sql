-- Migration 003: Extend proof_of_delivery for partner API
-- Supports PIN-only, photo-only, PIN+photo, and manual confirmations.

-- Allow partner-submitted proof without an internal app_user
ALTER TABLE proof_of_delivery
  ALTER COLUMN uploaded_by DROP NOT NULL,
  ALTER COLUMN object_key  DROP NOT NULL,
  ALTER COLUMN content_type DROP NOT NULL,
  ALTER COLUMN checksum    DROP NOT NULL;

-- Rich delivery proof fields
ALTER TABLE proof_of_delivery
  ADD COLUMN recipient_name     text,
  ADD COLUMN recipient_pin_hash text,
  ADD COLUMN latitude           double precision,
  ADD COLUMN longitude          double precision,
  ADD COLUMN delivery_notes     text,
  ADD COLUMN confirmation_method text CHECK (
    confirmation_method IN ('PIN', 'PHOTO', 'PIN_AND_PHOTO', 'MANUAL')
  ),
  ADD COLUMN partner_id uuid REFERENCES partners(id);

CREATE INDEX IF NOT EXISTS idx_proof_of_delivery_partner
  ON proof_of_delivery(partner_id) WHERE partner_id IS NOT NULL;