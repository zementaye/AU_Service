# CLAUDE.md — Working rules for this repo

This file tells Claude (or any future session) how this project is built and
how to make changes consistently. Read this before editing frontend code.

## Project shape

- `frontend/` — React + Vite app (AU Service Requests portal)
  - `src/pages/` — one file per route (SettingsPage.jsx, AdminPage.jsx, etc.)
  - `src/components/` — shared UI (Layout.jsx, NotificationsBell.jsx, Modal.jsx…)
  - `src/context/AuthContext.jsx` — auth/user state
  - `src/lib/` — api client, permissions, statuses, csv helpers
  - `src/styles/global.css` — the ONLY stylesheet; no CSS modules, no styled-components
  - `vercel.json` — SPA fallback rewrite (`/(.*)` → `/index.html`) plus
    basic security headers. Without the rewrite, any deep link or refresh on
    a client-side route (`/login`, `/reports`, etc.) 404s, because the host
    looks for a literal file at that path before React Router ever loads.
    Don't remove it, and if a different static host is ever used, port this
    rule to whatever format that host expects.
- `backend/` — Node server (`server.js`), `schema.sql`, `seed.js`,
  `api/index.js` (Vercel entry: re-exports the Express app) and
  `vercel.json` (rewrite everything to that function, region, daily cron).
  Frontend and backend are two separate Vercel projects on the same repo
  (Root Directory `frontend` / `backend`); Postgres is Neon.

## Design system (styles/global.css)

- All colors/spacing come from CSS variables defined in `:root` — never hardcode
  hex colors in components. Key tokens:
  - `--forest`, `--forest-light`, `--forest-tint` — primary brand green
  - `--gold`, `--gold-strong`, `--gold-tint` — accent
  - `--ink`, `--ink-soft`, `--ink-faint` — text
  - `--surface`, `--surface-sunken`, `--bg`, `--line`, `--line-strong`
  - `--radius-sm/md/lg`, `--shadow-card`, `--shadow-pop`
- Dark mode: `:root[data-theme="dark"]` in `global.css` overrides the same
  tokens (toggle: `components/ThemeToggle.jsx`, helper: `lib/theme.js`). Never
  hardcode a color — if a new component needs one that has no token, add the
  token to BOTH `:root` and the dark block. Use `--brand-ink` (not `--forest`)
  for brand-green TEXT and `--chrome` for solid green bars/panels, because
  `--forest` lightens in dark mode.
- Fonts: `--font-display` (Fraunces, headings), `--font-body` (Inter),
  `--font-mono` (IBM Plex Mono).
- Buttons: use `.btn` + a modifier (`.btn-primary`, `.btn-gold`, `.btn-ghost`,
  `.btn-danger`), optionally `.btn-sm`.
- Cards: use `.card` + `.card-pad` for padded content cards. (`.card` alone has
  no padding — always pair it with `.card-pad` unless you're deliberately
  building a custom layout like `.settings-card`.)
