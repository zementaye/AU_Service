# Chat history / session log

Append-only log of work done on this repo through Claude chat sessions.
Newest entries at the bottom.

---

## Session 1 — 2026-08-21

**User uploaded:**
- Screenshot of the Settings page (account settings / change password form)
- Screenshot of the header icon cluster (settings gear, notification bell,
  Sign out button)
- `AU_Service-main.zip` — the full project

**Request 1:** "Cool now lets edit these buttons to make them animated like
when we hover on setting it should spin or something and also the setting ui"

**Changes made:**
- `frontend/src/styles/global.css`
  - Sign-out button (`.logout-btn`): hover now lifts slightly + brightens
    border, with a proper transition.
  - Settings gear (`.settings-btn` new class, layered onto existing
    `.notif-bell`) and notification bell (`.notif-bell`): both get a gold
    background highlight on hover/focus. Gear icon spins 180° on hover/focus.
    Bell icon plays a "ring" wiggle keyframe animation on hover/focus.
    Unread-count badge (`.notif-dot`) now pops in with a small bounce.
  - Settings page: fixed a missing-padding bug (`.card` was used without
    `.card-pad`), added `.settings-card` (fade/slide-in on mount, hover
    shadow lift), `.settings-profile` / `.settings-avatar` (avatar circle
    with initials, scales up slightly on hover), `.settings-name` /
    `.settings-email`, `.settings-section-sub`, banner slide-in animation
    for `.error-banner` / `.success-banner`, and a focus glow ring on
    `.input`.
- `frontend/src/components/Layout.jsx`
  - Settings `NavLink` (both desktop sidebar footer and mobile topbar
    instances) now has classes `notif-bell settings-btn`, and its icon span
    has class `settings-icon`.
- `frontend/src/components/NotificationsBell.jsx`
  - Wrapped the 🔔 glyph in `<span className="notif-bell-icon">` so the
    ring animation can target just the icon, not the whole button (badge
    stays un-shaken).
- `frontend/src/pages/SettingsPage.jsx`
  - Added an `initials()` helper (same pattern as `Layout.jsx`'s).
  - Replaced the plain name/email text with a `.settings-profile` header row
    (avatar + name + email), separated from the form by a divider.
  - Added a "Use at least 8 characters." subtitle under "Change password".
  - Error/success messages now render with a leading ⚠ / ✓ glyph.

**Delivered:** re-zipped project as `AU_Service-main.zip`.

**Request 2:** Use PowerShell for the unzip → push-to-git workflow, and
create two new files as part of that workflow:
1. This file (`CHAT_HISTORY.md`) — full history of the chat/session.
2. `CLAUDE.md` — project rules/conventions for future edits.

All unzip/commit/push steps should be a single PowerShell script rather than
bash — see `push-to-git.ps1` at the repo root (or wherever it was delivered
alongside the zip).

**Request 3:** `push-to-git.ps1` wasn't found — user ran it from
`C:\Users\HP\AU_Service` while the script/zip were actually in Downloads.
Explained `cd`/full-path fixes and the execution-policy bypass.

**Request 4:** Gave the real GitHub remote
(`https://github.com/zementaye/AU_Service`) and asked for one consolidated
PowerShell block — unzip through push, no separate script file — and asked
for it to be saved as a standing rule.

**Change made:** added a "RULE: pushing the zip to GitHub" section to
`CLAUDE.md` with the canonical copy-pasteable PowerShell block (unzip →
flatten → git init → remote → commit → push), plus the execution-policy,
PAT, and non-fast-forward notes that go with it. Future sessions should pull
that block from `CLAUDE.md`, filling in the current zip name / repo URL /
branch, rather than re-deriving it.

**Request 5:** User pushed successfully (with a real merge-conflict resolve
along the way — kept local `Layout.jsx`, `NotificationsBell.jsx`,
`SettingsPage.jsx`, `global.css` via `checkout --ours`, since GitHub already
had an earlier version of the repo). Then asked "what can we add/improve on
the site?" — reviewed the rest of the codebase (all pages, `lib/api.js`,
`lib/permissions.js`, `lib/statuses.js`, `AttachmentField.jsx`,
`backend/server.js` routes) and proposed a prioritized list: forgot-password
flow, request-list pagination, attachment storage (base64-in-Postgres → S3),
skeleton loaders, Reports trend chart, search highlighting, dark mode, email
notifications, accessibility pass, CSV date-range filter.

