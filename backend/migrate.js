const fs = require("fs");
const path = require("path");

// Additive, idempotent migrations that must run even on a database that
// already has the base schema (e.g. a database created before a column was added). Each
// statement is safe to run repeatedly.
const IDEMPOTENT_MIGRATIONS = [
  // Counters for login / password rate limits, shared by every server instance
  // (see rateLimitStore.js).
  `CREATE TABLE IF NOT EXISTS rate_limits (
     key      TEXT PRIMARY KEY,
     hits     INTEGER NOT NULL,
     reset_at TIMESTAMPTZ NOT NULL
   )`,
  "ALTER TABLE departments ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true",
  "ALTER TABLE requests ADD COLUMN IF NOT EXISTS attachment_name TEXT",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_hash TEXT",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_expires_at TIMESTAMPTZ",
  // AUC directorates/cabinets/units added after initial launch (Sept 2026).
  // ON CONFLICT (id) DO NOTHING makes this safe to re-run on every boot, and
  // safe on a fresh DB too (schema.sql's own INSERT already seeds these, so
  // this is a no-op there).
  `INSERT INTO departments (id, name, code, type) VALUES
    ('ccp', 'Cabinet of the Chairperson', 'CCP', 'Administrative'),
    ('cdcp', 'Cabinet of the Deputy Chairperson', 'CDCP', 'Administrative'),
    ('cido', 'Citizens and Diaspora', 'CIDO', 'Administrative'),
    ('cmp', 'Conference Management and Publications', 'CMP', 'Administrative'),
    ('iad', 'Internal Audit', 'IAD', 'Administrative'),
    ('dic', 'Information and Communication', 'DIC', 'Administrative'),
    ('mhs', 'Medical and Health Services', 'MHS', 'Administrative'),
    ('pfs', 'Peace Fund Secretariat', 'PFS', 'Administrative'),
    ('wgd', 'Women, Gender and Development', 'WGD', 'Administrative'),
    ('pmrm', 'Partnerships Management and Resource Mobilisation', 'PMRM', 'Administrative'),
    ('isc', 'Intelligence and Security Committee', 'ISC', 'Administrative'),
    ('nepad', 'NEPAD Coordination Unit', 'NEPAD', 'Administrative')
  ON CONFLICT (id) DO NOTHING`,
];

// Nice-to-have constraints that could fail on messy existing data. A failure
// here is logged, never fatal — the app must still boot.
const BEST_EFFORT_MIGRATIONS = [
  // Login matches email case-insensitively, so uniqueness must too.
  "CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (lower(email))",
];

async function runIdempotentMigrations(pool) {
  for (const sql of IDEMPOTENT_MIGRATIONS) {
    await pool.query(sql);
  }
  for (const sql of BEST_EFFORT_MIGRATIONS) {
    try {
      await pool.query(sql);
    } catch (e) {
      console.warn(`Skipped optional migration (${e.message}): ${sql}`);
    }
  }
}

async function ensureSchema(pool) {
  const { rows } = await pool.query(
    "SELECT to_regclass('public.departments') AS exists"
  );
  if (rows[0].exists) {
    console.log("Schema already present — checking for pending column migrations...");
    await runIdempotentMigrations(pool);
    return false;
  }
  console.log("No schema found — running schema.sql...");
  const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  await pool.query(sql); // node-postgres uses the simple query protocol for a
                          // plain string, which allows multiple ';'-separated
                          // statements in one round trip.
  await runIdempotentMigrations(pool);
  console.log("Migration complete.");
  return true;
}

module.exports = { ensureSchema };
