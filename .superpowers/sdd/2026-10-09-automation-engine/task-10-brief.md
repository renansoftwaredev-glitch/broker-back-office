### Task 10: Engine route, cron, maintenance, the kick, proxy and ruling 53

**Files:**
- Create: `src/app/api/engine/route.ts`, `src/lib/automation/kick.ts`, `src/lib/automation/providers.ts`, `supabase/migrations/<stamp>_engine_cron.sql`, `supabase/tests/engine_cron.test.sql`, `tests/integration/engine-route.test.ts`
- Modify: `tests/unit/admin-client-guard.test.ts` (F's guard test, ruling 54: extend its allow-list), `src/proxy.ts` (matcher), `tests/unit/proxy-matcher.test.ts`, `docs/go-live.md` (§3 Vault secrets, §6 Vercel), `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` (ruling 53), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `runEngine`, `ENGINE_BUDGET_MS`, `KICK_BUDGET_MS` (Task 9); `bearerMatches`, `failureCode` (`src/lib/sync/worker.ts`); `createAdminSupabase`.
- Produces:
  - `src/lib/automation/providers.ts` (`import "server-only"`): `liveProviders(): Providers` (returns `{}` here; each connector task adds its sender).
  - `POST /api/engine` (`src/app/api/engine/route.ts`): `export const maxDuration = 60`; `WORKER_SECRET` trimmed, missing → 500 "Engine not configured"; `bearerMatches` fails → 401; `runEngine({ admin: createAdminSupabase(), providers: liveProviders() })` → `Response.json({ events, started, steps })`; an error → 500 "Engine failed" and `console.error("engine failed", { code: failureCode(error) })`. `GET` → 405 with `Allow: POST`.
  - `kickEngine(): void` (`kick.ts`): `after(() => runEngine({ admin: createAdminSupabase(), providers: liveProviders(), budgetMs: KICK_BUDGET_MS }).catch((error) => console.error("engine kick failed", { code: failureCode(error) })))`. Intake routes call it after their commit so speed-to-lead answers within the minute (CW-2.2); the lease makes a race with the cron tick harmless (spec §4.2).
  - Migration `engine_cron`:
    - `private.call_engine_tick() returns bigint`: a copy of `private.call_sync_worker` in `20261008053927_worker_cron_trim.sql`, reading Vault `engine_url` and the existing `worker_secret`, trimmed the same way, doing nothing when either is unset (locally `engine_url` stays unset; a manual check uses `http://host.docker.internal:<this worktree's PORT>/api/engine`, never the funding app's 3000; EN6); revoke from `public, anon, authenticated, service_role`.
    - Schedule `engine-tick`: `'30 seconds'` when `(select string_to_array(extversion, '.')::int[] from pg_extension where extname = 'pg_cron') >= '{1,5}'`, else `'* * * * *'` (Verify first, below).
    - `private.engine_maintenance() returns void`, scheduled `engine-maintenance` at `'17 3 * * *'`: `ensure_event_partitions(2)`; drop `private.enrollment_events_YYYY_MM` partitions older than 13 months and delete default-partition rows older than 13 months (Decision 5); delete `messages` older than 13 months, except those of a status-only client (`private.status_only_sms`, Task 5), which are kept 5 years (F spec retention table: "call and text records, 5 years", TSR 310.5); set `payload = jsonb_build_object('match', payload->'match')` on events older than 7 days and delete processed events older than 7 days (spec §4.7); delete `cron.job_run_details` older than 7 days [A] (AE B5: Supabase does not clean it). Consent rows and `sms_suppressions` are never touched (5+ years).
  - `src/proxy.ts` matcher: add `api/engine(?:/|$)`, `api/hooks/`, `u/` and `r/` to the exclusions, beside `api/worker` and `p/`.
  - Ruling 53, inserted after ruling 52 and before F's ruling 54 (number order): "Ruling 53 (extends rulings 9 and 54): service-role code may live only in the files listed in `tests/unit/admin-client-guard.test.ts` (the test F's ruling 54 created) — besides ruling 54's files, the worker and engine routes, `src/lib/automation/kick.ts`, `src/app/api/hooks/**`, `src/app/api/oauth/**`, the public link routes `src/app/(public)/u/**` and `src/app/(public)/r/**`, `src/lib/actions/ghl.ts`, and the server-action files that must use the service role after their access check: `src/lib/actions/connections.ts` (Tasks 27, 29, 54, 70), `src/lib/actions/payments.ts` (Tasks 24, 38), `src/lib/actions/reviews.ts` (Task 31) and any later one, each added to the test's `ALLOWED` by the task that first imports the admin client; each reaches the database through `scopedDb`, except cross-client calls that return a client id or a client's due rows and touch nothing else (the engine's claim functions, `webhook_endpoint_resolve`, the `connect_invite_*` service functions, and a route's lookup of its client by subaccount, page, account or connection id); the test fails when any other file imports `@/lib/supabase/admin` — the engine runs without a user (spec 2026-10-09 §14.6) — cost if wrong: a new service-role file needs its own reviewed line in the allow-list."
- **Verify first:** in the pg_cron README (https://github.com/citusdata/pg_cron#readme) confirm that `'[1-59] seconds'` schedules exist from pg_cron 1.5; and in the hosted Supabase project (Database → Extensions) read the pg_cron version and the Postgres version (≥ 15.1.1.61, AE B2). Record both in the report.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/proxy-matcher.test.ts: add to "goes through the proxy": "/api/engines", "/api/hooksx", "/users", "/reports", "/rx"
// and to "skips the proxy": "/api/engine", "/api/hooks/in/abcdefghijklmnopqrstuvwx", "/api/hooks/twilio/status", "/u/tok", "/r/tok"
// tests/unit/admin-client-guard.test.ts (F's file): append the ruling 53 globs to its allow-list (called ALLOWED here; keep F's name); add
test("the engine's service-role files are on the allow-list", () => expect(ALLOWED).toEqual(expect.arrayContaining(["src/app/api/engine/route.ts", "src/lib/automation/kick.ts"])));
// F's existing test (no file outside the allow-list imports @/lib/supabase/admin) must keep passing
// tests/integration/engine-route.test.ts (the shape of tests/integration/worker-route.test.ts)
test("without WORKER_SECRET the route answers 500 and says nothing more", ...)
test("a wrong bearer token answers 401", ...)
test("GET answers 405 with Allow: POST", ...)
test("a right bearer runs one tick and returns its counts", ...)   // a queued contact.created event becomes a completed run
```

```sql
-- supabase/tests/engine_cron.test.sql (guard block)
select is((select count(*) from cron.job where jobname in ('engine-tick', 'engine-maintenance')), 2::bigint, 'both engine jobs are scheduled');
select is((select command from cron.job where jobname = 'engine-tick'), 'select private.call_engine_tick()', 'the tick calls the engine');
delete from vault.secrets where name in ('engine_url', 'worker_secret');   -- superuser, inside the file's transaction: a local secret cannot break the test (EN6)
select is(private.call_engine_tick(), null, 'without Vault secrets the tick does nothing');
-- (superuser creates private.enrollment_events_<now - 14 months> and <now - 12 months> partitions with a row each, a processed event 8 days old with payload, a cron.job_run_details row 8 days old)
select lives_ok($$select private.engine_maintenance()$$, 'maintenance runs');
select is((select count(*) from pg_class where relname = 'enrollment_events_' || to_char(now() - interval '14 months', 'YYYY_MM')), 0::bigint, 'a partition older than 13 months is dropped');
select is((select count(*) from pg_class where relname = 'enrollment_events_' || to_char(now() - interval '12 months', 'YYYY_MM')), 1::bigint, 'a 12-month-old partition is kept');
select is((select count(*) from private.automation_events where processed_at < now() - interval '7 days'), 0::bigint, 'processed events leave after 7 days');
select is((select count(*) from messages where id in ((select old_msg_hvac from fx), (select old_msg_funding from fx))), 1::bigint, 'a 14-month-old message is deleted, except a funding client''s, kept 5 years');
select is((select count(*) from cron.job_run_details where end_time < now() - interval '7 days'), 0::bigint, 'cron history is trimmed');
select ok(not has_function_privilege('service_role', 'private.engine_maintenance()', 'execute'), 'only the cron owner runs maintenance');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/proxy-matcher.test.ts tests/unit/admin-client-guard.test.ts`, `npm run test:int -- tests/integration/engine-route.test.ts`, `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; add to `docs/go-live.md` §3 the `engine_url` secret (`select vault.create_secret('https://<app>/api/engine', 'engine_url');`) and the check that `engine-tick` runs, and to §6 the Vercel Firewall rate-limit rules for `/api/hooks/*`, `/u/*`, `/r/*` (spec §11 Abuse), and to §6 `APP_URL=https://<app>` (EF14).
- [ ] **Step 4: Run** the same commands, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/app/api/engine/route.ts src/lib/automation/kick.ts src/lib/automation/providers.ts src/proxy.ts supabase/migrations/*_engine_cron.sql supabase/tests/engine_cron.test.sql tests/integration/engine-route.test.ts tests/unit/proxy-matcher.test.ts tests/unit/admin-client-guard.test.ts docs/go-live.md docs/superpowers/rulings/2026-10-07-core-crm-rulings.md src/lib/database.types.ts`, then `git commit -m "feat(engine): engine route on pg_cron, the kick, maintenance and retention, ruling 53"`.

---

