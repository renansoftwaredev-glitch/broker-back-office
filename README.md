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

`npx supabase status` re-prints the local URL and keys. Stop with `npx supabase stop`.

## Environment variables

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase API URL (local: `http://127.0.0.1:54321`) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable key (browser-safe) |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role / secret key. Server only, never expose |
| `WORKER_SECRET` | Shared secret that authenticates calls to the background worker |
| `GHL_BASE_URL` | GoHighLevel API base URL |

`.env.local` is git-ignored. Never commit real keys.

## Scripts

| Script | Does |
| --- | --- |
| `npm run dev` / `build` | Next.js dev server / production build |
| `npm run typecheck` | `tsc --noEmit` (run `npm run build` or `npx next typegen` once first so route types exist) |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit tests (`tests/unit`) |
| `npm run test:db` | pgTAP database tests (`supabase test db`, needs local Supabase) |
| `npm run test:e2e` | Playwright end-to-end tests (`tests/e2e`) |
| `npm run gen:types` | Regenerate `src/lib/database.types.ts` from the local database |
