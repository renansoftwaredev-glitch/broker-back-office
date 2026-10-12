# Final E1 review — B: engine runtime (TypeScript)

Base 20282ad (main), head 5a7c3b6. Read in the frozen copy `/home/user/review-e1`. Every runtime file in B-runtime.diff is new (`git diff --name-status`: `A`), so I read each whole file there (with real line numbers) instead of the 370 KB diff, in passes: routes + proxy + app-url, then step.ts / run.ts / kick.ts / errors.ts, then net.ts + connectors, then webhooks.ts / effects.ts / conditions.ts / placeholders.ts / content.ts / redact.ts, then B2-other-src.diff in full. Each SQL function the runtime calls was checked against its newest body in `supabase/migrations` (I extracted the last definition per name).

**Release:** Ready — no Critical or Important findings in the runtime. The send gate runs before every provider call. A lost outcome is never sent again. Every run write is lease-guarded, the SSRF guard follows §11, inbound webhooks verify the raw body and clean rows before `import_contacts`, service-role access stays inside scopedDb plus the ruling-53 exceptions, and the TS↔SQL contracts match. The Minor items below can wait.

## Critical

None.

## Important

None.

## Minor

1. **Service-role calls the ruling-53 guard cannot see.** `src/lib/automation/run.ts:64,117,120,122`
   - What: run.ts receives `admin` from the route or the kick instead of importing it, so `tests/unit/admin-client-guard.test.ts` never sees it. It makes four direct calls on that client: `admin.from("clients")` (its own client row by id), plus the RPCs `engine_match_round`, `engine_fire_schedules` and `engine_claim`. All four are allowed exceptions. But `engine_match_round` is not named in ruling 53 (`docs/superpowers/rulings/2026-10-07-core-crm-rulings.md:56` names `engine_match_events`).
   - Why it matters: a later edit that adds `admin.from("contacts")` to run.ts, or passes `admin` into step.ts, would pass the guard.
   - Fix: add a unit check that lists the allowed `admin.rpc(` / `admin.from(` call sites under `src/lib/automation`, or hand run.ts a narrow `claims` object instead of the raw client. Add `engine_match_round` to the ruling-53 list.

2. **The kick can outlive the hook route's time limit.** `src/app/api/hooks/in/[publicId]/route.ts:17` (maxDuration 20), `src/lib/automation/run.ts:20` (KICK_BUDGET_MS 8 s), `src/lib/automation/net.ts:61` (10 s webhook timeout)
   - What: the kick runs in `after()`, and Next 16's docs say `after` runs only for the route's max duration. Delivery time, plus the 8 s kick budget, plus one in-flight webhook of up to 10 s, can pass 20 s. Vercel then kills the function mid-step.
   - Why it's still safe: the lease runs out and the webhook is re-sent with the same id. Once SMS and email senders exist, an interrupted send becomes `unknown` and is never sent again.
   - Cost: a 2-minute delay and spurious INTERRUPTED/unknown outcomes.
   - Fix: raise the hook route's maxDuration to 45–60, or have the kick stop claiming early enough to leave room for the 10 s timeout.

3. **A receiver that always answers 429 is retried forever.** `src/lib/automation/step.ts:612-617`, with `engine_hold` in `20261010213747_engine_steps_lease.sql`
   - What: a RATE_LIMIT hold neither counts an attempt nor sets `first_failed_at`.
   - Why it matters: the run retries every 30–60 s with no end, no dead letter and no HQ flag.
   - Fix: set `first_failed_at` for RATE_LIMIT too, and fail the step with RATE_LIMIT once it is past RETRY_TOTAL_MS (72 h).

4. **A TLS failure retries for 72 h.** `src/lib/automation/net.ts:142`
   - What: a bad certificate (self-signed, expired, wrong host name) comes back as `WEBHOOK_NETWORK` with `reached=false`, which classifies as transient.
   - Why it matters: the step climbs the whole 72 h ladder although it can never succeed. The owner only learns at the dead letter.
   - Fix: map Node's TLS certificate codes (`ERR_TLS_CERT_ALTNAME_INVALID`, `DEPTH_ZERO_SELF_SIGNED_CERT`, `CERT_HAS_EXPIRED`, `UNABLE_TO_VERIFY_LEAF_SIGNATURE`, …) to a permanent `WEBHOOK_TLS_INVALID` (status 400).

