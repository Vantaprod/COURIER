import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { pool } from '../../src/db.js';
import { buildServer } from '../../src/server.js';
import { apiV1Plugin, generateApiKey } from '../../src/api-v1.js';
import { calculateQuote } from '../../src/domain/pricing.js';
import type { MapsProvider } from '../../src/maps/provider.js';
import type { Role } from '../../src/types.js';
import { integrationDb } from './guard.js';

const fakeMaps: MapsProvider = {
  async geocode(address: string) {
    const destination = address.toLowerCase().includes('ikeja');
    return {
      latitude: destination ? 6.6 : 6.5,
      longitude: destination ? 3.5 : 3.4,
      formattedAddress: address,
      providerPlaceId: destination ? 'it-place-dest' : 'it-place-pickup',
    };
  },
  async route() {
    return { distanceMeters: 25_000, durationSeconds: 1_800, encodedPolyline: 'it-polyline' };
  },
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe.skipIf(!integrationDb.reachable)('M4 logistics lifecycle against PostgreSQL/PostGIS', () => {
  let app!: FastifyInstance;
  let runId!: string;
  let partnerId!: string;
  let partnerKey!: { fullKey: string; prefix: string; hash: string };
  let otherPartnerId!: string;
  let otherPartnerKey!: { fullKey: string; prefix: string; hash: string };
  let dispatcherId!: string;
  let riderOneId!: string;
  let riderTwoId!: string;
  let customerId!: string;
  let dispatcherToken!: string;
  let riderOneToken!: string;
  let riderTwoToken!: string;
  let customerToken!: string;
  let adminId!: string;
  let adminToken!: string;
  let requestSeq = 0;
  const nextRemoteAddress = () => {
    requestSeq += 1;
    return `10.77.${(requestSeq >> 8) & 255}.${requestSeq & 255}`;
  };
  const inject = (opts: any) => app.inject({ ...opts, remoteAddress: nextRemoteAddress() });

  const trackedDeliveryIds: string[] = [];
  const trackedShipmentIds: string[] = [];
  const trackedQuoteIds: string[] = [];

  const jsonHeaders = (authorization?: string) => ({
    ...(authorization ? { Authorization: authorization } : {}),
    'Content-Type': 'application/json',
  });
  const partnerAuth = () => jsonHeaders(`Bearer ${partnerKey.fullKey}`);
  const otherPartnerAuth = () => jsonHeaders(`Bearer ${otherPartnerKey.fullKey}`);
  const tokenAuth = (token: string) => jsonHeaders(`Bearer ${token}`);

  async function insertUser(role: Role, label: string): Promise<string> {
    const email = `it-${role.toLowerCase()}-${randomUUID()}@it.courier.test`;
    const res = await pool.query<{ id: string }>(
      `INSERT INTO app_users (email, password_hash, full_name, role)
       VALUES ($1, 'not-used-in-integration', $2, $3::courier_role)
       RETURNING id`,
      [email, label, role],
    );
    return res.rows[0]!.id;
  }

  async function insertPartner(label: string) {
    const partner = await pool.query<{ id: string }>(
      `INSERT INTO partners (name, email, status)
       VALUES ($1, $2, 'SANDBOX') RETURNING id`,
      [`it-${label}-${runId}`, `it-${label}-${runId}@it.courier.test`],
    );
    const id = partner.rows[0]!.id;
    const key = generateApiKey('test');
    await pool.query(
      `INSERT INTO partner_api_keys (partner_id, name, key_prefix, key_hash, environment)
       VALUES ($1, 'it-key', $2, $3, 'test')`,
      [id, key.prefix, key.hash],
    );
    return { id, key };
  }

  async function createQuote() {
    const res = await inject({
      method: 'POST',
      url: '/api/v1/quotes',
      headers: partnerAuth(),
      payload: JSON.stringify({
        pickupAddress: 'Victoria Island, Lagos',
        destinationAddress: 'Ikeja, Lagos',
        weightKg: 5,
        size: 'M',
      }),
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { id: string; breakdown: { totalMinor: number } };
    trackedQuoteIds.push(body.id);
    return body;
  }

  async function acceptQuote(quoteId: string) {
    const res = await inject({
      method: 'POST',
      url: `/api/v1/quotes/${quoteId}/accept`,
      headers: partnerAuth(),
      payload: JSON.stringify({ externalOrderReference: `IT-${runId}` }),
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as {
      quoteId: string;
      deliveryId: string;
      shipmentId: string;
      trackingCode: string;
      state: string;
    };
    trackedDeliveryIds.push(body.deliveryId);
    trackedShipmentIds.push(body.shipmentId);
    return body;
  }

  async function createAcceptedDelivery() {
    const quote = await createQuote();
    const accepted = await acceptQuote(quote.id);
    return { quoteId: quote.id, ...accepted };
  }

  async function startRiderSearch(deliveryId: string) {
    const res = await inject({
      method: 'POST',
      url: `/dispatch/deliveries/${deliveryId}/search`,
      headers: tokenAuth(dispatcherToken),
      payload: '{}',
    });
    expect(res.statusCode).toBe(200);
    return res.json() as { deliveryId: string; state: string };
  }

  async function setRiderAvailability(token: string, available: boolean) {
    const res = await inject({
      method: 'POST',
      url: '/rider/availability',
      headers: tokenAuth(token),
      payload: JSON.stringify({ available }),
    });
    expect(res.statusCode).toBe(200);
    return res.json();
  }

  async function acceptJob(deliveryId: string, token: string) {
    const res = await inject({
      method: 'POST',
      url: `/rider/jobs/${deliveryId}/accept`,
      headers: tokenAuth(token),
      payload: '{}',
    });
    expect(res.statusCode).toBe(201);
    return res.json() as { assignmentId: string };
  }

  async function setDeliveryState(deliveryId: string, token: string, state: string) {
    const res = await inject({
      method: 'POST',
      url: `/rider/deliveries/${deliveryId}/state`,
      headers: tokenAuth(token),
      payload: JSON.stringify({ state }),
    });
    expect(res.statusCode).toBe(200);
    return res.json();
  }

  async function setSharing(deliveryId: string, token: string, enabled: boolean) {
    const res = await inject({
      method: 'POST',
      url: `/rider/deliveries/${deliveryId}/location-sharing`,
      headers: tokenAuth(token),
      payload: JSON.stringify({ enabled }),
    });
    expect(res.statusCode).toBe(200);
    return res.json();
  }

  async function sendLocation(
    token: string,
    deliveryId: string,
    eventId: string,
    recordedAt: Date,
    overrides: Record<string, unknown> = {},
  ) {
    return inject({
      method: 'POST',
      url: '/rider/locations',
      headers: tokenAuth(token),
      payload: JSON.stringify({
        eventId,
        scope: 'DELIVERY',
        deliveryId,
        latitude: 6.5,
        longitude: 3.4,
        accuracyMeters: 10,
        recordedAt: recordedAt.toISOString(),
        ...overrides,
      }),
    });
  }

  async function cleanupTracked() {
    if (trackedDeliveryIds.length > 0) {
      const ids = [...trackedDeliveryIds];
      await pool.query('DELETE FROM proof_of_delivery WHERE delivery_id = ANY($1::uuid[])', [ids]);
      await pool.query('DELETE FROM proof_uploads WHERE delivery_id = ANY($1::uuid[])', [ids]);
      await pool.query('DELETE FROM rider_locations WHERE delivery_id = ANY($1::uuid[])', [ids]);
      await pool.query('DELETE FROM tracking_sessions WHERE delivery_id = ANY($1::uuid[])', [ids]);
      await pool.query('DELETE FROM parcel_handovers WHERE delivery_id = ANY($1::uuid[])', [ids]);
      await pool.query('DELETE FROM delivery_events WHERE delivery_id = ANY($1::uuid[])', [ids]);
      await pool.query('DELETE FROM delivery_assignments WHERE delivery_id = ANY($1::uuid[])', [ids]);
      const shipmentIds = await pool.query<{ shipmentId: string }>(
        'SELECT shipment_id AS "shipmentId" FROM deliveries WHERE id = ANY($1::uuid[])',
        [ids],
      );
      for (const row of shipmentIds.rows) {
        if (!trackedShipmentIds.includes(row.shipmentId)) {
          trackedShipmentIds.push(row.shipmentId);
        }
      }
      await pool.query('DELETE FROM deliveries WHERE id = ANY($1::uuid[])', [ids]);
    }
    if (trackedQuoteIds.length > 0) {
      await pool.query('DELETE FROM quotes WHERE id = ANY($1::uuid[])', [[...trackedQuoteIds]]);
    }
    if (trackedShipmentIds.length > 0) {
      await pool.query('DELETE FROM shipments WHERE id = ANY($1::uuid[])', [[...trackedShipmentIds]]);
    }
    trackedDeliveryIds.length = 0;
    trackedShipmentIds.length = 0;
    trackedQuoteIds.length = 0;
    await pool.query('UPDATE rider_profiles SET available = true WHERE user_id = ANY($1::uuid[])', [
      [riderOneId, riderTwoId],
    ]);
    await pool.query('UPDATE app_users SET is_active = true WHERE id = ANY($1::uuid[])', [[riderOneId, riderTwoId]]);
  }

  async function cleanupAll() {
    const partnerIds = [partnerId, otherPartnerId].filter(Boolean);
    const userIds = [dispatcherId, riderOneId, riderTwoId, customerId, adminId].filter(Boolean);
    if (partnerIds.length > 0) {
      await pool.query(
        `DELETE FROM proof_of_delivery WHERE delivery_id IN (
           SELECT d.id FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
           WHERE s.partner_id = ANY($1::uuid[])
         )`,
        [partnerIds],
      );
      await pool.query(
        `DELETE FROM proof_uploads WHERE delivery_id IN (
           SELECT d.id FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
           WHERE s.partner_id = ANY($1::uuid[])
         )`,
        [partnerIds],
      );
      await pool.query(
        `DELETE FROM rider_locations WHERE delivery_id IN (
           SELECT d.id FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
           WHERE s.partner_id = ANY($1::uuid[])
         )`,
        [partnerIds],
      );
      await pool.query(
        `DELETE FROM tracking_sessions WHERE delivery_id IN (
           SELECT d.id FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
           WHERE s.partner_id = ANY($1::uuid[])
         )`,
        [partnerIds],
      );
      await pool.query(
        `DELETE FROM parcel_handovers WHERE delivery_id IN (
           SELECT d.id FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
           WHERE s.partner_id = ANY($1::uuid[])
         )`,
        [partnerIds],
      );
      await pool.query(
        `DELETE FROM delivery_events WHERE delivery_id IN (
           SELECT d.id FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
           WHERE s.partner_id = ANY($1::uuid[])
         )`,
        [partnerIds],
      );
      await pool.query(
        `DELETE FROM delivery_assignments WHERE delivery_id IN (
           SELECT d.id FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
           WHERE s.partner_id = ANY($1::uuid[])
         )`,
        [partnerIds],
      );
      await pool.query(
        `DELETE FROM deliveries WHERE shipment_id IN (SELECT id FROM shipments WHERE partner_id = ANY($1::uuid[]))`,
        [partnerIds],
      );
      await pool.query('DELETE FROM quotes WHERE partner_id = ANY($1::uuid[])', [partnerIds]);
      await pool.query('DELETE FROM shipments WHERE partner_id = ANY($1::uuid[])', [partnerIds]);
      await pool.query(
        `DELETE FROM webhook_deliveries WHERE subscription_id IN (
           SELECT id FROM webhook_subscriptions WHERE partner_id = ANY($1::uuid[])
         )`,
        [partnerIds],
      );
      await pool.query('DELETE FROM webhook_subscriptions WHERE partner_id = ANY($1::uuid[])', [partnerIds]);
      await pool.query('DELETE FROM idempotency_keys WHERE partner_id = ANY($1::uuid[])', [partnerIds]);
      await pool.query('DELETE FROM api_usage_logs WHERE partner_id = ANY($1::uuid[])', [partnerIds]);
      await pool.query('DELETE FROM partner_api_keys WHERE partner_id = ANY($1::uuid[])', [partnerIds]);
      await pool.query('DELETE FROM partners WHERE id = ANY($1::uuid[])', [partnerIds]);
    }
    if (userIds.length > 0) {
      await pool.query('DELETE FROM rider_locations WHERE rider_id = ANY($1::uuid[])', [userIds]);
      await pool.query('DELETE FROM refresh_sessions WHERE user_id = ANY($1::uuid[])', [userIds]);
      await pool.query('DELETE FROM rider_profiles WHERE user_id = ANY($1::uuid[])', [userIds]);
      await pool.query('DELETE FROM app_users WHERE id = ANY($1::uuid[])', [userIds]);
    }
  }

  beforeAll(async () => {
    const originalFetch = (globalThis as any).fetch;
    vi.stubGlobal('fetch', async (input: any, init?: any) => {
      const url = String(input);
      if (url.includes('maps.googleapis.com/maps/api/geocode')) {
        const parsed = new URL(url);
        const address = parsed.searchParams.get('address') ?? '';
        const isIkeja = address.toLowerCase().includes('ikeja');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'OK',
            results: [{
              formatted_address: address,
              place_id: isIkeja ? 'it-place-dest' : 'it-place-pickup',
              geometry: { location: { lat: isIkeja ? 6.6018 : 6.4281, lng: isIkeja ? 3.3515 : 3.4219 } },
            }],
          }),
        };
      }
      if (url.includes('routes.googleapis.com/directions')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            routes: [{ distanceMeters: 25000, duration: '1800s', polyline: { encodedPolyline: 'it-polyline' } }],
          }),
        };
      }
      return originalFetch(input, init);
    });
    runId = randomUUID().slice(0, 8);
    const built = await buildServer();
    app = built.app;
    await app.register(apiV1Plugin, { prefix: '/api/v1', maps: fakeMaps });
    await app.ready();

    const primary = await insertPartner('primary');
    partnerId = primary.id;
    partnerKey = primary.key;
    const secondary = await insertPartner('secondary');
    otherPartnerId = secondary.id;
    otherPartnerKey = secondary.key;

    dispatcherId = await insertUser('DISPATCHER', 'IT Dispatcher');
    riderOneId = await insertUser('RIDER', 'IT Rider One');
    riderTwoId = await insertUser('RIDER', 'IT Rider Two');
    customerId = await insertUser('CUSTOMER', 'IT Customer');
    adminId = await insertUser('ADMIN', 'IT Admin');

    await pool.query(
      `INSERT INTO rider_profiles (user_id, public_name, vehicle_label, available)
       VALUES ($1, 'RiderOne', 'Bike', true), ($2, 'RiderTwo', 'Bike', true)`,
      [riderOneId, riderTwoId],
    );

    dispatcherToken = app.jwt.sign({ sub: dispatcherId, role: 'DISPATCHER' });
    riderOneToken = app.jwt.sign({ sub: riderOneId, role: 'RIDER' });
    riderTwoToken = app.jwt.sign({ sub: riderTwoId, role: 'RIDER' });
    customerToken = app.jwt.sign({ sub: customerId, role: 'CUSTOMER' });
    adminToken = app.jwt.sign({ sub: adminId, role: 'ADMIN' });
  });

  afterEach(async () => {
    await cleanupTracked();
  });

  afterAll(async () => {
    try {
      await sleep(100);
      await cleanupAll();
    } finally {
      vi.unstubAllGlobals();
      await app.close();
    }
  });

  it('completes quote -> accept -> dispatch -> pickup -> tracking -> proof -> DELIVERED with consistent integrity', async () => {
    const quote = await createQuote();
    const pricing = calculateQuote({ distanceMeters: 25_000, weightKg: 5, size: 'M' });
    expect(quote.breakdown.totalMinor).toBe(pricing.totalMinor);

    const quoteGet = await inject({
      method: 'GET',
      url: `/api/v1/quotes/${quote.id}`,
      headers: partnerAuth(),
    });
    expect(quoteGet.statusCode).toBe(200);

    const accepted = await acceptQuote(quote.id);
    expect(accepted.state).toBe('CREATED');
    expect(accepted.trackingCode).toMatch(/^CR-/);

    const persisted = await pool.query<{
      partnerId: string;
      state: string;
      acceptedShipmentId: string;
    }>(
      `SELECT s.partner_id AS "partnerId", d.state, q.accepted_shipment_id AS "acceptedShipmentId"
       FROM shipments s
       JOIN deliveries d ON d.shipment_id = s.id
       JOIN quotes q ON q.id = $3
       WHERE s.id = $1 AND d.id = $2`,
      [accepted.shipmentId, accepted.deliveryId, quote.id],
    );
    expect(persisted.rows[0]).toMatchObject({
      partnerId,
      state: 'CREATED',
      acceptedShipmentId: accepted.shipmentId,
    });

    await startRiderSearch(accepted.deliveryId);
    await setRiderAvailability(riderOneToken, true);
    await acceptJob(accepted.deliveryId, riderOneToken);

    const activeAssignments = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM delivery_assignments
       WHERE delivery_id = $1 AND ended_at IS NULL`,
      [accepted.deliveryId],
    );
    expect(activeAssignments.rows[0]!.count).toBe(1);

    await setRiderAvailability(riderTwoToken, true);
    const riderTwoAccept = await inject({
      method: 'POST',
      url: `/rider/jobs/${accepted.deliveryId}/accept`,
      headers: tokenAuth(riderTwoToken),
      payload: '{}',
    });
    expect(riderTwoAccept.statusCode).toBe(409);
    expect(riderTwoAccept.json().error).toBe('JOB_UNAVAILABLE');

    const riderTwoState = await inject({
      method: 'POST',
      url: `/rider/deliveries/${accepted.deliveryId}/state`,
      headers: tokenAuth(riderTwoToken),
      payload: JSON.stringify({ state: 'RIDER_EN_ROUTE_TO_PICKUP' }),
    });
    expect(riderTwoState.statusCode).toBe(404);

    const sharingBeforeEnRoute = await inject({
      method: 'POST',
      url: `/rider/deliveries/${accepted.deliveryId}/location-sharing`,
      headers: tokenAuth(riderOneToken),
      payload: JSON.stringify({ enabled: true }),
    });
    expect(sharingBeforeEnRoute.statusCode).toBe(409);
    expect(sharingBeforeEnRoute.json().error).toBe('DELIVERY_NOT_ACTIVE');

    await setDeliveryState(accepted.deliveryId, riderOneToken, 'RIDER_EN_ROUTE_TO_PICKUP');

    const deniedLocation = await sendLocation(
      riderOneToken,
      accepted.deliveryId,
      randomUUID(),
      new Date(Date.now() - 8_000),
    );
    expect(deniedLocation.statusCode).toBe(403);
    expect(deniedLocation.json().error).toBe('LOCATION_SHARING_NOT_AUTHORIZED');

    await sleep(1_100);
    await setSharing(accepted.deliveryId, riderOneToken, true);

    const firstLocationId = randomUUID();
    const secondLocationId = randomUUID();
    const base = Date.now();
    const firstLocation = await sendLocation(
      riderOneToken,
      accepted.deliveryId,
      firstLocationId,
      new Date(base - 5_000),
    );
    expect(firstLocation.statusCode).toBe(202);

    const secondLocation = await sendLocation(
      riderOneToken,
      accepted.deliveryId,
      secondLocationId,
      new Date(base - 3_500),
    );
    expect(secondLocation.statusCode).toBe(202);

    await sleep(1_100);
    const exactRetry = await sendLocation(
      riderOneToken,
      accepted.deliveryId,
      secondLocationId,
      new Date(base - 3_500),
    );
    expect(exactRetry.statusCode).toBe(422);
    expect(exactRetry.json().error).toBe('INVALID_LOCATION_EVENT');

    const dedupeRetry = await sendLocation(
      riderOneToken,
      accepted.deliveryId,
      firstLocationId,
      new Date(base - 2_000),
    );
    expect(dedupeRetry.statusCode).toBe(202);
    expect(dedupeRetry.json()).toMatchObject({ accepted: true, duplicate: true });

    const locationCount = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM rider_locations WHERE delivery_id = $1',
      [accepted.deliveryId],
    );
    expect(locationCount.rows[0]!.count).toBe(2);

    await setDeliveryState(accepted.deliveryId, riderOneToken, 'RIDER_ARRIVED_AT_PICKUP');
    await setDeliveryState(accepted.deliveryId, riderOneToken, 'PARCEL_PICKED_UP');
    await setDeliveryState(accepted.deliveryId, riderOneToken, 'IN_TRANSIT');

    const publicDuringTransit = await inject({
      method: 'GET',
      url: `/api/v1/public/tracking/${accepted.trackingCode}`,
    });
    expect(publicDuringTransit.statusCode).toBe(200);
    expect(publicDuringTransit.json().state).toBe('IN_TRANSIT');

    const internalTracking = await inject({
      method: 'GET',
      url: `/tracking/${accepted.trackingCode}`,
      headers: tokenAuth(dispatcherToken),
    });
    expect(internalTracking.statusCode).toBe(200);
    const trackingBody = internalTracking.json();
    expect(trackingBody.location).toBeTruthy();
    expect(trackingBody.location.latitude).toBeCloseTo(6.5, 5);
    expect(trackingBody.location.longitude).toBeCloseTo(3.4, 5);
    expect(trackingBody.rider).toMatchObject({ publicName: 'RiderOne' });
    expect(trackingBody.trackingActive).toBe(true);

    await setDeliveryState(accepted.deliveryId, riderOneToken, 'RIDER_ARRIVED_AT_DESTINATION');

    const prematureDelivery = await inject({
      method: 'POST',
      url: `/rider/deliveries/${accepted.deliveryId}/state`,
      headers: tokenAuth(riderOneToken),
      payload: JSON.stringify({ state: 'DELIVERED' }),
    });
    expect(prematureDelivery.statusCode).toBe(409);
    expect(prematureDelivery.json().error).toBe('PROOF_REQUIRED');

    const proofResponse = await inject({
      method: 'POST',
      url: `/api/v1/shipments/${accepted.shipmentId}/proof-of-delivery`,
      headers: partnerAuth(),
      payload: JSON.stringify({
        recipientName: 'IT Recipient',
        recipientPin: '1234',
        latitude: 6.6,
        longitude: 3.5,
        notes: 'Delivered during integration test',
        photoUrl: 'https://example.test/proof.jpg',
      }),
    });
    expect(proofResponse.statusCode).toBe(201);
    const proofBody = proofResponse.json();
    expect(proofBody).toMatchObject({ state: 'DELIVERED', confirmationMethod: 'PIN_AND_PHOTO' });

    const duplicateProof = await inject({
      method: 'POST',
      url: `/api/v1/shipments/${accepted.shipmentId}/proof-of-delivery`,
      headers: partnerAuth(),
      payload: JSON.stringify({ recipientName: 'IT Recipient' }),
    });
    expect(duplicateProof.statusCode).toBe(409);
    expect(duplicateProof.json().error).toBe('ALREADY_PROOF_SUBMITTED');

    const proofFetch = await inject({
      method: 'GET',
      url: `/api/v1/shipments/${accepted.shipmentId}/proof-of-delivery`,
      headers: partnerAuth(),
    });
    expect(proofFetch.statusCode).toBe(200);
    expect(proofFetch.json().proofId).toBe(proofBody.proofId);

    const finalState = await pool.query<{
      state: string;
      currentRiderId: string | null;
      activeAssignments: number;
      riderAvailable: boolean;
    }>(
      `SELECT d.state, d.current_rider_id AS "currentRiderId",
              (SELECT count(*)::int FROM delivery_assignments a
                WHERE a.delivery_id = d.id AND a.ended_at IS NULL) AS "activeAssignments",
              (SELECT available FROM rider_profiles WHERE user_id = $2) AS "riderAvailable"
       FROM deliveries d WHERE d.id = $1`,
      [accepted.deliveryId, riderOneId],
    );
    expect(finalState.rows[0]).toMatchObject({
      state: 'DELIVERED',
      currentRiderId: null,
      activeAssignments: 0,
      riderAvailable: true,
    });

    const finalEvent = await pool.query<{ eventType: string; fromState: string; toState: string }>(
      `SELECT event_type AS "eventType", from_state AS "fromState", to_state AS "toState"
       FROM delivery_events WHERE delivery_id = $1
       ORDER BY recorded_at DESC LIMIT 1`,
      [accepted.deliveryId],
    );
    expect(finalEvent.rows[0]).toMatchObject({
      eventType: 'PROOF_SUBMITTED',
      fromState: 'RIDER_ARRIVED_AT_DESTINATION',
      toState: 'DELIVERED',
    });

    const counts = await pool.query<{ shipments: number; deliveries: number }>(
      `SELECT
         (SELECT count(*)::int FROM shipments WHERE partner_id = $1) AS shipments,
         (SELECT count(*)::int FROM deliveries d JOIN shipments s ON s.id = d.shipment_id
           WHERE s.id = $2) AS deliveries`,
      [partnerId, accepted.shipmentId],
    );
    expect(counts.rows[0]).toEqual({ shipments: 1, deliveries: 1 });

    const publicFinal = await inject({
      method: 'GET',
      url: `/api/v1/public/tracking/${accepted.trackingCode}`,
    });
    expect(publicFinal.statusCode).toBe(200);
    expect(publicFinal.json().state).toBe('DELIVERED');
    const timeline = publicFinal.json().timeline as Array<{ toState: string | null }>;
    expect(timeline[timeline.length - 1]?.toState).toBe('DELIVERED');

    const deliveredList = await inject({
      method: 'GET',
      url: '/api/v1/shipments?status=DELIVERED',
      headers: partnerAuth(),
    });
    expect(deliveredList.statusCode).toBe(200);
    const shipmentsList = deliveredList.json().shipments as Array<{ trackingCode: string }>;
    expect(shipmentsList.some((row) => row.trackingCode === accepted.trackingCode)).toBe(true);

    const otherQuote = await inject({
      method: 'GET',
      url: `/api/v1/quotes/${quote.id}`,
      headers: otherPartnerAuth(),
    });
    expect(otherQuote.statusCode).toBe(404);

    const otherShipment = await inject({
      method: 'GET',
      url: `/api/v1/shipments/${accepted.shipmentId}`,
      headers: otherPartnerAuth(),
    });
    expect(otherShipment.statusCode).toBe(404);

    const unauthenticated = await inject({
      method: 'GET',
      url: `/api/v1/shipments/${accepted.shipmentId}`,
    });
    expect(unauthenticated.statusCode).toBe(401);
    expect(unauthenticated.json().error).toBe('UNAUTHENTICATED');

    const customerDispatch = await inject({
      method: 'POST',
      url: `/dispatch/deliveries/${accepted.deliveryId}/search`,
      headers: tokenAuth(customerToken),
      payload: '{}',
    });
    expect(customerDispatch.statusCode).toBe(403);
  });

  it('rejects expired quotes at acceptance and leaves no shipment', async () => {
    const quote = await createQuote();
    await pool.query(
      `UPDATE quotes SET expires_at = now() - interval '1 minute' WHERE id = $1`,
      [quote.id],
    );
    const res = await inject({
      method: 'POST',
      url: `/api/v1/quotes/${quote.id}/accept`,
      headers: partnerAuth(),
      payload: JSON.stringify({}),
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('QUOTE_EXPIRED');

    const persisted = await pool.query<{ acceptedAt: Date | null; acceptedShipmentId: string | null }>(
      `SELECT accepted_at AS "acceptedAt", accepted_shipment_id AS "acceptedShipmentId"
       FROM quotes WHERE id = $1`,
      [quote.id],
    );
    expect(persisted.rows[0]).toEqual({ acceptedAt: null, acceptedShipmentId: null });

    const shipmentCount = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM shipments WHERE partner_id = $1',
      [partnerId],
    );
    expect(shipmentCount.rows[0]!.count).toBe(0);
  });

  it('rejects duplicate acceptance and keeps one shipment/delivery per quote', async () => {
    const quote = await createQuote();
    const first = await acceptQuote(quote.id);
    const second = await inject({
      method: 'POST',
      url: `/api/v1/quotes/${quote.id}/accept`,
      headers: partnerAuth(),
      payload: JSON.stringify({}),
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toBe('ALREADY_ACCEPTED');

    const counts = await pool.query<{ shipments: number; deliveries: number }>(
      `SELECT
         (SELECT count(*)::int FROM shipments WHERE partner_id = $1) AS shipments,
         (SELECT count(*)::int FROM deliveries WHERE shipment_id = $2) AS deliveries`,
      [partnerId, first.shipmentId],
    );
    expect(counts.rows[0]).toEqual({ shipments: 1, deliveries: 1 });
  });

  it('rejects invalid transitions and forbids riders from operator-only exceptions', async () => {
    const delivery = await createAcceptedDelivery();
    await startRiderSearch(delivery.deliveryId);
    await setRiderAvailability(riderOneToken, true);
    await acceptJob(delivery.deliveryId, riderOneToken);

    const invalid = await inject({
      method: 'POST',
      url: `/rider/deliveries/${delivery.deliveryId}/state`,
      headers: tokenAuth(riderOneToken),
      payload: JSON.stringify({ state: 'PARCEL_PICKED_UP' }),
    });
    expect(invalid.statusCode).toBe(409);
    expect(invalid.json().error).toBe('INVALID_DELIVERY_STATE');

    await setDeliveryState(delivery.deliveryId, riderOneToken, 'RIDER_EN_ROUTE_TO_PICKUP');
    const forbiddenFailure = await inject({
      method: 'POST',
      url: `/rider/deliveries/${delivery.deliveryId}/state`,
      headers: tokenAuth(riderOneToken),
      payload: JSON.stringify({ state: 'FAILED' }),
    });
    expect(forbiddenFailure.statusCode).toBe(403);
    expect(forbiddenFailure.json().error).toBe('OPERATOR_ACTION_REQUIRED');

    const state = await pool.query<{ state: string }>(
      'SELECT state FROM deliveries WHERE id = $1',
      [delivery.deliveryId],
    );
    expect(state.rows[0]!.state).toBe('RIDER_EN_ROUTE_TO_PICKUP');
  });

  it('enforces rider availability and single active assignment', async () => {
    const delivery = await createAcceptedDelivery();
    await startRiderSearch(delivery.deliveryId);
    await setRiderAvailability(riderTwoToken, false);
    const unavailable = await inject({
      method: 'POST',
      url: `/rider/jobs/${delivery.deliveryId}/accept`,
      headers: tokenAuth(riderTwoToken),
      payload: '{}',
    });
    expect(unavailable.statusCode).toBe(409);
    expect(unavailable.json().error).toBe('RIDER_UNAVAILABLE');

    await setRiderAvailability(riderTwoToken, true);
    await setRiderAvailability(riderOneToken, true);
    await acceptJob(delivery.deliveryId, riderOneToken);

    const taken = await inject({
      method: 'POST',
      url: `/rider/jobs/${delivery.deliveryId}/accept`,
      headers: tokenAuth(riderTwoToken),
      payload: '{}',
    });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error).toBe('JOB_UNAVAILABLE');

    const active = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM delivery_assignments
       WHERE delivery_id = $1 AND ended_at IS NULL`,
      [delivery.deliveryId],
    );
    expect(active.rows[0]!.count).toBe(1);
  });

  it('rejects invalid GPS updates', async () => {
    const delivery = await createAcceptedDelivery();
    await startRiderSearch(delivery.deliveryId);
    await setRiderAvailability(riderOneToken, true);
    await acceptJob(delivery.deliveryId, riderOneToken);
    await setDeliveryState(delivery.deliveryId, riderOneToken, 'RIDER_EN_ROUTE_TO_PICKUP');
    await setSharing(delivery.deliveryId, riderOneToken, true);

    const inaccurate = await sendLocation(
      riderOneToken,
      delivery.deliveryId,
      randomUUID(),
      new Date(),
      { accuracyMeters: 500 },
    );
    expect(inaccurate.statusCode).toBe(422);
    expect(inaccurate.json().error).toBe('INVALID_LOCATION_EVENT');

    const tooFast = await sendLocation(
      riderOneToken,
      delivery.deliveryId,
      randomUUID(),
      new Date(),
      { speedMetersPerSecond: 90 },
    );
    expect(tooFast.statusCode).toBe(422);
    expect(tooFast.json().error).toBe('INVALID_LOCATION_EVENT');

    const count = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM rider_locations WHERE delivery_id = $1',
      [delivery.deliveryId],
    );
    expect(count.rows[0]!.count).toBe(0);
  });

  it('rejects partner DELIVERED event without proof, then partner proof-of-delivery completes it', async () => {
    const delivery = await createAcceptedDelivery();
    await startRiderSearch(delivery.deliveryId);
    await setRiderAvailability(riderOneToken, true);
    await acceptJob(delivery.deliveryId, riderOneToken);
    for (const state of [
      'RIDER_EN_ROUTE_TO_PICKUP',
      'RIDER_ARRIVED_AT_PICKUP',
      'PARCEL_PICKED_UP',
      'IN_TRANSIT',
      'RIDER_ARRIVED_AT_DESTINATION',
    ]) {
      await setDeliveryState(delivery.deliveryId, riderOneToken, state);
    }

    const rejected = await inject({
      method: 'POST',
      url: `/api/v1/shipments/${delivery.shipmentId}/events`,
      headers: partnerAuth(),
      payload: JSON.stringify({ state: 'DELIVERED' }),
    });
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json().error).toBe('PROOF_REQUIRED');

    const stateAfterReject = await pool.query<{ state: string }>(
      'SELECT state FROM deliveries WHERE id = $1',
      [delivery.deliveryId],
    );
    expect(stateAfterReject.rows[0]!.state).toBe('RIDER_ARRIVED_AT_DESTINATION');

    const eventsAfterReject = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM delivery_events
       WHERE delivery_id = $1 AND event_type = 'PARTNER_STATE_UPDATE' AND to_state = 'DELIVERED'`,
      [delivery.deliveryId],
    );
    expect(eventsAfterReject.rows[0]!.count).toBe(0);

    const proof = await inject({
      method: 'POST',
      url: `/api/v1/shipments/${delivery.shipmentId}/proof-of-delivery`,
      headers: partnerAuth(),
      payload: JSON.stringify({
        recipientName: 'IT Recipient',
        notes: 'Partner-confirmed delivery',
      }),
    });
    expect(proof.statusCode).toBe(201);
    expect(proof.json()).toMatchObject({ state: 'DELIVERED', confirmationMethod: 'MANUAL' });

    const proofCount = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM proof_of_delivery WHERE delivery_id = $1',
      [delivery.deliveryId],
    );
    expect(proofCount.rows[0]!.count).toBe(1);

    const finalState = await pool.query<{ state: string }>(
      'SELECT state FROM deliveries WHERE id = $1',
      [delivery.deliveryId],
    );
    expect(finalState.rows[0]!.state).toBe('DELIVERED');
  });

  it('dispatcher assigns a delivery to an available rider and rejects unavailable riders', async () => {
    const delivery = await createAcceptedDelivery();
    await startRiderSearch(delivery.deliveryId);

    await setRiderAvailability(riderOneToken, false);
    const unavailableRes = await inject({
      method: 'POST',
      url: `/dispatch/deliveries/${delivery.deliveryId}/assign`,
      headers: tokenAuth(dispatcherToken),
      payload: JSON.stringify({ riderId: riderOneId }),
    });
    expect(unavailableRes.statusCode).toBe(409);
    expect(unavailableRes.json().error).toBe('RIDER_UNAVAILABLE');

    await setRiderAvailability(riderTwoToken, true);
    const assignRes = await inject({
      method: 'POST',
      url: `/dispatch/deliveries/${delivery.deliveryId}/assign`,
      headers: tokenAuth(dispatcherToken),
      payload: JSON.stringify({ riderId: riderTwoId }),
    });
    expect(assignRes.statusCode).toBe(200);
    expect(assignRes.json()).toMatchObject({
      deliveryId: delivery.deliveryId,
      riderId: riderTwoId,
      state: 'RIDER_ASSIGNED',
    });

    const dbRow = await pool.query<{ state: string; currentRiderId: string; available: boolean }>(
      `SELECT d.state, d.current_rider_id AS "currentRiderId", rp.available
       FROM deliveries d JOIN rider_profiles rp ON rp.user_id = $2
       WHERE d.id = $1`,
      [delivery.deliveryId, riderTwoId],
    );
    expect(dbRow.rows[0]).toEqual({
      state: 'RIDER_ASSIGNED',
      currentRiderId: riderTwoId,
      available: false,
    });

    const second = await createAcceptedDelivery();
    await startRiderSearch(second.deliveryId);
    const busyRes = await inject({
      method: 'POST',
      url: `/dispatch/deliveries/${second.deliveryId}/assign`,
      headers: tokenAuth(dispatcherToken),
      payload: JSON.stringify({ riderId: riderTwoId }),
    });
    expect(busyRes.statusCode).toBe(409);
    expect(busyRes.json().error).toBe('RIDER_UNAVAILABLE');

    const third = await createAcceptedDelivery();
    const invalidStateRes = await inject({
      method: 'POST',
      url: `/dispatch/deliveries/${third.deliveryId}/assign`,
      headers: tokenAuth(dispatcherToken),
      payload: JSON.stringify({ riderId: riderOneId }),
    });
    expect(invalidStateRes.statusCode).toBe(409);
    expect(invalidStateRes.json().error).toBe('INVALID_DELIVERY_STATE');
  });

  it('admin deactivates riders and blocks deactivation while delivery is active', async () => {
    const delivery = await createAcceptedDelivery();
    await startRiderSearch(delivery.deliveryId);
    await setRiderAvailability(riderOneToken, true);
    await acceptJob(delivery.deliveryId, riderOneToken);

    const blocked = await inject({
      method: 'PATCH',
      url: `/admin/riders/${riderOneId}`,
      headers: tokenAuth(adminToken),
      payload: JSON.stringify({ isActive: false }),
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toBe('RIDER_HAS_ACTIVE_DELIVERY');

    const okDeactivate = await inject({
      method: 'PATCH',
      url: `/admin/riders/${riderTwoId}`,
      headers: tokenAuth(adminToken),
      payload: JSON.stringify({ isActive: false }),
    });
    expect(okDeactivate.statusCode).toBe(200);
    expect(okDeactivate.json().rider).toMatchObject({
      id: riderTwoId,
      isActive: false,
      available: false,
    });

    const deactivated = await inject({
      method: 'GET',
      url: '/auth/me',
      headers: tokenAuth(riderTwoToken),
    });
    expect(deactivated.statusCode).toBe(401);
    expect(deactivated.json().error).toBe('UNAUTHENTICATED');
  });

  it('partner API can fail an in-transit delivery', async () => {
    const delivery = await createAcceptedDelivery();
    await startRiderSearch(delivery.deliveryId);
    await setRiderAvailability(riderOneToken, true);
    await acceptJob(delivery.deliveryId, riderOneToken);
    for (const state of [
      'RIDER_EN_ROUTE_TO_PICKUP',
      'RIDER_ARRIVED_AT_PICKUP',
      'PARCEL_PICKED_UP',
      'IN_TRANSIT',
    ]) {
      await setDeliveryState(delivery.deliveryId, riderOneToken, state);
    }

    const failed = await inject({
      method: 'POST',
      url: `/api/v1/shipments/${delivery.shipmentId}/events`,
      headers: partnerAuth(),
      payload: JSON.stringify({ state: 'FAILED', details: { reason: 'recipient unavailable' } }),
    });
    expect(failed.statusCode).toBe(200);
    expect(failed.json()).toMatchObject({
      state: 'FAILED',
      previousState: 'IN_TRANSIT',
    });

    const stateRow = await pool.query<{ state: string }>(
      'SELECT state FROM deliveries WHERE id = $1',
      [delivery.deliveryId],
    );
    expect(stateRow.rows[0]!.state).toBe('FAILED');

    const eventRow = await pool.query<{ eventType: string; toState: string }>(
      `SELECT event_type AS "eventType", to_state AS "toState"
       FROM delivery_events WHERE delivery_id = $1
       ORDER BY recorded_at DESC LIMIT 1`,
      [delivery.deliveryId],
    );
    expect(eventRow.rows[0]).toEqual({
      eventType: 'PARTNER_STATE_UPDATE',
      toState: 'FAILED',
    });
  });
  it('registers sandbox partner with hashed key and requires admin approval for production keys', async () => {
    let partnerId: string | null = null;
    try {
      const email = `it-partner-${randomUUID()}@it.courier.test`;
      const signup = await inject({
        method: 'POST',
        url: '/api/v1/partners/signup',
        headers: jsonHeaders(),
        payload: JSON.stringify({ name: 'IT Sandbox Partner', email }),
      });
      expect(signup.statusCode).toBe(201);
      const body = signup.json();
      partnerId = body.partner.id;
      expect(body.partner.status).toBe('SANDBOX');
      expect(body.apiKey).toMatch(/^cr_test_/);
      expect(body.environment).toBe('test');

      const duplicate = await inject({
        method: 'POST',
        url: '/api/v1/partners/signup',
        headers: jsonHeaders(),
        payload: JSON.stringify({ name: 'Duplicate Partner', email: email.toUpperCase() }),
      });
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error).toBe('PARTNER_EMAIL_IN_USE');

      const keyRow = await pool.query<{ keyHash: string; keyPrefix: string; environment: string }>(
        `SELECT key_hash AS "keyHash", key_prefix AS "keyPrefix", environment
         FROM partner_api_keys WHERE partner_id = $1`,
        [partnerId],
      );
      expect(keyRow.rows[0]).toMatchObject({
        keyPrefix: body.apiKey.slice(0, 16),
        environment: 'test',
      });
      expect(keyRow.rows[0]!.keyHash).not.toBe(body.apiKey);
      expect(keyRow.rows[0]!.keyHash).toHaveLength(64);

      const health = await inject({
        method: 'GET',
        url: '/api/v1/health',
        headers: { Authorization: `Bearer ${body.apiKey}` },
      });
      expect(health.statusCode).toBe(200);

      const liveBlocked = await inject({
        method: 'POST',
        url: '/api/v1/keys',
        headers: {
          Authorization: `Bearer ${body.apiKey}`,
          'Content-Type': 'application/json',
        },
        payload: JSON.stringify({ environment: 'live' }),
      });
      expect(liveBlocked.statusCode).toBe(403);
      expect(liveBlocked.json().error).toBe('PRODUCTION_APPROVAL_REQUIRED');

      const approve = await inject({
        method: 'POST',
        url: `/admin/partners/${partnerId}/approve`,
        headers: tokenAuth(adminToken),
        payload: '{}',
      });
      expect(approve.statusCode).toBe(200);
      expect(approve.json().partner.status).toBe('PRODUCTION');

      const liveAllowed = await inject({
        method: 'POST',
        url: '/api/v1/keys',
        headers: {
          Authorization: `Bearer ${body.apiKey}`,
          'Content-Type': 'application/json',
        },
        payload: JSON.stringify({ environment: 'live' }),
      });
      expect(liveAllowed.statusCode).toBe(201);
      expect(liveAllowed.json().environment).toBe('live');
      expect(liveAllowed.json().key).toMatch(/^cr_live_/);

      const liveHealth = await inject({
        method: 'GET',
        url: '/api/v1/health',
        headers: { Authorization: `Bearer ${liveAllowed.json().key}` },
      });
      expect(liveHealth.statusCode).toBe(200);
    } finally {
      if (partnerId) {
        await pool.query('DELETE FROM partners WHERE id = $1', [partnerId]);
      }
    }
  });

  it('customer can list, view, receipt and cancel a delivery before assignment', async () => {
    const createRes = await inject({
      method: 'POST',
      url: '/deliveries',
      headers: tokenAuth(customerToken),
      payload: JSON.stringify({
        pickupAddress: 'Victoria Island, Lagos',
        destinationAddress: 'Ikeja, Lagos',
        weightKg: 5,
        size: 'M',
        description: 'Customer history test',
      }),
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    trackedDeliveryIds.push(created.deliveryId);

    const listRes = await inject({
      method: 'GET',
      url: '/deliveries',
      headers: tokenAuth(customerToken),
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json();
    expect(listBody.deliveries.some((d: any) => d.deliveryId === created.deliveryId)).toBe(true);

    const detailRes = await inject({
      method: 'GET',
      url: `/deliveries/${created.deliveryId}`,
      headers: tokenAuth(customerToken),
    });
    expect(detailRes.statusCode).toBe(200);
    const detailBody = detailRes.json();
    expect(detailBody.delivery.trackingCode).toBe(created.trackingCode);
    expect(detailBody.events.some((e: any) => e.eventType === 'DELIVERY_CREATED')).toBe(true);

    const receiptRes = await inject({
      method: 'GET',
      url: `/deliveries/${created.deliveryId}/receipt`,
      headers: tokenAuth(customerToken),
    });
    expect(receiptRes.statusCode).toBe(200);
    expect(receiptRes.json().receipt.totalMinor).toBe(created.quote.totalMinor);

    const cancelRes = await inject({
      method: 'POST',
      url: `/deliveries/${created.deliveryId}/cancel`,
      headers: tokenAuth(customerToken),
      payload: '{}',
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().state).toBe('CANCELLED');

    const afterCancel = await inject({
      method: 'GET',
      url: `/deliveries/${created.deliveryId}`,
      headers: tokenAuth(customerToken),
    });
    expect(afterCancel.statusCode).toBe(200);
    expect(afterCancel.json().delivery.state).toBe('CANCELLED');
    expect(afterCancel.json().events.some((e: any) => e.eventType === 'CUSTOMER_CANCELLED')).toBe(true);
  });

  it('customer cannot cancel a delivery after rider assignment', async () => {
    const createRes = await inject({
      method: 'POST',
      url: '/deliveries',
      headers: tokenAuth(customerToken),
      payload: JSON.stringify({
        pickupAddress: 'Victoria Island, Lagos',
        destinationAddress: 'Ikeja, Lagos',
        weightKg: 5,
        size: 'M',
        description: 'Customer cancel after assign test',
      }),
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    trackedDeliveryIds.push(created.deliveryId);

    await startRiderSearch(created.deliveryId);
    await setRiderAvailability(riderOneToken, true);
    await acceptJob(created.deliveryId, riderOneToken);

    const cancelRes = await inject({
      method: 'POST',
      url: `/deliveries/${created.deliveryId}/cancel`,
      headers: tokenAuth(customerToken),
      payload: '{}',
    });
    expect(cancelRes.statusCode).toBe(409);
    expect(cancelRes.json().error).toBe('CANNOT_CANCEL');
  });
  it('customer quote endpoint returns price and delivery persists quote snapshot', async () => {
    const quoteRes = await inject({
      method: 'POST',
      url: '/deliveries/quote',
      headers: tokenAuth(customerToken),
      payload: JSON.stringify({
        pickupAddress: 'Victoria Island, Lagos',
        destinationAddress: 'Ikeja, Lagos',
        weightKg: 5,
        size: 'M',
      }),
    });
    expect(quoteRes.statusCode).toBe(200);
    const quoteBody = quoteRes.json();
    expect(quoteBody.quote.totalMinor).toBeGreaterThan(0);

    const createRes = await inject({
      method: 'POST',
      url: '/deliveries',
      headers: tokenAuth(customerToken),
      payload: JSON.stringify({
        pickupAddress: 'Victoria Island, Lagos',
        destinationAddress: 'Ikeja, Lagos',
        weightKg: 5,
        size: 'M',
        description: 'M6 customer quote test',
      }),
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    trackedDeliveryIds.push(created.deliveryId);

    const row = await pool.query<{
      parcelWeightKg: string;
      parcelSize: string;
      quotedTotalMinor: string;
      quotedCurrency: string;
    }>(
      `SELECT s.parcel_weight_kg AS "parcelWeightKg", s.parcel_size AS "parcelSize",
              s.quoted_total_minor AS "quotedTotalMinor", s.quoted_currency AS "quotedCurrency"
       FROM shipments s JOIN deliveries d ON d.shipment_id = s.id
       WHERE d.id = $1`,
      [created.deliveryId],
    );
    expect(Number(row.rows[0]!.parcelWeightKg)).toBe(5);
    expect(row.rows[0]!.parcelSize).toBe('M');
    expect(Number(row.rows[0]!.quotedTotalMinor)).toBe(quoteBody.quote.totalMinor);
    expect(row.rows[0]!.quotedCurrency).toBe('NGN');
    expect(created.quote.totalMinor).toBe(quoteBody.quote.totalMinor);
  });

  it('requires recipient confirmation fields before rider proof completion', async () => {
    const delivery = await createAcceptedDelivery();
    await startRiderSearch(delivery.deliveryId);
    await setRiderAvailability(riderOneToken, true);
    await acceptJob(delivery.deliveryId, riderOneToken);
    for (const state of [
      'RIDER_EN_ROUTE_TO_PICKUP',
      'RIDER_ARRIVED_AT_PICKUP',
      'PARCEL_PICKED_UP',
      'IN_TRANSIT',
      'RIDER_ARRIVED_AT_DESTINATION',
    ]) {
      await setDeliveryState(delivery.deliveryId, riderOneToken, state);
    }

    const missing = await inject({
      method: 'POST',
      url: '/rider/deliveries/' + delivery.deliveryId + '/proof/complete',
      headers: tokenAuth(riderOneToken),
      payload: JSON.stringify({ uploadId: randomUUID() }),
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error).toBe('INVALID_REQUEST');
  });
});
