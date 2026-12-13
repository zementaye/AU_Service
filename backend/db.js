const { Pool } = require("pg");

// On Vercel every function instance holds its own pool, and many instances can
// run at once, so keep each one tiny (use Neon's *pooled* connection string, the
// host with "-pooler" in it, so the database itself isn't overwhelmed).
const onVercel = Boolean(process.env.VERCEL);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: false } : false,
  max: onVercel ? 3 : 10,
  idleTimeoutMillis: onVercel ? 10000 : 30000,
  connectionTimeoutMillis: 10000,
});

// Hosted Postgres (Neon, etc.) closes idle connections. Without a listener,
// that 'error' event on an idle client is an unhandled exception and takes the
// whole process down. Log it and let the pool open a fresh connection.
pool.on("error", (err) => {
  console.error("Idle Postgres client error (pool will reconnect):", err.message);
});

module.exports = {
  pool,
  query: (text, params) => pool.query(text, params),
};