**Request 6:** "Work on them in batches." Confirmed no new npm dependencies
are installed on either side (`frontend/package.json` / `backend/package.json`
checked) — everything below was built with what's already in the project, no
`npm install` needed.

**Batch 1 — frontend polish (done):**
- `frontend/src/styles/global.css`
  - New skeleton-loader classes (`.skeleton`, `.skeleton-line`,
    `.skeleton-card`, `.skeleton-list`, `.skeleton-stats-row`,
    `.skeleton-table-row`) with a shimmer keyframe animation.
  - New `.password-field-wrap` / `.password-toggle` for the show/hide
    password button.
  - New `.search-result-count` and `mark.search-highlight` for the requests
    list search.
- `frontend/src/pages/LoginPage.jsx` — added a Show/Hide toggle on the
  password field.
- `frontend/src/pages/SettingsPage.jsx` — added a single "Show/Hide
  passwords" toggle that controls all three password fields at once.
- `frontend/src/pages/RequestsListPage.jsx` — loading state now renders 4
  skeleton request-card shapes instead of a bare spinner; added a result
  count line ("N results for '...'") when search/status filters are active;
  passes `searchTerm` down to `RequestCard` for match highlighting.
- `frontend/src/components/RequestCard.jsx` — added `highlightMatch()` and
  wraps matches in the request ID and title with `<mark>` when a
  `searchTerm` prop is passed.
- `frontend/src/pages/ReportsPage.jsx` — loading state now renders skeleton
  stat cards + skeleton table rows instead of a bare spinner. (Note: this
  page already had a `DeptBarChart` component with its own `.bar-chart` CSS
  — no new chart was needed, just better loading state.)
- `frontend/src/pages/RequestDetailPage.jsx` — loading state now renders a
  skeleton back-link + header card + comments card instead of a bare
  spinner.

**Delivered:** re-zipped project as `AU_Service-main.zip`.

**Still queued (next batches, not started):**
- Batch 2 — backend: pagination for `/api/requests`, forgot-password flow
  (needs an SMTP/email decision from the user — no email lib installed yet).
- Batch 3 — attachment storage migration to object storage (needs a
  storage provider decision — S3, R2, etc. — before implementation).
- Batch 4 — dark mode theme, accessibility pass, Reports CSV date-range
  filter, email notifications on request status change.

