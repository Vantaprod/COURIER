import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { pool } from './db.js';
import type { Role } from './types.js';

export interface CustomerDeliveryOptions {
  requireRoles: (...roles: Role[]) => preHandlerHookHandler;
}

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export function registerCustomerDeliveryRoutes(app: FastifyInstance, opts: CustomerDeliveryOptions) {
  const { requireRoles } = opts;

  app.get(
    '/deliveries',
    { preHandler: requireRoles('CUSTOMER') },
    async (request, reply) => {
      const principal = request.principal;
      if (!principal) return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Sign in is required.' });
      const parsed = listQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_QUERY', message: 'Query parameters are invalid.' });
      }
      const { limit, offset } = parsed.data;
      const result = await pool.query(
        `SELECT d.id AS "deliveryId", s.tracking_code AS "trackingCode", d.state,
                s.pickup_address AS "pickupAddress", s.destination_address AS "destinationAddress",
                s.quoted_currency AS "quotedCurrency", s.quoted_total_minor::int AS "quotedTotalMinor",
                s.created_at AS "createdAt", d.updated_at AS "updatedAt"
         FROM deliveries d
         JOIN shipments s ON s.id = d.shipment_id
         WHERE s.customer_id = $1
         ORDER BY s.created_at DESC
         LIMIT $2 OFFSET $3`,
        [principal.id, limit, offset],
      );
      return { deliveries: result.rows };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/deliveries/:id',
    { preHandler: requireRoles('CUSTOMER') },
    async (request, reply) => {
      const principal = request.principal;
      if (!principal) return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Sign in is required.' });
      const { id } = request.params;
      const found = await pool.query<{ customerId: string }>(
        `SELECT s.customer_id AS "customerId"
         FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
         WHERE d.id = $1`,
        [id],
      );
      if (found.rowCount === 0 || found.rows[0]!.customerId !== principal.id) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Delivery not found.' });
      }
      const deliveryRes = await pool.query(
        `SELECT d.id AS "deliveryId", s.tracking_code AS "trackingCode", d.state,
                s.pickup_address AS "pickupAddress", s.destination_address AS "destinationAddress",
                s.quoted_currency AS "quotedCurrency", s.quoted_total_minor::int AS "quotedTotalMinor",
                s.quoted_base_fee_minor::int AS "quotedBaseFeeMinor",
                s.quoted_distance_fee_minor::int AS "quotedDistanceFeeMinor",
                s.quoted_weight_fee_minor::int AS "quotedWeightFeeMinor",
                s.quoted_subtotal_minor::int AS "quotedSubtotalMinor",
                s.quoted_size_multiplier_bps AS "quotedSizeMultiplierBps",
                s.quoted_distance_meters AS "quotedDistanceMeters",
                s.quoted_duration_seconds AS "quotedDurationSeconds",
                s.created_at AS "createdAt", d.updated_at AS "updatedAt",
                a.rider_id AS "riderId", rp.public_name AS "riderName"
         FROM deliveries d
         JOIN shipments s ON s.id = d.shipment_id
         LEFT JOIN delivery_assignments a ON a.delivery_id = d.id AND a.ended_at IS NULL
         LEFT JOIN rider_profiles rp ON rp.user_id = a.rider_id
         WHERE d.id = $1`,
        [id],
      );
      const events = await pool.query(
        `SELECT event_type AS "eventType", from_state AS "fromState", to_state AS "toState", recorded_at AS "recordedAt"
         FROM delivery_events WHERE delivery_id = $1 ORDER BY recorded_at ASC`,
        [id],
      );
      const proof = await pool.query(
        `SELECT recipient_name AS "recipientName", confirmation_method AS "confirmationMethod", recorded_at AS "recordedAt"
         FROM proof_of_delivery WHERE delivery_id = $1`,
        [id],
      );
      return {
        delivery: deliveryRes.rows[0],
        events: events.rows,
        proof: proof.rows[0] ?? null,
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/deliveries/:id/cancel',
    { preHandler: requireRoles('CUSTOMER') },
    async (request, reply) => {
      const principal = request.principal;
      if (!principal) return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Sign in is required.' });
      const { id } = request.params;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const found = await client.query<{ state: string; customerId: string }>(
          `SELECT d.state, s.customer_id AS "customerId"
           FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
           WHERE d.id = $1 FOR UPDATE OF d`,
          [id],
        );
        if (found.rowCount === 0 || found.rows[0]!.customerId !== principal.id) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Delivery not found.' });
        }
        const current = found.rows[0]!.state;
        if (!['CREATED', 'CONFIRMED'].includes(current)) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'CANNOT_CANCEL',
            message: `Delivery cannot be cancelled in state ${current}.`,
          });
        }
        const activeAssignment = await client.query(
          `SELECT 1 FROM delivery_assignments WHERE delivery_id = $1 AND ended_at IS NULL`,
          [id],
        );
        if ((activeAssignment.rowCount ?? 0) > 0) {
          await client.query('ROLLBACK');
          return reply.code(409).send({ error: 'CANNOT_CANCEL', message: 'Delivery already has an assigned rider.' });
        }
        await client.query(
          `UPDATE deliveries SET state = 'CANCELLED', updated_at = now(), current_rider_id = NULL WHERE id = $1`,
          [id],
        );
        await client.query(
          `UPDATE tracking_sessions SET revoked_at = now() WHERE delivery_id = $1 AND revoked_at IS NULL`,
          [id],
        );
        await client.query(
          `INSERT INTO delivery_events (delivery_id, actor_id, event_type, from_state, to_state)
           VALUES ($1, $2, 'CUSTOMER_CANCELLED', $3, 'CANCELLED')`,
          [id, principal.id, current],
        );
        await client.query('COMMIT');
        return { deliveryId: id, state: 'CANCELLED' };
      } catch (error) {
        await client.query('ROLLBACK');
        request.log.error(error);
        return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'Delivery could not be cancelled.' });
      } finally {
        client.release();
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/deliveries/:id/receipt',
    { preHandler: requireRoles('CUSTOMER') },
    async (request, reply) => {
      const principal = request.principal;
      if (!principal) return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Sign in is required.' });
      const { id } = request.params;
      const found = await pool.query<{ customerId: string }>(
        `SELECT s.customer_id AS "customerId"
         FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
         WHERE d.id = $1`,
        [id],
      );
      if (found.rowCount === 0 || found.rows[0]!.customerId !== principal.id) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Delivery not found.' });
      }
      const result = await pool.query(
        `SELECT d.id AS "deliveryId", s.tracking_code AS "trackingCode", d.state,
                s.quoted_currency AS "currency", s.quoted_total_minor::int AS "totalMinor",
                s.quoted_base_fee_minor::int AS "baseFeeMinor",
                s.quoted_distance_fee_minor::int AS "distanceFeeMinor",
                s.quoted_weight_fee_minor::int AS "weightFeeMinor",
                s.quoted_subtotal_minor::int AS "subtotalMinor",
                s.quoted_size_multiplier_bps AS "sizeMultiplierBps",
                s.created_at AS "createdAt",
                p.recipient_name AS "recipientName",
                p.confirmation_method AS "confirmationMethod",
                p.recorded_at AS "proofRecordedAt"
         FROM deliveries d
         JOIN shipments s ON s.id = d.shipment_id
         LEFT JOIN proof_of_delivery p ON p.delivery_id = d.id
         WHERE d.id = $1`,
        [id],
      );
      return { receipt: result.rows[0] };
    },
  );
}