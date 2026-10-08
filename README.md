# AI CRM Platform

Multi-tenant CRM for an AI agency. Next.js (App Router) + Supabase. Design and plan: `docs/superpowers/`.

## Setup

Requires Node 24+ and Docker (for local Supabase).

```bash
npm install
npx supabase start          # prints local API URL and keys
cp .env.example .env.local  # fill in the values below
npm run dev
```

`npx supabase status` re-prints the local URL and keys. Stop with `npx supabase stop`. Before the first `npm run test:e2e`, run `npx playwright install chromium`.

Deploying to a hosted Supabase project and Vercel: follow [`docs/go-live.md`](docs/go-live.md). `supabase/config.toml` is for local development only; never `supabase config push` it.

## Environment variables

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase API URL (local: `http://127.0.0.1:54321`) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key (browser-safe) |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role / secret key. Server only, never expose |
| `WORKER_SECRET` | Shared secret that authenticates calls to the sync worker (`POST /api/worker`). Without it the route answers 500 |
| `GHL_BASE_URL` | GoHighLevel API base URL. Leave empty for GHL itself; the e2e tests point it at a local mock |

`.env.local` is git-ignored. Never commit real keys.

## Scripts

| Script | Does |
| --- | --- |
| `npm run dev` / `build` | Next.js dev server / production build |
| `npm run typecheck` | `next typegen && tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit tests (`tests/unit`) |
| `npm run test:db` | pgTAP database tests (`supabase test db`, needs local Supabase) |
| `npm run test:int` | Vitest integration tests (`tests/integration`): the sync worker and its route against the local database. Needs local Supabase and `.env.local`; `GHL_BASE_URL` is forced to an address where nothing listens, so no test reaches GHL; it stops with a message when the database holds sync jobs that are not the test's |
| `npm run test:e2e` | Playwright end-to-end tests (`tests/e2e`). Playwright always starts its own dev server, with `GHL_BASE_URL` set to a local mock so that no test reaches GHL; with port 3000 taken it stops with an error, so stop your own dev server first |
| `npm run gen:types` | Regenerate `src/lib/database.types.ts` from the local database |
| `npm run demo:seed` / `demo:reset` | Build, or delete and rebuild, the local demo workspace of five sample clients for showing prospects. Refuses any database that is not local. See [`docs/demo.md`](docs/demo.md) |

## Sync worker

GHL syncs (client Settings, Sync) run as jobs, and `POST /api/worker` runs them: it takes jobs one at a time, works on each for a batch (batches get 35 seconds in all, and a GHL call still running is cut off 5 seconds later, so a run lasts about 41 seconds at most), saves where it got to, and the next run continues. It needs `Authorization: Bearer <WORKER_SECRET>` and answers `{ "processed": N }`. The host must let the route run for 60 seconds (`maxDuration`).

pg_cron calls the route every minute (migration `worker_cron`), using two Supabase Vault secrets that **each environment creates once** (SQL editor, or `npx supabase db query` locally):

```sql
select vault.create_secret('https://<public address of the app>/api/worker', 'worker_url');
select vault.create_secret('<the same value as the WORKER_SECRET of the app>', 'worker_secret');
```

To change one later: `select vault.update_secret((select id from vault.secrets where name = 'worker_url'), '<new value>');`. While either secret is missing, the cron job does nothing (no request, no error). The calls are in `net._http_response` and the runs in `cron.job_run_details`.

Local development does not need the cron job. Queue a job on the Sync screen, then call the route yourself:

```bash
curl -X POST http://localhost:3000/api/worker -H "Authorization: Bearer $WORKER_SECRET"
```

Before the first sync against a real GHL account, follow `docs/ghl-manual-check.md`.