**Request 7:** "next batch" (no answer given yet on the SMTP/storage
decisions from Batch 2/3, so picked the items that don't need one).

**Batch 2 — pagination + report date filter (done):**
- `backend/server.js`
  - `GET /api/requests` — replaced the hardcoded `LIMIT 200` with real
    `limit`/`offset` query params (limit capped 1–100, default 50).
    Response shape changed from a bare array to
    `{ requests, hasMore, offset, limit }` (fetches `limit + 1` rows to
    derive `hasMore` without a separate `COUNT(*)`).
  - `GET /api/reports/summary` — added optional `from`/`to` query params
    (inclusive date range on `created_at`) applied to both the totals query
    and the by-department query.
- `frontend/src/lib/api.js`
  - `listRequests()` — now allows falsy-but-defined values through (only
    filters out `undefined`/`""`) so `offset: 0` isn't dropped.
  - `reportsSummary(params)` — now takes `{ from, to }` and builds a query
    string.
- `frontend/src/pages/RequestsListPage.jsx`
  - Added `PAGE_SIZE = 50`, `hasMore`/`loadingMore` state, and a `loadMore()`
    fetcher; a "Load more" button appears under the list when there's another
    page. Filter/search/scope/sort changes still reset to page 1.
  - CSV export (`handleExport`) now fetches its own fresh batch (up to 2000
    rows matching the current filters) instead of exporting only what's
    loaded on screen, so export isn't silently truncated by pagination.
  - Known limitation carried into a code comment: "Needs my action" filters
    client-side over whatever's loaded so far, and the sort dropdown only
    sorts loaded rows — both are page-local, not global, until an item is
    loaded via "Load more".
- `frontend/src/pages/ReportsPage.jsx`
  - Added a `DateRangeFilter` component (From/To date inputs + "Clear
    range") wired into `useEffect` so changing the range re-fetches the
    summary. Shown on the loading, error, and loaded states alike so it's
    never hidden. Export filename now includes the active range.

**Delivered:** re-zipped project as `AU_Service-main.zip`.

**Still queued:**
- Forgot-password flow — still waiting on an SMTP/email provider decision.
- Attachment storage migration — still waiting on a storage provider
  decision (S3, R2, etc.).
- Dark mode theme, accessibility pass, email notifications on status change.

**Request 8:** Push failed again with `[rejected] main -> main (fetch first)`
— this time because the local `.git` had been lost entirely (the run's
output showed `Initialized empty Git repository`, meaning the Downloads
folder had been wiped/re-extracted since the last successful push, not
reused). Since the delivered zip is always cumulative (superset of what's
already on GitHub), resolved with `git push -u origin main --force` rather
than a merge. Added a note to the `CLAUDE.md` push-rule section
distinguishing this case (force-push is safe) from a genuine "remote has
independent changes" non-fast-forward (merge via
`--allow-unrelated-histories` instead) — and a recommendation that the user
stop re-extracting into Downloads each time and instead keep one persistent
working folder so `.git` survives between sessions.

**Request 9:** "rename the zip every time or else when i download it
becomes (2) (3) etc." Added a "RULE: name every delivered zip uniquely"
section to `CLAUDE.md` — every delivered zip now gets a
`_YYYYMMDD-HHMMSS` timestamp suffix instead of a bare
`AU_Service-main.zip`. Updated the push-block template in the same file to
find the newest matching zip by glob + `LastWriteTime` instead of assuming
a fixed filename, and to always extract into a fixed destination folder
name regardless of the zip's own name, so `.git` keeps persisting across
sessions.

**Request 10:** "for the zip file name them the actual name + what we fixed
leave the date" — replace the timestamp suffix with a short kebab-case
description of the change instead. Updated the "RULE: name every delivered
zip uniquely" section in `CLAUDE.md` accordingly:
`AU_Service-main_<what-was-fixed>.zip` (e.g.
`AU_Service-main_zip-naming-convention.zip` for this delivery), no date.

**Request 11:** "Checked it we dont have a forgot password section" —
built the forgot-password flow (still stubbed on email, per the earlier
open decision — logs the reset link server-side and returns it in the API
response outside production, rather than sending a real email).

**Forgot-password flow (done):**
- `backend/schema.sql` — added `reset_token_hash TEXT` and
  `reset_token_expires_at TIMESTAMPTZ` to the `users` table for fresh
  installs.
- `backend/migrate.js` — same two columns added as idempotent
  `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` migrations for existing
  databases.
- `backend/.env.example` — documented `FRONTEND_URL` (used to build the
  reset link) and a note that no email provider is wired up yet.
- `backend/server.js`
  - `crypto` (Node built-in, no new dependency) for token generation/hashing.
  - `POST /api/auth/forgot-password` — rate-limited (reuses
    `authAttemptLimiter`), always returns the same generic message whether
    or not the email exists (no user-enumeration), generates a random
    token (only the SHA-256 hash is stored, 1-hour expiry), and
    console.logs the reset link. Outside production, the response also
    includes `devResetLink` so the flow is testable without an email
    provider.
  - `POST /api/auth/reset-password` — rate-limited, validates the token
    hash + expiry + `newPassword` length, updates `password_hash`, clears
    the reset token fields.
- `frontend/src/lib/api.js` — added `forgotPassword(email)` and
  `resetPassword(token, newPassword)`.
- `frontend/src/pages/ForgotPasswordPage.jsx` (new) — email form, shows the
  generic confirmation message and (dev-only) a direct link when
  `devResetLink` is present.
- `frontend/src/pages/ResetPasswordPage.jsx` (new) — reads `?token=` from
  the URL, new/confirm password fields (reuses `.password-field-wrap` /
  `.password-toggle` from the earlier batch), redirects to `/login` after
  a successful reset.
- `frontend/src/App.jsx` — added `/forgot-password` and `/reset-password`
  routes (both public, outside `ProtectedRoute`).
- `frontend/src/pages/LoginPage.jsx` — added a "Forgot password?" link
  under the password field.

**Still queued:**
- Wire a real email provider into `forgot-password` when one is chosen
  (SendGrid, Mailgun, SMTP, etc.) — replace the `console.log` in
  `POST /api/auth/forgot-password` with an actual send, and stop returning
  `devResetLink` once that's live.
- Attachment storage migration — still waiting on a storage provider
  decision (S3, R2, etc.).
- Dark mode theme, accessibility pass, email notifications on status change.


**Request 12:** Uploaded a screenshot of the deployed login page
(`au-service-e66w.onrender.com/login`) pointing out the empty center-left
space in the dark green art panel, asked for a logo there — animated,
rotating, tilting away from the cursor on hover — and for the sidebar/topbar
"Sign out" button to ask for confirmation instead of signing out instantly.

**Login art panel + sign-out confirmation (done):**
- Discovered `frontend/public/au-emblem.png` (the AU seal, white-on-transparent,
  68×60) was already in the project but unused on the auth pages — `Layout.jsx`
  already used it in the sidebar/topbar, `LoginPage.jsx` was still rendering
  a plain "AU" text div instead.
- `frontend/src/components/LoginArtPanel.jsx` (new) — extracted the shared
  dark-green art panel (brand row + centered emblem + quote) used by Login,
  Forgot Password, and Reset Password so the tilt logic isn't duplicated
  three times. Takes a `quote` prop.
  - The centered emblem spins continuously via a CSS keyframe
    (`login-emblem-spin`, 42s linear infinite) and, on `mousemove` over its
    stage, tilts on 3D `rotateX`/`rotateY` calculated from cursor position
    relative to center — signed so the edge nearest the cursor dips AWAY
    (into the screen) rather than the more common "tilt toward cursor"
    effect. Resets smoothly on `mouseleave`. Respects
    `prefers-reduced-motion: reduce` (spin + tilt transition both disabled).
- `frontend/src/styles/global.css` — added `.login-emblem-stage` (provides
  `perspective`), `.login-emblem-wrap` (receives the JS-driven tilt
  transform, transitions smoothly), `.login-emblem` (the spinning image),
  `@keyframes login-emblem-spin`, and the reduced-motion override.
- `frontend/src/pages/LoginPage.jsx`, `ForgotPasswordPage.jsx`,
  `ResetPasswordPage.jsx` — all three now render `<LoginArtPanel quote="…" />`
  instead of a hand-rolled `.login-art` block with plain "AU" text.
- `frontend/src/components/Layout.jsx` — both "Sign out" buttons (desktop
  sidebar footer + mobile topbar) now open a confirmation `<Modal>` (reusing
  the existing `Modal` component and `.modal-actions` pattern from
  `RequestDetailPage.jsx`) instead of calling `logout()` directly. Modal
  copy: "You'll need to sign back in to access your requests." with
  Cancel / Sign out (`btn-danger`) actions.

**Delivered:** re-zipped project as `AU_Service-main_animated-logo-signout-confirm.zip`.

**Request 13:** Screenshot of `au-service-e66w.onrender.com/login` showing a
bare "Not Found" page. Diagnosed as a static-host SPA fallback issue, not an
app bug: the deployed frontend has no `_redirects`/rewrite rule anywhere in
the repo, so Render's static host 404s on any deep link or refresh to a
client-side route (`/login`, `/reports`, `/reset-password`, etc.) instead of
serving `index.html` and letting React Router take over.

**Fix (done):**
- `frontend/public/_redirects` (new) — `/* /index.html 200`, the same
  redirect-file format Render's static hosting supports (shared with
  Netlify). Vite copies `public/` contents to the build output root as-is,
  so this ships with the next deploy automatically.
