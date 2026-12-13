require("dotenv").config();
const express = require("express");
require("express-async-errors");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { pool, query } = require("./db");
const { signToken, requireAuth, requireRole } = require("./auth");
const { ensureSchema } = require("./migrate");
const { runSeed } = require("./seedData");
const { PgRateLimitStore, purgeExpiredRateLimits } = require("./rateLimitStore");

const app = express();

// Vercel (and most hosts) put one reverse proxy in front of the app. Without
// this, req.ip is the proxy's address for EVERY visitor, so per-IP rate limits
// would be shared by the whole organization.
app.set("trust proxy", 1);

// CORS_ORIGIN: comma-separated list of allowed frontend origins, e.g.
// "https://au-service.example.org,http://localhost:5173". If unset, falls
// back to allowing any origin (fine for local dev, not recommended in
// production — set CORS_ORIGIN in the Vercel project settings).
const allowedOrigins = (process.env.CORS_ORIGIN || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors(
    allowedOrigins.length
      ? {
          origin: (origin, callback) => {
            // requests with no Origin header (curl, server-to-server, health checks)
            // are always allowed through — they're not the browser CSRF/XSS vector
            // this restriction is meant to address.
            if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
            const corsErr = new Error("Not allowed by CORS");
            corsErr.status = 403;
            callback(corsErr);
          },
        }
      : {}
  )
);
// Baseline hardening headers for a JSON API.
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(express.json({ limit: "5mb" })); // attachments are base64-encoded (~33% larger than the
                                          // 3MB raw file limit enforced client-side); Vercel itself
                                          // rejects bodies over 4.5MB before they reach this server

app.get("/health", (req, res) => res.json({ status: "ok" }));

// Schema migrations (and the optional demo seed) run once per server instance,
// before the first real request. A long-lived server awaits this at startup; on
// serverless the first request after a cold start waits for it. A failed attempt
// is not cached, so the next request retries.
let readyPromise = null;
function ensureReady() {
  if (!readyPromise) {
    readyPromise = (async () => {
      await ensureSchema(pool);
      if (process.env.SEED_DEMO_DATA === "true") {
        if (process.env.NODE_ENV === "production") {
          console.warn(
            "WARNING: SEED_DEMO_DATA=true in a production environment. This creates " +
            "accounts (including a Super Admin) that all share one publicly-known " +
            "password. Only enable this intentionally for a demo, and turn it back " +
            "off afterward."
          );
        }
        const { inserted, total, password } = await runSeed(pool);
        console.log(`Demo seed: ${inserted}/${total} users created. Shared password: ${password}`);
      }
    })().catch((e) => {
      readyPromise = null;
      throw e;
    });
  }
  return readyPromise;
}
app.use(async (req, res, next) => {
  try {
    await ensureReady();
    next();
  } catch (e) {
    next(e);
  }
});

app.get("/", (req, res) =>
  res.json({ message: "AU Service Request API is running", health: "/health" })
);

const ADMIN = "Super Admin";
const FOCAL = "Focal Point";
const HANDLER = "Handler";
const STAFF = "Staff";
const VALID_ROLES = [STAFF, FOCAL, HANDLER, ADMIN]; // must mirror the user_role enum in schema.sql
const VALID_PRIORITIES = ["Low", "Normal", "High", "Urgent"]; // must mirror the priority_level enum

// Credential-guessing protection. Each sensitive route gets its OWN limiter
// (one shared limiter meant ten logins from anyone locked everyone out), and
// successful attempts don't count against the cap.
const TOO_MANY = { error: "Too many attempts. Please wait a few minutes and try again." };
// Counters live in Postgres (not process memory) so the limits hold across
// serverless instances; if the counter store itself fails we let the request
// through rather than block everyone from signing in.
function makeLimiter(name, limit, extra = {}) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: TOO_MANY,
    store: new PgRateLimitStore(name),
    passOnStoreError: true,
    ...extra,
  });
}
const loginLimiter = makeLimiter("login", 10, { skipSuccessfulRequests: true });
const forgotLimiter = makeLimiter("forgot", 5);
const resetLimiter = makeLimiter("reset", 10, { skipSuccessfulRequests: true });
// Keyed per signed-in user rather than per IP (requireAuth runs first).
const passwordChangeLimiter = makeLimiter("pwchange", 10, {
  skipSuccessfulRequests: true,
  keyGenerator: (req) => (req.auth && req.auth.sub) || "anonymous",
});

const OPEN_STATUSES = ["Submitted", "Under Review", "Assigned"];
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

/* ------------------------------------------------------------------
   Helpers
------------------------------------------------------------------ */

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_STATUSES = ["Draft", "Submitted", "Under Review", "Assigned", "Completed", "Closed", "Rejected"];
const LIMITS = { title: 200, description: 10000, comment: 5000, reason: 2000, name: 200, category: 100, search: 100 };

// Returns an error string if `value` isn't a non-empty string within `max`.
function textProblem(value, max, label) {
  if (typeof value !== "string" || !value.trim()) return `${label} is required`;
  if (value.length > max) return `${label} must be ${max} characters or fewer`;
  return null;
}

