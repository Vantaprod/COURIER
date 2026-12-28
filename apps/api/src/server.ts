import { pathToFileURL } from 'node:url';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import Fastify, {
  type FastifyReply,
  type FastifyRequest,
  type preHandlerHookHandler,
} from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { compare, hash } from 'bcryptjs';
import { Server as SocketServer } from 'socket.io';
import { z } from 'zod';
import { readConfig } from './config.js';
import { pool } from './db.js';
import {
  assertTransition,
  isLocationSharingState,
  type DeliveryState,
} from './domain/delivery-state.js';
import {
  validateLocationEvent,
} from './domain/location-validation.js';
import { isWithinPilotCoverage } from './domain/coverage.js';
import { calculateQuote, InvalidQuoteInputError, PRICING } from './domain/pricing.js';
import { GoogleMapsProvider, type RouteEstimate } from './maps/provider.js';
import { createProofUpload, finalizeProofUpload } from './proof-storage.js';
import { apiV1Plugin } from './api-v1.js';
import { registerErrorHandler } from './error-handler.js';
import { processWebhookDeliveries } from './webhook-worker.js';
import { registerHealthRoutes } from './health.js';
import type { Principal, Role } from './types.js';
import { registerAdminRiderRoutes } from './admin-riders.js';
import { registerAdminPartnerRoutes } from './admin-partners.js';
import { registerCustomerDeliveryRoutes } from './customer-deliveries.js';
import { registerPartnerSignupRoutes } from './partner-signup.js';
import { registerPublicTrackingRoutes } from './public-tracking.js';
import { registerOpenApiRoutes } from './openapi.js';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string; role: Role };
    user: { sub: string; role: Role };
  }
}

const registerSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(12).max(128),
  fullName: z.string().trim().min(2).max(120),
});

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});
const refreshSchema = z.object({ refreshToken: z.string().min(32).max(200) });
const riderCreateSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(12).max(128),
  fullName: z.string().trim().min(2).max(120),
  publicName: z.string().trim().min(2).max(80),
  vehicleLabel: z.string().trim().max(80).optional(),
});

const deliverySchema = z.object({
  pickupAddress: z.string().trim().min(5).max(500),
  destinationAddress: z.string().trim().min(5).max(500),
  description: z.string().trim().max(500).optional(),
  pickupContactName: z.string().trim().max(120).optional(),
  pickupContactPhone: z.string().trim().regex(/^\+?[1-9]\d{6,14}$/).optional(),
  destinationContactName: z.string().trim().max(120).optional(),
  destinationContactPhone: z.string().trim().regex(/^\+?[1-9]\d{6,14}$/).optional(),
  deliveryInstructions: z.string().trim().max(1000).optional(),
  externalOrderReference: z.string().trim().max(120).optional(),
  integrationSource: z.string().trim().max(40).optional(),
  weightKg: z.number().min(0.01).max(1000).optional(),
  size: z.enum(['S', 'M', 'L', 'XL']).optional(),
});

const customerQuoteSchema = z.object({
  pickupAddress: z.string().trim().min(5).max(500),
  destinationAddress: z.string().trim().min(5).max(500),
  weightKg: z.number().min(0.01).max(1000),
  size: z.enum(['S', 'M', 'L', 'XL']),
});

const locationSchema = z.object({
  eventId: z.string().uuid(),
  scope: z.enum(['DELIVERY', 'AVAILABILITY']).default('DELIVERY'),
  deliveryId: z.string().uuid().optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).max(1000),
  headingDegrees: z.number().min(0).max(360).optional(),
  speedMetersPerSecond: z.number().min(0).max(100).optional(),
  recordedAt: z.string().datetime({ offset: true }),
  deviceStatus: z.string().max(40).optional(),
  networkStatus: z.string().max(40).optional(),
}).superRefine((value, context) => {
  if (value.scope === 'DELIVERY' && !value.deliveryId) {
    context.addIssue({
      code: 'custom',
      path: ['deliveryId'],
      message: 'A delivery ID is required for delivery-scoped location.',
    });
  }
  if (value.scope === 'AVAILABILITY' && value.deliveryId) {
    context.addIssue({
      code: 'custom',
      path: ['deliveryId'],
      message: 'Availability-scoped location cannot include a delivery ID.',
    });
  }
});

const stateSchema = z.object({
  state: z.enum([
    'CREATED',
    'PAYMENT_PENDING',
    'CONFIRMED',
    'SEARCHING_FOR_RIDER',
    'RIDER_ASSIGNED',
    'RIDER_EN_ROUTE_TO_PICKUP',
    'RIDER_ARRIVED_AT_PICKUP',
    'PARCEL_PICKED_UP',
    'IN_TRANSIT',
    'RIDER_ARRIVED_AT_DESTINATION',
    'DELIVERED',
    'CANCELLED',
    'FAILED',
    'RETURN_REQUESTED',
    'RETURN_IN_TRANSIT',
    'RETURNED',
    'DELIVERY_DISPUTED',
  ]),
  details: z.record(z.string(), z.unknown()).optional(),
});

const sharingSchema = z.object({ enabled: z.boolean() });
const handoverSchema = z.object({
  toRiderId: z.string().uuid(),
  notes: z.string().trim().max(500).optional(),
});
const proofUploadSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'application/pdf']),
  fileName: z.string().trim().min(1).max(120),
  checksum: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
});
const proofCompleteSchema = z.object({
  uploadId: z.string().uuid(),
  recipientName: z.string().trim().min(1).max(200),
  recipientPin: z.string().trim().regex(/^\d{4}$/).optional(),
});

const config = readConfig();
const maps = new GoogleMapsProvider(config.GOOGLE_MAPS_SERVER_KEY);