- `CLAUDE.md` — documented this in "Project shape" so it doesn't get
  deleted/missed later, and noted the frontend has no `render.yaml` of its
  own (it was provisioned manually as a Render static site, only the
  backend API has one).

**Still needed from the user's side (can't be done from here):** push this
commit, then either wait for Render's auto-deploy (if the static site is
connected to auto-deploy on push) or manually trigger "Deploy latest
commit" in the Render dashboard for the frontend static site — the fix only
takes effect after a fresh build picks up the new `_redirects` file.

**Delivered:** re-zipped project as `AU_Service-main_spa-redirect-fix.zip`.

**Still queued:**
- Wire a real email provider into `forgot-password` when one is chosen.
- Attachment storage migration — still waiting on a storage provider
  decision (S3, R2, etc.).
- Dark mode theme, accessibility pass, email notifications on status change.

**Request 14:** Screenshot of the emblem showing it's blurry at display size,
asked for it to rotate left-to-right instead, and to find a better-pixel
version of the same image.

**Emblem rotation + resolution (partially done):**
- `frontend/public/au-emblem.png` — resampled from the original 68×60
  source up to 480×424 using a supersample-then-downsize technique (scale
  16x with Lanczos, Gaussian blur to kill jagged/aliased edges, resize back
  down, slight alpha contrast boost). Smoother than a raw browser stretch,
  but this is a ceiling, not a fix — no resampling can recover detail that
  was never in a 68×60 source. Flagged to the user that Claude has no
  image-download capability (`web_fetch` explicitly rejects image content;
  `image_search` only displays pictures to the user, doesn't return files
  Claude can save) — a genuinely sharp replacement needs the user to
  download the official asset themselves (au.int/en/about/symbols, or the
  Wikimedia Commons vector `File:Flag_of_the_African_Union.svg`) and upload
  it here for processing.
