-- Migration 006: Indexes for api_usage_logs
-- Supports per-partner usage reports, per-endpoint stats, and retention cleanup.

CREATE INDEX IF NOT EXISTS idx_api_usage_logs_partner_time
  ON api_usage_logs(partner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_api_usage_logs_time
  ON api_usage_logs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_api_usage_logs_partner_endpoint
  ON api_usage_logs(partner_id, endpoint, created_at DESC);