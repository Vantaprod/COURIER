-- Migration 008: API key expiry
-- Adds nullable expires_at column on partner_api_keys.
-- NULL means the key never expires.

ALTER TABLE partner_api_keys
  ADD COLUMN expires_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_partner_api_keys_expires_at
  ON partner_api_keys(expires_at) WHERE expires_at IS NOT NULL;