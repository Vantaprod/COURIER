import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyPluginOptions, FastifyReply, FastifyRequest } from 'fastify';
import { hash as bcryptHash } from 'bcryptjs';
import { z } from 'zod';
import { pool } from './db.js';
import type { MapsProvider } from './maps/provider.js';
import {
  canTransition,
  isLocationSharingState,
  type DeliveryState,
} from './domain/delivery-state.js';
import { validateLocationEvent } from './domain/location-validation.js';
import { calculateQuote, InvalidQuoteInputError, PRICING } from './domain/pricing.js';
import { registerIdempotencyHooks } from './idempotency.js';
import { registerPartnerRateLimit } from './rate-limit.js';
import { registerUsageLogger } from './usage-logger.js';
import { emitWebhookEvent, eventTypeForState, WEBHOOK_EVENTS } from './webhooks.js';

export interface Partner {
  id: string;
  name: string;
  email: string;
  status: 'SANDBOX' | 'PRODUCTION' | 'SUSPENDED';
}

declare module 'fastify' {
  interface FastifyRequest {
    partner: Partner | null;
    partnerKeyId: string | null;
  }
}

export interface ApiV1Options extends FastifyPluginOptions {
  maps: MapsProvider;
}

const KEY_PREFIX_LENGTH = 16;

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

export function generateApiKey(environment: 'test' | 'live') {
  const envPrefix = environment === 'test' ? 'cr_test' : 'cr_live';
  const random = randomBytes(24).toString('base64url');
  const fullKey = `${envPrefix}_${random}`;
  return { fullKey, prefix: fullKey.slice(0, KEY_PREFIX_LENGTH), hash: hashApiKey(fullKey) };
}

function extractApiKey(request: FastifyRequest): string | null {
  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const apiKey = request.headers['x-api-key'];
  if (typeof apiKey === 'string') return apiKey.trim();
  return null;
}

async function verifyApiKey(key: string): Promise<{ partner: Partner; keyId: string } | null> {
  if (!key || key.length < 8) return null;
  const prefix = key.slice(0, KEY_PREFIX_LENGTH);
  const result = await pool.query<{ id: string; partner_id: string; key_hash: string; environment: string }>(
    `SELECT id, partner_id, key_hash, environment FROM partner_api_keys
     WHERE key_prefix = $1 AND revoked_at IS NULL
       AND (expires_at IS NULL OR expires_at > now())`,
    [prefix],
  );
  const suppliedHash = Buffer.from(hashApiKey(key), 'hex');
  for (const row of result.rows) {
    const expectedHash = Buffer.from(row.key_hash, 'hex');
    if (suppliedHash.length === expectedHash.length && timingSafeEqual(suppliedHash, expectedHash)) {
      await pool.query(`UPDATE partner_api_keys SET last_used_at = now() WHERE id = $1`, [row.id]);
      const partner = await pool.query<Partner>(
        `SELECT id, name, email, status FROM partners WHERE id = $1`,
        [row.partner_id],
      );
      const found = partner.rows[0];
      if (!found || found.status === 'SUSPENDED') return null;
      if (row.environment === 'live' && found.status !== 'PRODUCTION') return null;
      return { partner: found, keyId: row.id };
    }
  }
  return null;
}

const createShipmentSchema = z.object({
  pickupAddress: z.string().trim().min(5).max(500),
  destinationAddress: z.string().trim().min(5).max(500),
  description: z.string().trim().max(500).optional(),
  pickupContactName: z.string().trim().max(120).optional(),
  pickupContactPhone: z.string().trim().regex(/^\+?[1-9]\d{6,14}$/).optional(),
  destinationContactName: z.string().trim().max(120).optional(),
  destinationContactPhone: z.string().trim().regex(/^\+?[1-9]\d{6,14}$/).optional(),
  deliveryInstructions: z.string().trim().max(1000).optional(),
  externalOrderReference: z.string().trim().max(120).optional(),
});