function parseBody<T extends z.ZodType>(
  schema: T,
  body: unknown,
  reply: FastifyReply,
): z.infer<T> | null {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    reply.code(400).send({
      error: 'INVALID_REQUEST',
      message: 'Request data is invalid.',
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
    return null;
  }
  return parsed.data;
}

function routeError(reply: FastifyReply, error: unknown) {
  if (error instanceof Error && error.message === 'Google Maps provider timed out.') {
    return reply.code(503).send({
      error: 'MAPS_PROVIDER_TIMEOUT',
      message: 'The maps provider did not respond in time. Please retry.',
    });
  }
  if (error instanceof Error && error.message === 'Google Maps provider is not configured.') {
    return reply.code(503).send({
      error: 'MAPS_PROVIDER_NOT_CONFIGURED',
      message: 'Address and routing services are not configured.',
    });
  }
  if (error instanceof Error && error.message.startsWith('Address could not be geocoded')) {
    return reply.code(422).send({ error: 'ADDRESS_NOT_FOUND', message: error.message });
  }
  if (error instanceof Error) {
    reply.log.error(error);
  }
  return reply.code(500).send({
    error: 'INTERNAL_ERROR',
    message: 'The request could not be completed.',
  });
}

export async function buildServer() {
  const app = Fastify({ logger: true, trustProxy: false });
  const io = new SocketServer(app.server, {
    cors: { origin: config.corsOrigins, credentials: true },
    transports: ['websocket', 'polling'],
    maxHttpBufferSize: 64 * 1024,
  });

  app.decorateRequest('principal', null);
  await app.register(cors, {
    origin: config.corsOrigins,
    credentials: true,
  });
  await app.register(rateLimit, { global: false });
  await app.register(jwt, {
    secret: config.JWT_SECRET,
    sign: { expiresIn: '15m' },
  });

  const authenticate = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    try {
      await request.jwtVerify();
    } catch {
      reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Sign in is required.' });
      return;
    }

    const user = await pool.query<Principal>(
      `SELECT id, email, full_name AS "fullName", role
       FROM app_users WHERE id = $1 AND is_active = true`,
      [request.user.sub],
    );
    if (!user.rows[0]) {
      reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Account is inactive.' });
      return;
    }
    request.principal = user.rows[0];
  };

  const requireRoles = (...roles: Role[]): preHandlerHookHandler => async (request, reply) => {
    await authenticate(request, reply);
    if (reply.sent) return;
    if (!request.principal || !roles.includes(request.principal.role)) {
      reply.code(403).send({ error: 'FORBIDDEN', message: 'This action is not permitted.' });
    }
  };

  const emitDeliveryEvent = (
    deliveryId: string,
    payload: Record<string, unknown>,
  ) => {
    io.to(`delivery:${deliveryId}`).emit('delivery:event', payload);
    io.to('dispatch:all').emit('dispatch:delivery:event', payload);
  };

  async function issueTokens(user: Principal) {
    const token = app.jwt.sign({ sub: user.id, role: user.role });
    const refreshToken = randomBytes(48).toString('base64url');
    await pool.query(
      `INSERT INTO refresh_sessions (user_id, token_hash, expires_at)
       VALUES ($1, $2, now() + interval '30 days')`,
      [user.id, createHash('sha256').update(refreshToken).digest('hex')],
    );
    return { token, refreshToken, user };
  }

  registerErrorHandler(app);
  registerHealthRoutes(app);
  registerPublicTrackingRoutes(app);
  registerOpenApiRoutes(app);
  registerPartnerSignupRoutes(app);

  app.get('/health', async () => {
    await pool.query('SELECT 1');
    return { status: 'ok' };
  });

  app.post(
    '/auth/register',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = parseBody(registerSchema, request.body, reply);
      if (!body) return;
      const passwordHash = await hash(body.password, 12);
      try {
        const result = await pool.query<Principal>(
          `INSERT INTO app_users (email, password_hash, full_name, role)
           VALUES (lower($1), $2, $3, 'CUSTOMER')
           RETURNING id, email, full_name AS "fullName", role`,
          [body.email, passwordHash, body.fullName],
        );
        const user = result.rows[0]!;
        return reply.code(201).send(await issueTokens(user));
      } catch (error) {
        if ((error as { code?: string }).code === '23505') {
          return reply.code(409).send({
            error: 'EMAIL_IN_USE',
            message: 'An account already uses this email address.',
          });
        }
        throw error;
      }
    },
  );

  app.post(
    '/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = parseBody(loginSchema, request.body, reply);
      if (!body) return;
      const result = await pool.query<
        Principal & { passwordHash: string }
      >(
        `SELECT id, email, full_name AS "fullName", role, password_hash AS "passwordHash"
         FROM app_users WHERE lower(email) = lower($1) AND is_active = true`,
        [body.email],
      );
      const user = result.rows[0]!;
      const valid = user ? await compare(body.password, user.passwordHash) : false;
      if (!user || !valid) {
        return reply.code(401).send({
          error: 'INVALID_CREDENTIALS',
          message: 'Email or password is incorrect.',
        });
      }
      const { passwordHash: _passwordHash, ...publicUser } = user;
      return issueTokens(publicUser);
    },
  );

  app.post(
    '/auth/refresh',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = parseBody(refreshSchema, request.body, reply);
      if (!body) return;
      const tokenHash = createHash('sha256').update(body.refreshToken).digest('hex');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const session = await client.query<Principal>(
          `SELECT u.id, u.email, u.full_name AS "fullName", u.role
           FROM refresh_sessions s JOIN app_users u ON u.id = s.user_id
           WHERE s.token_hash = $1 AND s.revoked_at IS NULL
             AND s.expires_at > now() AND u.is_active = true
           FOR UPDATE OF s`,
          [tokenHash],
        );
        const user = session.rows[0];
        if (!user) {
          await client.query('ROLLBACK');
          return reply.code(401).send({
            error: 'REFRESH_TOKEN_INVALID',
            message: 'Sign in again to continue.',
          });
        }
        await client.query(
          `UPDATE refresh_sessions SET revoked_at = now() WHERE token_hash = $1`,
          [tokenHash],
        );
        const replacement = randomBytes(48).toString('base64url');
        await client.query(
          `INSERT INTO refresh_sessions (user_id, token_hash, expires_at)
           VALUES ($1, $2, now() + interval '30 days')`,
          [user.id, createHash('sha256').update(replacement).digest('hex')],
        );
        await client.query('COMMIT');
        return {
          token: app.jwt.sign({ sub: user.id, role: user.role }),
          refreshToken: replacement,
          user,
        };
      } catch (error) {
        await client.query('ROLLBACK');
        return routeError(reply, error);
      } finally {
        client.release();
      }
    },
  );

  app.post(
    '/auth/logout',
    { preHandler: requireRoles('CUSTOMER', 'RIDER', 'DISPATCHER', 'ADMIN') },
    async (request, reply) => {
      const body = parseBody(refreshSchema, request.body, reply);
      if (!body || !request.principal) return;
      const hash = createHash('sha256').update(body.refreshToken).digest('hex');
      await pool.query(
        `UPDATE refresh_sessions SET revoked_at = now()
         WHERE user_id = $1 AND token_hash = $2 AND revoked_at IS NULL`,
        [request.principal.id, hash],
      );
      return reply.code(204).send();
    },
  );

  app.get(
    '/auth/me',
    { preHandler: requireRoles('CUSTOMER', 'RIDER', 'DISPATCHER', 'ADMIN') },
    async (request) => ({ user: request.principal }),
  );

  app.get(
    '/auth/socket-token',
    { preHandler: requireRoles('CUSTOMER', 'RIDER', 'DISPATCHER', 'ADMIN') },
    async (request) => {
      const user = request.principal;
      if (!user) return { token: null };
      return {
        token: app.jwt.sign(
          { sub: user.id, role: user.role },
          { expiresIn: '60s' },
        ),
      };
    },
  );

  app.post(
    '/admin/riders',
    { preHandler: requireRoles('ADMIN') },
    async (request, reply) => {
      const body = parseBody(riderCreateSchema, request.body, reply);
      const operator = request.principal;
      if (!body || !operator) return;
      const passwordHash = await hash(body.password, 12);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const user = await client.query<{ id: string }>(
          `INSERT INTO app_users (email, password_hash, full_name, role)
           VALUES (lower($1), $2, $3, 'RIDER') RETURNING id`,
          [body.email, passwordHash, body.fullName],
        );
        await client.query(
          `INSERT INTO rider_profiles (user_id, public_name, vehicle_label)
           VALUES ($1, $2, $3)`,
          [user.rows[0]!.id, body.publicName, body.vehicleLabel ?? null],
        );
        await client.query('COMMIT');
        return reply.code(201).send({ riderId: user.rows[0]!.id });
      } catch (error) {
        await client.query('ROLLBACK');
        if ((error as { code?: string }).code === '23505') {
          return reply.code(409).send({
            error: 'EMAIL_IN_USE',
            message: 'An account already uses this email address.',
          });
        }
        return routeError(reply, error);
      } finally {
        client.release();
      }
    },
  );

  registerAdminRiderRoutes(app, { requireRoles });
  registerAdminPartnerRoutes(app, { requireRoles });
  registerCustomerDeliveryRoutes(app, { requireRoles });

  app.post(
    '/deliveries/quote',
    { preHandler: requireRoles('CUSTOMER'), config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = parseBody(customerQuoteSchema, request.body, reply);
      if (!body || !request.principal) return;
      let pickup;
      let destination;
      try {
        [pickup, destination] = await Promise.all([
          maps.geocode(body.pickupAddress),
          maps.geocode(body.destinationAddress),
        ]);
      } catch (error) {
        return routeError(reply, error);
      }
      if (!isWithinPilotCoverage(pickup.latitude, pickup.longitude)) {
        return reply.code(422).send({ error: 'OUT_OF_COVERAGE', message: 'Pickup address is outside the pilot coverage area.' });
      }
      if (!isWithinPilotCoverage(destination.latitude, destination.longitude)) {
        return reply.code(422).send({ error: 'OUT_OF_COVERAGE', message: 'Destination address is outside the pilot coverage area.' });
      }
      let route;
      try {
        route = await maps.route(
          { latitude: pickup.latitude, longitude: pickup.longitude },
          { latitude: destination.latitude, longitude: destination.longitude },
        );
      } catch (error) {
        return routeError(reply, error);
      }
      let breakdown;
      try {
        breakdown = calculateQuote({
          distanceMeters: route.distanceMeters,
          weightKg: body.weightKg,
          size: body.size,
        });
      } catch (error) {
        if (error instanceof InvalidQuoteInputError) {
          return reply.code(400).send({ error: 'INVALID_QUOTE_INPUT', message: error.message });
        }
        return routeError(reply, error);
      }
      const expiresAt = new Date(Date.now() + PRICING.ttlSeconds * 1000);
      return {
        quote: {
          currency: breakdown.currency,
          weightKg: body.weightKg,
          size: body.size,
          distanceMeters: breakdown.distanceMeters,
          durationSeconds: route.durationSeconds,
          breakdown: {
            baseFeeMinor: breakdown.baseFeeMinor,
            distanceFeeMinor: breakdown.distanceFeeMinor,
            weightFeeMinor: breakdown.weightFeeMinor,
            subtotalMinor: breakdown.subtotalMinor,
            sizeMultiplierBps: breakdown.sizeMultiplierBps,
            totalMinor: breakdown.totalMinor,
          },
          totalMinor: breakdown.totalMinor,
          expiresAt,
        },
        pickup: { address: pickup.formattedAddress, latitude: pickup.latitude, longitude: pickup.longitude },
        destination: { address: destination.formattedAddress, latitude: destination.latitude, longitude: destination.longitude },
      };
    },
  );

  app.post(
    '/deliveries',
    { preHandler: requireRoles('CUSTOMER'), config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = parseBody(deliverySchema, request.body, reply);
      if (!body || !request.principal) return;
      let quoteBreakdown: ReturnType<typeof calculateQuote> | null = null;
      let quoteDurationSeconds: number | null = null;
      let quoteWeightKg: number | null = null;
      let quoteSize: string | null = null;
      let pickup;
      let destination;
      try {
        [pickup, destination] = await Promise.all([
          maps.geocode(body.pickupAddress),
          maps.geocode(body.destinationAddress),
        ]);
      } catch (error) {
        return routeError(reply, error);
      }
      if (body.weightKg !== undefined || body.size !== undefined) {
        if (body.weightKg === undefined || body.size === undefined) {
          return reply.code(400).send({ error: 'INVALID_REQUEST', message: 'weightKg and size must be provided together.' });
        }
        if (!isWithinPilotCoverage(pickup.latitude, pickup.longitude)) {
          return reply.code(422).send({ error: 'OUT_OF_COVERAGE', message: 'Pickup address is outside the pilot coverage area.' });
        }
        if (!isWithinPilotCoverage(destination.latitude, destination.longitude)) {
          return reply.code(422).send({ error: 'OUT_OF_COVERAGE', message: 'Destination address is outside the pilot coverage area.' });
        }
        let route;
        try {
          route = await maps.route(
            { latitude: pickup.latitude, longitude: pickup.longitude },
            { latitude: destination.latitude, longitude: destination.longitude },
          );
        } catch (error) {
          return routeError(reply, error);
        }
        try {
          quoteBreakdown = calculateQuote({
            distanceMeters: route.distanceMeters,
            weightKg: body.weightKg,
            size: body.size,
          });
          quoteDurationSeconds = route.durationSeconds;
          quoteWeightKg = body.weightKg;
          quoteSize = body.size;
        } catch (error) {
          if (error instanceof InvalidQuoteInputError) {
            return reply.code(400).send({ error: 'INVALID_QUOTE_INPUT', message: error.message });
          }
          return routeError(reply, error);
        }
      }

      const client = await pool.connect();
      const trackingCode = `CR-${randomBytes(6).toString('hex').toUpperCase()}`;
      const deliveryId = randomUUID();
      try {
        await client.query('BEGIN');
        const shipment = await client.query<{ id: string }>(
          `INSERT INTO shipments (
             customer_id, tracking_code, external_order_reference, integration_source,
             parcel_description,
               pickup_address, pickup_point, pickup_contact_name, pickup_contact_phone,
               destination_address, destination_point, destination_contact_name,
               destination_contact_phone, delivery_instructions
           ) VALUES (
               $1, $2, $3, $4, $5, $6, ST_SetSRID(ST_MakePoint($7, $8), 4326), $9, $10,
               $11, ST_SetSRID(ST_MakePoint($12, $13), 4326), $14, $15, $16
           ) RETURNING id`,
          [
            request.principal.id,
            trackingCode,
            body.externalOrderReference ?? null,
            body.integrationSource ?? null,
            body.description ?? null,
            pickup.formattedAddress,
            pickup.longitude,
            pickup.latitude,
            body.pickupContactName ?? null,
            body.pickupContactPhone ?? null,
            destination.formattedAddress,
            destination.longitude,
            destination.latitude,
            body.destinationContactName ?? null,
            body.destinationContactPhone ?? null,
            body.deliveryInstructions ?? null,
          ],
        );
        if (quoteBreakdown) {
          await client.query(
            `UPDATE shipments SET
               parcel_weight_kg = $2, parcel_size = $3,
               quoted_currency = $4, quoted_base_fee_minor = $5,
               quoted_distance_fee_minor = $6, quoted_weight_fee_minor = $7,
               quoted_subtotal_minor = $8, quoted_size_multiplier_bps = $9,
               quoted_total_minor = $10, quoted_distance_meters = $11,
               quoted_duration_seconds = $12, quoted_at = now()
             WHERE id = $1`,
            [
              shipment.rows[0]!.id,
              quoteWeightKg,
              quoteSize,
              quoteBreakdown.currency,
              quoteBreakdown.baseFeeMinor,
              quoteBreakdown.distanceFeeMinor,
              quoteBreakdown.weightFeeMinor,
              quoteBreakdown.subtotalMinor,
              quoteBreakdown.sizeMultiplierBps,
              quoteBreakdown.totalMinor,
              quoteBreakdown.distanceMeters,
              quoteDurationSeconds,
            ],
          );
        }
        await client.query(
          `INSERT INTO deliveries (id, shipment_id, state) VALUES ($1, $2, 'CREATED')`,
          [deliveryId, shipment.rows[0]!.id],
        );
        await client.query(
          `INSERT INTO delivery_events (delivery_id, actor_id, event_type, to_state)
           VALUES ($1, $2, 'DELIVERY_CREATED', 'CREATED')`,
          [deliveryId, request.principal.id],
        );
        await client.query(
          `INSERT INTO tracking_sessions (delivery_id, customer_id, expires_at)
           VALUES ($1, $2, now() + interval '72 hours')`,
          [deliveryId, request.principal.id],
        );
        await client.query('COMMIT');
        return reply.code(201).send({
          deliveryId,
          trackingCode,
          state: 'CREATED',
          pickup: { address: pickup.formattedAddress },
          destination: { address: destination.formattedAddress },
          liveTracking: 'awaiting_rider_assignment',
          ...(quoteBreakdown
            ? {
                quote: {
                  currency: quoteBreakdown.currency,
                  totalMinor: quoteBreakdown.totalMinor,
                  breakdown: {
                    baseFeeMinor: quoteBreakdown.baseFeeMinor,
                    distanceFeeMinor: quoteBreakdown.distanceFeeMinor,
                    weightFeeMinor: quoteBreakdown.weightFeeMinor,
                    subtotalMinor: quoteBreakdown.subtotalMinor,
                    sizeMultiplierBps: quoteBreakdown.sizeMultiplierBps,
                    totalMinor: quoteBreakdown.totalMinor,
                  },
                },
              }
            : {}),
        });
      } catch (error) {
        await client.query('ROLLBACK');
        return routeError(reply, error);
      } finally {
        client.release();
      }
    },
  );

  app.get(
    '/tracking/:trackingCode',
    { preHandler: requireRoles('CUSTOMER', 'RIDER', 'DISPATCHER', 'ADMIN') },
    async (request, reply) => {
      const { trackingCode } = request.params as { trackingCode: string };
      const principal = request.principal;
      if (!principal) return;
      const result = await pool.query<{
        deliveryId: string;
        customerId: string;
        state: DeliveryState;
        pickupAddress: string;
        destinationAddress: string;
        pickupLat: number;
        pickupLng: number;
        destinationLat: number;
        destinationLng: number;
        riderId: string | null;
        riderName: string | null;
        vehicleLabel: string | null;
        sharingEnabled: boolean;
        lastLat: number | null;
        lastLng: number | null;
        lastAccuracy: number | null;
        lastRecordedAt: Date | null;
      }>(
        `SELECT d.id AS "deliveryId", s.customer_id AS "customerId", d.state,
                s.pickup_address AS "pickupAddress", s.destination_address AS "destinationAddress",
                ST_Y(s.pickup_point) AS "pickupLat", ST_X(s.pickup_point) AS "pickupLng",
                ST_Y(s.destination_point) AS "destinationLat",
                ST_X(s.destination_point) AS "destinationLng",
                a.rider_id AS "riderId", rp.public_name AS "riderName",
                rp.vehicle_label AS "vehicleLabel", COALESCE(a.tracking_enabled, false) AS "sharingEnabled",
                ST_Y(l.point::geometry) AS "lastLat", ST_X(l.point::geometry) AS "lastLng",
                l.accuracy_meters AS "lastAccuracy", l.recorded_at AS "lastRecordedAt"
         FROM shipments s
         JOIN deliveries d ON d.shipment_id = s.id
         LEFT JOIN delivery_assignments a ON a.delivery_id = d.id AND a.ended_at IS NULL
         LEFT JOIN rider_profiles rp ON rp.user_id = a.rider_id
         LEFT JOIN LATERAL (
           SELECT point, accuracy_meters, recorded_at FROM rider_locations
           WHERE delivery_id = d.id AND rider_id = a.rider_id
           ORDER BY recorded_at DESC LIMIT 1
         ) l ON true
         WHERE s.tracking_code = $1`,
        [trackingCode],
      );
      const shipment = result.rows[0];
      if (!shipment) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Shipment was not found.' });
      }
      const authorized =
        principal.role === 'ADMIN' ||
        principal.role === 'DISPATCHER' ||
        (principal.role === 'CUSTOMER' && shipment.customerId === principal.id) ||
        (principal.role === 'RIDER' && shipment.riderId === principal.id);
      if (!authorized) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Shipment was not found.' });
      }
      if (principal.role === 'CUSTOMER') {
        const session = await pool.query(
          `SELECT 1 FROM tracking_sessions
           WHERE delivery_id = $1 AND customer_id = $2
             AND revoked_at IS NULL AND expires_at > now()`,
          [shipment.deliveryId, principal.id],
        );
        if (session.rowCount === 0) {
          return reply.code(403).send({
            error: 'TRACKING_ACCESS_EXPIRED',
            message: 'Tracking access has ended.',
          });
        }
      }

      const eventHistory = await pool.query<{
        eventType: string;
        fromState: DeliveryState | null;
        toState: DeliveryState | null;
        recordedAt: Date;
      }>(
        `SELECT event_type AS "eventType", from_state AS "fromState",
                to_state AS "toState", recorded_at AS "recordedAt"
         FROM delivery_events WHERE delivery_id = $1 ORDER BY recorded_at ASC`,
        [shipment.deliveryId],
      );

      let route: RouteEstimate | null = null;
      let routeUnavailableReason: string | undefined;
      const routeTarget = [
        'CREATED',
        'PAYMENT_PENDING',
        'CONFIRMED',
        'SEARCHING_FOR_RIDER',
        'RIDER_ASSIGNED',
        'RIDER_EN_ROUTE_TO_PICKUP',
        'RIDER_ARRIVED_AT_PICKUP',
      ].includes(shipment.state)
        ? 'PICKUP'
        : 'DESTINATION';
      if (shipment.lastLat !== null && shipment.sharingEnabled) {
        try {
          route = await maps.route(
            { latitude: shipment.lastLat, longitude: shipment.lastLng! },
            routeTarget === 'PICKUP'
              ? { latitude: shipment.pickupLat, longitude: shipment.pickupLng }
              : { latitude: shipment.destinationLat, longitude: shipment.destinationLng },
          );
        } catch (error) {
          if (
            error instanceof Error &&
            error.message === 'Google Maps provider is not configured.'
          ) {
            routeUnavailableReason = 'MAPS_PROVIDER_NOT_CONFIGURED';
          } else {
            request.log.error(error);
            routeUnavailableReason = 'ROUTE_PROVIDER_UNAVAILABLE';
          }
        }
      }
      const locationIsStale =
        !shipment.lastRecordedAt ||
        Date.now() - new Date(shipment.lastRecordedAt).getTime() > 45_000;

      return {
        deliveryId: shipment.deliveryId,
        trackingCode,
        state: shipment.state,
        pickup: {
          address: shipment.pickupAddress,
          latitude: shipment.pickupLat,
          longitude: shipment.pickupLng,
        },
        destination: {
          address: shipment.destinationAddress,
          latitude: shipment.destinationLat,
          longitude: shipment.destinationLng,
        },
        rider: shipment.riderId
          ? {
              publicName: shipment.riderName,
              vehicle: shipment.vehicleLabel,
            }
          : null,
        location:
          shipment.sharingEnabled && shipment.lastLat !== null
            ? {
                latitude: shipment.lastLat,
                longitude: shipment.lastLng,
                accuracyMeters: shipment.lastAccuracy,
                recordedAt: shipment.lastRecordedAt,
                stale: locationIsStale,
              }
            : null,
        route,
        routeTarget,
        routeUnavailableReason,
        events: eventHistory.rows,
        trackingActive:
          shipment.sharingEnabled &&
          isLocationSharingState(shipment.state) &&
          !locationIsStale,
      };
    },
  );

  app.get(
    '/rider/jobs',
    { preHandler: requireRoles('RIDER') },
    async (request) => {
      const rider = request.principal;
      if (!rider) return { jobs: [] };
      const jobs = await pool.query(
        `SELECT d.id AS "deliveryId", s.tracking_code AS "trackingCode",
                d.created_at AS "createdAt"
         FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
         JOIN rider_profiles rp ON rp.user_id = $1 AND rp.available = true
         WHERE d.state = 'SEARCHING_FOR_RIDER'
         ORDER BY d.created_at ASC LIMIT 100`,
        [rider.id],
      );
      return { jobs: jobs.rows };
    },
  );

  app.get(
    '/rider/active-delivery',
    { preHandler: requireRoles('RIDER') },
    async (request) => {
      const rider = request.principal;
      if (!rider) return { delivery: null };
      const result = await pool.query(
        `SELECT d.id AS "deliveryId", s.tracking_code AS "trackingCode", d.state,
                s.parcel_description AS description,
                s.parcel_weight_kg::float8 AS "weightKg",
                s.parcel_size AS "size",
                s.quoted_currency AS "quotedCurrency",
                s.quoted_total_minor::int AS "quotedTotalMinor",
                s.pickup_address AS "pickupAddress", s.destination_address AS "destinationAddress",
                s.delivery_instructions AS "deliveryInstructions",
                s.pickup_contact_name AS "pickupContactName",
                s.pickup_contact_phone AS "pickupContactPhone",
                s.destination_contact_name AS "destinationContactName",
                s.destination_contact_phone AS "destinationContactPhone",
                ST_Y(s.pickup_point) AS "pickupLatitude", ST_X(s.pickup_point) AS "pickupLongitude",
                ST_Y(s.destination_point) AS "destinationLatitude",
                ST_X(s.destination_point) AS "destinationLongitude",
                a.tracking_enabled AS "trackingEnabled",
                ST_Y(l.point::geometry) AS "latitude", ST_X(l.point::geometry) AS "longitude",
                l.recorded_at AS "recordedAt",
                EXISTS (
                  SELECT 1 FROM proof_of_delivery pod WHERE pod.delivery_id = d.id
                ) AS "proofUploaded"
         FROM delivery_assignments a
         JOIN deliveries d ON d.id = a.delivery_id
         JOIN shipments s ON s.id = d.shipment_id
         LEFT JOIN LATERAL (
           SELECT point, recorded_at FROM rider_locations
           WHERE delivery_id = d.id AND rider_id = a.rider_id
           ORDER BY recorded_at DESC LIMIT 1
         ) l ON true
         WHERE a.rider_id = $1 AND a.ended_at IS NULL LIMIT 1`,
        [rider.id],
      );
      const delivery = result.rows[0];
      if (!delivery) return { delivery: null };
      const routeTarget =
        delivery.state === 'RIDER_ASSIGNED' ||
        delivery.state === 'RIDER_EN_ROUTE_TO_PICKUP' ||
        delivery.state === 'RIDER_ARRIVED_AT_PICKUP'
          ? 'PICKUP'
          : 'DESTINATION';
      let route: RouteEstimate | null = null;
      let routeUnavailableReason: string | undefined;
      if (delivery.trackingEnabled && delivery.latitude !== null) {
        try {
          route = await maps.route(
            { latitude: delivery.latitude, longitude: delivery.longitude },
            routeTarget === 'PICKUP'
              ? { latitude: delivery.pickupLatitude, longitude: delivery.pickupLongitude }
              : { latitude: delivery.destinationLatitude, longitude: delivery.destinationLongitude },
          );
        } catch (error) {
          if (
            error instanceof Error &&
            error.message === 'Google Maps provider is not configured.'
          ) {
            routeUnavailableReason = 'MAPS_PROVIDER_NOT_CONFIGURED';
          } else {
            request.log.error(error);
            routeUnavailableReason = 'ROUTE_PROVIDER_UNAVAILABLE';
          }
        }
      }
      return {
        delivery: { ...delivery, route, routeTarget, routeUnavailableReason },
      };
    },
  );

  app.get(
    '/rider/profile',
    { preHandler: requireRoles('RIDER') },
    async (request, reply) => {
      const rider = request.principal;
      if (!rider) return;
      const profile = await pool.query(
        `SELECT public_name AS "publicName", available
         FROM rider_profiles WHERE user_id = $1`,
        [rider.id],
      );
      if (profile.rowCount === 0) {
        return reply.code(404).send({ error: 'PROFILE_NOT_FOUND', message: 'Rider profile not found.' });
      }
      return profile.rows[0];
    },
  );

  app.get(
    '/rider/colleagues',
    { preHandler: requireRoles('RIDER') },
    async (request) => {
      const rider = request.principal;
      if (!rider) return { riders: [] };
      const result = await pool.query(
        `SELECT u.id AS "riderId", rp.public_name AS "publicName"
         FROM app_users u JOIN rider_profiles rp ON rp.user_id = u.id
         WHERE u.role = 'RIDER' AND u.is_active = true
           AND rp.user_id <> $1 AND rp.available = true
         ORDER BY rp.public_name`,
        [rider.id],
      );
      return { riders: result.rows };
    },
  );

  app.post(
    '/rider/availability',
    { preHandler: requireRoles('RIDER') },
    async (request, reply) => {
      const body = z.object({ available: z.boolean() }).safeParse(request.body);
      const rider = request.principal;
      if (!body.success || !rider) {
        return reply.code(400).send({
          error: 'INVALID_REQUEST',
          message: 'Availability is required.',
        });
      }
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const profile = await client.query(
          `SELECT 1 FROM rider_profiles WHERE user_id = $1 FOR UPDATE`,
          [rider.id],
        );
        if (profile.rowCount === 0) {
          await client.query('ROLLBACK');
          return reply.code(404).send({
            error: 'PROFILE_NOT_FOUND',
            message: 'Rider profile not found.',
          });
        }
        if (body.data.available) {
          const active = await client.query(
            `SELECT 1 FROM delivery_assignments WHERE rider_id = $1 AND ended_at IS NULL`,
            [rider.id],
          );
          if (active.rowCount !== 0) {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'ACTIVE_DELIVERY',
              message: 'Finish or hand over the active delivery before becoming available.',
            });
          }
        }
        await client.query(
          `UPDATE rider_profiles SET available = $2 WHERE user_id = $1`,
          [rider.id, body.data.available],
        );
        await client.query('COMMIT');
        io.to('dispatch:all').emit('dispatch:rider:availability', {
          riderId: rider.id,
          available: body.data.available,
          recordedAt: new Date().toISOString(),
        });
        return { available: body.data.available };
      } catch (error) {
        await client.query('ROLLBACK');
        return routeError(reply, error);
      } finally {
        client.release();
      }
    },
  );

  app.get(
    '/rider/handovers',
    { preHandler: requireRoles('RIDER') },
    async (request) => {
      const rider = request.principal;
      if (!rider) return { handovers: [] };
      const result = await pool.query(
        `SELECT h.id AS "handoverId", h.delivery_id AS "deliveryId",
                s.tracking_code AS "trackingCode", h.notes,
                u.full_name AS "fromRiderName", h.initiated_at AS "initiatedAt"
         FROM parcel_handovers h
         JOIN deliveries d ON d.id = h.delivery_id
         JOIN shipments s ON s.id = d.shipment_id
         JOIN app_users u ON u.id = h.from_rider_id
         WHERE h.to_rider_id = $1 AND h.status = 'PENDING'
         ORDER BY h.initiated_at ASC`,
        [rider.id],
      );
      return { handovers: result.rows };
    },
  );

  app.post(
    '/rider/jobs/:deliveryId/accept',
    { preHandler: requireRoles('RIDER'), config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { deliveryId } = request.params as { deliveryId: string };
      const rider = request.principal;
      if (!rider) return;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const profile = await client.query<{ available: boolean }>(
          `SELECT available FROM rider_profiles WHERE user_id = $1 FOR UPDATE`,
          [rider.id],
        );
        const activeAssignments = await client.query(
          `SELECT 1 FROM delivery_assignments WHERE rider_id = $1 AND ended_at IS NULL`,
          [rider.id],
        );
        if (profile.rowCount === 0 || !profile.rows[0]!.available || (activeAssignments.rowCount ?? 0) > 0) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'RIDER_UNAVAILABLE',
            message: 'Go on duty and finish any active delivery before accepting a job.',
          });
        }
        const found = await client.query<{ state: DeliveryState }>(
          'SELECT state FROM deliveries WHERE id = $1 FOR UPDATE',
          [deliveryId],
        );
        if (found.rowCount === 0 || found.rows[0]!.state !== 'SEARCHING_FOR_RIDER') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'JOB_UNAVAILABLE',
            message: 'This delivery is no longer available for acceptance.',
          });
        }
        const assignment = await client.query(
          `INSERT INTO delivery_assignments (delivery_id, rider_id, accepted_at)
           VALUES ($1, $2, now()) RETURNING id`,
          [deliveryId, rider.id],
        );
        await client.query(
          `UPDATE deliveries SET state = 'RIDER_ASSIGNED', current_rider_id = $2,
             updated_at = now() WHERE id = $1`,
          [deliveryId, rider.id],
        );
        await client.query(
          `UPDATE rider_profiles SET available = false WHERE user_id = $1`,
          [rider.id],
        );
        await client.query(
          `INSERT INTO delivery_events (delivery_id, actor_id, event_type, from_state, to_state)
           VALUES ($1, $2, 'RIDER_ACCEPTED', 'SEARCHING_FOR_RIDER', 'RIDER_ASSIGNED')`,
          [deliveryId, rider.id],
        );
        await client.query('COMMIT');
        emitDeliveryEvent(deliveryId, {
          deliveryId,
          state: 'RIDER_ASSIGNED',
          recordedAt: new Date().toISOString(),
        });
        return reply.code(201).send({ assignmentId: assignment.rows[0]!.id });
      } catch (error) {
        await client.query('ROLLBACK');
        if ((error as { code?: string }).code === '23505') {
          return reply.code(409).send({
            error: 'JOB_ALREADY_ASSIGNED',
            message: 'Another rider accepted this delivery first.',
          });
        }
        return routeError(reply, error);
      } finally {
        client.release();
      }
    },
  );

  app.post(
    '/dispatch/deliveries/:deliveryId/search',
    { preHandler: requireRoles('DISPATCHER', 'ADMIN') },
    async (request, reply) => {
      const { deliveryId } = request.params as { deliveryId: string };
      const operator = request.principal;
      if (!operator) return;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const delivery = await client.query<{ state: DeliveryState }>(
          'SELECT state FROM deliveries WHERE id = $1 FOR UPDATE',
          [deliveryId],
        );
        if (delivery.rowCount === 0) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Delivery not found.' });
        }
        let current = delivery.rows[0]!.state;
        if (current === 'CREATED') {
          assertTransition(current, 'CONFIRMED');
          await client.query(
            `INSERT INTO delivery_events (delivery_id, actor_id, event_type, from_state, to_state)
             VALUES ($1, $2, 'DELIVERY_CONFIRMED', $3, 'CONFIRMED')`,
            [deliveryId, operator.id, current],
          );
          current = 'CONFIRMED';
        }
        assertTransition(current, 'SEARCHING_FOR_RIDER');
        await client.query(
          `UPDATE deliveries SET state = 'SEARCHING_FOR_RIDER', updated_at = now()
           WHERE id = $1`,
          [deliveryId],
        );
        await client.query(
          `INSERT INTO delivery_events (delivery_id, actor_id, event_type, from_state, to_state)
           VALUES ($1, $2, 'RIDER_SEARCH_STARTED', $3, 'SEARCHING_FOR_RIDER')`,
          [deliveryId, operator.id, current],
        );
        await client.query('COMMIT');
        emitDeliveryEvent(deliveryId, {
          deliveryId,
          state: 'SEARCHING_FOR_RIDER',
          recordedAt: new Date().toISOString(),
        });
        return { deliveryId, state: 'SEARCHING_FOR_RIDER' };
      } catch (error) {
        await client.query('ROLLBACK');
        return reply.code(409).send({
          error: 'INVALID_DELIVERY_STATE',
          message: error instanceof Error ? error.message : 'Delivery state transition failed.',
        });
      } finally {
        client.release();
      }
    },
  );

  app.post(
    '/rider/deliveries/:deliveryId/location-sharing',
    { preHandler: requireRoles('RIDER') },
    async (request, reply) => {
      const body = parseBody(sharingSchema, request.body, reply);
      const rider = request.principal;
      const { deliveryId } = request.params as { deliveryId: string };
      if (!body || !rider) return;
      const assignment = await pool.query<{ state: DeliveryState }>(
        `SELECT d.state FROM delivery_assignments a
         JOIN deliveries d ON d.id = a.delivery_id
         WHERE a.delivery_id = $1 AND a.rider_id = $2 AND a.ended_at IS NULL
         FOR UPDATE OF a`,
        [deliveryId, rider.id],
      );
      if (assignment.rowCount === 0) {
        return reply.code(403).send({
          error: 'NOT_ASSIGNED',
          message: 'Location sharing is limited to your active delivery assignment.',
        });
      }
      if (body.enabled && !isLocationSharingState(assignment.rows[0]!.state)) {
        return reply.code(409).send({
          error: 'DELIVERY_NOT_ACTIVE',
          message: 'Location sharing is only available during an active delivery.',
        });
      }
      await pool.query(
        `UPDATE delivery_assignments SET tracking_enabled = $3
         WHERE delivery_id = $1 AND rider_id = $2 AND ended_at IS NULL`,
        [deliveryId, rider.id, body.enabled],
      );
      const payload = {
        deliveryId,
        sharingEnabled: body.enabled,
        recordedAt: new Date().toISOString(),
      };
      io.to(`delivery:${deliveryId}`).emit('tracking:sharing', payload);
      io.to('dispatch:all').emit('dispatch:tracking:sharing', payload);
      return { deliveryId, sharingEnabled: body.enabled };
    },
  );

  app.post(
    '/rider/locations',
    {
      preHandler: requireRoles('RIDER'),
      config: { rateLimit: { max: 2, timeWindow: '1 second' } },
    },
    async (request, reply) => {
      const body = parseBody(locationSchema, request.body, reply);
      const rider = request.principal;
      if (!body || !rider) return;
      const deliveryId = body.scope === 'DELIVERY' ? body.deliveryId! : null;
      let locationAccess: {
        state: DeliveryState | null;
        previousLatitude: number | null;
        previousLongitude: number | null;
        previousRecordedAt: Date | null;
      };

      if (body.scope === 'DELIVERY') {
        const assignment = await pool.query<{
          state: DeliveryState;
          previousLatitude: number | null;
          previousLongitude: number | null;
          previousRecordedAt: Date | null;
        }>(
          `SELECT d.state,
                  ST_Y(l.point::geometry) AS "previousLatitude",
                  ST_X(l.point::geometry) AS "previousLongitude",
                  l.recorded_at AS "previousRecordedAt"
           FROM delivery_assignments a
           JOIN deliveries d ON d.id = a.delivery_id
           LEFT JOIN LATERAL (
             SELECT point, recorded_at FROM rider_locations
             WHERE delivery_id = d.id AND rider_id = a.rider_id
             ORDER BY recorded_at DESC LIMIT 1
           ) l ON true
           WHERE a.delivery_id = $1 AND a.rider_id = $2 AND a.ended_at IS NULL
             AND a.tracking_enabled = true`,
          [deliveryId, rider.id],
        );
        if (assignment.rowCount === 0) {
          return reply.code(403).send({
            error: 'LOCATION_SHARING_NOT_AUTHORIZED',
            message: 'Enable sharing for your active delivery before sending location.',
          });
        }
        locationAccess = assignment.rows[0]!;
        if (!isLocationSharingState(locationAccess.state!)) {
          return reply.code(409).send({
            error: 'DELIVERY_NOT_ACTIVE',
            message: 'Location updates are closed for this delivery state.',
          });
        }
      } else {
        const availability = await pool.query<{
          previousLatitude: number | null;
          previousLongitude: number | null;
          previousRecordedAt: Date | null;
        }>(
          `SELECT ST_Y(l.point::geometry) AS "previousLatitude",
                  ST_X(l.point::geometry) AS "previousLongitude",
                  l.recorded_at AS "previousRecordedAt"
           FROM rider_profiles rp
           LEFT JOIN LATERAL (
             SELECT point, recorded_at FROM rider_locations
             WHERE rider_id = rp.user_id AND delivery_id IS NULL
             ORDER BY recorded_at DESC LIMIT 1
           ) l ON true
           WHERE rp.user_id = $1 AND rp.available = true
             AND NOT EXISTS (
               SELECT 1 FROM delivery_assignments a
               WHERE a.rider_id = rp.user_id AND a.ended_at IS NULL
             )`,
          [rider.id],
        );
        if (availability.rowCount === 0) {
          return reply.code(403).send({
            error: 'AVAILABILITY_SHARING_NOT_AUTHORIZED',
            message: 'Enable rider availability before sharing an availability location.',
          });
        }
        locationAccess = { state: null, ...availability.rows[0]! };
      }

      const validationMessage = validateLocationEvent(
        body,
        new Date(),
        locationAccess.previousRecordedAt
          ? {
              latitude: locationAccess.previousLatitude!,
              longitude: locationAccess.previousLongitude!,
              recordedAt: new Date(locationAccess.previousRecordedAt),
            }
          : undefined,
      );
      if (validationMessage) {
        return reply.code(422).send({
          error: 'INVALID_LOCATION_EVENT',
          message: validationMessage,
        });
      }

      const locationInsert = await pool.query(
          `INSERT INTO rider_locations (
             client_event_id, rider_id, delivery_id, point, accuracy_meters,
             heading_degrees, speed_meters_per_second, recorded_at,
             device_status, network_status
           ) VALUES (
             $1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography,
             $6, $7, $8, $9, $10, $11
           )
           ON CONFLICT (rider_id, client_event_id) DO NOTHING
           RETURNING id`,
          [
            body.eventId,
            rider.id,
            deliveryId,
            body.longitude,
            body.latitude,
            body.accuracyMeters,
            body.headingDegrees ?? null,
            body.speedMetersPerSecond ?? null,
            body.recordedAt,
            body.deviceStatus ?? null,
            body.networkStatus ?? null,
          ],
        );
      if (locationInsert.rowCount === 0) {
        return reply.code(202).send({ accepted: true, duplicate: true, eventId: body.eventId });
      }

      const event = {
        deliveryId,
        scope: body.scope,
        rider: body.scope === 'DELIVERY' ? await publicRider(rider.id) : undefined,
        latitude: body.latitude,
        longitude: body.longitude,
        accuracyMeters: body.accuracyMeters,
        headingDegrees: body.headingDegrees ?? null,
        speedMetersPerSecond: body.speedMetersPerSecond ?? null,
        recordedAt: body.recordedAt,
        stale: false,
      };
      if (deliveryId) {
        io.to(`delivery:${deliveryId}`).emit('rider:location', event);
      }
      io.to(`rider:${rider.id}`).emit('rider:location:accepted', event);
      io.to('dispatch:all').emit('dispatch:rider:location', {
        ...event,
        riderId: rider.id,
      });
      return reply.code(202).send({ accepted: true, eventId: body.eventId });
    },
  );

  app.post(
    '/rider/deliveries/:deliveryId/state',
    { preHandler: requireRoles('RIDER') },
    async (request, reply) => {
      const body = parseBody(stateSchema, request.body, reply);
      const rider = request.principal;
      const { deliveryId } = request.params as { deliveryId: string };
      if (!body || !rider) return;
      return transitionDelivery(
        deliveryId,
        body.state,
        rider,
        body.details ?? {},
        reply,
        emitDeliveryEvent,
      );
    },
  );

  app.post(
    '/dispatch/deliveries/:deliveryId/assign',
    { preHandler: requireRoles('DISPATCHER', 'ADMIN') },
    async (request, reply) => {
      const body = z.object({ riderId: z.string().uuid() }).safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: 'INVALID_REQUEST', message: 'Rider ID is required.' });
      }
      const operator = request.principal;
      if (!operator) return;
      const { deliveryId } = request.params as { deliveryId: string };
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const delivery = await client.query<{ state: DeliveryState }>(
          'SELECT state FROM deliveries WHERE id = $1 FOR UPDATE',
          [deliveryId],
        );
        const rider = await client.query<{ available: boolean }>(
          `SELECT r.available FROM app_users u JOIN rider_profiles r ON r.user_id = u.id
           WHERE u.id = $1 AND u.role = 'RIDER' AND u.is_active = true
           FOR UPDATE OF r`,
          [body.data.riderId],
        );
        const otherAssignment = await client.query(
          `SELECT 1 FROM delivery_assignments
           WHERE rider_id = $1 AND ended_at IS NULL AND delivery_id <> $2`,
          [body.data.riderId, deliveryId],
        );
        if (delivery.rowCount === 0 || rider.rowCount === 0) {
          await client.query('ROLLBACK');
          return reply.code(404).send({
            error: 'DELIVERY_OR_RIDER_NOT_FOUND',
            message: 'Delivery or active rider was not found.',
          });
        }
        const current = delivery.rows[0]!.state;
        if (
          ![
            'SEARCHING_FOR_RIDER',
            'RIDER_ASSIGNED',
            'RIDER_EN_ROUTE_TO_PICKUP',
            'RIDER_ARRIVED_AT_PICKUP',
            'PARCEL_PICKED_UP',
            'IN_TRANSIT',
            'RIDER_ARRIVED_AT_DESTINATION',
          ].includes(current)
        ) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'INVALID_DELIVERY_STATE',
            message: 'This delivery cannot be assigned in its current state.',
          });
        }
        const currentAssignment = await client.query(
          `SELECT 1 FROM delivery_assignments
           WHERE delivery_id = $1 AND rider_id = $2 AND ended_at IS NULL`,
          [deliveryId, body.data.riderId],
        );
        if (
          (!rider.rows[0]!.available && currentAssignment.rowCount === 0) ||
          (otherAssignment.rowCount ?? 0) > 0
        ) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'RIDER_UNAVAILABLE',
            message: 'Choose an available rider without another active delivery.',
          });
        }
        await client.query(
          `UPDATE delivery_assignments
           SET ended_at = now(), tracking_enabled = false
           WHERE delivery_id = $1 AND ended_at IS NULL`,
          [deliveryId],
        );
        await client.query(
          `INSERT INTO delivery_assignments (delivery_id, rider_id, assigned_by)
           VALUES ($1, $2, $3)`,
          [deliveryId, body.data.riderId, operator.id],
        );
        await client.query(
          `UPDATE rider_profiles SET available = false WHERE user_id = $1`,
          [body.data.riderId],
        );
        const nextState = current === 'SEARCHING_FOR_RIDER' ? 'RIDER_ASSIGNED' : current;
        await client.query(
          `UPDATE deliveries SET current_rider_id = $2, state = $3, updated_at = now()
           WHERE id = $1`,
          [deliveryId, body.data.riderId, nextState],
        );
        await client.query(
          `INSERT INTO delivery_events (
             delivery_id, actor_id, event_type, from_state, to_state, details
           ) VALUES ($1, $2, 'RIDER_ASSIGNED', $3, $4, $5::jsonb)`,
          [
            deliveryId,
            operator.id,
            current,
            nextState,
            JSON.stringify({ riderId: body.data.riderId }),
          ],
        );
        await client.query('COMMIT');
        emitDeliveryEvent(deliveryId, {
          deliveryId,
          state: nextState,
          recordedAt: new Date().toISOString(),
        });
        return { deliveryId, riderId: body.data.riderId, state: nextState };
      } catch (error) {
        await client.query('ROLLBACK');
        return routeError(reply, error);
      } finally {
        client.release();
      }
    },
  );

  app.post(
    '/rider/deliveries/:deliveryId/handovers',
    { preHandler: requireRoles('RIDER') },
    async (request, reply) => {
      const body = parseBody(handoverSchema, request.body, reply);
      const rider = request.principal;
      const { deliveryId } = request.params as { deliveryId: string };
      if (!body || !rider) return;
      const active = await pool.query(
        `SELECT 1 FROM delivery_assignments
         WHERE delivery_id = $1 AND rider_id = $2 AND ended_at IS NULL`,
        [deliveryId, rider.id],
      );
      if (active.rowCount === 0 || body.toRiderId === rider.id) {
        return reply.code(403).send({
          error: 'HANDOVER_NOT_ALLOWED',
          message: 'Only the currently assigned rider can request a handover to another rider.',
        });
      }
      const target = await pool.query(
        `SELECT 1 FROM app_users u JOIN rider_profiles rp ON rp.user_id = u.id
         WHERE u.id = $1 AND u.role = 'RIDER' AND u.is_active = true AND rp.available = true
           AND NOT EXISTS (
             SELECT 1 FROM delivery_assignments a
             WHERE a.rider_id = u.id AND a.ended_at IS NULL
           )`,
        [body.toRiderId],
      );
      if (target.rowCount === 0) {
        return reply.code(404).send({ error: 'RIDER_NOT_FOUND', message: 'Rider not found.' });
      }
      const result = await pool.query<{ id: string }>(
        `INSERT INTO parcel_handovers (
           delivery_id, from_rider_id, to_rider_id, status, notes
         ) VALUES ($1, $2, $3, 'PENDING', $4) RETURNING id`,
        [deliveryId, rider.id, body.toRiderId, body.notes ?? null],
      );
      return reply.code(201).send({ handoverId: result.rows[0]!.id, status: 'PENDING' });
    },
  );

  app.post(
    '/rider/handovers/:handoverId/confirm',
    { preHandler: requireRoles('RIDER') },
    async (request, reply) => {
      const { handoverId } = request.params as { handoverId: string };
      const rider = request.principal;
      if (!rider) return;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const handover = await client.query<{
          deliveryId: string;
          fromRiderId: string;
          toRiderId: string;
          state: DeliveryState;
        }>(
          `SELECT h.delivery_id AS "deliveryId", h.from_rider_id AS "fromRiderId",
                  h.to_rider_id AS "toRiderId", d.state
           FROM parcel_handovers h JOIN deliveries d ON d.id = h.delivery_id
           WHERE h.id = $1 AND h.status = 'PENDING' FOR UPDATE OF h, d`,
          [handoverId],
        );
        const handoverRow = handover.rows[0];
        if (!handoverRow || handoverRow.toRiderId !== rider.id) {
          await client.query('ROLLBACK');
          return reply.code(404).send({
            error: 'HANDOVER_NOT_FOUND',
            message: 'No pending handover is available for this rider.',
          });
        }
        const receiver = await client.query(
          `SELECT rp.available
           FROM rider_profiles rp JOIN app_users u ON u.id = rp.user_id
           WHERE rp.user_id = $1 AND u.role = 'RIDER' AND u.is_active = true
           FOR UPDATE OF rp`,
          [rider.id],
        );
        const existingAssignment = await client.query(
          `SELECT 1 FROM delivery_assignments
           WHERE rider_id = $1 AND ended_at IS NULL FOR UPDATE`,
          [rider.id],
        );
        if (receiver.rowCount === 0 || !receiver.rows[0]!.available || (existingAssignment.rowCount ?? 0) > 0) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'RIDER_UNAVAILABLE',
            message: 'This rider is no longer available to receive the parcel.',
          });
        }
        const assignment = await client.query(
          `UPDATE delivery_assignments SET ended_at = now(), tracking_enabled = false
           WHERE delivery_id = $1 AND rider_id = $2 AND ended_at IS NULL RETURNING id`,
          [handoverRow.deliveryId, handoverRow.fromRiderId],
        );
        if (assignment.rowCount === 0) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'HANDOVER_STALE',
            message: 'The active assignment has changed; request a new handover.',
          });
        }
        await client.query(
          `INSERT INTO delivery_assignments (
             delivery_id, rider_id, accepted_at
           ) VALUES ($1, $2, now())`,
          [handoverRow.deliveryId, rider.id],
        );
        await client.query(
          `UPDATE rider_profiles SET available = false WHERE user_id = $1`,
          [rider.id],
        );
        await client.query(
          `UPDATE deliveries SET current_rider_id = $2, updated_at = now() WHERE id = $1`,
          [handoverRow.deliveryId, rider.id],
        );
        await client.query(
          `UPDATE parcel_handovers
           SET status = 'CONFIRMED', confirmed_at = now(), confirmed_by = $2
           WHERE id = $1`,
          [handoverId, rider.id],
        );
        await client.query(
          `INSERT INTO delivery_events (
             delivery_id, actor_id, event_type, from_state, to_state, details
           ) VALUES ($1, $2, 'PARCEL_CUSTODY_TRANSFERRED', $3, $3, $4::jsonb)`,
          [
            handoverRow.deliveryId,
            rider.id,
            handoverRow.state,
            JSON.stringify({ fromRiderId: handoverRow.fromRiderId, toRiderId: rider.id }),
          ],
        );
        await client.query('COMMIT');
        emitDeliveryEvent(handoverRow.deliveryId, {
          deliveryId: handoverRow.deliveryId,
          event: 'PARCEL_CUSTODY_TRANSFERRED',
          state: handoverRow.state,
          recordedAt: new Date().toISOString(),
        });
        return { handoverId, status: 'CONFIRMED' };
      } catch (error) {
        await client.query('ROLLBACK');
        return routeError(reply, error);
      } finally {
        client.release();
      }
    },
  );

  app.post(
    '/rider/deliveries/:deliveryId/proof/upload-url',
    { preHandler: requireRoles('RIDER') },
    async (request, reply) => {
      const body = parseBody(proofUploadSchema, request.body, reply);
      const rider = request.principal;
      const { deliveryId } = request.params as { deliveryId: string };
      if (!body || !rider) return;
      const assignment = await pool.query(
        `SELECT 1 FROM deliveries d JOIN delivery_assignments a ON a.delivery_id = d.id
         WHERE d.id = $1 AND d.state = 'RIDER_ARRIVED_AT_DESTINATION'
           AND a.rider_id = $2 AND a.ended_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM proof_of_delivery pod WHERE pod.delivery_id = d.id
           )`,
        [deliveryId, rider.id],
      );
      if (assignment.rowCount === 0) {
        return reply.code(409).send({
          error: 'PROOF_NOT_ALLOWED',
          message: 'Proof can only be uploaded by the assigned rider at the destination.',
        });
      }
      try {
        const upload = await createProofUpload(pool, config, {
          deliveryId,
          riderId: rider.id,
          contentType: body.contentType,
          fileName: body.fileName,
          checksum: body.checksum,
        });
        return reply.code(201).send(upload);
      } catch (error) {
        if (error instanceof Error && error.message === 'Proof storage is not configured.') {
          return reply.code(503).send({
            error: 'PROOF_STORAGE_NOT_CONFIGURED',
            message: 'Proof-of-delivery storage is not configured.',
          });
        }
        return routeError(reply, error);
      }
    },
  );

  app.post(
    '/rider/deliveries/:deliveryId/proof/complete',
    { preHandler: requireRoles('RIDER') },
    async (request, reply) => {
      const body = parseBody(proofCompleteSchema, request.body, reply);
      const rider = request.principal;
      const { deliveryId } = request.params as { deliveryId: string };
      if (!body || !rider) return;
      const recipientPinHash = body.recipientPin ? await hash(body.recipientPin, 10) : null;
      try {
        const assignment = await pool.query(
          `SELECT 1 FROM deliveries d JOIN delivery_assignments a ON a.delivery_id = d.id
           WHERE d.id = $1 AND d.state = 'RIDER_ARRIVED_AT_DESTINATION'
             AND a.rider_id = $2 AND a.ended_at IS NULL`,
          [deliveryId, rider.id],
        );
        if (assignment.rowCount === 0) {
          return reply.code(409).send({
            error: 'PROOF_NOT_ALLOWED',
            message: 'Proof can only be completed by the assigned rider at the destination.',
          });
        }
        const proof = await finalizeProofUpload(pool, config, {
          deliveryId,
          riderId: rider.id,
          uploadId: body.uploadId,
          recipientName: body.recipientName,
          recipientPinHash,
        });
        if (!proof.uploaded) {
          return reply.code(409).send({
            error: 'PROOF_NOT_ALLOWED',
            message: 'The delivery assignment changed before proof was completed.',
          });
        }
        return reply.code(201).send(proof);
      } catch (error) {
        if (error instanceof Error && error.message === 'Proof storage is not configured.') {
          return reply.code(503).send({
            error: 'PROOF_STORAGE_NOT_CONFIGURED',
            message: 'Proof-of-delivery storage is not configured.',
          });
        }
        if (error instanceof Error && error.message.startsWith('Proof upload')) {
          return reply.code(422).send({ error: 'PROOF_UPLOAD_INVALID', message: error.message });
        }
        return routeError(reply, error);
      }
    },
  );

  app.get(
    '/dispatch/overview',
    { preHandler: requireRoles('DISPATCHER', 'ADMIN') },
    async () => {
      const [deliveries, riders] = await Promise.all([
        pool.query(
          `SELECT d.id AS "deliveryId", s.tracking_code AS "trackingCode", d.state,
                  s.pickup_address AS "pickupAddress", s.destination_address AS "destinationAddress",
                  a.rider_id AS "riderId", rp.public_name AS "riderName",
                  a.tracking_enabled AS "trackingEnabled",
                  ST_Y(l.point::geometry) AS latitude, ST_X(l.point::geometry) AS longitude,
                  l.accuracy_meters AS "accuracyMeters", l.recorded_at AS "recordedAt"
           FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
           LEFT JOIN delivery_assignments a ON a.delivery_id = d.id AND a.ended_at IS NULL
           LEFT JOIN rider_profiles rp ON rp.user_id = a.rider_id
           LEFT JOIN LATERAL (
             SELECT point, accuracy_meters, recorded_at FROM rider_locations
             WHERE delivery_id = d.id ORDER BY recorded_at DESC LIMIT 1
           ) l ON true
           WHERE d.state NOT IN ('DELIVERED', 'CANCELLED', 'RETURNED')
           ORDER BY d.updated_at DESC LIMIT 500`,
        ),
        pool.query(
          `SELECT u.id AS "riderId", rp.public_name AS "publicName", rp.available,
                  ST_Y(l.point::geometry) AS latitude, ST_X(l.point::geometry) AS longitude,
                  l.accuracy_meters AS "accuracyMeters", l.recorded_at AS "recordedAt",
                  count(a.id)::int AS "activeDeliveries"
           FROM app_users u JOIN rider_profiles rp ON rp.user_id = u.id
           LEFT JOIN delivery_assignments a
             ON a.rider_id = u.id AND a.ended_at IS NULL
           LEFT JOIN LATERAL (
             SELECT point, accuracy_meters, recorded_at FROM rider_locations
             WHERE rider_id = u.id AND delivery_id IS NULL
             ORDER BY recorded_at DESC LIMIT 1
           ) l ON rp.available = true
           WHERE u.is_active = true
           GROUP BY u.id, rp.public_name, rp.available, l.point, l.accuracy_meters, l.recorded_at
           ORDER BY rp.public_name`,
        ),
      ]);
      return {
        deliveries: deliveries.rows,
        riders: riders.rows,
        locationRetentionDays: config.LOCATION_RETENTION_DAYS,
      };
    },
  );

  app.get(
    '/dispatch/deliveries/:deliveryId/history',
    { preHandler: requireRoles('DISPATCHER', 'ADMIN') },
    async (request, reply) => {
      const { deliveryId } = request.params as { deliveryId: string };
      const exists = await pool.query('SELECT 1 FROM deliveries WHERE id = $1', [deliveryId]);
      if (exists.rowCount === 0) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Delivery not found.' });
      }
      const [events, locations, handovers, shipment] = await Promise.all([
        pool.query(
          `SELECT event_type AS "eventType", from_state AS "fromState",
                  to_state AS "toState", details, recorded_at AS "recordedAt"
           FROM delivery_events WHERE delivery_id = $1 ORDER BY recorded_at ASC`,
          [deliveryId],
        ),
        pool.query(
          `SELECT rider_id AS "riderId", ST_Y(point::geometry) AS latitude,
                  ST_X(point::geometry) AS longitude, accuracy_meters AS "accuracyMeters",
                  recorded_at AS "recordedAt"
           FROM rider_locations WHERE delivery_id = $1
           ORDER BY recorded_at ASC LIMIT 10000`,
          [deliveryId],
        ),
        pool.query(
          `SELECT from_rider_id AS "fromRiderId", to_rider_id AS "toRiderId",
                  status, initiated_at AS "initiatedAt", confirmed_at AS "confirmedAt"
           FROM parcel_handovers WHERE delivery_id = $1 ORDER BY initiated_at ASC`,
          [deliveryId],
        ),
        pool.query(
          `SELECT s.tracking_code AS "trackingCode",
                  s.pickup_address AS "pickupAddress",
                  s.destination_address AS "destinationAddress",
                  ST_Y(s.pickup_point) AS "pickupLatitude",
                  ST_X(s.pickup_point) AS "pickupLongitude",
                  ST_Y(s.destination_point) AS "destinationLatitude",
                  ST_X(s.destination_point) AS "destinationLongitude"
           FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
           WHERE d.id = $1`,
          [deliveryId],
        ),
      ]);
      return {
        shipment: shipment.rows[0],
        events: events.rows,
        locationHistory: locations.rows,
        handovers: handovers.rows,
        retentionDays: config.LOCATION_RETENTION_DAYS,
      };
    },
  );

  io.use(async (socket, next) => {
    const token = socket.handshake.auth.token;
    if (typeof token !== 'string') {
      next(new Error('Authentication required.'));
      return;
    }
    try {
      const claims = app.jwt.verify<{ sub: string; role: Role }>(token);
      const result = await pool.query<Principal>(
        `SELECT id, email, full_name AS "fullName", role
         FROM app_users WHERE id = $1 AND is_active = true`,
        [claims.sub],
      );
      const principal = result.rows[0];
      if (!principal) {
        next(new Error('Authentication required.'));
        return;
      }
      socket.data.principal = principal;
      next();
    } catch {
      next(new Error('Authentication required.'));
    }
  });

  io.on('connection', (socket) => {
    const connectedUser = socket.data.principal as Principal;
    if (connectedUser.role === 'RIDER') {
      void socket.join(`rider:${connectedUser.id}`);
    }
    let lastSubscriptionAt = 0;
    socket.on('tracking:subscribe', async (payload: unknown, acknowledge?: (result: unknown) => void) => {
      const input = z.object({ deliveryId: z.string().uuid() }).safeParse(payload);
      if (!input.success) {
        acknowledge?.({ ok: false, error: 'INVALID_DELIVERY_ID' });
        return;
      }
      if (Date.now() - lastSubscriptionAt < 500) {
        acknowledge?.({ ok: false, error: 'RATE_LIMITED' });
        return;
      }
      lastSubscriptionAt = Date.now();
      const principal = socket.data.principal as Principal;
      const access = await canAccessDelivery(pool, principal, input.data.deliveryId);
      if (!access) {
        acknowledge?.({ ok: false, error: 'FORBIDDEN' });
        return;
      }
      await socket.join(`delivery:${input.data.deliveryId}`);
      acknowledge?.({ ok: true });
    });
    socket.on('dispatch:subscribe', async (acknowledge?: (result: unknown) => void) => {
      const principal = socket.data.principal as Principal;
      if (!['ADMIN', 'DISPATCHER'].includes(principal.role)) {
        acknowledge?.({ ok: false, error: 'FORBIDDEN' });
        return;
      }
      await socket.join('dispatch:all');
      acknowledge?.({ ok: true });
    });
  });

  app.addHook('onClose', async () => {
    await io.close();
    await pool.end();
  });

    let webhookTickInFlight = false;
  const webhookWorker = setInterval(async () => {
    if (webhookTickInFlight) return;
    webhookTickInFlight = true;
    try {
      await processWebhookDeliveries();
    } catch (error) {
      app.log.error(error, 'Webhook worker tick failed');
    } finally {
      webhookTickInFlight = false;
    }
  }, 5_000);
  webhookWorker.unref();
  app.addHook('onClose', async () => clearInterval(webhookWorker));
  const retentionTimer = setInterval(
    () => {
      pool
        .query(
          `DELETE FROM rider_locations WHERE recorded_at < now() - ($1 || ' days')::interval`,
          [String(config.LOCATION_RETENTION_DAYS)],
        )
        .catch((error: unknown) => app.log.error(error, 'Location retention cleanup failed'));
    },
    24 * 60 * 60 * 1000,
  );
  retentionTimer.unref();
  app.addHook('onClose', async () => clearInterval(retentionTimer));

  return {
    app,
    waitForWorkerDrain: async () => {
      const deadline = Date.now() + 10_000;
      while (webhookTickInFlight && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    },
  };
}