- `frontend/src/styles/global.css` — replaced the flat `rotate()` spin
  (`login-emblem-spin`, spun like a coin lying face-up) with a `rotateY()`
  swivel (`login-emblem-sway`, 9s ease-in-out infinite, -34deg to 34deg and
  back) so it visibly turns left-to-right on its vertical axis, like a coin
  being rotated between two fingers. Self-contained `perspective(700px)`
  inside the keyframe's own transform value so it doesn't depend on the
  ancestor 3D context. Composes with the existing cursor-tilt effect on
  `.login-emblem-wrap` (different element, so no conflict).

**Delivered:** re-zipped project as `AU_Service-main_emblem-sway-animation.zip`.

**Still queued:**
- A genuinely higher-resolution `au-emblem.png` — waiting on the user to
  supply a source image.
- Wire a real email provider into `forgot-password` when one is chosen.
- Attachment storage migration — still waiting on a storage provider
  decision (S3, R2, etc.).
- Dark mode theme, accessibility pass, email notifications on status change.

## Session: self-ping to prevent Render spin-down

Added a self-ping keepalive to `backend/server.js`:
- Pings `${RENDER_EXTERNAL_URL}/health` every 10 minutes via `setInterval`.
- `RENDER_EXTERNAL_URL` is set automatically by Render on deployed web
  services and is absent locally, so this is a no-op outside Render — no
  new env var needed.
- Uses Node's built-in `https` module (no new dependency).

