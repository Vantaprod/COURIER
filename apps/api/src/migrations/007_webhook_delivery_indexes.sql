-- Migration 007: Webhook delivery constraints and worker indexes

-- Idempotency: one row per (subscription, event). Retries re-use the row.
CREATE UNIQUE INDEX IF NOT EXISTS one_delivery_per_subscription_event
  ON webhook_deliveries(subscription_id, event_id);

-- Worker query: pick up pending deliveries due now
CREATE INDEX IF NOT EXISTS webhook_deliveries_pending
  ON webhook_deliveries(next_retry_at)
  WHERE completed_at IS NULL;

-- Per-subscription history lookup (GET /webhooks/:id/deliveries)
CREATE INDEX IF NOT EXISTS webhook_deliveries_by_subscription
  ON webhook_deliveries(subscription_id, created_at DESC);

-- Subscriptions list query (GET /webhooks, per partner)
CREATE INDEX IF NOT EXISTS webhook_subscriptions_by_partner
  ON webhook_subscriptions(partner_id, active);