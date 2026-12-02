import { hash } from 'bcryptjs';
import { pool } from './db.js';

const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
const fullName = process.env.BOOTSTRAP_ADMIN_NAME?.trim();

if (!email || !password || !fullName || password.length < 12) {
  throw new Error(
    'Set BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_NAME, and a 12+ character BOOTSTRAP_ADMIN_PASSWORD.',
  );
}

try {
  const existing = await pool.query(`SELECT 1 FROM app_users WHERE role = 'ADMIN' LIMIT 1`);
  if (existing.rowCount !== 0) {
    throw new Error('An administrator already exists; bootstrap is disabled.');
  }
  const passwordHash = await hash(password, 12);
  const user = await pool.query(
    `INSERT INTO app_users (email, password_hash, full_name, role)
     VALUES ($1, $2, $3, 'ADMIN') RETURNING id`,
    [email, passwordHash, fullName],
  );
  console.log(`Created initial administrator ${user.rows[0].id}`);
} finally {
  await pool.end();
}