5. **The SSRF blocklist misses a few rare special-purpose ranges.** `src/lib/automation/net.ts:22-26`
   - What: four ranges are not refused: `::ffff:0:0/96` (IPv4-translated; `::ffff:0:7f00:1` returns not-blocked — I checked it on a local copy of `isBlockedAddress`), `fec0::/10` (deprecated site-local), `2001::/32` (Teredo) and `192.88.99.0/24` (6to4 relay).
   - Why it's low risk: none of these reaches an internal service from Vercel today.
   - Fix: add them to V6/V4 and to the `isBlockedAddress refuses %s` table.

6. **One failed client read holds that client's runs for the rest of the tick.** `src/lib/automation/run.ts:84-88,103`
   - What: `once` caches a rejected promise.
   - Why it matters: one failed read of a client row (a network blip) stalls every run of that client until the tick ends and adds to their `expired_leases`.
   - Fix: `value.catch(() => cache.delete(key))`.

7. **A failed history write right after the gate says go loses the message.** `src/lib/automation/step.ts:193-194`
   - What: `engine_begin` has said go and the step is open, then the held history lines fail to write. The DbError goes up, so the next claim records the message, which was never sent, as unknown/INTERRUPTED.
   - Why it matters: it is safe (nothing is ever sent twice), but the message is lost without a word.
   - Fix: write the held lines before `open.add`, or treat a flush failure right after begin as "not sent" (free the step run with `p_release`).

8. **The engine route sends no `Cache-Control: no-store`.** `src/app/api/engine/route.ts:11,24,32`
   - What: the hook route sets no-store on every answer; the engine route sets it on none. Spec §11 asks it of the routes the proxy skips.
   - Why it's minor: POST answers are not cached, so this is consistency only.
   - Fix: add the header in `reply` and on the success JSON.

9. **Two steps can be published but never run.** `src/lib/automation/step.ts:325` (approval), `src/lib/automation/step.ts:557` together with `src/lib/automation/catalog.ts:118-128` ("Notify the team")
   - What: both can be added and published, but every run stops at them with NOT_BUILT. This is known and was accepted in Task 9 until Tasks 21 and 32.
   - Why it matters: on staging a user can build a workflow that fails at that step and lights "Workflow failing" on HQ.
   - Fix (C area): hide or mark these two in the step picker, or refuse them at publish, until their tasks land.

10. **Nit: preset lookup without `Object.hasOwn`.** `src/app/api/hooks/in/[publicId]/route.ts:98`
    - What: `PRESETS[endpoint.preset ?? "generic"]` would resolve a stored preset `constructor` to Object's constructor.
    - Why it can't happen today: the action validates with `Object.hasOwn` (`src/lib/actions/connections.ts:80`).
    - Fix: use `Object.hasOwn` in the route too.

## Hosted setup Renan must do

`docs/go-live.md` §2, §3 and §6 already cover most of this. Restated here for the engine runtime.

**Vercel (Production env):**
- `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (staging project).
  - Needed by: the engine route, the webhook route and the kick (they create the admin client).
  - If missing: `/api/engine` answers 500 "Engine failed"; webhooks answer 500.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: the app itself (unchanged).
- `WORKER_SECRET`: the same value as the Vault secret `worker_secret`.
  - If missing: "Engine not configured" (500).
  - If it differs from Vault: every tick gets 401.
- `APP_URL=https://trifecta-crm.vercel.app` (no trailing slash).
  - Used for: webhook addresses on the Connections page and in `createWebhookEndpoint`.
  - If missing: the page shows no address and creating an inbound webhook is refused.
- `VAULT_KEK_V1`: F's document vault. The engine runtime does not read it (engine secrets live in Supabase Vault). Keep it as already set.
- `GHL_BASE_URL`: leave unset.
- Plan limits: the plan must allow a 60 s function (`/api/engine` maxDuration 60) and `after()`.
- Deployment Protection must not cover the production domain: pg_net cannot pass Vercel's login.
- `engine_url` must use the production alias, not a per-deployment URL.