async function publicRider(riderId: string) {
  const result = await pool.query<{ publicName: string; vehicle: string | null }>(
    `SELECT public_name AS "publicName", vehicle_label AS vehicle
     FROM rider_profiles WHERE user_id = $1`,
    [riderId],
  );
  return result.rows[0] ?? null;
}

async function canAccessDelivery(
  database: typeof pool,
  principal: Principal,
  deliveryId: string,
): Promise<boolean> {
  if (principal.role === 'ADMIN' || principal.role === 'DISPATCHER') return true;
  if (principal.role === 'CUSTOMER') {
    const result = await database.query(
      `SELECT 1 FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
       JOIN tracking_sessions t ON t.delivery_id = d.id
       WHERE d.id = $1 AND s.customer_id = $2 AND t.customer_id = $2
         AND t.revoked_at IS NULL AND t.expires_at > now()
         AND d.state NOT IN ('DELIVERED', 'CANCELLED', 'RETURNED')`,
      [deliveryId, principal.id],
    );
    return result.rowCount !== 0;
  }
  const result = await database.query(
    `SELECT 1 FROM delivery_assignments
     WHERE delivery_id = $1 AND rider_id = $2 AND ended_at IS NULL`,
    [deliveryId, principal.id],
  );
  return result.rowCount !== 0;
}

