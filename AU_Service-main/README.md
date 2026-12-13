# AU Service Request System

This repo has two independent deployables, each its own **Vercel project**
pointing at the same GitHub repo with a different Root Directory:

```
backend/    Express + Postgres API   → Vercel project "au-service-api"  (Root Directory: backend)
frontend/   Vite + React UI          → Vercel project "au-service"      (Root Directory: frontend)
```

The database is Neon Postgres (project `au-service-request`). Use Neon's
**pooled** connection string (host contains `-pooler`) for `DATABASE_URL`.

## Backend

```bash
cd backend
npm install
cp .env.example .env   # fill in DATABASE_URL and JWT_SECRET
npm start               # or: npm run dev
```

See `backend/README.md` for environment variables, the security model and how
the Vercel deployment works.

## Frontend

```bash
cd frontend
npm install
cp .env.example .env   # set VITE_API_URL to your backend's URL
npm run dev
```

See `frontend/README.md` for what's implemented so far.

## Deploying on Vercel

1. Create two projects from this repo (Root Directory `backend` and `frontend`).
2. Backend env vars: `DATABASE_URL`, `PGSSL=true`, `JWT_SECRET`, `CRON_SECRET`,
   `CORS_ORIGIN` (the frontend's URL), `FRONTEND_URL` (the frontend's URL).
3. Frontend env var: `VITE_API_URL` (the backend's URL). It is baked in at build
   time, so redeploy the frontend after changing it.
4. Every push to `main` redeploys both.

## Replacing your existing repo

Delete everything currently in the repo root and replace it with the
contents of this zip's `backend/` and `frontend/` folders — don't merge them
into one flat folder, since the frontend's `src/...` imports and the
backend's `require("./...")` calls both depend on the folder separation.