// "Today" and "overdue" are judged in the organization's time zone, not the
// server's (UTC). Override with APP_TIMEZONE (an IANA name) if needed.
function resolveTimezone() {
  const tz = process.env.APP_TIMEZONE || "Africa/Addis_Ababa";
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz });
  } catch {
    return "Africa/Addis_Ababa";
  }
  return /^[A-Za-z0-9_+\-\/]+$/.test(tz) ? tz : "Africa/Addis_Ababa";
}
const APP_TIMEZONE = resolveTimezone(); // validated above, safe to inline in SQL
const TODAY_SQL = `(now() AT TIME ZONE '${APP_TIMEZONE}')::date`;
function todayInAppTz() {
  return new Date().toLocaleDateString("en-CA", { timeZone: APP_TIMEZONE }); // YYYY-MM-DD
}

function dueDateProblem(dueDate) {
  if (!dueDate) return null;
  const msg = "dueDate must be a valid date within the next 5 years";
  if (typeof dueDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return msg;
  const d = new Date(`${dueDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dueDate) return msg;
  const today = todayInAppTz();
  const max = new Date(`${today}T00:00:00Z`);
  max.setUTCFullYear(max.getUTCFullYear() + 5);
  if (dueDate < today || dueDate > max.toISOString().slice(0, 10)) return msg;
  return null;
}

// Attachments are either an http(s) link or an uploaded file encoded as a
// data: URL. Anything else (javascript:, data:text/html, svg…) is rejected so
// it can never become a clickable script link for another user.
// Vercel functions reject request bodies over 4.5 MB, so cap the base64 payload
// below that (a 3 MB file is ~4.2 M base64 characters).
const MAX_ATTACHMENT_CHARS = 4_300_000;
const SAFE_DATA_MIME = new Set([
  "", "image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf",
  "application/octet-stream", "text/plain", "text/csv", "application/zip", "application/x-zip-compressed",
  "application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);
function attachmentProblem(url, name) {
  if (name != null && (typeof name !== "string" || name.length > 255)) return "attachmentName is invalid";
  if (url == null || url === "") return null;
  if (typeof url !== "string" || url.length > MAX_ATTACHMENT_CHARS) return "Attachment is too large";
  if (/^data:/i.test(url)) {
    const m = /^data:([^;,]*)((?:;[^,]*)?),/i.exec(url);
    if (!m || !/;base64$/i.test(m[2])) return "Attachment must be a base64 file or an http(s) link";
    if (!SAFE_DATA_MIME.has(m[1].toLowerCase())) return "That file type isn't allowed as an attachment";
    return null;
  }
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("bad protocol");
  } catch {
    return "Attachment link must start with http:// or https://";
  }
  return null;
}

// Who may read a request (and therefore comment on it). Drafts are private to
// their author (and Super Admin); once submitted, the sending department, the
// receiving department and the assigned handler can see it.
function canView(r, auth) {
  if (auth.role === ADMIN) return true;
  if (r.created_by === auth.sub) return true;
  if (r.status === "Draft") return false;
  return (
    r.target_dept_id === auth.departmentId ||
    r.requesting_dept_id === auth.departmentId ||
    r.assigned_handler_id === auth.sub
  );
}

function hashResetToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function notify(client, userId, requestId, message) {
  await client.query(
    "INSERT INTO notifications (user_id, request_id, message) VALUES ($1, $2, $3)",
    [userId, requestId, message]
  );
}

async function addStatusHistory(client, requestId, oldStatus, newStatus, changedBy, note) {
  await client.query(
    `INSERT INTO status_history (request_id, old_status, new_status, changed_by, note)
     VALUES ($1, $2, $3, $4, $5)`,
    [requestId, oldStatus, newStatus, changedBy, note]
  );
}

async function focalPointsFor(client, deptId) {
  const { rows } = await client.query(
    "SELECT id FROM users WHERE department_id = $1 AND role = $2 AND active = true",
    [deptId, FOCAL]
  );
  return rows.map((r) => r.id);
}

async function getRequestFull(id) {
  const { rows: reqRows } = await query(
    `SELECT r.*,
            td.name AS target_dept_name, td.code AS target_dept_code,
            rd.name AS requesting_dept_name, rd.code AS requesting_dept_code
     FROM requests r
     LEFT JOIN departments td ON td.id = r.target_dept_id
     LEFT JOIN departments rd ON rd.id = r.requesting_dept_id
     WHERE r.id = $1`,
    [id]
  );
  if (reqRows.length === 0) return null;
  const { rows: comments } = await query(
    `SELECT c.*, u.name AS author_name FROM comments c
     JOIN users u ON u.id = c.author_id WHERE c.request_id = $1 ORDER BY c.created_at ASC`,
    [id]
  );
  const { rows: history } = await query(
    `SELECT h.*, u.name AS changed_by_name FROM status_history h
     LEFT JOIN users u ON u.id = h.changed_by WHERE h.request_id = $1 ORDER BY h.timestamp ASC`,
    [id]
  );
  return { ...reqRows[0], comments, statusHistory: history };
}

function assertRequesterOrThrow(req, auth) {
  if (req.created_by !== auth.sub) throw httpError(403, "Only the requester can perform this action");
}

/* ------------------------------------------------------------------
   Auth
------------------------------------------------------------------ */

app.post("/api/auth/login", loginLimiter, async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) return res.status(400).json({ error: "Email and password are required" });

  const { rows } = await query(
    "SELECT id, name, email, password_hash, department_id, role FROM users WHERE lower(email) = lower($1) AND active = true",
    [email.trim()]
  );
  const row = rows[0];
  if (!row || !(await bcrypt.compare(password, row.password_hash))) {
    return res.status(401).json({ error: "Invalid email or password" });
  }
  const token = signToken(row);
  // Never send the password hash (or reset-token columns) back to the browser.
  const { password_hash, ...user } = row;
  res.json({ token, user });
});

app.post("/api/auth/forgot-password", forgotLimiter, async (req, res) => {
  const { email } = req.body || {};
  if (typeof email !== "string" || !email) return res.status(400).json({ error: "Email is required" });

  const generic = {
    // No email provider is wired up yet, so we can't promise a link was emailed.
    message:
      "If an account exists for that email, a password reset request has been recorded. " +
      "If you don't receive a link, ask your Super Admin to reset your password.",
  };

  const { rows } = await query(
    "SELECT id, name, email FROM users WHERE lower(email) = lower($1) AND active = true",
    [email]
  );
  const user = rows[0];

  // Always respond the same way whether or not the account exists, so this
  // endpoint can't be used to check which emails are registered.
  if (!user) return res.json(generic);

  const rawToken = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
  await query(
    "UPDATE users SET reset_token_hash = $1, reset_token_expires_at = $2 WHERE id = $3",
    [hashResetToken(rawToken), expiresAt, user.id]
  );

  const frontendUrl = process.env.FRONTEND_URL || "http://localhost:5173";
  const resetLink = `${frontendUrl}/reset-password?token=${rawToken}`;

  // No email provider is configured yet (see .env.example) — log the link
  // instead of emailing it so this is usable in dev/demo right now. Swap
  // this console.log for an actual send once a provider is picked.
  console.log(`Password reset requested for ${user.email}: ${resetLink}`);

  const payload = { ...generic };
  if (process.env.NODE_ENV !== "production") {
    // Dev/demo convenience only — never expose the raw link in production
    // where a real email provider should be delivering it instead.
    payload.devResetLink = resetLink;
  }
  res.json(payload);
});

app.post("/api/auth/reset-password", resetLimiter, async (req, res) => {
  const { token, newPassword } = req.body || {};
  if (typeof token !== "string" || typeof newPassword !== "string" || !token || !newPassword) {
    return res.status(400).json({ error: "token and newPassword are required" });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ error: "New password must be at least 8 characters" });
  }

  const { rows } = await query(
    "SELECT id FROM users WHERE reset_token_hash = $1 AND reset_token_expires_at > now() AND active = true",
    [hashResetToken(token)]
  );
  const user = rows[0];
  if (!user) {
    return res.status(400).json({ error: "This reset link is invalid or has expired. Request a new one." });
  }

  const hash = await bcrypt.hash(newPassword, 10);
  await query(
    "UPDATE users SET password_hash = $1, reset_token_hash = NULL, reset_token_expires_at = NULL WHERE id = $2",
    [hash, user.id]
  );
  res.json({ ok: true });
});

app.get("/api/me", requireAuth, async (req, res) => {
  const { rows } = await query("SELECT id, name, email, department_id, role FROM users WHERE id = $1", [req.auth.sub]);
  if (!rows[0]) return res.status(404).json({ error: "User not found" });
  res.json(rows[0]);
});

app.put("/api/me/password", requireAuth, passwordChangeLimiter, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== "string" || typeof newPassword !== "string" || !currentPassword || !newPassword) {
    return res.status(400).json({ error: "currentPassword and newPassword are required" });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ error: "New password must be at least 8 characters" });
  }
  const { rows } = await query("SELECT * FROM users WHERE id = $1", [req.auth.sub]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
    // 400, not 401: a 401 means "your session is invalid" and signs the user out.
    return res.status(400).json({ error: "Current password is incorrect" });
  }
  const isSame = await bcrypt.compare(newPassword, user.password_hash);
  if (isSame) {
    return res.status(400).json({ error: "New password must be different from the current password" });
  }
  const hash = await bcrypt.hash(newPassword, 10);
  await query("UPDATE users SET password_hash = $1 WHERE id = $2", [hash, req.auth.sub]);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------
   Reference data
------------------------------------------------------------------ */

app.get("/api/departments", requireAuth, async (req, res) => {
  const { rows } = await query("SELECT * FROM departments ORDER BY name");
  res.json(rows);
});

app.patch("/api/departments/:id", requireAuth, requireRole(ADMIN), async (req, res) => {
  const { active } = req.body || {};
  if (active === undefined) {
    return res.status(400).json({ error: "active is required" });
  }
  const { rows } = await query(
    "UPDATE departments SET active = $1 WHERE id = $2 RETURNING *",
    [active, req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: "Department not found" });
  res.json(rows[0]);
});

app.post("/api/departments", requireAuth, requireRole(ADMIN), async (req, res) => {
  const { id, name, code, type } = req.body || {};
  if (!id || !name || !code) return res.status(400).json({ error: "id, name and code are required" });
  try {
    const { rows } = await query(
      "INSERT INTO departments (id, name, code, type) VALUES ($1,$2,$3,$4) RETURNING *",
      [id, name, code.toUpperCase(), type || "Administrative"]
    );
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ error: "Department id or code already exists" });
    throw e;
  }
});

app.get("/api/categories", requireAuth, async (req, res) => {
  const { rows } = await query("SELECT name FROM categories ORDER BY name");
  res.json(rows.map((r) => r.name));
});

app.post("/api/categories", requireAuth, requireRole(ADMIN), async (req, res) => {
  const { name } = req.body || {};
  if (!name) return res.status(400).json({ error: "name is required" });
  try {
    await query("INSERT INTO categories (name) VALUES ($1)", [name]);
    res.status(201).json({ name });
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ error: "Category already exists" });
    throw e;
  }
});

app.delete("/api/categories/:name", requireAuth, requireRole(ADMIN), async (req, res) => {
  const { rows } = await query("SELECT count(*)::int AS c FROM requests WHERE category = $1", [req.params.name]);
  if (rows[0].c > 0) return res.status(409).json({ error: "Category is in use by existing requests" });
  await query("DELETE FROM categories WHERE name = $1", [req.params.name]);
  res.status(204).end();
});

/* ------------------------------------------------------------------
   Users (Super Admin management, FR-15)
------------------------------------------------------------------ */

app.get("/api/users", requireAuth, requireRole(ADMIN), async (req, res) => {
  const { rows } = await query(
    "SELECT id, name, email, department_id, role, active FROM users ORDER BY name"
  );
  res.json(rows);
});

// Focal Points (own department) and Super Admins use this to populate the
// "assign to" dropdown — no email/password exposed.
app.get("/api/departments/:deptId/staff", requireAuth, requireRole(FOCAL, ADMIN), async (req, res) => {
  const { role } = req.query;
  if (req.auth.role !== ADMIN && req.params.deptId !== req.auth.departmentId) {
    return res.status(403).json({ error: "You can only list staff in your own department" });
  }
  if (role && !VALID_ROLES.includes(role)) return res.status(400).json({ error: "Unknown role" });
  const params = [req.params.deptId];
  let sql = "SELECT id, name, role FROM users WHERE department_id = $1 AND active = true";
  if (role) {
    params.push(role);
    sql += " AND role = $2";
  }
  const { rows } = await query(sql, params);
  res.json(rows);
});

app.post("/api/users", requireAuth, requireRole(ADMIN), async (req, res) => {
  const { name, departmentId, role, temporaryPassword } = req.body || {};
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!name || !email || !departmentId || !role || !temporaryPassword) {
    return res.status(400).json({ error: "name, email, departmentId, role and temporaryPassword are required" });
  }
  if (typeof name !== "string" || name.length > LIMITS.name) {
    return res.status(400).json({ error: `name must be ${LIMITS.name} characters or fewer` });
  }
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return res.status(400).json({ error: "Enter a valid email address" });
  }
  if (typeof temporaryPassword !== "string" || temporaryPassword.length < 8) {
    return res.status(400).json({ error: "Temporary password must be at least 8 characters" });
  }
  if (!VALID_ROLES.includes(role)) {
    return res.status(400).json({ error: `role must be one of: ${VALID_ROLES.join(", ")}` });
  }
  const hash = await bcrypt.hash(temporaryPassword, 10);
  try {
    const { rows } = await query(
      `INSERT INTO users (name, email, password_hash, department_id, role)
       VALUES ($1,$2,$3,$4,$5) RETURNING id, name, email, department_id, role`,
      [name, email, hash, departmentId, role]
    );
    // Production: email the temporary password / setup link here instead of returning it.
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ error: "A user with that email already exists" });
    if (e.code === "23503") return res.status(400).json({ error: "departmentId does not exist" });
    throw e;
  }
});

// Until an email provider is configured, this is how a locked-out user gets
// back in: the admin sets a temporary password and shares it directly.
app.post("/api/users/:id/reset-password", requireAuth, requireRole(ADMIN), async (req, res) => {
  const { temporaryPassword } = req.body || {};
  if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: "User not found" });
  if (typeof temporaryPassword !== "string" || temporaryPassword.length < 8) {
    return res.status(400).json({ error: "Temporary password must be at least 8 characters" });
  }
  const hash = await bcrypt.hash(temporaryPassword, 10);
  const { rowCount } = await query(
    "UPDATE users SET password_hash = $1, reset_token_hash = NULL, reset_token_expires_at = NULL WHERE id = $2",
    [hash, req.params.id]
  );
  if (!rowCount) return res.status(404).json({ error: "User not found" });
  res.json({ ok: true });
});

app.patch("/api/users/:id", requireAuth, requireRole(ADMIN), async (req, res) => {
  if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: "User not found" });
  const { role, departmentId, active } = req.body || {};
  if (role !== undefined && !VALID_ROLES.includes(role)) {
    return res.status(400).json({ error: `role must be one of: ${VALID_ROLES.join(", ")}` });
  }
  if (req.params.id === req.auth.sub && (active === false || (role !== undefined && role !== ADMIN))) {
    return res.status(400).json({ error: "You can't deactivate or demote your own account" });
  }
  const sets = [];
  const params = [];

  if (role !== undefined) {
    params.push(role);
    sets.push(`role = $${params.length}`);
  }
  if (departmentId !== undefined) {
    params.push(departmentId);
    sets.push(`department_id = $${params.length}`);
  }
  if (active !== undefined) {
    params.push(active);
    sets.push(`active = $${params.length}`);
  }
  if (sets.length === 0) {
    return res.status(400).json({ error: "Provide at least one of role, departmentId, active" });
  }

  params.push(req.params.id);
  let rows;
  try {
    ({ rows } = await query(
      `UPDATE users SET ${sets.join(", ")} WHERE id = $${params.length}
       RETURNING id, name, email, department_id, role, active`,
      params
    ));
  } catch (e) {
    if (e.code === "23503") return res.status(400).json({ error: "departmentId does not exist" });
    throw e;
  }
  if (!rows[0]) return res.status(404).json({ error: "User not found" });
  res.json(rows[0]);
});

/* ------------------------------------------------------------------
   Requests — FR-2 through FR-9
------------------------------------------------------------------ */

app.get("/api/requests", requireAuth, async (req, res) => {
  const { scope = "received", status, department } = req.query;
  const search = typeof req.query.search === "string" ? req.query.search.slice(0, LIMITS.search) : "";
  if (status && !VALID_STATUSES.includes(status)) {
    return res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(", ")}` });
  }
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  const clauses = [];
  const params = [];

  if (req.auth.role === ADMIN && scope === "all") {
    // no scope restriction — Super Admin sees everything
  } else if (scope === "sent") {
    params.push(req.auth.sub);
    clauses.push(`created_by = $${params.length}`);
  } else {
    params.push(req.auth.departmentId);
    const deptParamIdx = params.length;
    params.push(req.auth.sub);
    const userParamIdx = params.length;
    clauses.push(`(target_dept_id = $${deptParamIdx} OR assigned_handler_id = $${userParamIdx})`);
    clauses.push("status != 'Draft'");
  }

  if (status) {
    params.push(status);
    clauses.push(`status = $${params.length}`);
  }
  if (department) {
    params.push(department);
    const idx = params.length;
    clauses.push(`(requesting_dept_id = $${idx} OR target_dept_id = $${idx})`);
  }
  if (search) {
    // escape LIKE wildcards so a search for "100%" or "a_b" matches literally
    params.push(`%${search.replace(/[\\%_]/g, "\\$&")}%`);
    const idx = params.length;
    clauses.push(`(id ILIKE $${idx} OR title ILIKE $${idx})`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  // Fetch one extra row past the page size so we know whether there's a
  // next page without a separate COUNT(*) query.
  params.push(limit + 1);
  const limitIdx = params.length;
  params.push(offset);
  const offsetIdx = params.length;
  // The list deliberately omits attachment_url: uploads are base64 and can be
  // ~5 MB each. The detail endpoint returns the file; the list only says
  // whether one exists.
  const { rows } = await query(
    `SELECT req.*, td.name AS target_dept_name, td.code AS target_dept_code
     FROM (SELECT id, requesting_dept_id, target_dept_id, title, description, category, priority, due_date,
                  attachment_name, (attachment_url IS NOT NULL) AS has_attachment, created_by,
                  assigned_handler_id, status, rejection_reason, resolution_notes,
                  created_at, submitted_at, closed_at, escalated_at
           FROM requests ${where} ORDER BY created_at DESC, id DESC LIMIT $${limitIdx} OFFSET $${offsetIdx}) req
     LEFT JOIN departments td ON td.id = req.target_dept_id
     ORDER BY req.created_at DESC, req.id DESC`,
    params
  );
  const hasMore = rows.length > limit;
  res.json({ requests: hasMore ? rows.slice(0, limit) : rows, hasMore, offset, limit });
});