const listShipmentsQuery = z.object({
  status: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

const cancelBodySchema = z
  .object({ reason: z.string().trim().max(500).optional() })
  .optional();

const locationBodySchema = z.object({
  eventId: z.string().uuid(),
  deliveryId: z.string().uuid(),
  riderId: z.string().uuid(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).max(200),
  headingDegrees: z.number().min(0).max(360).optional(),
  speedMetersPerSecond: z.number().min(0).max(60).optional(),
  recordedAt: z.string().datetime({ offset: true }),
});

const eventSchema = z.object({
  state: z.enum([
    'CREATED', 'PAYMENT_PENDING', 'CONFIRMED', 'SEARCHING_FOR_RIDER',
    'RIDER_ASSIGNED', 'RIDER_EN_ROUTE_TO_PICKUP', 'RIDER_ARRIVED_AT_PICKUP',
    'PARCEL_PICKED_UP', 'IN_TRANSIT', 'RIDER_ARRIVED_AT_DESTINATION',
    'DELIVERED', 'CANCELLED', 'FAILED', 'RETURN_REQUESTED',
    'RETURN_IN_TRANSIT', 'RETURNED', 'DELIVERY_DISPUTED'
  ]),
  details: z.record(z.string(), z.unknown()).optional(),
});


const webhookCreateSchema = z.object({
  url: z.string().url().max(2000).refine(
    (u) => u.startsWith('https://') || u.startsWith('http://localhost'),
    { message: 'URL must use HTTPS (or http://localhost for testing).' },
  ),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).max(20),
});

const proofSchema = z.object({
  recipientName: z.string().trim().min(1).max(200),
  recipientPin: z.string().trim().min(3).max(10).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  notes: z.string().trim().max(1000).optional(),
  photoUrl: z.string().url().max(2000).optional(),
});

const quoteCreateSchema = z.object({
  pickupAddress: z.string().trim().min(5).max(500),
  destinationAddress: z.string().trim().min(5).max(500),
  weightKg: z.number().min(0.01).max(1000),
  size: z.enum(['S', 'M', 'L', 'XL']),
});

const quoteAcceptSchema = z.object({
  externalOrderReference: z.string().trim().max(120).optional(),
  description: z.string().trim().max(500).optional(),
  pickupContactName: z.string().trim().max(120).optional(),
  pickupContactPhone: z.string().trim().regex(/^\+?[1-9]\d{6,14}$/).optional(),
  destinationContactName: z.string().trim().max(120).optional(),
  destinationContactPhone: z.string().trim().regex(/^\+?[1-9]\d{6,14}$/).optional(),
  deliveryInstructions: z.string().trim().max(1000).optional(),
});

export async function apiV1Plugin(app: FastifyInstance, opts: ApiV1Options) {
  app.decorateRequest('partner', null);
  app.decorateRequest('partnerKeyId', null);

  app.addHook('onRequest', async (request, reply) => {
    const key = extractApiKey(request);
    if (!key) {
      reply.code(401).send({
        error: 'UNAUTHENTICATED',
        message: 'Provide an API key via "Authorization: Bearer <key>" or "x-api-key".',
      });
      return;
    }
    const verified = await verifyApiKey(key);
    if (!verified) {
      reply.code(401).send({
        error: 'INVALID_API_KEY',
        message: 'API key is invalid, revoked, or partner is suspended.',
      });
      return;
    }
    request.partner = verified.partner;
    request.partnerKeyId = verified.keyId;
  });

  // Idempotency hooks — registered INSIDE this plugin scope so they apply to all routes below
  registerPartnerRateLimit(app);
  registerIdempotencyHooks(app);
  registerUsageLogger(app);

  app.get('/health', async (request) => ({
    ok: true,
    partner: request.partner,
    timestamp: new Date().toISOString(),
  }));

  app.get('/partners/me', async (request) => ({ partner: request.partner }));

  // ---------- API key management ----------
  const createKeyBodySchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    environment: z.enum(['test', 'live']).optional(),
    expiresAt: z.string().datetime({ offset: true }).optional(),
    revokeCurrent: z.boolean().optional(),
  });

  app.post('/keys', async (request, reply) => {
    const partner = request.partner!;
    const body = createKeyBodySchema.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.code(400).send({
        error: 'INVALID_REQUEST',
        message: 'Key creation data is invalid.',
        issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }

    const environment = body.data.environment ?? (partner.status === 'PRODUCTION' ? 'live' : 'test');
    const name = body.data.name ?? `Rotated key ${new Date().toISOString()}`;
    const expiresAt = body.data.expiresAt ? new Date(body.data.expiresAt) : null;

    if (environment === 'live' && partner.status !== 'PRODUCTION') {
      return reply.code(403).send({
        error: 'PRODUCTION_APPROVAL_REQUIRED',
        message: 'Live API keys require partner approval. Sandbox partners can only create test keys.',
      });
    }

    const { fullKey, prefix, hash } = generateApiKey(environment);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{ id: string; created_at: Date }>(
        `INSERT INTO partner_api_keys (partner_id, name, key_prefix, key_hash, environment, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
        [partner.id, name, prefix, hash, environment, expiresAt],
      );
      const created = result.rows[0]!;

      if (body.data.revokeCurrent && request.partnerKeyId) {
        await client.query(
          `UPDATE partner_api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`,
          [request.partnerKeyId],
        );
      }

      await client.query('COMMIT');

      return reply.code(201).send({
        id: created.id,
        name,
        key: fullKey,
        prefix,
        environment,
        expiresAt,
        createdAt: created.created_at,
        note: 'Save this key now. It cannot be retrieved again.',
      });
    } catch (error) {
      await client.query('ROLLBACK');
      request.log.error(error);
      return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'Key creation failed.' });
    } finally {
      client.release();
    }
  });

  app.get('/keys', async (request) => {
    const partner = request.partner!;
    const result = await pool.query(
      `SELECT id, name, key_prefix AS prefix, environment,
              created_at AS "createdAt", last_used_at AS "lastUsedAt",
              expires_at AS "expiresAt", revoked_at AS "revokedAt"
       FROM partner_api_keys
       WHERE partner_id = $1
       ORDER BY created_at DESC`,
      [partner.id],
    );
    return { keys: result.rows };
  });

  app.delete<{ Params: { id: string } }>('/keys/:id', async (request, reply) => {
    const partner = request.partner!;
    const { id } = request.params;
    const result = await pool.query(
      `UPDATE partner_api_keys
       SET revoked_at = now()
       WHERE id = $1 AND partner_id = $2 AND revoked_at IS NULL
       RETURNING id`,
      [id, partner.id],
    );
    if (result.rowCount === 0) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'API key not found or already revoked.' });
    }
    return reply.code(204).send();
  });

  // ---------- Quotations ----------
  app.post('/quotes', async (request, reply) => {
    const partner = request.partner!;
    const body = quoteCreateSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({
        error: 'INVALID_REQUEST',
        message: 'Quote request data is invalid.',
        issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }

    let pickup;
    let destination;
    try {
      [pickup, destination] = await Promise.all([
        opts.maps.geocode(body.data.pickupAddress),
        opts.maps.geocode(body.data.destinationAddress),
      ]);
    } catch (error) {
      if (error instanceof Error && error.message === 'Google Maps provider timed out.') {
        return reply.code(503).send({ error: 'MAPS_PROVIDER_TIMEOUT', message: 'The maps provider did not respond in time. Please retry.' });
      }
      if (error instanceof Error && error.message === 'Google Maps provider is not configured.') {
        return reply.code(503).send({ error: 'MAPS_PROVIDER_NOT_CONFIGURED', message: 'Address and routing services are not configured on this server.' });
      }
      if (error instanceof Error && error.message.startsWith('Address could not be geocoded')) {
        return reply.code(422).send({ error: 'ADDRESS_NOT_FOUND', message: error.message });
      }
      request.log.error(error);
      return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'Quote could not be calculated.' });
    }

    let route;
    try {
      route = await opts.maps.route(
        { latitude: pickup.latitude, longitude: pickup.longitude },
        { latitude: destination.latitude, longitude: destination.longitude },
      );
    } catch (error) {
      if (error instanceof Error && error.message === 'Google Maps provider timed out.') {
        return reply.code(503).send({ error: 'MAPS_PROVIDER_TIMEOUT', message: 'The maps provider did not respond in time. Please retry.' });
      }
      if (error instanceof Error && error.message === 'Google Maps provider is not configured.') {
        return reply.code(503).send({ error: 'MAPS_PROVIDER_NOT_CONFIGURED', message: 'Address and routing services are not configured on this server.' });
      }
      request.log.error(error);
      return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'Quote could not be calculated.' });
    }

    let breakdown;
    try {
      breakdown = calculateQuote({
        distanceMeters: route.distanceMeters,
        weightKg: body.data.weightKg,
        size: body.data.size,
      });
    } catch (error) {
      if (error instanceof InvalidQuoteInputError) {
        return reply.code(400).send({ error: 'INVALID_QUOTE_INPUT', message: error.message });
      }
      request.log.error(error);
      return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'Quote could not be calculated.' });
    }

    const expiresAt = new Date(Date.now() + PRICING.ttlSeconds * 1000);

    const result = await pool.query<{ id: string; created_at: Date }>(
      `INSERT INTO quotes (
         partner_id, pickup_address, pickup_point, destination_address, destination_point,
         weight_kg, size, distance_meters, duration_seconds,
         currency, base_fee_minor, distance_fee_minor, weight_fee_minor,
         subtotal_minor, size_multiplier_bps, total_minor, expires_at
       ) VALUES (
         $1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326), $5, ST_SetSRID(ST_MakePoint($6, $7), 4326),
         $8, $9, $10, $11,
         $12, $13, $14, $15,
         $16, $17, $18, $19
       ) RETURNING id, created_at`,
      [
        partner.id,
        pickup.formattedAddress, pickup.longitude, pickup.latitude,
        destination.formattedAddress, destination.longitude, destination.latitude,
        body.data.weightKg, body.data.size,
        breakdown.distanceMeters, route.durationSeconds,
        breakdown.currency,
        breakdown.baseFeeMinor, breakdown.distanceFeeMinor, breakdown.weightFeeMinor,
        breakdown.subtotalMinor, breakdown.sizeMultiplierBps, breakdown.totalMinor,
        expiresAt,
      ],
    );
    const created = result.rows[0]!;

    return reply.code(201).send({
      id: created.id,
      pickup: { address: pickup.formattedAddress, latitude: pickup.latitude, longitude: pickup.longitude },
      destination: { address: destination.formattedAddress, latitude: destination.latitude, longitude: destination.longitude },
      weightKg: body.data.weightKg,
      size: body.data.size,
      distanceMeters: breakdown.distanceMeters,
      durationSeconds: route.durationSeconds,
      currency: breakdown.currency,
      breakdown: {
        baseFeeMinor: breakdown.baseFeeMinor,
        distanceFeeMinor: breakdown.distanceFeeMinor,
        weightFeeMinor: breakdown.weightFeeMinor,
        subtotalMinor: breakdown.subtotalMinor,
        sizeMultiplierBps: breakdown.sizeMultiplierBps,
        totalMinor: breakdown.totalMinor,
      },
      expiresAt,
      createdAt: created.created_at,
    });
  });

  app.get<{ Params: { id: string } }>('/quotes/:id', async (request, reply) => {
    const partner = request.partner!;
    const { id } = request.params;

    const result = await pool.query(
      `SELECT q.id,
              q.pickup_address AS "pickupAddress",
              ST_Y(q.pickup_point) AS "pickupLatitude",
              ST_X(q.pickup_point) AS "pickupLongitude",
              q.destination_address AS "destinationAddress",
              ST_Y(q.destination_point) AS "destinationLatitude",
              ST_X(q.destination_point) AS "destinationLongitude",
              q.weight_kg AS "weightKg",
              q.size,
              q.distance_meters AS "distanceMeters",
              q.duration_seconds AS "durationSeconds",
              q.currency,
              q.base_fee_minor AS "baseFeeMinor",
              q.distance_fee_minor AS "distanceFeeMinor",
              q.weight_fee_minor AS "weightFeeMinor",
              q.subtotal_minor AS "subtotalMinor",
              q.size_multiplier_bps AS "sizeMultiplierBps",
              q.total_minor AS "totalMinor",
              q.expires_at AS "expiresAt",
              q.accepted_at AS "acceptedAt",
              q.accepted_shipment_id AS "acceptedShipmentId",
              q.created_at AS "createdAt"
       FROM quotes q
       WHERE q.id = $1 AND q.partner_id = $2`,
      [id, partner.id],
    );
    const quote = result.rows[0];
    if (!quote) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Quote not found.' });
    }
    return quote;
  });

  app.post<{ Params: { id: string } }>('/quotes/:id/accept', async (request, reply) => {
    const partner = request.partner!;
    const { id } = request.params;
    const bodyCheck = quoteAcceptSchema.safeParse(request.body ?? {});
    if (!bodyCheck.success) {
      return reply.code(400).send({
        error: 'INVALID_REQUEST',
        message: 'Acceptance data is invalid.',
        issues: bodyCheck.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const body = bodyCheck.data;

    const trackingCode = `CR-${randomBytes(6).toString('hex').toUpperCase()}`;
    const deliveryId = randomUUID();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const found = await client.query<{
        pickupAddress: string;
        pickupLatitude: number;
        pickupLongitude: number;
        destinationAddress: string;
        destinationLatitude: number;
        destinationLongitude: number;
        expiresAt: Date;
        acceptedAt: Date | null;
      }>(
        `SELECT q.pickup_address AS "pickupAddress",
                ST_Y(q.pickup_point) AS "pickupLatitude",
                ST_X(q.pickup_point) AS "pickupLongitude",
                q.destination_address AS "destinationAddress",
                ST_Y(q.destination_point) AS "destinationLatitude",
                ST_X(q.destination_point) AS "destinationLongitude",
                q.expires_at AS "expiresAt",
                q.accepted_at AS "acceptedAt"
         FROM quotes q
         WHERE q.id = $1 AND q.partner_id = $2
         FOR UPDATE OF q`,
        [id, partner.id],
      );
      const quote = found.rows[0];
      if (!quote) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Quote not found.' });
      }
      if (quote.acceptedAt) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: 'ALREADY_ACCEPTED', message: 'Quote has already been accepted.' });
      }
      if (new Date(quote.expiresAt).getTime() <= Date.now()) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: 'QUOTE_EXPIRED', message: 'Quote has expired.' });
      }

      const shipment = await client.query<{ id: string }>(
        `INSERT INTO shipments (
           partner_id, tracking_code, external_order_reference, parcel_description,
           pickup_address, pickup_point, pickup_contact_name, pickup_contact_phone,
           destination_address, destination_point, destination_contact_name,
           destination_contact_phone, delivery_instructions
         ) VALUES (
           $1, $2, $3, $4, $5, ST_SetSRID(ST_MakePoint($6, $7), 4326), $8, $9,
           $10, ST_SetSRID(ST_MakePoint($11, $12), 4326), $13, $14, $15
         ) RETURNING id`,
        [
          partner.id, trackingCode, body.externalOrderReference ?? null,
          body.description ?? null, quote.pickupAddress,
          quote.pickupLongitude, quote.pickupLatitude,
          body.pickupContactName ?? null, body.pickupContactPhone ?? null,
          quote.destinationAddress, quote.destinationLongitude, quote.destinationLatitude,
          body.destinationContactName ?? null, body.destinationContactPhone ?? null,
          body.deliveryInstructions ?? null,
        ],
      );
      const shipmentId = shipment.rows[0]!.id;

      await client.query(
        `INSERT INTO deliveries (id, shipment_id, state) VALUES ($1, $2, 'CREATED')`,
        [deliveryId, shipmentId],
      );
      await client.query(
        `INSERT INTO delivery_events (delivery_id, event_type, to_state, details)
         VALUES ($1, 'DELIVERY_CREATED', 'CREATED', $2::jsonb)`,
        [deliveryId, JSON.stringify({ source: 'partner_api', partnerId: partner.id, quoteId: id })],
      );
      await client.query(
        `UPDATE quotes
         SET accepted_at = now(), accepted_shipment_id = $3
         WHERE id = $1 AND partner_id = $2`,
        [id, partner.id, shipmentId],
      );
      await client.query('COMMIT');

      await emitWebhookEvent({
        deliveryId,
        eventType: 'shipment.created',
        data: {
          state: 'CREATED',
          shipmentId,
          externalOrderReference: body.externalOrderReference ?? null,
          quoteId: id,
        },
      });

      return reply.code(201).send({
        quoteId: id,
        deliveryId,
        shipmentId,
        trackingCode,
        state: 'CREATED',
      });
    } catch (error) {
      await client.query('ROLLBACK');
      request.log.error(error);
      return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'Quote acceptance failed.' });
    } finally {
      client.release();
    }
  });

  app.get('/shipments', async (request, reply) => {
    const partner = request.partner!;
    const parsed = listShipmentsQuery.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'INVALID_QUERY',
        message: 'Query parameters are invalid.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const { status, limit, offset } = parsed.data;

    const where: string[] = ['s.partner_id = $1'];
    const params: unknown[] = [partner.id];
    if (status) {
      params.push(status);
      where.push(`d.state::text = $${params.length}`);
    }

    const countRes = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM shipments s JOIN deliveries d ON d.shipment_id = s.id
       WHERE ${where.join(' AND ')}`,
      params,
    );
    const total = Number(countRes.rows[0]!.count);

    params.push(limit, offset);
    const listRes = await pool.query(
      `SELECT d.id AS "deliveryId", s.id AS "shipmentId", s.tracking_code AS "trackingCode",
              d.state, s.external_order_reference AS "externalOrderReference",
              s.parcel_description AS "description",
              s.pickup_address AS "pickupAddress", s.destination_address AS "destinationAddress",
              s.created_at AS "createdAt", d.updated_at AS "updatedAt"
       FROM shipments s JOIN deliveries d ON d.shipment_id = s.id
       WHERE ${where.join(' AND ')}
       ORDER BY s.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    return {
      shipments: listRes.rows,
      pagination: {
        total,
        limit,
        offset,
        hasMore: offset + listRes.rows.length < total,
      },
    };
  });

  app.get<{ Params: { id: string } }>('/shipments/:id', async (request, reply) => {
    const partner = request.partner!;
    const { id } = request.params;

    const result = await pool.query(
      `SELECT d.id AS "deliveryId", s.id AS "shipmentId", s.tracking_code AS "trackingCode",
              d.state, s.external_order_reference AS "externalOrderReference",
              s.parcel_description AS "description",
              s.pickup_address AS "pickupAddress", s.destination_address AS "destinationAddress",
              ST_Y(s.pickup_point) AS "pickupLat", ST_X(s.pickup_point) AS "pickupLng",
              ST_Y(s.destination_point) AS "destinationLat", ST_X(s.destination_point) AS "destinationLng",
              s.created_at AS "createdAt", d.updated_at AS "updatedAt"
       FROM shipments s JOIN deliveries d ON d.shipment_id = s.id
       WHERE s.partner_id = $1 AND (s.id::text = $2 OR s.tracking_code = $2)`,
      [partner.id, id],
    );
    const shipment = result.rows[0];
    if (!shipment) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Shipment not found.' });
    }
    return shipment;
  });

  app.get<{ Params: { id: string } }>('/shipments/:id/tracking', async (request, reply) => {
    const partner = request.partner!;
    const { id } = request.params;

    const result = await pool.query<{
      deliveryId: string; state: DeliveryState;
      riderId: string | null; sharingEnabled: boolean;
      riderName: string | null; vehicleLabel: string | null;
      pickupLat: number; pickupLng: number;
      destinationLat: number; destinationLng: number;
      lastLat: number | null; lastLng: number | null; lastRecordedAt: Date | null;
    }>(
      `SELECT d.id AS "deliveryId", d.state,
              a.rider_id AS "riderId", COALESCE(a.tracking_enabled, false) AS "sharingEnabled",
              rp.public_name AS "riderName", rp.vehicle_label AS "vehicleLabel",
              ST_Y(s.pickup_point) AS "pickupLat", ST_X(s.pickup_point) AS "pickupLng",
              ST_Y(s.destination_point) AS "destinationLat", ST_X(s.destination_point) AS "destinationLng",
              ST_Y(l.point::geometry) AS "lastLat", ST_X(l.point::geometry) AS "lastLng",
              l.recorded_at AS "lastRecordedAt"
       FROM shipments s
       JOIN deliveries d ON d.shipment_id = s.id
       LEFT JOIN delivery_assignments a ON a.delivery_id = d.id AND a.ended_at IS NULL
       LEFT JOIN rider_profiles rp ON rp.user_id = a.rider_id
       LEFT JOIN LATERAL (
         SELECT point, recorded_at FROM rider_locations
         WHERE delivery_id = d.id AND rider_id = a.rider_id
         ORDER BY recorded_at DESC LIMIT 1
       ) l ON true
       WHERE s.partner_id = $1 AND (s.id::text = $2 OR s.tracking_code = $2)`,
      [partner.id, id],
    );
    const tracking = result.rows[0];
    if (!tracking) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Shipment not found.' });
    }

    const events = await pool.query(
      `SELECT event_type AS "eventType", from_state AS "fromState",
              to_state AS "toState", recorded_at AS "recordedAt"
       FROM delivery_events WHERE delivery_id = $1 ORDER BY recorded_at ASC`,
      [tracking.deliveryId],
    );

    const stale = !tracking.lastRecordedAt
      ? true
      : Date.now() - new Date(tracking.lastRecordedAt).getTime() > 45_000;
    const sharingActive =
      tracking.sharingEnabled && isLocationSharingState(tracking.state) && !stale;

    return {
      deliveryId: tracking.deliveryId,
      state: tracking.state,
      pickup: { latitude: tracking.pickupLat, longitude: tracking.pickupLng },
      destination: { latitude: tracking.destinationLat, longitude: tracking.destinationLng },
      rider: tracking.riderId
        ? { name: tracking.riderName, vehicle: tracking.vehicleLabel }
        : null,
      location: sharingActive && tracking.lastLat !== null
        ? { latitude: tracking.lastLat, longitude: tracking.lastLng,
            recordedAt: tracking.lastRecordedAt, stale: false }
        : null,
      trackingActive: sharingActive,
      events: events.rows,
    };
  });

  app.post('/shipments', async (request, reply) => {
    const body = createShipmentSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({
        error: 'INVALID_REQUEST',
        message: 'Request data is invalid.',
        issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const partner = request.partner!;

    let pickup;
    let destination;
    try {
      [pickup, destination] = await Promise.all([
        opts.maps.geocode(body.data.pickupAddress),
        opts.maps.geocode(body.data.destinationAddress),
      ]);
    } catch (error) {
      if (error instanceof Error && error.message === 'Google Maps provider timed out.') {
        return reply.code(503).send({
          error: 'MAPS_PROVIDER_TIMEOUT',
          message: 'The maps provider did not respond in time. Please retry.',
        });
      }
      if (error instanceof Error && error.message === 'Google Maps provider is not configured.') {
        return reply.code(503).send({
          error: 'MAPS_PROVIDER_NOT_CONFIGURED',
          message: 'Address and routing services are not configured on this server.',
        });
      }
      if (error instanceof Error && error.message.startsWith('Address could not be geocoded')) {
        return reply.code(422).send({ error: 'ADDRESS_NOT_FOUND', message: error.message });
      }
      request.log.error(error);
      return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'Shipment could not be created.' });
    }

    const trackingCode = `CR-${randomBytes(6).toString('hex').toUpperCase()}`;
    const deliveryId = randomUUID();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const shipment = await client.query<{ id: string }>(
        `INSERT INTO shipments (
           partner_id, tracking_code, external_order_reference, parcel_description,
           pickup_address, pickup_point, pickup_contact_name, pickup_contact_phone,
           destination_address, destination_point, destination_contact_name,
           destination_contact_phone, delivery_instructions
         ) VALUES (
           $1, $2, $3, $4, $5, ST_SetSRID(ST_MakePoint($6, $7), 4326), $8, $9,
           $10, ST_SetSRID(ST_MakePoint($11, $12), 4326), $13, $14, $15
         ) RETURNING id`,
        [
          partner.id, trackingCode, body.data.externalOrderReference ?? null,
          body.data.description ?? null, pickup.formattedAddress,
          pickup.longitude, pickup.latitude,
          body.data.pickupContactName ?? null, body.data.pickupContactPhone ?? null,
          destination.formattedAddress, destination.longitude, destination.latitude,
          body.data.destinationContactName ?? null, body.data.destinationContactPhone ?? null,
          body.data.deliveryInstructions ?? null,
        ],
      );
      await client.query(
        `INSERT INTO deliveries (id, shipment_id, state) VALUES ($1, $2, 'CREATED')`,
        [deliveryId, shipment.rows[0]!.id],
      );
      await client.query(
        `INSERT INTO delivery_events (delivery_id, event_type, to_state, details)
         VALUES ($1, 'DELIVERY_CREATED', 'CREATED', $2::jsonb)`,
        [deliveryId, JSON.stringify({ source: 'partner_api', partnerId: partner.id })],
      );
      await client.query('COMMIT');

      await emitWebhookEvent({
        deliveryId,
        eventType: 'shipment.created',
        data: {
          state: 'CREATED',
          shipmentId: shipment.rows[0]!.id,
          externalOrderReference: body.data.externalOrderReference ?? null,
        },
      });

      return reply.code(201).send({
        deliveryId,
        shipmentId: shipment.rows[0]!.id,
        trackingCode,
        state: 'CREATED',
        pickup: { address: pickup.formattedAddress, latitude: pickup.latitude, longitude: pickup.longitude },
        destination: { address: destination.formattedAddress, latitude: destination.latitude, longitude: destination.longitude },
      });
    } catch (error) {
      await client.query('ROLLBACK');
      request.log.error(error);
      return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'Shipment could not be created.' });
    } finally {
      client.release();
    }
  });

  app.post<{ Params: { id: string } }>('/shipments/:id/cancel', async (request, reply) => {
    const partner = request.partner!;
    const { id } = request.params;
    const bodyCheck = cancelBodySchema.safeParse(request.body ?? {});
    const reason = bodyCheck.success ? bodyCheck.data?.reason : undefined;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const found = await client.query<{
        deliveryId: string;
        state: DeliveryState;
        riderId: string | null;
      }>(
        `SELECT d.id AS "deliveryId", d.state, a.rider_id AS "riderId"
         FROM shipments s
         JOIN deliveries d ON d.shipment_id = s.id
         LEFT JOIN delivery_assignments a ON a.delivery_id = d.id AND a.ended_at IS NULL
         WHERE s.partner_id = $1 AND (s.id::text = $2 OR s.tracking_code = $2)
         FOR UPDATE OF d`,
        [partner.id, id],
      );
      const row = found.rows[0];

      if (!row) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Shipment not found.' });
      }

      if (row.state === 'CANCELLED') {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'ALREADY_CANCELLED',
          message: 'Shipment is already cancelled.',
          currentState: row.state,
        });
      }

      if (row.state === 'DELIVERED' || row.state === 'RETURNED') {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'CANNOT_CANCEL',
          message: `Shipment is already ${row.state}.`,
          currentState: row.state,
        });
      }

      if (!canTransition(row.state, 'CANCELLED')) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'CANNOT_CANCEL',
          message: `Cancellation is not valid from ${row.state}. Use FAILED or RETURN_REQUESTED instead.`,
          currentState: row.state,
        });
      }

      await client.query(
        `UPDATE deliveries
         SET state = 'CANCELLED', updated_at = now(), current_rider_id = NULL
         WHERE id = $1`,
        [row.deliveryId],
      );
      await client.query(
        `UPDATE delivery_assignments
         SET ended_at = now(), tracking_enabled = false
         WHERE delivery_id = $1 AND ended_at IS NULL`,
        [row.deliveryId],
      );
      if (row.riderId) {
        await client.query(
          `UPDATE rider_profiles SET available = true WHERE user_id = $1`,
          [row.riderId],
        );
      }
      await client.query(
        `INSERT INTO delivery_events
           (delivery_id, event_type, from_state, to_state, details)
         VALUES ($1, 'SHIPMENT_CANCELLED', $2::delivery_state, 'CANCELLED'::delivery_state, $3::jsonb)`,
        [
          row.deliveryId,
          row.state,
          JSON.stringify({
            source: 'partner_api',
            partnerId: partner.id,
            reason: reason ?? null,
          }),
        ],
      );
      await client.query('COMMIT');

      await emitWebhookEvent({
        deliveryId: row.deliveryId,
        eventType: 'shipment.cancelled',
        data: {
          state: 'CANCELLED',
          previousState: row.state,
          reason: reason ?? null,
        },
      });

      return {
        deliveryId: row.deliveryId,
        state: 'CANCELLED',
        previousState: row.state,
        cancelledAt: new Date().toISOString(),
      };
    } catch (error) {
      await client.query('ROLLBACK');
      request.log.error(error);
      return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'Cancellation failed.' });
    } finally {
      client.release();
    }
  });

  app.post('/driver/location', async (request, reply) => {
    const partner = request.partner!;
    const parsed = locationBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'INVALID_REQUEST',
        message: 'Location data is invalid.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const body = parsed.data;

    const ownership = await pool.query<{ deliveryId: string; state: DeliveryState; riderId: string | null }>(
      `SELECT d.id AS "deliveryId", d.state, a.rider_id AS "riderId"
       FROM deliveries d
       JOIN shipments s ON s.id = d.shipment_id
       LEFT JOIN delivery_assignments a ON a.delivery_id = d.id AND a.ended_at IS NULL
       WHERE s.partner_id = $1 AND d.id = $2`,
      [partner.id, body.deliveryId],
    );
    const delivery = ownership.rows[0];

    if (!delivery) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'You do not have permission to update this shipment, or it does not exist.',
      });
    }

    if (!isLocationSharingState(delivery.state)) {
      return reply.code(409).send({
        error: 'DELIVERY_NOT_ACTIVE',
        message: 'Location updates are closed for this delivery state.',
      });
    }

    const previousResult = await pool.query<{ latitude: number; longitude: number; recordedAt: Date }>(
      `SELECT ST_Y(point::geometry) AS latitude, ST_X(point::geometry) AS longitude, recorded_at AS "recordedAt"
       FROM rider_locations
       WHERE delivery_id = $1
       ORDER BY recorded_at DESC LIMIT 1`,
      [body.deliveryId],
    );
    const previous = previousResult.rows[0]
      ? {
          latitude: previousResult.rows[0].latitude,
          longitude: previousResult.rows[0].longitude,
          recordedAt: new Date(previousResult.rows[0].recordedAt),
        }
      : undefined;

    const validationMessage = validateLocationEvent(body, new Date(), previous);
    if (validationMessage) {
      return reply.code(422).send({ error: 'INVALID_LOCATION_EVENT', message: validationMessage });
    }

    const locationInsert = await pool.query(
      `INSERT INTO rider_locations (
         client_event_id, rider_id, delivery_id, point, accuracy_meters,
         heading_degrees, speed_meters_per_second, recorded_at
       ) VALUES (
         $1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography,
         $6, $7, $8, $9
       )
       ON CONFLICT (rider_id, client_event_id) DO NOTHING
       RETURNING id`,
      [
        body.eventId, body.riderId, body.deliveryId, body.longitude, body.latitude,
        body.accuracyMeters, body.headingDegrees ?? null, body.speedMetersPerSecond ?? null, body.recordedAt,
      ],
    );

    if (locationInsert.rowCount === 0) {
      return reply.code(202).send({ accepted: true, duplicate: true, eventId: body.eventId });
    }

    return reply.code(202).send({ accepted: true, eventId: body.eventId });
  });

  app.post<{ Params: { id: string } }>('/shipments/:id/events', async (request, reply) => {
    const partner = request.partner!;
    const { id } = request.params;

    const body = eventSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({
        error: 'INVALID_REQUEST',
        message: 'Event data is invalid.',
        issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }

    const { state: nextState, details } = body.data;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const found = await client.query<{
        deliveryId: string;
        state: DeliveryState;
        riderId: string | null;
      }>(
        `SELECT d.id AS "deliveryId", d.state, a.rider_id AS "riderId"
         FROM shipments s
         JOIN deliveries d ON d.shipment_id = s.id
         LEFT JOIN delivery_assignments a ON a.delivery_id = d.id AND a.ended_at IS NULL
         WHERE s.partner_id = $1 AND (s.id::text = $2 OR s.tracking_code = $2)
         FOR UPDATE OF d`,
        [partner.id, id],
      );
      const row = found.rows[0];

      if (!row) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Shipment not found.' });
      }

      const currentState = row.state;

      if (!canTransition(currentState, nextState)) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'INVALID_STATE_TRANSITION',
          message: `Cannot transition from ${currentState} to ${nextState}.`,
          currentState,
        });
      }

      if (nextState === 'DELIVERED') {
        const proof = await client.query(
          'SELECT 1 FROM proof_of_delivery WHERE delivery_id = $1',
          [row.deliveryId],
        );
        if (proof.rowCount === 0) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'PROOF_REQUIRED',
            message: 'A verified proof-of-delivery upload is required before completion.',
          });
        }
      }

      await client.query(
        `UPDATE deliveries
         SET state = $1, updated_at = now(),
             current_rider_id = CASE WHEN $1 IN ('DELIVERED'::delivery_state, 'CANCELLED'::delivery_state, 'RETURNED'::delivery_state) THEN NULL ELSE current_rider_id END
         WHERE id = $2`,
        [nextState, row.deliveryId],
      );

      if (['DELIVERED', 'CANCELLED', 'RETURNED'].includes(nextState)) {
        await client.query(
          `UPDATE delivery_assignments SET ended_at = now(), tracking_enabled = false
           WHERE delivery_id = $1 AND ended_at IS NULL`,
          [row.deliveryId],
        );
        await client.query(
          `UPDATE tracking_sessions SET revoked_at = now()
           WHERE delivery_id = $1 AND revoked_at IS NULL`,
          [row.deliveryId],
        );
        if (row.riderId) {
          await client.query(
            `UPDATE rider_profiles SET available = true WHERE user_id = $1`,
            [row.riderId],
          );
        }
      }

      await client.query(
        `INSERT INTO delivery_events
           (delivery_id, event_type, from_state, to_state, details)
         VALUES ($1, 'PARTNER_STATE_UPDATE', $2::delivery_state, $3::delivery_state, $4::jsonb)`,
        [
          row.deliveryId,
          currentState,
          nextState,
          JSON.stringify({
            source: 'partner_api',
            partnerId: partner.id,
            ...details,
          }),
        ],
      );

      await client.query('COMMIT');

      const mappedEventType = eventTypeForState(nextState);
      if (mappedEventType) {
        await emitWebhookEvent({
          deliveryId: row.deliveryId,
          eventType: mappedEventType,
          data: {
            state: nextState,
            previousState: currentState,
            ...(details ?? {}),
          },
        });
      }

      return {
        deliveryId: row.deliveryId,
        state: nextState,
        previousState: currentState,
        updatedAt: new Date().toISOString(),
      };
    } catch (error) {
      await client.query('ROLLBACK');
      request.log.error(error);
      return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'State update failed.' });
    } finally {
      client.release();
    }
  });

  // ---------- Submit Proof of Delivery ----------
  app.post<{ Params: { id: string } }>('/shipments/:id/proof-of-delivery', async (request, reply) => {
    const partner = request.partner!;
    const { id } = request.params;
    const body = proofSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({
        error: 'INVALID_REQUEST',
        message: 'Proof data is invalid.',
        issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }

    const { recipientName, recipientPin, latitude, longitude, notes, photoUrl } = body.data;

    let confirmationMethod: 'PIN' | 'PHOTO' | 'PIN_AND_PHOTO' | 'MANUAL';
    if (recipientPin && photoUrl) confirmationMethod = 'PIN_AND_PHOTO';
    else if (recipientPin) confirmationMethod = 'PIN';
    else if (photoUrl) confirmationMethod = 'PHOTO';
    else confirmationMethod = 'MANUAL';

    const pinHash = recipientPin ? await bcryptHash(recipientPin, 10) : null;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const found = await client.query<{
        deliveryId: string;
        state: DeliveryState;
        riderId: string | null;
      }>(
        `SELECT d.id AS "deliveryId", d.state, a.rider_id AS "riderId"
         FROM shipments s
         JOIN deliveries d ON d.shipment_id = s.id
         LEFT JOIN delivery_assignments a ON a.delivery_id = d.id AND a.ended_at IS NULL
         WHERE s.partner_id = $1 AND (s.id::text = $2 OR s.tracking_code = $2)
         FOR UPDATE OF d`,
        [partner.id, id],
      );
      const row = found.rows[0];

      if (!row) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Shipment not found.' });
      }

      const existing = await client.query(
        'SELECT 1 FROM proof_of_delivery WHERE delivery_id = $1',
        [row.deliveryId],
      );
      if (existing.rowCount && existing.rowCount > 0) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'ALREADY_PROOF_SUBMITTED',
          message: 'Proof of delivery has already been submitted for this shipment.',
        });
      }

      if (!canTransition(row.state, 'DELIVERED')) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'INVALID_STATE_TRANSITION',
          message: `Proof can only be submitted from RIDER_ARRIVED_AT_DESTINATION, not ${row.state}.`,
          currentState: row.state,
        });
      }

      const proof = await client.query<{ id: string; recorded_at: Date }>(
        `INSERT INTO proof_of_delivery (
           delivery_id, uploaded_by, object_key, content_type, checksum,
           recipient_name, recipient_pin_hash, latitude, longitude,
           delivery_notes, confirmation_method, partner_id, photo_url
         ) VALUES (
           $1, NULL, NULL, NULL, NULL,
           $2, $3, $4, $5,
           $6, $7, $8, $9
         ) RETURNING id, recorded_at`,
        [
          row.deliveryId,
          recipientName,
          pinHash,
          latitude ?? null,
          longitude ?? null,
          notes ?? null,
          confirmationMethod,
          partner.id,
          photoUrl ?? null,
        ],
      );

      await client.query(
        `UPDATE deliveries
         SET state = 'DELIVERED', updated_at = now(), current_rider_id = NULL
         WHERE id = $1`,
        [row.deliveryId],
      );
      await client.query(
        `UPDATE delivery_assignments SET ended_at = now(), tracking_enabled = false
         WHERE delivery_id = $1 AND ended_at IS NULL`,
        [row.deliveryId],
      );
      await client.query(
        `UPDATE tracking_sessions SET revoked_at = now()
         WHERE delivery_id = $1 AND revoked_at IS NULL`,
        [row.deliveryId],
      );
      if (row.riderId) {
        await client.query(
          `UPDATE rider_profiles SET available = true WHERE user_id = $1`,
          [row.riderId],
        );
      }

      await client.query(
        `INSERT INTO delivery_events
           (delivery_id, event_type, from_state, to_state, details)
         VALUES ($1, 'PROOF_SUBMITTED', $2::delivery_state, 'DELIVERED'::delivery_state, $3::jsonb)`,
        [
          row.deliveryId,
          row.state,
          JSON.stringify({
            source: 'partner_api',
            partnerId: partner.id,
            confirmationMethod,
            proofId: proof.rows[0]!.id,
          }),
        ],
      );

      await client.query('COMMIT');

      await emitWebhookEvent({
        deliveryId: row.deliveryId,
        eventType: 'shipment.delivered',
        data: {
          state: 'DELIVERED',
          previousState: row.state,
          confirmationMethod,
          proofId: proof.rows[0]!.id,
        },
      });

      return reply.code(201).send({
        proofId: proof.rows[0]!.id,
        deliveryId: row.deliveryId,
        state: 'DELIVERED',
        confirmationMethod,
        recordedAt: proof.rows[0]!.recorded_at,
      });
    } catch (error) {
      await client.query('ROLLBACK');
      request.log.error(error);
      return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'Proof submission failed.' });
    } finally {
      client.release();
    }
  });

  // ---------- Retrieve Proof of Delivery ----------
  app.get<{ Params: { id: string } }>('/shipments/:id/proof-of-delivery', async (request, reply) => {
    const partner = request.partner!;
    const { id } = request.params;

    const result = await pool.query(
      `SELECT p.id AS "proofId", p.delivery_id AS "deliveryId",
              p.recipient_name AS "recipientName", p.latitude, p.longitude,
              p.delivery_notes AS "deliveryNotes",
              p.confirmation_method AS "confirmationMethod",
              p.photo_url AS "photoUrl",
              p.recorded_at AS "recordedAt"
       FROM proof_of_delivery p
       JOIN deliveries d ON d.id = p.delivery_id
       JOIN shipments s ON s.id = d.shipment_id
       WHERE s.partner_id = $1 AND (s.id::text = $2 OR s.tracking_code = $2)`,
      [partner.id, id],
    );
    const proof = result.rows[0];
    if (!proof) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Proof not found.' });
    }
    return proof;
  });

  // ---------- Webhook subscriptions ----------
  app.post('/webhooks', async (request, reply) => {
    const partner = request.partner!;
    const body = webhookCreateSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({
        error: 'INVALID_REQUEST',
        message: 'Webhook subscription data is invalid.',
        issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }

    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const result = await pool.query<{ id: string; created_at: Date }>(
      `INSERT INTO webhook_subscriptions (partner_id, url, secret, events)
       VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
      [partner.id, body.data.url, secret, body.data.events],
    );
    const created = result.rows[0]!;

    return reply.code(201).send({
      id: created.id,
      url: body.data.url,
      events: body.data.events,
      secret,
      createdAt: created.created_at,
      note: 'Save this secret now. It cannot be retrieved again.',
    });
  });

  app.get('/webhooks', async (request) => {
    const partner = request.partner!;
    const result = await pool.query(
      `SELECT id, url, events, active, created_at AS "createdAt"
       FROM webhook_subscriptions
       WHERE partner_id = $1
       ORDER BY created_at DESC`,
      [partner.id],
    );
    return { webhooks: result.rows };
  });

  app.delete<{ Params: { id: string } }>('/webhooks/:id', async (request, reply) => {
    const partner = request.partner!;
    const { id } = request.params;
    const result = await pool.query(
      `DELETE FROM webhook_subscriptions
       WHERE id = $1 AND partner_id = $2
       RETURNING id`,
      [id, partner.id],
    );
    if (result.rowCount === 0) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Webhook subscription not found.' });
    }
    return reply.code(204).send();
  });

  app.get<{ Params: { id: string } }>('/webhooks/:id/deliveries', async (request, reply) => {
    const partner = request.partner!;
    const { id } = request.params;
    const ownership = await pool.query(
      `SELECT 1 FROM webhook_subscriptions WHERE id = $1 AND partner_id = $2`,
      [id, partner.id],
    );
    if (ownership.rowCount === 0) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Webhook subscription not found.' });
    }
    const deliveries = await pool.query(
      `SELECT id, event_id AS "eventId", status_code AS "statusCode",
              attempt_count AS "attemptCount",
              next_retry_at AS "nextRetryAt",
              created_at AS "createdAt",
              completed_at AS "completedAt"
       FROM webhook_deliveries
       WHERE subscription_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [id],
    );
    return { deliveries: deliveries.rows };
  });
}
