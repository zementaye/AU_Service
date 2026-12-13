# AU Service Request — Backend

Express + Postgres API. Deploys to Vercel as a single serverless function (`api/index.js`, configured by
`vercel.json`); also runs as a normal long-lived server with `npm start`.

## Setup

```bash
npm install
cp .env.example .env   # fill in DATABASE_URL and JWT_SECRET
npm start              # or: npm run dev
```

On boot the server runs `ensureSchema` (creates the schema on an empty database, otherwise applies the
idempotent migrations in `migrate.js`). Set `SEED_DEMO_DATA=true` locally to create 10 demo accounts
(shared password printed in the log) — never leave it on in production.

## Environment

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (required) |
| `JWT_SECRET` | Token signing secret (required) |
| `CRON_SECRET` | Protects `GET /api/cron/escalate`. Set it in Vercel; Vercel Cron sends it automatically |
| `PGSSL` | `true` for hosted Postgres (Neon etc.) |
| `CORS_ORIGIN` | Comma-separated allowed frontend origins. Unset = any origin; set it in production |
| `FRONTEND_URL` | Used to build password-reset links |
| `APP_TIMEZONE` | IANA zone used to decide "today" / "overdue" (default `Africa/Addis_Ababa`) |
| `SEED_DEMO_DATA` | Demo accounts, local/demo only |

## Roles

`Staff` (requester) · `Focal Point` (reviews/assigns for its department) · `Handler` (completes assigned work) ·
`Super Admin` (everything).

## Security model — keep these true when editing `server.js`

- **Identity comes from the database, not the token.** `requireAuth` reloads role, department and `active` on every
  request, so deactivating or demoting someone takes effect immediately. Bad/expired/inactive sessions return
  `401` with `code: "TOKEN_INVALID"`; the frontend signs the user out only for that code. Wrong credentials are
  never `TOKEN_INVALID` (login uses a plain 401, change-password uses 400).
- **Request visibility** is decided by `canView()` (author, sending dept, receiving dept, assigned handler, Super
  Admin; drafts only the author and Super Admin). Use it on every route that returns or touches a request by id and
  answer `404`, not `403`.
- **Attachments** are validated by `attachmentProblem()` (http/https links or base64 uploads of allow-listed MIME
  types only). The list endpoint never returns `attachment_url`; it returns `has_attachment`.
- **Rate limits** are one limiter per sensitive route (`loginLimiter`, `forgotLimiter`, `resetLimiter`,
  `passwordChangeLimiter`); successful logins don't count. Counters are stored in Postgres (`rate_limits`, via `rateLimitStore.js`) so
  they hold across serverless instances. `trust proxy` is set to 1 (one proxy in front).
- **Dates**: use `TODAY_SQL` / `todayInAppTz()`, never `current_date`, so "overdue" follows `APP_TIMEZONE`.
- **No email provider yet.** Reset links are logged (and returned outside production). Meanwhile a Super Admin can
  set a temporary password via `POST /api/users/:id/reset-password` (Admin → Users → Reset).

## Running on Vercel

- `vercel.json` rewrites every path to `api/index.js`, which exports the Express app from `server.js`.
  Run directly (`node server.js`) the same file listens on a port instead.
- **No background timers.** Serverless functions sleep between requests, so the overdue-escalation sweep is a
  Vercel Cron job: `GET /api/cron/escalate` once a day at 05:00 UTC (08:00 Addis Ababa). The Hobby plan allows
  one cron run per day, which is enough because "overdue" is judged by due *date*. The endpoint also clears old
  rate-limit rows and requires `Authorization: Bearer $CRON_SECRET`.
- **Migrations run lazily:** the first API request on each cold instance calls `ensureSchema` (idempotent).
- **Request bodies are capped at 4.5 MB by Vercel**, so attachments are limited to 3 MB (base64 adds ~33%).
  Larger files need object storage (e.g. Vercel Blob) instead of base64 in Postgres.
- Functions run in `fra1` (Frankfurt) next to the Neon database. Keep `DATABASE_URL` on the pooled host.
- Password-reset links are written to the function logs (Vercel → project → Logs) because no email provider is
  wired up; a Super Admin can also set a temporary password (Admin → Users → Reset).

## Escalation on a long-lived server

When run with `npm start`, `escalateOverdue()` also runs every 15 minutes inside the process.
