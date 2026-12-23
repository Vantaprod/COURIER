import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { pool } from './db.js';
import type { Role } from './types.js';

export interface AdminPartnerOptions {
  requireRoles: (...roles: Role[]) => preHandlerHookHandler;
}

export function registerAdminPartnerRoutes(app: FastifyInstance, opts: AdminPartnerOptions) {
  const { requireRoles } = opts;

  app.get(
    '/admin/partners',
    { preHandler: requireRoles('ADMIN') },
    async () => {
      const result = await pool.query(
        `SELECT id, name, email, status, created_at AS "createdAt"
         FROM partners
         ORDER BY created_at DESC`,
      );
      return { partners: result.rows };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/admin/partners/:id/approve',
    { preHandler: requireRoles('ADMIN') },
    async (request, reply) => {
      const { id } = request.params;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const found = await client.query<{ status: string }>(
          `SELECT status FROM partners WHERE id = $1 FOR UPDATE`,
          [id],
        );
        if (found.rowCount === 0) {
          await client.query('ROLLBACK');
          return reply.code(404).send({ error: 'NOT_FOUND', message: 'Partner not found.' });
        }

        const status = found.rows[0]!.status;
        if (status === 'SUSPENDED') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'PARTNER_SUSPENDED',
            message: 'Suspended partners cannot be approved.',
          });
        }

        if (status === 'PRODUCTION') {
          const existing = await client.query(
            `SELECT id, name, email, status, created_at AS "createdAt"
             FROM partners WHERE id = $1`,
            [id],
          );
          await client.query('COMMIT');
          return { partner: existing.rows[0] ?? null };
        }

        const updated = await client.query(
          `UPDATE partners
           SET status = 'PRODUCTION'
           WHERE id = $1
           RETURNING id, name, email, status, created_at AS "createdAt"`,
          [id],
        );
        await client.query('COMMIT');
        return { partner: updated.rows[0] ?? null };
      } catch (error) {
        await client.query('ROLLBACK');
        request.log.error(error);
        return reply.code(500).send({
          error: 'INTERNAL_ERROR',
          message: 'Partner could not be approved.',
        });
      } finally {
        client.release();
      }
    },
  );
}