async function transitionDelivery(
  deliveryId: string,
  nextState: DeliveryState,
  actor: Principal,
  details: Record<string, unknown>,
  reply: FastifyReply,
  emit: (deliveryId: string, payload: Record<string, unknown>) => void,
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const delivery = await client.query<{ state: DeliveryState }>(
      `SELECT d.state FROM deliveries d
       LEFT JOIN delivery_assignments a ON a.delivery_id = d.id AND a.ended_at IS NULL
       WHERE d.id = $1 AND (a.rider_id = $2 OR $3 = 'ADMIN' OR $3 = 'DISPATCHER')
       FOR UPDATE OF d`,
      [deliveryId, actor.id, actor.role],
    );
    if (delivery.rowCount === 0) {
      await client.query('ROLLBACK');
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'Delivery not found.' });
    }
    const current = delivery.rows[0]!.state;
    try {
      assertTransition(current, nextState);
    } catch (error) {
      await client.query('ROLLBACK');
      return reply.code(409).send({
        error: 'INVALID_DELIVERY_STATE',
        message: error instanceof Error ? error.message : 'Invalid state transition.',
      });
    }
    if (
      actor.role === 'RIDER' &&
      ['CANCELLED', 'FAILED', 'RETURN_REQUESTED', 'DELIVERY_DISPUTED'].includes(nextState)
    ) {
      await client.query('ROLLBACK');
      return reply.code(403).send({
        error: 'OPERATOR_ACTION_REQUIRED',
        message: 'This exception status requires an authorized dispatcher.',
      });
    }
    if (nextState === 'DELIVERED') {
      const proof = await client.query(
        'SELECT 1 FROM proof_of_delivery WHERE delivery_id = $1',
        [deliveryId],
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
      `UPDATE deliveries SET state = $2::delivery_state, updated_at = now(),
         current_rider_id = CASE WHEN $2 IN ('DELIVERED'::delivery_state, 'CANCELLED'::delivery_state, 'RETURNED'::delivery_state) THEN NULL
                                 ELSE current_rider_id END
       WHERE id = $1`,
      [deliveryId, nextState],
    );
    if (['DELIVERED', 'CANCELLED', 'RETURNED'].includes(nextState)) {
      await client.query(
        `UPDATE delivery_assignments SET ended_at = now(), tracking_enabled = false
         WHERE delivery_id = $1 AND ended_at IS NULL`,
        [deliveryId],
      );
      await client.query(
        `UPDATE tracking_sessions SET revoked_at = now()
         WHERE delivery_id = $1 AND revoked_at IS NULL`,
        [deliveryId],
      );
    }
    await client.query(
      `INSERT INTO delivery_events (
         delivery_id, actor_id, event_type, from_state, to_state, details
       ) VALUES ($1, $2, 'DELIVERY_STATE_CHANGED', $3::delivery_state, $4::delivery_state, $5::jsonb)`,
      [deliveryId, actor.id, current, nextState, JSON.stringify(details)],
    );
    await client.query('COMMIT');
    const event = {
      deliveryId,
      state: nextState,
      previousState: current,
      recordedAt: new Date().toISOString(),
    };
    emit(deliveryId, event);
    return event;
  } catch (error) {
    await client.query('ROLLBACK');
    return routeError(reply, error);
  } finally {
    client.release();
  }
}

async function start() {
  const { app, waitForWorkerDrain } = await buildServer();
  await app.register(apiV1Plugin, { prefix: '/api/v1', maps });
  await pool.query('SELECT 1');
  await app.listen({ port: config.PORT, host: '0.0.0.0' });
  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutdown signal received, starting graceful shutdown');
    try {
      await waitForWorkerDrain();
      await app.close();
      app.log.info('Graceful shutdown complete');
      process.exit(0);
    } catch (error) {
      app.log.error({ error }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
