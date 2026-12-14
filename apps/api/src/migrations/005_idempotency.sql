-- Migration 005: Idempotency keys for safe retries

CREATE TABLE idempotency_keys (
  partner_id    uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  key           text NOT NULL,
  request_hash  text NOT NULL,
  method        text NOT NULL,
  path          text NOT NULL,
  status_code   integer,
  response_body jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  completed_at  timestamptz,
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  PRIMARY KEY (partner_id, key)
);

CREATE INDEX idx_idempotency_keys_expires
  ON idempotency_keys(expires_at);

CREATE INDEX idx_idempotency_keys_incomplete
  ON idempotency_keys(created_at)
  WHERE completed_at IS NULL;