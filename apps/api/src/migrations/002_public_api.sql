-- Migration 002: Public API & Partner Infrastructure

CREATE TYPE partner_status AS ENUM ('SANDBOX', 'PRODUCTION', 'SUSPENDED');

CREATE TABLE partners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  status partner_status NOT NULL DEFAULT 'SANDBOX',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE partner_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  name text NOT NULL,
  key_prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  environment text NOT NULL CHECK (environment IN ('test', 'live')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX idx_partner_api_keys_prefix ON partner_api_keys(key_prefix);

CREATE TABLE webhook_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  url text NOT NULL,
  secret text NOT NULL,
  events text[] NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES webhook_subscriptions(id) ON DELETE CASCADE,
  event_id text NOT NULL,
  payload jsonb NOT NULL,
  status_code integer,
  attempt_count integer NOT NULL DEFAULT 0,
  next_retry_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE TABLE api_usage_logs (
  id bigserial PRIMARY KEY,
  partner_id uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  method text NOT NULL,
  status_code integer NOT NULL,
  duration_ms integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Allow shipments to be created by Partners OR Customers
ALTER TABLE shipments ADD COLUMN partner_id uuid REFERENCES partners(id);
ALTER TABLE shipments ALTER COLUMN customer_id DROP NOT NULL;

-- Ensure a shipment has at least one owner
ALTER TABLE shipments ADD CONSTRAINT shipment_owner_check CHECK (
  (customer_id IS NOT NULL AND partner_id IS NULL) OR 
  (customer_id IS NULL AND partner_id IS NOT NULL)
);