**Supabase (staging):**
- Order: run `db push` before the Vercel deploy.
  - The new sync store calls `sync_update_contact`, `sync_import_opportunity` and `sync_import_task`.
  - The routes call `engine_match_round`, `webhook_endpoint_resolve` and `webhook_delivery`.
  - If the app is ahead of the database, the GHL sync worker fails (PGRST202) until the migrations land.
- Vault: run `select vault.create_secret('https://trifecta-crm.vercel.app/api/engine', 'engine_url');`.
  - Without it, `engine-tick` does nothing and no automation runs, with no error anywhere.
- Vault: `worker_secret` already exists for the sync worker; it must equal `WORKER_SECRET`.
- pg_cron and pg_net:
  - `select schedule from cron.job where jobname = 'engine-tick';` must say `30 seconds`. If it says `* * * * *`, pg_cron is older than 1.5: upgrade it, then run the re-schedule in go-live §2.
  - `select jobname, schedule from cron.job;` must list each of `engine-tick`, `engine-maintenance`, `workflow-purge` and `stale-deal-sweep` exactly once. `cron.schedule` with a name replaces that job, so a re-run is safe.
- Checks after the deploy:
  - `curl -X POST https://trifecta-crm.vercel.app/api/engine -H "Authorization: Bearer <WORKER_SECRET>"` answers `{"events":0,"started":0,"steps":0}`. Without the header it answers 401.
  - `curl -i -X POST https://trifecta-crm.vercel.app/api/hooks/in/aaaaaaaaaaaaaaaaaaaaaaaa` answers 404 with `Cache-Control: no-store`.
  - `cron.job_run_details` shows `engine-tick` succeeding about every 30 s.
- If the plan offers Firewall rate limiting, add a rule on `/api/hooks/*` (go-live §6).
- Packs (D area, for awareness): the changed packs ship as new versions (EN64; e.g. `packs/base/visit.json` is version 2), so `npm run seed:packs` adds them and does not refuse.

## Checked

**Engine route and proxy**
- `bearerMatches` compares SHA-256 digests with `timingSafeEqual`; the env secret is trimmed; a missing secret answers 500; logs carry codes only; GET answers 405.
- The proxy skips `api/engine(/|$)`, `api/hooks/`, `u/` and `r/`. `/api/engines`, `/api/hooksx`, `/reports` and `/users` are still gated (`tests/unit/proxy-matcher.test.ts`).
- The hook route sends `Cache-Control: no-store` on every answer, the 405 included; `tests/integration/hooks.test.ts:49` asserts it.

**Webhooks in**
- Raw body: read with a 256 KB cap before anything parses it.
- Authentication:
  - Standard Webhooks HMAC over `id.timestamp.raw`, 300 s tolerance, constant-time compare.
  - Header and payload keys compared in constant time.
  - A bad, unknown or switched-off public id all get the same 404.
- Client scope: one cross-client lookup (`webhook_endpoint_resolve`, service_role only), then `scopedDb`. The secret comes from `connection_secret_read`, whose name check ties `conn_hook_<id>` to that client.
- Cleaning (EF19): `mapPayload` removes SSNs and card numbers, then `prepareImportRows`, then `webhook_delivery` calls `import_contacts`.
- Dedupe: on webhook-id, else `id_path`, else sha256 of the body, under an advisory lock in SQL. A race is answered 40001, then the retry is a duplicate.
- Consent: only for the address the lead gave, and only with a yes as evidence.
- The kick runs only for a new event, after the answer.

**Webhooks out**
- `safePost` rules:
  - https only, and only the default port (443).
  - An IP literal is checked without a lookup.
  - The lookup guard checks every address of one DNS answer, and the socket connects only to an address it returned (`agent: false`).
  - No redirect is followed; at most 64 KB is read; 10 s in all; only the status and Retry-After come back.
