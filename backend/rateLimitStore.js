// A Postgres-backed store for express-rate-limit.
//
// The default in-memory store keeps counters inside one Node process. On a
// serverless host (Vercel) every request can land on a different, short-lived
// instance, so in-memory counters reset constantly and brute-force protection
// silently stops working. Keeping the counters in the database makes the limit
// hold across all instances (and across restarts).
const { query } = require("./db");

class PgRateLimitStore {
  // prefix keeps each limiter's counters separate (login vs forgot-password…)
  constructor(prefix) {
    this.prefix = prefix;
    this.windowMs = 15 * 60 * 1000;
    this.localKeys = false; // counters live in Postgres, not in this process
  }

  init(options) {
    this.windowMs = options.windowMs;
  }

  k(key) {
    return `${this.prefix}:${key}`;
  }

  async increment(key) {
    // One atomic statement: start a new window if the old one expired,
    // otherwise add one hit to the current window.
    const { rows } = await query(
      `INSERT INTO rate_limits (key, hits, reset_at)
       VALUES ($1, 1, now() + ($2::double precision * interval '1 millisecond'))
       ON CONFLICT (key) DO UPDATE SET
         hits = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.hits + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at <= now()
                         THEN now() + ($2::double precision * interval '1 millisecond')
                         ELSE rate_limits.reset_at END
       RETURNING hits, reset_at`,
      [this.k(key), this.windowMs]
    );
    return { totalHits: rows[0].hits, resetTime: rows[0].reset_at };
  }

  async decrement(key) {
    await query("UPDATE rate_limits SET hits = GREATEST(hits - 1, 0) WHERE key = $1", [this.k(key)]);
  }

  async resetKey(key) {
    await query("DELETE FROM rate_limits WHERE key = $1", [this.k(key)]);
  }
}

// Housekeeping: drop windows that ended long ago (called from the daily cron).
async function purgeExpiredRateLimits() {
  await query("DELETE FROM rate_limits WHERE reset_at < now() - interval '1 day'");
}

module.exports = { PgRateLimitStore, purgeExpiredRateLimits };