app.post("/api/requests", requireAuth, async (req, res) => {
  const { targetDeptId, category, title, description, priority, dueDate, attachmentUrl, attachmentName, submit } = req.body || {};
  if (!targetDeptId || !title || !description) {
    return res.status(400).json({ error: "targetDeptId, title and description are required" });
  }
  const problem =
    textProblem(title, LIMITS.title, "title") ||
    textProblem(description, LIMITS.description, "description") ||
    (priority !== undefined && !VALID_PRIORITIES.includes(priority)
      ? `priority must be one of: ${VALID_PRIORITIES.join(", ")}`
      : null) ||
    dueDateProblem(dueDate) ||
    attachmentProblem(attachmentUrl, attachmentName);
  if (problem) return res.status(400).json({ error: problem });

  if (typeof targetDeptId !== "string" || targetDeptId === req.auth.departmentId) {
    return res.status(400).json({ error: "Choose a different department — requests go to another department" });
  }
  const { rows: deptRows } = await query("SELECT active FROM departments WHERE id = $1", [targetDeptId]);
  if (!deptRows[0]) return res.status(400).json({ error: "targetDeptId does not exist" });
  if (deptRows[0].active === false) return res.status(400).json({ error: "That department is not accepting requests" });

  const chosenCategory = category || "General Request";
  if (typeof chosenCategory !== "string" || chosenCategory.length > LIMITS.category) {
    return res.status(400).json({ error: "category is invalid" });
  }
  const { rows: catRows } = await query("SELECT 1 FROM categories WHERE name = $1", [chosenCategory]);
  if (!catRows[0]) return res.status(400).json({ error: "Unknown category" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: seq } = await client.query("SELECT 'REQ-' || lpad(nextval('request_seq')::text, 4, '0') AS id");
    const id = seq[0].id;
    const status = submit ? "Submitted" : "Draft";
    await client.query(
      `INSERT INTO requests
        (id, requesting_dept_id, target_dept_id, title, description, category, priority, due_date,
         attachment_url, attachment_name, created_by, status, submitted_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, ${submit ? "now()" : "NULL"})`,
      [id, req.auth.departmentId, targetDeptId, title.trim(), description.trim(), chosenCategory,
       priority || "Normal", dueDate || null, attachmentUrl || null, attachmentName || null, req.auth.sub, status]
    );
    if (submit) {
      await addStatusHistory(client, id, null, "Submitted", req.auth.sub, "Request submitted");
      const focals = await focalPointsFor(client, targetDeptId);
      for (const fid of focals) await notify(client, fid, id, `New request ${id}: "${title}"`);
    }
    await client.query("COMMIT");
    res.status(201).json(await getRequestFull(id));
  } catch (e) {
    await client.query("ROLLBACK");
    if (e.code === "23503") return res.status(400).json({ error: "targetDeptId does not exist" });
    throw e;
  } finally {
    client.release();
  }
});

