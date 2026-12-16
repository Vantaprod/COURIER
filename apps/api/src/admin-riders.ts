import type { FastifyInstance, FastifyReply, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { pool } from './db.js';
import type { Role } from './types.js';

export interface AdminRiderOptions {
  requireRoles: (...roles: Role[]) => preHandlerHookHandler;
}

const listQuerySchema = z.object({
  active: z.enum(['true', 'false']).optional(),
});

const patchBodySchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  publicName: z.string().trim().min(2).max(120).optional(),
  vehicleLabel: z.string().trim().max(120).nullable().optional(),
  isActive: z.boolean().optional(),
});

function parseBody<T extends z.ZodType>(schema: T, body: unknown, reply: FastifyReply): z.infer<T> | null {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    reply.code(400).send({
      error: 'INVALID_REQUEST',
      message: 'Request data is invalid.',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return null;
  }
  return parsed.data;
}

const RIDER_COLUMNS = `
  u.id, u.email, u.full_name AS "fullName", u.is_active AS "isActive",
  u.created_at AS "createdAt",
  rp.public_name AS "publicName", rp.vehicle_label AS "vehicleLabel",
  rp.available
`;

export function registerAdminRiderRoutes(app: FastifyInstance, opts: AdminRiderOptions) {
  const { requireRoles } = opts;

  app.get('/admin/riders', { preHandler: requireRoles('ADMIN') }, async (request, reply) => {
    const parsed = listQuerySchema.safeParse(request.query ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_QUERY', message: 'Query parameters are invalid.' });
    }
    const active = parsed.data.active === undefined ? null : parsed.data.active === 'true';
    const result = await pool.query(
      `SELECT ${RIDER_COLUMNS}
       FROM app_users u
       JOIN rider_profiles rp ON rp.user_id = u.id
       WHERE u.role = 'RIDER' AND ($1::boolean IS NULL OR u.is_active = $1::boolean)
       ORDER BY u.created_at DESC`,
      [active],
    );
    return { riders: result.rows };
  });

  app.patch<{ Params: { id: string } }>(
    '/admin/riders/:id',
    { preHandler: requireRoles('ADMIN') },
    async (request, reply) => {
      const body = parseBody(patchBodySchema, request.body ?? {}, reply);
      if (!body) return;
      if (Object.keys(body).length === 0) {
        return reply.code(400).send({ error: 'INVALID_REQUEST', message: 'At least one field is required.' });
      }
      const { id } = request.params;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const found = await client.query(
          `SELECT u.id, rp.available
           FROM app_users u
           JOIN rider_profiles rp ON rp.user_id = u.id
           WHERE u.id = $1 AND u.role = 'RIDER'
           FOR UPDATE OF u, rp`,
          [id],
        );
        if (found.rowCount === 0) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Rider not found.' });
        }

        if (body.isActive === false) {
          const active = await client.query(
            `SELECT 1 FROM delivery_assignments
             WHERE rider_id = $1 AND ended_at IS NULL`,
            [id],
          );
          if ((active.rowCount ?? 0) > 0) {
            await client.query('ROLLBACK');
            return reply.code(409).send({
              error: 'RIDER_HAS_ACTIVE_DELIVERY',
              message: 'Cannot deactivate a rider with an active delivery.',
            });
          }
        }

        await client.query(
          `UPDATE app_users
           SET full_name = COALESCE($2, full_name),
               is_active = CASE WHEN $3 THEN $4 ELSE is_active END
           WHERE id = $1 AND role = 'RIDER'`,
          [id, body.fullName ?? null, body.isActive !== undefined, body.isActive ?? false],
        );

        await client.query(
          `UPDATE rider_profiles
           SET public_name = COALESCE($2, public_name),
               vehicle_label = CASE WHEN $3 THEN $4 ELSE vehicle_label END,
               available = CASE WHEN $5 THEN false ELSE available END
           WHERE user_id = $1`,
          [id, body.publicName ?? null, body.vehicleLabel !== undefined, body.vehicleLabel ?? null, body.isActive === false],
        );

        if (body.isActive === false) {
          await client.query(
            `UPDATE refresh_sessions SET revoked_at = now()
             WHERE user_id = $1 AND revoked_at IS NULL`,
            [id],
          );
        }

        const updated = await client.query(
          `SELECT ${RIDER_COLUMNS}
           FROM app_users u
           JOIN rider_profiles rp ON rp.user_id = u.id
           WHERE u.id = $1 AND u.role = 'RIDER'`,
          [id],
        );
        await client.query('COMMIT');
        return { rider: updated.rows[0] ?? null };
      } catch (error) {
        await client.query('ROLLBACK');
        request.log.error(error);
        return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'Rider could not be updated.' });
      } finally {
        client.release();
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/admin/riders/:id',
    { preHandler: requireRoles('ADMIN') },
    async (request, reply) => {
      const { id } = request.params;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const found = await client.query(
          `SELECT u.id
           FROM app_users u
           JOIN rider_profiles rp ON rp.user_id = u.id
           WHERE u.id = $1 AND u.role = 'RIDER'
           FOR UPDATE OF u, rp`,
          [id],
        );
        if (found.rowCount === 0) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Rider not found.' });
        }

        const active = await client.query(
          `SELECT 1 FROM delivery_assignments
           WHERE rider_id = $1 AND ended_at IS NULL`,
          [id],
        );
        if ((active.rowCount ?? 0) > 0) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'RIDER_HAS_ACTIVE_DELIVERY',
            message: 'Cannot delete a rider with an active delivery.',
          });
        }

        await client.query(
          `UPDATE app_users SET is_active = false WHERE id = $1 AND role = 'RIDER'`,
          [id],
        );
        await client.query(
          `UPDATE rider_profiles SET available = false WHERE user_id = $1`,
          [id],
        );
        await client.query(
          `UPDATE refresh_sessions SET revoked_at = now()
           WHERE user_id = $1 AND revoked_at IS NULL`,
          [id],
        );
        await client.query('COMMIT');
        return reply.code(204).send();
      } catch (error) {
        await client.query('ROLLBACK');
        request.log.error(error);
        return reply.code(500).send({ error: 'INTERNAL_ERROR', message: 'Rider could not be deleted.' });
      } finally {
        client.release();
      }
    },
  );
}
