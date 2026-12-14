import { pool } from './db.js';
import { generateApiKey } from './api-v1.js';

const name = process.env.BOOTSTRAP_PARTNER_NAME?.trim() || 'Isource';
const email =
  process.env.BOOTSTRAP_PARTNER_EMAIL?.trim().toLowerCase() ||
  'isource@example.com';
const environment = (process.env.BOOTSTRAP_PARTNER_ENV || 'test') as
  | 'test'
  | 'live';

async function main() {
  try {
    const existing = await pool.query(`SELECT id FROM partners WHERE email = $1`, [email]);
    if (existing.rowCount && existing.rowCount > 0) {
      console.error(`Partner with email ${email} already exists.`);
      process.exitCode = 1;
      return;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const partner = await client.query<{ id: string }>(
        `INSERT INTO partners (name, email, status)
         VALUES ($1, $2, $3) RETURNING id`,
        [name, email, environment === 'live' ? 'PRODUCTION' : 'SANDBOX'],
      );
      const { fullKey, prefix, hash: keyHash } = generateApiKey(environment);
      await client.query(
        `INSERT INTO partner_api_keys (partner_id, name, key_prefix, key_hash, environment)
         VALUES ($1, $2, $3, $4, $5)`,
        [partner.rows[0]!.id, 'Initial key', prefix, keyHash, environment],
      );
      await client.query('COMMIT');

      console.log('=========================================================');
      console.log('Partner created successfully');
      console.log('=========================================================');
      console.log(`Partner ID:    ${partner.rows[0]!.id}`);
      console.log(`Partner name:  ${name}`);
      console.log(`Email:         ${email}`);
      console.log(`Environment:   ${environment}`);
      console.log('');
      console.log('API KEY (SAVE THIS NOW - IT CANNOT BE SHOWN AGAIN):');
      console.log('');
      console.log(`  ${fullKey}`);
      console.log('');
      console.log('=========================================================');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});