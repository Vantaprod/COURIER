import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';

const directory = dirname(fileURLToPath(import.meta.url));
const migrationsDir = resolve(directory, 'migrations');

const client = await pool.connect();

try {
  await client.query('BEGIN');
  await client.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       version text PRIMARY KEY,
       applied_at timestamptz NOT NULL DEFAULT now()
     )`,
  );
  await client.query('COMMIT');

  const files = await readdir(migrationsDir);
  const sqlFiles = files.filter(f => f.endsWith('.sql')).sort();

  for (const file of sqlFiles) {
    const version = file.replace('.sql', '');
    const applied = await client.query(
      `SELECT 1 FROM schema_migrations WHERE version = $1`,
      [version],
    );
    if (applied.rowCount !== 0) {
      console.log(`Migration ${file} is already applied`);
      continue;
    }

    const sql = await readFile(resolve(migrationsDir, file), 'utf8');
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query(
        `INSERT INTO schema_migrations (version) VALUES ($1)`,
        [version],
      );
      await client.query('COMMIT');
      console.log(`Applied migration ${file}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
} catch (error) {
  console.error('Migration failed:', error);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
