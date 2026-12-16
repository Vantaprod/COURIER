import { describe, it, expect, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { registerErrorHandler } from '../src/error-handler.js';
import { registerAdminRiderRoutes } from '../src/admin-riders.js';
import {
  installPoolMock,
  type AdminRiderStore,
  type AdminRiderRecord,
} from './mock-pool.js';

type TestRole = 'CUSTOMER' | 'RIDER' | 'DISPATCHER' | 'ADMIN';

const RIDER_ONE_ID = '11111111-1111-4111-8111-111111111111';
const RIDER_TWO_ID = '22222222-2222-4222-8222-222222222222';

async function buildAdminApp(role: TestRole = 'ADMIN'): Promise<FastifyInstance> {
  const Fastify = (await import('fastify')).default;
  const app = Fastify({ logger: false });
  registerErrorHandler(app);
  app.decorateRequest('principal', null);
  const requireRoles = (...roles: TestRole[]) =>
    async (request: { principal?: unknown }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
      request.principal = { id: 'admin-1', email: 'admin@example.com', fullName: 'Admin', role };
      if (!roles.includes(role)) {
        reply.code(403).send({ error: 'FORBIDDEN', message: 'This action is not permitted.' });
      }
    };
  registerAdminRiderRoutes(app, { requireRoles: requireRoles as never });
  await app.ready();
  return app;
}

function seedRiders(): AdminRiderStore {
  const store: AdminRiderStore = new Map();
  const one: AdminRiderRecord = {
    id: RIDER_ONE_ID,
    email: 'rider1@example.com',
    fullName: 'Rider One',
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    publicName: 'R1',
    vehicleLabel: 'Bike',
    available: false,
    activeDelivery: false,
  };
  const two: AdminRiderRecord = {
    ...one,
    id: RIDER_TWO_ID,
    email: 'rider2@example.com',
    fullName: 'Rider Two',
    isActive: false,
    publicName: 'R2',
    createdAt: new Date('2026-01-02T00:00:00Z'),
  };
  store.set(one.id, one);
  store.set(two.id, two);
  return store;
}

describe('admin rider management', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    if (app) await app.close();
    vi.restoreAllMocks();
  });

  it('GET /admin/riders lists riders with profile fields, newest first', async () => {
    const store = seedRiders();
    installPoolMock({}, { adminRiderStore: store });
    app = await buildAdminApp('ADMIN');

    const res = await app.inject({ method: 'GET', url: '/admin/riders' });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.riders).toHaveLength(2);
    expect(body.riders[0]).toMatchObject({
      id: RIDER_TWO_ID,
      email: 'rider2@example.com',
      fullName: 'Rider Two',
      isActive: false,
      publicName: 'R2',
    });
    expect(body.riders[1]).toMatchObject({
      id: RIDER_ONE_ID,
      email: 'rider1@example.com',
      publicName: 'R1',
      vehicleLabel: 'Bike',
      available: false,
    });
  });

  it('GET /admin/riders filters by active=true / active=false', async () => {
    const store = seedRiders();
    installPoolMock({}, { adminRiderStore: store });
    app = await buildAdminApp('ADMIN');

    const activeRes = await app.inject({ method: 'GET', url: '/admin/riders?active=true' });
    expect(activeRes.statusCode).toBe(200);
    expect(activeRes.json().riders.map((r: { id: string }) => r.id)).toEqual([RIDER_ONE_ID]);

    const inactiveRes = await app.inject({ method: 'GET', url: '/admin/riders?active=false' });
    expect(inactiveRes.statusCode).toBe(200);
    expect(inactiveRes.json().riders.map((r: { id: string }) => r.id)).toEqual([RIDER_TWO_ID]);
  });

  it('GET /admin/riders returns 403 for non-admin roles', async () => {
    installPoolMock({}, { adminRiderStore: seedRiders() });
    app = await buildAdminApp('RIDER');

    const res = await app.inject({ method: 'GET', url: '/admin/riders' });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: 'FORBIDDEN' });
  });

  it('PATCH /admin/riders/:id updates names and vehicle label', async () => {
    const store = seedRiders();
    const spy = installPoolMock({}, { adminRiderStore: store });
    app = await buildAdminApp('ADMIN');

    const res = await app.inject({
      method: 'PATCH',
      url: `/admin/riders/${RIDER_ONE_ID}`,
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify({ fullName: 'New Name', publicName: 'NN', vehicleLabel: 'Car' }),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().rider).toMatchObject({
      id: RIDER_ONE_ID,
      fullName: 'New Name',
      publicName: 'NN',
      vehicleLabel: 'Car',
      isActive: true,
    });
    const rec = store.get(RIDER_ONE_ID)!;
    expect(rec.fullName).toBe('New Name');
    expect(rec.publicName).toBe('NN');
    expect(rec.vehicleLabel).toBe('Car');
    expect(spy.mock.calls.some((c) => String(c[0]).includes('UPDATE refresh_sessions'))).toBe(false);
  });

  it('PATCH /admin/riders/:id isActive=false deactivates and revokes refresh sessions', async () => {
    const store = seedRiders();
    store.get(RIDER_ONE_ID)!.available = true;
    const spy = installPoolMock({}, { adminRiderStore: store });
    app = await buildAdminApp('ADMIN');

    const res = await app.inject({
      method: 'PATCH',
      url: `/admin/riders/${RIDER_ONE_ID}`,
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify({ isActive: false }),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().rider).toMatchObject({ id: RIDER_ONE_ID, isActive: false, available: false });
    expect(store.get(RIDER_ONE_ID)!.isActive).toBe(false);
    expect(store.get(RIDER_ONE_ID)!.available).toBe(false);
    expect(spy.mock.calls.some((c) => String(c[0]).includes('UPDATE refresh_sessions'))).toBe(true);
  });

  it('PATCH /admin/riders/:id isActive=false returns 409 when rider has active delivery', async () => {
    const store = seedRiders();
    store.get(RIDER_ONE_ID)!.activeDelivery = true;
    installPoolMock({}, { adminRiderStore: store });
    app = await buildAdminApp('ADMIN');

    const res = await app.inject({
      method: 'PATCH',
      url: `/admin/riders/${RIDER_ONE_ID}`,
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify({ isActive: false }),
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'RIDER_HAS_ACTIVE_DELIVERY' });
    expect(store.get(RIDER_ONE_ID)!.isActive).toBe(true);
  });

  it('DELETE /admin/riders/:id soft-deletes, frees availability, revokes sessions, returns 204', async () => {
    const store = seedRiders();
    store.get(RIDER_ONE_ID)!.available = true;
    const spy = installPoolMock({}, { adminRiderStore: store });
    app = await buildAdminApp('ADMIN');

    const res = await app.inject({ method: 'DELETE', url: `/admin/riders/${RIDER_ONE_ID}` });

    expect(res.statusCode).toBe(204);
    expect(store.get(RIDER_ONE_ID)!.isActive).toBe(false);
    expect(store.get(RIDER_ONE_ID)!.available).toBe(false);
    expect(spy.mock.calls.some((c) => String(c[0]).includes('UPDATE refresh_sessions'))).toBe(true);
  });

  it('DELETE and PATCH return 404 for unknown rider id', async () => {
    installPoolMock({}, { adminRiderStore: seedRiders() });
    app = await buildAdminApp('ADMIN');
    const unknown = '99999999-9999-4999-8999-999999999999';

    const del = await app.inject({ method: 'DELETE', url: `/admin/riders/${unknown}` });
    expect(del.statusCode).toBe(404);
    expect(del.json()).toMatchObject({ error: 'NOT_FOUND' });

    const patch = await app.inject({
      method: 'PATCH',
      url: `/admin/riders/${unknown}`,
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify({ fullName: 'Ghost' }),
    });
    expect(patch.statusCode).toBe(404);
  });
});