app.get("/api/requests/:id", requireAuth, async (req, res) => {
  const full = await getRequestFull(req.params.id);
  // 404 (not 403) for requests you can't see, so IDs can't be probed.
  if (!full || !canView(full, req.auth)) return res.status(404).json({ error: "Request not found" });
  res.json(full);
});

async function transition(req, res, { expectedFrom, newStatus, note, extraSql = "", extraParams = [], precheck, sideEffects }) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT * FROM requests WHERE id = $1 FOR UPDATE", [req.params.id]);
    const current = rows[0];
    if (!current) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Request not found" }); }
    if (precheck) await precheck(current, client);
    if (expectedFrom && !expectedFrom.includes(current.status)) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: `Request must be in one of [${expectedFrom.join(", ")}], currently ${current.status}` });
    }
    const sql = `UPDATE requests SET status = $1 ${extraSql} WHERE id = $2`;
    await client.query(sql, [newStatus, req.params.id, ...extraParams]);
    await addStatusHistory(client, req.params.id, current.status, newStatus, req.auth.sub, note(current));
    if (sideEffects) await sideEffects(client, current);
    await client.query("COMMIT");
    res.json(await getRequestFull(req.params.id));
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

function assertSameDept(current, auth, field = "target_dept_id") {
  if (auth.role !== ADMIN && current[field] !== auth.departmentId) {
    throw httpError(403, "This request does not belong to your department");
  }
}

