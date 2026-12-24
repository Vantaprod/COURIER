import { Pool } from 'pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

try {
  const migrations = await pool.query('SELECT count(*)::int AS n FROM schema_migrations');
  const applied = migrations.rows[0].n;

  const quotes = await pool.query("SELECT to_regclass('public.quotes') AS t");
  const quotesTable = quotes.rows[0].t;

  const expiresAt = await pool.query(
    "SELECT 1 FROM information_schema.columns WHERE table_name = 'partner_api_keys' AND column_name = 'expires_at'",
  );
  const hasExpiresAt = expiresAt.rowCount === 1;

  const tables = await pool.query(
    "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'",
  );

  console.log(JSON.stringify({ migrationsApplied: applied, quotesTable, hasExpiresAt, publicTables: tables.rows[0].n }));

  let failed = false;
  if (applied !== 10) { console.error('expected 10 applied migrations, got ' + applied); failed = true; }
  if (!quotesTable) { console.error('quotes table missing'); failed = true; }
  if (!hasExpiresAt) { console.error('partner_api_keys.expires_at column missing'); failed = true; }
  if (failed) process.exitCode = 1;
} finally {
  await pool.end();
}
