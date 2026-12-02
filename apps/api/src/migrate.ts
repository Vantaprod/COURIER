import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';

const directory = dirname(fileURLToPath(import.meta.url));
const migration = await readFile(
  resolve(directory, 'migrations', '001_initial.sql'),
  'utf8',
);
const client = await pool.connect();

try {
  await client.query('BEGIN');
  await client.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       version text PRIMARY KEY,
       applied_at timestamptz NOT NULL DEFAULT now()
     )`,
  );
  const applied = await client.query(
    `SELECT 1 FROM schema_migrations WHERE version = '001_initial'`,
  );
  if (applied.rowCount !== 0) {
    await client.query('COMMIT');
    console.log('Migration 001_initial.sql is already applied');
  } else {
    await client.query(migration);
    await client.query(
      `INSERT INTO schema_migrations (version) VALUES ('001_initial')`,
    );
    await client.query('COMMIT');
    console.log('Applied migration 001_initial.sql');
  }
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
