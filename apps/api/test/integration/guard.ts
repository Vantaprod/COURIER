import { Client } from 'pg';

const url = process.env.DATABASE_URL ?? '';
let host = '';
try {
  host = new URL(url).hostname;
} catch {
  host = '';
}

const localHosts = new Set(['localhost', '127.0.0.1', '::1', 'postgres', 'db']);
const allowRemote = process.env.INTEGRATION_ALLOW_REMOTE === '1';
const candidate = Boolean(url) && (localHosts.has(host) || allowRemote);

let reachable = false;
let reason = '';

if (!candidate) {
  reason = url
    ? `DATABASE_URL host "${host}" is not a local test database; set INTEGRATION_ALLOW_REMOTE=1 to override`
    : 'DATABASE_URL is not set';
} else {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 3000 });
  try {
    await client.connect();
    await client.query('SELECT 1');
    reachable = true;
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  } finally {
    try {
      await client.end();
    } catch {
      // ignore close errors
    }
  }
}

if (!reachable) {
  console.warn(`[integration] skipped: ${reason}`);
}

export const integrationDb = { reachable, reason, host };