app.post("/api/requests/:id/submit", requireAuth, (req, res) =>
  transition(req, res, {
    expectedFrom: ["Draft"],
    newStatus: "Submitted",
    note: () => "Request submitted",
    extraSql: ", submitted_at = now()",
    precheck: (current) => assertRequesterOrThrow(current, req.auth),
    sideEffects: async (client, current) => {
      const focals = await focalPointsFor(client, current.target_dept_id);
      for (const fid of focals) await notify(client, fid, current.id, `New request ${current.id}: "${current.title}"`);
    },
  })
);

app.post("/api/requests/:id/begin-review", requireAuth, requireRole(FOCAL, ADMIN), (req, res) =>
  transition(req, res, {
    expectedFrom: ["Submitted"],
    newStatus: "Under Review",
    note: () => "Review started",
    precheck: (current) => assertSameDept(current, req.auth),
  })
);

app.post("/api/requests/:id/accept", requireAuth, requireRole(FOCAL, ADMIN), async (req, res) => {
  const { handlerId } = req.body || {};
  if (!handlerId) return res.status(400).json({ error: "handlerId is required" });
  if (typeof handlerId !== "string" || !UUID_RE.test(handlerId)) {
    return res.status(400).json({ error: "handlerId is invalid" });
  }
  return transition(req, res, {
    expectedFrom: ["Under Review"],
    newStatus: "Assigned",
    note: () => `Accepted and assigned to handler`,
    extraSql: ", assigned_handler_id = $3",
    extraParams: [handlerId],
    precheck: async (current, client) => {
      assertSameDept(current, req.auth);
      // The assignee must be an active Handler in the receiving department.
      const { rows } = await client.query(
        "SELECT 1 FROM users WHERE id = $1 AND active = true AND role = $2 AND department_id = $3",
        [handlerId, HANDLER, current.target_dept_id]
      );
      if (!rows[0]) throw httpError(400, "Assignee must be an active Handler in the receiving department");
    },
    sideEffects: async (client, current) => {
      await notify(client, handlerId, current.id, `Request ${current.id} was assigned to you`);
      await notify(client, current.created_by, current.id, `Your request ${current.id} was accepted`);
    },
  });
});