- Local probe (Node 22, my own copy of the function): these are refused — `[::ffff:10.0.0.1]`, `::127.0.0.1`, `64:ff9b::7f00:1`, `fd00:ec2::254`, `100.100.100.200`, `https://0x7f.1/`, `https://2130706433/`; `:8443` keeps its port and is refused.
- `sendWebhook`:
  - It sends only the fields ticked on the step that are also on the endpoint's `field_list`, each redacted; a status-only client cannot send the invoice total.
  - `webhook-id` is the step key, so a resend dedupes on the receiver.
  - The endpoint stores the status only.

**Executor (step.ts and run.ts, walked branch by branch)**
- Send gate: `engine_begin` runs it, with the contact's send lock, before every provider call, the email fallback included. The demo short-circuit comes after the gate, and `engine_finish` records the message as `demo`.
- Lost outcome:
  - A begun send is resumed with no re-send path, so it becomes unknown/INTERRUPTED.
  - It is settled before a reply, a goal or a Skip moves the run on.
  - `engine_hold` frees a step run only when this lease began it (`lease_until = p_lock`), so an older begun send is never freed and never sent again.
- Lease guard: every run write goes through a lease-guarded step function, and history lines are written only after that call succeeds.
- Failure handling:
  - `classify` follows spec 4.5: permanent codes, auth (72 h connection wait), 429, 408/425, `reached` decides between transient and unknown.
  - The retry ladder has 6 rungs within 72 h.
  - The SQLSTATE verdicts follow EN43.
  - `engine_advance` resets `attempt` and `first_failed_at`.

**TS↔SQL contracts (by hand, against the newest bodies)**
- Why by hand: step.ts's `call()` casts the function name and arguments, so the type checker does not see these calls.
- Step functions:
  - `engine_begin`, `engine_apply`, `engine_finish`, `engine_hold`, `engine_stop`: argument names and return shapes (`{applied}`, `{existing}`, `{go:false,…}`, `{go:true,step_run_id,message_id,first_sms,to}`, and the loop-pause shape).
  - `engine_closed_until`, `engine_next_fire` (4 arguments).
- Claim functions:
  - `engine_claim` returns setof enrollments; its `locked_until` is passed back verbatim as `p_lock`.
  - `engine_match_round` returns jsonb `{started, read}`.
  - `engine_fire_schedules` returns setof bigint.
- Webhook functions:
  - `webhook_endpoint_resolve` returns columns that match what the route reads.
  - `webhook_delivery` returns `(contact_id, event_id, duplicate, warnings)`.
  - `connection_secret_read`.
- Sync functions: `sync_update_contact`, `sync_import_opportunity`, `sync_import_task` match the store's arguments and returns.
- Grants: each of these is service_role only.

**scopedDb and ruling 53**
- What scopedDb guarantees:
  - select, update and delete filter on `client_id`.
  - insert and upsert set `client_id`, and upsert requires `client_id` in `onConflict`.
  - rpc injects `p_client_id`.
- Calls outside scopedDb: only run.ts's three claim RPCs and its own-client read, and the hook route's resolve. conditions.ts takes a user client only in the test run (with RLS and an explicit `client_id` filter).

**Logs, app URL and the B2 files**
- Logs: every `console.error` / `log.error` in the runtime carries a code and ids only. `DbError` holds the SQLSTATE, never the database's message.
- `appUrl`: trims, strips a trailing slash, throws `APP_URL_MISSING`. Both callers fail closed.
- B2:
  - The HQ flag's `workflow_problems` matches `agency_hq_summary`'s column.
  - The sync store's switch to the `sync_*` functions keeps the same columns.
  - time.ts's skipped-time search, traced for 02:30 on New York's spring-forward day, gives 03:00 (EN80).
  - The pack loader's template checks run only in scripts.

**Tests the plan names**
- The tests for Review Focus 2, 4 and 5, plus the logs and demo checks, exist in E-tests.diff:
  - two ticks; a crash between send and record;
  - a duplicate delivery; A's signature on B's endpoint;
  - the SSRF unit and integration tests;
  - no log line carrying data; the demo send.
- Not run: the frozen copy has no `node_modules`, so I ran no unit file there, and I made no database queries.