## Session: add AU Commission departments/directorates from org chart image

Added 12 departments (screenshot listed "AU Commission Departments" +
"AUC Directorates & Special Units"):
- Cabinet of the Chairperson (CCP), Cabinet of the Deputy Chairperson (CDCP)
- Citizens and Diaspora (CIDO), Conference Management and Publications (CMP)
- Internal Audit (IAD), Information and Communication (DIC)
- Medical and Health Services (MHS), Peace Fund Secretariat (PFS)
- Women, Gender and Development (WGD)
- Partnerships Management and Resource Mobilisation (PMRM)
- Intelligence and Security Committee (ISC), NEPAD Coordination Unit (NEPAD)

Skipped as duplicates of departments already in the table (same body, just
worded differently in the screenshot) — flag to the user in case any of
these should actually be split out separately:
- "Administration & Human Resources" -> existing AHRM
- "Legal Counsel" -> existing OLC (Office of Legal Counsel)
- "Programming, Budget, Finance & Accounting" -> existing PBFA
- "Strategic Planning" -> existing SPPMERM
- "Protocol Services" -> existing PHCR (Protocol and Host Country Relations)

All new rows use type 'Administrative' (matches the AdminPage.jsx
DEPT_TYPES dropdown options — the screenshot/schema.sql's existing 'Policy'
type isn't one of the three selectable there, so avoided introducing a
4th ad hoc type value).

Added the same 12 rows as an idempotent `INSERT ... ON CONFLICT (id) DO
NOTHING` in migrate.js, since schema.sql's seed INSERT only runs on a
brand-new database — the already-deployed Render DB needed this migration
path to actually pick the rows up on next deploy.

## Session: temp deploy-check banner

Added a bright pink "🚀 DEPLOY TEST" banner at the very top of App.jsx,
outside auth (visible on /login too, no need to sign in to check it).
Purpose: verify pushes are actually reaching the live Render static site
after the auto-deploy connection issues. REMOVE this once confirmed —
it's inline-styled and self-contained, just delete the sticky div block
right after the BrowserRouter opening tag in App.jsx.

## Session: dark mode, accessibility pass, deploy-banner removal (2026-10-19)

**Request:** uploaded `AU_Service-main_4.zip`; "Things to add and improve on and
lets run it and test locally and follow my claude.md rules."

**Housekeeping:** the zip contained two copies of the project (outer
`AU_Service-main/` and a nested `AU_Service-main/AU_Service-main/`). The nested
copy was the newer one (12 added departments, Render self-ping, the temp
deploy banner), so it was used as the base and delivered flattened. The older
outer copy is not included.

**Changes (frontend only, per CLAUDE.md rule 6):**
- `frontend/src/App.jsx` — removed the pink "DEPLOY TEST" banner (it was marked
  TEMP; the deploy pipeline was already confirmed working).
- Dark mode
  - `frontend/src/styles/global.css` — new `:root[data-theme="dark"]` token
    block; new tokens `--chrome` (sidebar/topbar/login art/toast stay deep
    green), `--brand-ink` (brand green as TEXT, lightens in dark),
    `--status-completed-line`, `--status-rejected-line`, `--overlay`; replaced
    the last hardcoded hex borders and `color: var(--forest)` text usages with
    tokens; `.theme-toggle` / `.theme-icon` (shares `.notif-bell`, has hover +
    `:focus-visible` motion, 450ms).
  - `frontend/src/lib/theme.js` (new) — get/set/apply theme, `localStorage`
    key `au-theme`, falls back to the OS setting.
  - `frontend/src/components/ThemeToggle.jsx` (new) — ☾/☀ header icon button
    (`aria-pressed`), added next to the gear in both the desktop sidebar and
    mobile top bar of `Layout.jsx`. Follows OS changes live until the user picks.
  - `frontend/index.html` — tiny pre-paint script so there is no light flash.