app.post("/api/requests/:id/reject", requireAuth, requireRole(FOCAL, ADMIN), async (req, res) => {
  const { reason } = req.body || {};
  const reasonProblem = textProblem(reason, LIMITS.reason, "reason");
  if (reasonProblem) return res.status(400).json({ error: reasonProblem });
  return transition(req, res, {
    expectedFrom: ["Submitted", "Under Review"],
    newStatus: "Rejected",
    note: () => "Request rejected",
    extraSql: ", rejection_reason = $3, closed_at = now()",
    extraParams: [reason],
    precheck: (current) => assertSameDept(current, req.auth),
    sideEffects: async (client, current) => {
      await notify(client, current.created_by, current.id, `Your request ${current.id} was rejected: ${reason}`);
    },
  });
});

app.post("/api/requests/:id/complete", requireAuth, requireRole(HANDLER, ADMIN), async (req, res) => {
  const { notes } = req.body || {};
  const notesProblem = textProblem(notes, LIMITS.reason, "notes");
  if (notesProblem) return res.status(400).json({ error: notesProblem });
  return transition(req, res, {
    expectedFrom: ["Assigned"],
    newStatus: "Completed",
    note: () => "Marked completed by handler",
    extraSql: ", resolution_notes = $3",
    extraParams: [notes],
    precheck: (current) => {
      if (req.auth.role !== ADMIN && current.assigned_handler_id !== req.auth.sub) {
        throw httpError(403, "Only the assigned handler can complete this request");
      }
    },
    sideEffects: async (client, current) => {
      await notify(client, current.created_by, current.id, `Request ${current.id} was marked completed — please confirm`);
    },
  });
});