- Forms: `.field` wraps a `label` + `.input`/`.select`/`.textarea`.
- Icon buttons in the header (settings gear, notifications bell) share the
  `.notif-bell` base class for sizing/hover background, plus their own class
  (`.settings-btn`, and the bell's own icon span `.notif-bell-icon`) for
  distinct hover animations. When adding a new header icon button, follow this
  pattern rather than inventing new one-off styles.
- Icons are unicode/emoji glyphs (⚙ 🔔 ☰ ＋ ▤), not an icon library — stay
  consistent with that rather than pulling in SVG icon sets.

## Conventions to follow when editing

1. Keep everything in `global.css` — don't introduce new stylesheets or
   inline `<style>` blocks for anything reusable. Small one-off layout
   tweaks via `style={{ ... }}` in JSX are fine (the existing code already
   does this for spacing).
2. Match existing naming: kebab-case CSS classes, PascalCase components.
3. Any new interactive element (button, link) should have a `transition` on
   the properties it animates and respect `:hover` **and** `:focus-visible`
   together — don't animate only on mouse hover.
4. Keep animations short and subtle (150–650ms), consistent with what's
   already in the file (`bell-ring`, `settings-in`, `notif-pop`, `banner-in`).
5. Before adding a new card/page, check `pages/*.jsx` for an existing pattern
   to copy (`page-header` + `eyebrow` + `page-title` + `page-sub`, then one or
   more `.card.card-pad` blocks).
6. Don't touch `backend/` unless the task explicitly requires an API change —
   most UI requests only need `frontend/src`.
7. No email provider is configured (see `backend/.env.example`). Anything
   that would normally send an email (password reset, notifications, etc.)
   should `console.log` the content/link instead and, outside production,
   return it in the API response for dev convenience (see
   `POST /api/auth/forgot-password`'s `devResetLink` pattern) rather than
   silently doing nothing.
8. Never store a security token (reset tokens, invite tokens, etc.) in
   plaintext — hash it (SHA-256 is fine for this, see `hashResetToken` in
   `server.js`) before writing to the database, and only ever compare
   hashes. Give every such token an expiry column and check it server-side.
9. New unauthenticated pages (forgot/reset password, etc.) go in
   `frontend/src/App.jsx` as top-level `<Route>`s outside `ProtectedRoute`/
   `AdminRoute`, and should reuse `.login-wrap` / `.login-art` /
   `.login-card` from `LoginPage.jsx` for a consistent look rather than
   inventing new page chrome.

10. **Identity comes from the database, never the token.** `requireAuth`
    (`backend/auth.js`) reloads role/department/active on every request.
    A 401 with `code: "TOKEN_INVALID"` is the ONLY thing that signs the user
    out (`lib/api.js`). Wrong-password errors must never use that code and
    must not be a bare 401 on an authenticated route (use 400).
11. **Request access goes through `canView()` in `server.js`.** Any new route
    that returns or modifies a request by id must call it and answer 404 (not
    403) when it fails. Drafts are private to the author and Super Admin.
12. **User-supplied URLs are never rendered as links unchecked.** Validate with
    `attachmentProblem()` on the server and `attachmentKind()`
    (`frontend/src/lib/attachments.js`) in the UI. `javascript:` / `data:text/html`
    links are how a request becomes an attack on whoever opens it.
13. **List endpoints return summaries.** `GET /api/requests` omits
    `attachment_url` (base64, up to ~5 MB each) and returns `has_attachment`;
    only the detail endpoint returns the file. The API caps `limit` at 100,
    so anything that needs "all rows" (CSV export) must loop over pages.
14. **One rate limiter per sensitive route**, successful attempts not counted,
    counters in Postgres (not memory), and `trust proxy` stays set — otherwise
    every user shares one IP bucket.
15. **"Today"/"overdue" use `TODAY_SQL`** (`APP_TIMEZONE`, default
    Africa/Addis_Ababa), never `current_date` or the server's UTC clock.
16. **Validate input before it reaches Postgres.** Enum values, UUIDs, dates
    and text lengths are checked up front so bad input is a 400, not a 500.
17. Spreadsheet exports must go through `downloadCsv` (it neutralizes cells
    starting with `= + - @`).

18. **Serverless rules (Vercel).** The backend runs as short-lived
    functions: no `setInterval`/background timers (use the cron route in
    `vercel.json`), no in-memory state that must be shared (rate limits live in
    Postgres via `rateLimitStore.js`), keep the DB pool tiny and use Neon's
    pooled connection string, and remember Vercel rejects request bodies over
    4.5 MB (attachments are capped at 3 MB for that reason). `server.js` must
    keep exporting the app and only `listen()` when run directly.
19. `VITE_API_URL` is baked in at build time. After changing it (or the
    backend's URL), redeploy the frontend. The backend's `CORS_ORIGIN` must
    list the frontend's exact origin.

## How this repo gets updated in this workflow

The person works from an uploaded zip, asks for changes, and gets a
re-zipped project back. Chat history and session notes for that workflow are
kept in `CHAT_HISTORY.md` at the repo root — append to it, don't overwrite it.

## RULE: name every delivered zip uniquely — describe the fix, not the date

Never deliver the zip as a bare `AU_Service-main.zip` — the browser appends
`(1)`, `(2)`, etc. on repeat downloads to the same folder, and then the
PowerShell block has to guess which one is current. Suffix it with a short
kebab-case description of what that delivery changed instead of a
timestamp: `AU_Service-main_<what-was-fixed>.zip`, e.g.
`AU_Service-main_animated-header-icons.zip`,
`AU_Service-main_requests-pagination.zip`,
`AU_Service-main_reports-date-filter.zip`. Keep it to a few words, no
spaces (use hyphens). This still makes "grab the newest one" scriptable via
`LastWriteTime` (see the push block below) since a new description means a
new filename each time — just don't reuse the exact same description twice
in one session, or the `(1)`/`(2)` problem comes back.

## RULE: pushing the zip to GitHub — always give one PowerShell block

When the person needs to get an updated zip onto GitHub, give them a single
copy-pasteable PowerShell block that goes all the way from unzipping to
pushing — never split it into "first do X, then run this other script."
Base it on this template (adjust the glob pattern / repo folder name /
remote / branch to match the actual delivered zip and repo). It finds the
most recently downloaded zip automatically, so it keeps working even with
the `(1)`/`(2)` suffixes Windows adds on repeat downloads, and always
extracts into the SAME fixed destination folder (not one named after the
timestamped zip) so `.git` persists across sessions instead of the
fresh-`.git`-every-time problem from before:

```powershell
# --- 0. Go to the folder where the zip was downloaded ---
cd $HOME\Downloads

# --- 1. Find the newest matching zip (handles (1)/(2) suffixes) and unzip
#        into a FIXED destination folder name, not the zip's own name ---
$destName = "AU_Service-main"
$zip = Get-ChildItem ".\AU_Service-main*.zip" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Expand-Archive -Path $zip.FullName -DestinationPath ".\$destName" -Force

# --- 2. Flatten if the zip has one top-level folder inside itself ---
$inner = Get-ChildItem ".\$destName"
if ($inner.Count -eq 1 -and $inner[0].PSIsContainer) {
    Move-Item "$($inner[0].FullName)\*" ".\$destName" -Force
    Remove-Item $inner[0].FullName -Recurse -Force
}
cd ".\$destName"

# --- 3. Git init (skip init/checkout if .git already exists) ---
if (-not (Test-Path ".git")) {
    git init
    git checkout -b main
}

# --- 4. Remote (add if missing, update if it already exists) ---
if ((git remote) -contains "origin") {
    git remote set-url origin https://github.com/zementaye/AU_Service.git
} else {
    git remote add origin https://github.com/zementaye/AU_Service.git
}

# --- 5. Stage, commit, push ---
git add -A
git commit -m "Update from Claude session"
git push -u origin main
```

Notes to carry along with this block whenever it's given:
- If `running scripts is disabled` shows up first, that's execution policy,
  not this block — `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass`
  fixes it for the current terminal session only.
- HTTPS pushes prompt for a GitHub Personal Access Token, not the account
  password (unless Git Credential Manager / SSH is already configured).
- If `git push` is rejected as non-fast-forward AND `git init` in this run
  said "Initialized empty Git repository" (i.e. there was no existing
  `.git` to skip past), the local folder lost its git history since the
  last push — most likely the Downloads folder got wiped/re-extracted
  between sessions. Since the delivered zip is always the full cumulative
  project (a superset of whatever's already on GitHub, never a diff), the
  fix is simply `git push -u origin main --force` — nothing is lost. Longer
  term, tell the person to stop re-extracting into Downloads each time
  (which often gets cleared) and instead keep one persistent working copy
  (e.g. `C:\Projects\AU_Service`) so `.git` survives between sessions and
  pushes stay incremental.
- If `git push` is rejected as non-fast-forward for any OTHER reason
  (remote has commits from elsewhere, e.g. someone else pushed, or an
  auto-created README, and the local `.git` DID already exist before this
  run), the fix is `git pull origin main --allow-unrelated-histories` then
  push again — don't force-push in this case, since local isn't guaranteed
  to be a superset.
- `git commit` will report "nothing to commit" harmlessly if the zip's
  contents didn't actually change since the last push — that's not an error.
