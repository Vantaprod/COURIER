import type { FastifyInstance } from 'fastify';
import { pool } from './db.js';

const TRACKING_CODE_PATTERN = /^[A-Z0-9-]{3,40}$/;

export function registerPublicTrackingRoutes(app: FastifyInstance) {
  app.get<{ Params: { trackingCode: string } }>(
    '/api/v1/public/tracking/:trackingCode',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const code = request.params.trackingCode.trim().toUpperCase();
      if (!TRACKING_CODE_PATTERN.test(code)) {
        return reply.code(400).send({
          error: 'INVALID_TRACKING_CODE',
          message: 'Tracking code is invalid.',
        });
      }

      const found = await pool.query<{ deliveryId: string; state: string; trackingCode: string }>(
        `SELECT d.id AS "deliveryId", d.state, s.tracking_code AS "trackingCode"
         FROM shipments s
         JOIN deliveries d ON d.shipment_id = s.id
         WHERE s.tracking_code = $1`,
        [code],
      );
      const row = found.rows[0];
      if (!row) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Tracking code not found.' });
      }

      const events = await pool.query<{
        eventType: string;
        fromState: string | null;
        toState: string | null;
        recordedAt: Date;
      }>(
        `SELECT event_type AS "eventType", from_state AS "fromState",
                to_state AS "toState", recorded_at AS "recordedAt"
         FROM delivery_events
         WHERE delivery_id = $1
         ORDER BY recorded_at ASC
         LIMIT 200`,
        [row.deliveryId],
      );

      return {
        trackingCode: row.trackingCode,
        state: row.state,
        timeline: events.rows,
      };
    },
  );
}