app.post("/api/requests/:id/confirm-close", requireAuth, (req, res) =>
  transition(req, res, {
    expectedFrom: ["Completed"],
    newStatus: "Closed",
    note: () => "Requester confirmed resolution",
    extraSql: ", closed_at = now()",
    precheck: (current) => assertRequesterOrThrow(current, req.auth),
    sideEffects: async (client, current) => {
      if (current.assigned_handler_id) await notify(client, current.assigned_handler_id, current.id, `Request ${current.id} was confirmed and closed`);
    },
  })
);

app.post("/api/requests/:id/reopen", requireAuth, async (req, res) => {
  const { reason } = req.body || {};
  const reopenProblem = textProblem(reason, LIMITS.reason, "reason");
  if (reopenProblem) return res.status(400).json({ error: reopenProblem });
  return transition(req, res, {
    expectedFrom: ["Completed"],
    newStatus: "Assigned",
    note: () => `Reopened by requester: ${reason}`,
    precheck: (current) => assertRequesterOrThrow(current, req.auth),
    sideEffects: async (client, current) => {
      if (current.assigned_handler_id) await notify(client, current.assigned_handler_id, current.id, `Request ${current.id} was reopened: ${reason}`);
    },
  });
});

app.post("/api/requests/:id/comments", requireAuth, async (req, res) => {
  const { message } = req.body || {};
  const messageProblem = textProblem(message, LIMITS.comment, "message");
  if (messageProblem) return res.status(400).json({ error: messageProblem });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT * FROM requests WHERE id = $1", [req.params.id]);
    const current = rows[0];
    if (!current || !canView(current, req.auth)) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Request not found" });
    }
    await client.query(
      "INSERT INTO comments (request_id, author_id, message) VALUES ($1,$2,$3)",
      [req.params.id, req.auth.sub, message]
    );
    const focals = await focalPointsFor(client, current.target_dept_id);
    const recipients = new Set([current.created_by, current.assigned_handler_id, ...focals].filter(Boolean));
    recipients.delete(req.auth.sub);
    for (const uid of recipients) await notify(client, uid, current.id, `New comment on ${current.id}`);
    await client.query("COMMIT");
    res.status(201).json(await getRequestFull(req.params.id));
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});

/* ------------------------------------------------------------------
   Notifications
------------------------------------------------------------------ */

app.get("/api/notifications", requireAuth, async (req, res) => {
  const { rows } = await query(
    "SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50",
    [req.auth.sub]
  );
  res.json(rows);
});

app.post("/api/notifications/read-all", requireAuth, async (req, res) => {
  await query("UPDATE notifications SET read = true WHERE user_id = $1 AND read = false", [req.auth.sub]);
  res.status(204).end();
});

/* ------------------------------------------------------------------
   Reporting (FR-14) and escalation (FR-13)
------------------------------------------------------------------ */

