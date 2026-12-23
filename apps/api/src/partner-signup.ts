import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from './db.js';
import { generateApiKey } from './api-v1.js';

const signupSchema = z.object({
  name: z.string().trim().min(2).max(160),
  email: z.string().email().max(254),
});

export function registerPartnerSignupRoutes(app: FastifyInstance) {
  app.post(
    '/api/v1/partners/signup',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const parsed = signupSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_REQUEST',
          message: 'Partner signup data is invalid.',
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        });
      }

      const name = parsed.data.name;
      const email = parsed.data.email.trim().toLowerCase();
      const client = await pool.connect();

      try {
        await client.query('BEGIN');

        const existing = await client.query(
          `SELECT id FROM partners WHERE lower(email) = lower($1)`,
          [email],
        );
        if ((existing.rowCount ?? 0) > 0) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            error: 'PARTNER_EMAIL_IN_USE',
            message: 'A partner already uses this email address.',
          });
        }

        const partner = await client.query<{
          id: string;
          name: string;
          email: string;
          status: string;
          createdAt: Date;
        }>(
          `INSERT INTO partners (name, email, status)
           VALUES ($1, lower($2), 'SANDBOX')
           RETURNING id, name, email, status, created_at AS "createdAt"`,
          [name, email],
        );
        const record = partner.rows[0]!;

        const { fullKey, prefix, hash } = generateApiKey('test');
        await client.query(
          `INSERT INTO partner_api_keys (partner_id, name, key_prefix, key_hash, environment)
           VALUES ($1, $2, $3, $4, 'test')`,
          [record.id, 'Initial sandbox key', prefix, hash],
        );

        await client.query('COMMIT');

        return reply.code(201).send({
          partner: {
            id: record.id,
            name: record.name,
            email: record.email,
            status: record.status,
            createdAt: record.createdAt,
          },
          apiKey: fullKey,
          keyPrefix: prefix,
          environment: 'test',
          note: 'Save this key now. It cannot be retrieved again. Sandbox access only; production access requires administrative approval.',
        });
      } catch (error) {
        await client.query('ROLLBACK');
        if ((error as { code?: string }).code === '23505') {
          return reply.code(409).send({
            error: 'PARTNER_EMAIL_IN_USE',
            message: 'A partner already uses this email address.',
          });
        }
        request.log.error(error);
        return reply.code(500).send({
          error: 'INTERNAL_ERROR',
          message: 'Partner signup failed.',
        });
      } finally {
        client.release();
      }
    },
  );
}