- Accessibility pass
  - `Layout.jsx` — "Skip to main content" link, `<main id="main-content">`,
    labelled `<nav>` landmarks.
  - `Modal.jsx` — focus moves into the dialog, Escape closes, Tab is trapped,
    focus returns to the opener, `aria-labelledby` on the title.
  - All error banners now `role="alert"`, success banners `role="status"`.
  - Settings "Show passwords" toggle has `aria-pressed`.
  - `.skip-link` / `.visually-hidden` helpers in `global.css`.

**Testing note:** the cloud sandbox used for this session blocks
`registry.npmjs.org` (proxy 403), so `npm install` could not run and the app
could not be started there. What WAS verified: all 28 frontend files and all
backend files pass a syntax check; the real `global.css` was rendered in
Chromium in light and dark and screenshotted. Full local run (`npm install`,
migrate, seed, dev servers) still needs doing on the user's machine.

**Still queued:** real email provider for forgot-password / status emails,
attachment storage migration (S3/R2 — needs a provider decision), a
higher-resolution `au-emblem.png` (needs a source image from the user).

## Session: audit + security/reliability fixes

Starting point: the nested copy of the zip (newer backend: self-ping, 12 extra
departments) with the pink "DEPLOY TEST" banner removed from `App.jsx`; the
older outer copy was dropped so the repo has one source of truth. Backend was
touched because every fix below required an API change (CLAUDE.md rule 6).
Verified with a 64-check integration suite against a real Postgres 16 (fresh
schema + seed) and a clean `vite build`.

**Fixed (backend):**
- One shared rate-limiter + no `trust proxy` meant ten logins from anyone locked
  the whole org out. Now `trust proxy = 1` and a separate limiter per route
  (login / forgot / reset / change-password); successful attempts don't count.
- `GET /api/requests/:id` and `POST …/comments` had no authorization (any user
  could read any request, drafts included). Added `canView()`; 404 when denied.
- Attachment URL validation (`attachmentProblem`): http(s) links or base64
  uploads of allow-listed MIME types only — closes the `javascript:` stored XSS.
- Wrong current password now returns 400 instead of 401 (it was logging users
  out). 401s carry `code: "TOKEN_INVALID"` only for genuinely bad sessions.
- `requireAuth` now loads role/department/active from the DB each request, so
  deactivation/demotion is immediate. Login no longer returns reset-token columns.
- `pool.on("error")` so an idle-connection drop can't crash the process.
- List endpoint omits `attachment_url` (returns `has_attachment`); stable
  `ORDER BY created_at DESC, id DESC`; LIKE wildcards escaped in search.
- `/accept` validates the handler (UUID, active, role Handler, receiving dept).
- Create-request: target dept must exist/be active/differ from own dept,
  category must exist, text length limits, strict due-date check.
- Bad `status` / report dates return 400 instead of 500.
- Average resolution time uses real elapsed days (was truncated to whole days).
- "Today"/overdue use `APP_TIMEZONE` (default Africa/Addis_Ababa), not UTC.
- Staff-by-department endpoint restricted to Focal Points (own dept) / Admins.
- New: `POST /api/users/:id/reset-password` (admin) — stopgap while no email
  provider exists. User create normalizes email, requires 8+ char password;
  case-insensitive unique email index (best-effort migration).
- CORS rejection is 403; baseline security headers; escalation hoists admin query.
- `backend/README.md` was a copy of the frontend README — replaced with real docs.

**Fixed (frontend):**
- Only `TOKEN_INVALID` 401s sign the user out; login page says "Your session
  ended" when that happens. Stored user is refreshed from `/api/me` on load.
- Login now returns you to the page you were heading to (route guards pass `from`).
- CSV export walks all pages (was silently capped at 100 rows); formula-injection
  guard in `csv.js`.
- Detail page renders attachments via `attachmentKind()` (never an unchecked href).
- New-request form hides your own department; length caps; link-mode validation.
- Admin → Users: "Reset" password button (modal).
- Notifications stop polling while the tab is hidden.
- "Forgot password" copy no longer promises an email that isn't sent.