app.get("/api/reports/summary", requireAuth, requireRole(ADMIN), async (req, res) => {
  const { from, to } = req.query;
  const isIsoDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
  if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) {
    return res.status(400).json({ error: "from and to must be dates in YYYY-MM-DD format" });
  }
  const rangeClauses = [];
  const rangeParams = [];
  // $1 is always OPEN_STATUSES (pushed first into both queries below), so
  // range params start numbering at $2.
  if (from) {
    rangeParams.push(from);
    rangeClauses.push(`r.created_at >= $${rangeParams.length + 1}::date`);
  }
  if (to) {
    rangeParams.push(to);
    rangeClauses.push(`r.created_at < ($${rangeParams.length + 1}::date + interval '1 day')`);
  }
  const rangeWhere = rangeClauses.length ? `AND ${rangeClauses.join(" AND ")}` : "";

  const { rows: totals } = await query(
    `
    SELECT
      count(*) FILTER (WHERE status = ANY($1)) AS open,
      count(*) FILTER (WHERE status = 'Closed') AS closed,
      count(*) FILTER (WHERE status = ANY($1) AND due_date < ${TODAY_SQL}) AS overdue,
      count(*) FILTER (WHERE escalated_at IS NOT NULL AND status = ANY($1)) AS escalated
    FROM requests r
    WHERE true ${rangeWhere}`,
    [OPEN_STATUSES, ...rangeParams]
  );

  const { rows: byDept } = await query(
    `
    SELECT d.code, d.name,
      count(r.id) FILTER (WHERE r.status != 'Draft') AS received,
      round((avg(EXTRACT(EPOCH FROM (r.closed_at - r.created_at)) / 86400) FILTER (WHERE r.status = 'Closed'))::numeric, 1) AS avg_resolution_days,
      count(r.id) FILTER (WHERE r.status = ANY($1) AND r.due_date < ${TODAY_SQL}) AS overdue
    FROM departments d
    LEFT JOIN requests r ON r.target_dept_id = d.id
    WHERE true ${rangeWhere}
    GROUP BY d.id, d.code, d.name
    HAVING count(r.id) FILTER (WHERE r.status != 'Draft') > 0
    ORDER BY d.name`,
    [OPEN_STATUSES, ...rangeParams]
  );

  res.json({ totals: totals[0], byDepartment: byDept });
});

async function escalateOverdue() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT * FROM requests
       WHERE status = ANY($1) AND due_date < ${TODAY_SQL} AND escalated_at IS NULL
       FOR UPDATE`,
      [OPEN_STATUSES]
    );
    const { rows: admins } = rows.length
      ? await client.query("SELECT id FROM users WHERE role = $1 AND active = true", [ADMIN])
      : { rows: [] };
    for (const r of rows) {
      await client.query("UPDATE requests SET escalated_at = now() WHERE id = $1", [r.id]);
      await addStatusHistory(client, r.id, r.status, r.status, null, "Escalated — past due date (FR-13)");
      const focals = await focalPointsFor(client, r.target_dept_id);
      const recipients = new Set([...admins.map((a) => a.id), ...focals]);
      for (const uid of recipients) await notify(client, uid, r.id, `Request ${r.id} ("${r.title}") is overdue and has been escalated`);
    }
    await client.query("COMMIT");
    if (rows.length) console.log(`Escalated ${rows.length} overdue request(s)`);
  } catch (e) {
    await client.query("ROLLBACK");
    console.error("Escalation sweep failed", e);
  } finally {
    client.release();
  }
}

/* ------------------------------------------------------------------
   Errors + startup
------------------------------------------------------------------ */

app.use((err, req, res, next) => {
  // Expected 4xx errors (validation, permissions) aren't worth a stack trace.
  if (!err.status || err.status >= 500) console.error(err);
  // Errors we threw ourselves (err.status set) carry an intentional, safe
  // message. Anything else (e.g. a raw Postgres error) is logged above in
  // full but not echoed to the client in production, to avoid leaking
  // schema/internal details.
  const status = err.status || 500;
  const message =
    err.status || process.env.NODE_ENV !== "production"
      ? err.message || "Internal server error"
      : "Internal server error";
  res.status(status).json({ error: message });
});

// Daily sweep, called by Vercel Cron (see vercel.json). Vercel sends
// "Authorization: Bearer <CRON_SECRET>" automatically when CRON_SECRET is set
// in the project's environment variables.
app.get("/api/cron/escalate", async (req, res) => {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.authorization || "";
  const expected = `Bearer ${secret}`;
  const ok =
    secret &&
    given.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!ok) return res.status(401).json({ error: "Unauthorized" });
  await escalateOverdue();
  await purgeExpiredRateLimits();
  res.json({ ok: true });
});

// Vercel imports this file and calls the exported app per request. Run directly
// (`node server.js`, local dev or any long-lived host) it also listens on a port
// and runs the escalation sweep on a timer.
module.exports = app;

if (require.main === module) {
  const PORT = process.env.PORT || 4000;
  ensureReady()
    .then(() => {
      app.listen(PORT, () => {
        console.log(`AU Service Request API listening on :${PORT}`);
        escalateOverdue();
        setInterval(escalateOverdue, 15 * 60 * 1000); // sweep every 15 minutes
      });
    })
    .catch((e) => {
      console.error("Startup migration/seed failed:", e);
      process.exit(1);
    });
}