**Not done / still queued:**
- Real email provider (reset + status notifications) — needs a provider choice.
- Edit/delete/withdraw drafts, reassign handler, handler "return to focal".
- Attachment storage in object storage (S3/R2) instead of base64 in Postgres.
- Server-side "Needs my action" filter (currently filters loaded pages only).
- Invalidate existing tokens when a password changes (needs a token-version column).
- Automated tests / CI (the integration suite used here was throwaway).

## Session: move from Render to Vercel (+ Neon)

Decision: drop Render. Two Vercel projects on this repo — API (Root Directory
`backend`, name `au-service-api`) and UI (Root Directory `frontend`, name
`au-service`) — and keep using the existing Neon project `au-service-request`
(eu-central-1, 13 users / 12 departments / 1 request at the time of the move;
use the pooled `-pooler` host for `DATABASE_URL`).

**Backend changes (required because serverless can't run timers or share memory):**
- `server.js` now exports the Express app and only `listen()`s when run
  directly (`require.main === module`); new `api/index.js` re-exports it and
  `vercel.json` rewrites every path to it (region `fra1`, 30 s max, daily cron).
- Migrations/optional seed moved into a lazy `ensureReady()` that runs once per
  instance before the first real request (`/health` does not need the DB).
- Escalation: the 15-minute `setInterval` stays for `npm start`, but on Vercel
  it is `GET /api/cron/escalate` (daily 05:00 UTC; Hobby allows one run/day,
  which suffices since "overdue" is by date). Guarded by `CRON_SECRET`
  (constant-time compare). It also purges expired rate-limit rows.
- Rate limiting: counters moved from process memory to Postgres
  (`rate_limits` table, `rateLimitStore.js`) — in-memory counters reset on every
  serverless instance and would have silently disabled brute-force protection.
- `db.js`: pool max 3 / 10 s idle on Vercel, 10 s connect timeout.
- Attachment cap lowered 4 MB → 3 MB (Vercel rejects bodies over 4.5 MB; base64
  adds ~33%); server `MAX_ATTACHMENT_CHARS` 4.3 M, JSON body limit 5 MB.
- Removed `render.yaml` and the Render self-ping.

**Frontend changes:** `vercel.json` (SPA rewrite + security headers, replaces
`public/_redirects`), attachment limit/copy 3 MB.

**Tested** (real Postgres 16, Express imported as a plain handler like Vercel
does, two separate server processes): cold start on an empty DB, lazy
migrate+seed, limits shared between instances, successful logins not counted,
per-IP buckets, cron auth + escalation + purge, attachment cap. 21/21 pass.
`vite build` passes.

**Blocked / pending:** Vercel's API could not link the GitHub repo ("add a Login
Connection to your GitHub account first") — must be added by the account owner
at Vercel → Account Settings → Authentication. After that: create both
projects, set env vars (backend: DATABASE_URL, PGSSL=true, JWT_SECRET,
CRON_SECRET, CORS_ORIGIN, FRONTEND_URL; frontend: VITE_API_URL), deploy.

**Heads-up on lost work:** the draft edit/delete/withdraw backend from the
previous step was written and tested in a sandbox that reset before it was
zipped, so it is NOT in this delivery. Still queued: redo it and build its UI.
Still queued from before: email provider, object-storage attachments, handler
reassign, server-side "Needs my action", token invalidation on password change.

## Session: merge Vercel move with dark mode

The Vercel zip had been built from the old nested copy and lacked the dark mode
and accessibility pass (722c72f). Merged the two three-way and removed the
duplicate `AU_Service-main/` folder. Work from this repo, not older zips.

## Session: sharpen login emblem

`frontend/public/au-emblem.png` looked blurry: it had been upscaled from a
68x60 original. Re-processed the edges and saved at 720x636. Fine detail is
still limited; replace with an official high-resolution file when available.
