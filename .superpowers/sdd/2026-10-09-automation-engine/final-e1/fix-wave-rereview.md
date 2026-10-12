# E1 fix wave (EN93): scoped re-review, 88164d0..9ba762a

Reviewer: opus, read-only, in the main checkout at 9ba762a (the tree is clean). I read the diff once. I checked these against the code, the migrations and the live local database (read-only selects only):
- every SQL object and string in the new go-live text;
- the hold fix's RLS and column grants;
- the guard scan's reach.

I ran these focused unit files (no suites, no e2e):
- `admin-client-guard`, `actions/connections` and `automation/polls`: 26/26.
- `automation/step` and `automation/errors`: 116/116.

## Finding Verdicts

1. **C-I1, the counsel hold on a held workflow in Deleted: ADDRESSED.**
   - **The fix.** `src/lib/actions/connections.ts:315-322` (`storedHolds`) and `:341-359`.
     - After `requireClientAdmin`, the action reads the stored holds, then reads this client's workflows once, for the ticked ids plus the stored ones.
     - It refuses a ticked id that is not this client's.
     - It keeps only stored ids whose workflow has `deleted_at` set (`kept`, :351). A live workflow the admin unticks is still released; the unit test drops id 13.
     - A purged id drops away.
     - A failed holds read writes nothing.
     - The check runs on the server, so a stale form or a form with no boxes cannot drop a hold.
   - **What I checked.**
     - Live `workflows_select` RLS is `accessible_client_ids()` with no `deleted_at` filter, and `authenticated` has column SELECT on `deleted_at`. The admin's session therefore sees the trashed row, and the hold cannot be lost to RLS.
     - `saveSendingRules` is the only writer of `holds`. `setClientPause` writes `paused_reason` only (:382).
   - **UI.** `settings/connections/page.tsx:50-51,73-75,128` and `sending-rules-form.tsx:62-63,124,135`.
     - Admins get no box for a held workflow in Deleted. Instead the form shows "Also held: <name> (in Deleted)…".
     - Staff see "<name> (in Deleted)".
     - The fieldset is drawn when only a held workflow in Deleted is left.
   - **Tests.** `tests/unit/actions/connections.test.ts:208` and `tests/e2e/connections.spec.ts:321`. I did not re-run the e2e test (rules).
   - **Accepted limit:** the database does not enforce the hold (ruling on concern 2).

2. **D-I1 + A-M4, one ordered release section: ADDRESSED.** One Low doc correction remains (see below).
   - `docs/go-live.md:244-316` (§9) has the brief's 11 steps in the brief's order, each with its check.
   - Every hosted item from the four reviews is in §9: C's `APP_URL`; D's steps 0-10; A's steps 1-8, all but the optional `import_contacts` body check; B's Vercel and Supabase lists.
   - The db push (step 3) comes before main is pushed (step 5).
   - `seed:packs` v2 (step 7) has its pre-check, its expected output and its after-check.
   - §5 step 2 (`:161`) no longer says "changes nothing". It now says "adds only the versions the database lacks and never changes a stored one". No other "changes nothing" refers to the seed; the two left are the rollback block and `--dry-run`, both true.
   - §3 check 1 (`:98`) lists all four engine jobs plus `sync-worker` and `vault-dispose`. Checks 4-5 (`:101-110`) add the purge and sweep jobs and a query for each job's last run.

3. **B-minor, a 429 receiver retried forever: ADDRESSED.** `src/lib/automation/step.ts:613-625`.
   - A 429 now takes `retryDelayMs(run.attempt, …)` and holds `RATE_LIMIT` with `attempt + 1`. The wait is the longest of Retry-After, the rung and 30 s.
   - Past the last rung it records `finish(failed, <provider code>)` and `stop(failed, "RATE_LIMIT", {code})`. The run log reads that as "the provider asked to slow down" (`describe.ts:87`).
   - I checked `engine_hold` (newest body, `20261010213747`): it stores `p_attempt` and still frees the step for `RATE_LIMIT`, so no SQL change was needed.
   - Retry from the run log resets `attempt` to 0 (`enrollments_act`).
   - **Other retryable codes are unchanged:**
     - `classify` is untouched.
     - The `transient`, `auth`, `permanent` and unknown branches are unchanged.
     - The database-error path (`refused`) is unchanged.
   - **Tests:** `step.test.ts:281-309` and `hooks-out.test.ts:323`.
   - **Accepted limit:** the bound is by rungs, not a strict 72 h total (ruling on concern 1).

4. **B-minor, ruling 53 and the guard test: ADDRESSED.**
   - `tests/unit/admin-client-guard.test.ts:17-22` names `engine_match_round` with the other claim functions in the `ALLOWED` notes. `:92-99` pins the six direct calls, including run.ts's `from clients` and its four claim RPCs.
   - `:142-148` scans the syntax tree of every engine file, and `:150+` proves 13 violation shapes. The run.ts header (`:5-7`) points to the guard test.
   - Ruling 53's text (`docs/superpowers/rulings/2026-10-07-core-crm-rulings.md:56`) says only "the engine's claim functions" and names none. Review B's premise that it names `engine_match_events` was wrong, so nothing there needed an edit.
   - The plan's line 178 is left for the next plan amendment (ruling on concern 3).
   - polls.test.ts's regex pin moved into the guard test, so it was extended, not duplicated.

5. **E2E timing: ADDRESSED.**
   - `tests/e2e/workflows.spec.ts:1211` calls `await hydrated(page)` right after the `?q=lead` URL check.
   - The search form is a plain `method="get"` form (`workflows/templates/page.tsx:78`), so the search is a full page load.
   - `hydrated()` (`tests/e2e/helpers.ts:49-55`) waits until every form and button has React props, so the wait is correct.
   - I did not re-run the spec (rules). The report gives 35/35 twice.

## New Breakage in the Fix Diff

- **Low (doc), `docs/go-live.md:149`.** The note says that on a database without the engine's migrations the §4 block stops with `relation "public.webhook_endpoints" does not exist`. That error is never reached.
  - `public.connections` is also an engine table (`20261010182040_send_gate.sql`), and its insert comes first in the block.
  - So the block stops earlier, with `relation "public.connections" does not exist`.
  - **Fix:** name `public.connections`, or say "a `relation … does not exist` error".
  - This does not affect §9, which runs the block after `db push` (step 8).

No code breakage. The changed page and form typecheck through their only caller. The action's new reads go through the user's session and RLS, and staff are refused before anything is read.

## Go-live §9 accuracy

Facts checked live (local, read-only) and in the migrations:
- `cron.job` holds exactly these six jobs:

  | Job | Schedule | Command |
  | --- | --- | --- |
  | `engine-maintenance` | `17 3 * * *` | `select private.engine_maintenance()` |
  | `engine-tick` | `30 seconds` | `select private.call_engine_tick()` |
  | `stale-deal-sweep` | `35 * * * *` | `select private.stale_deal_sweep()` |
  | `sync-worker` | `* * * * *` | `select private.call_sync_worker()` |
  | `vault-dispose` | `23 4 * * *` | `select private.call_vault_dispose()` |
  | `workflow-purge` | `27 3 * * *` | `select private.purge_deleted_workflows()` |

  These match `cron.schedule` in `20261008050127`, `20261009164124`, `20261010235721:481,528`, `20261011175741:218` and `20261011191726:117`.
- pg_cron is 1.6.4 locally.
- `call_engine_tick` reads the Vault names `engine_url` and `worker_secret`, trims them, and returns null when either is missing.
- `private.automation_events.processed_at` exists, and `engine_match_events` marks every event it reads as processed, 50 per round.
- `to_regprocedure('private.backfill_stage_entered_at()') is null` returns true.
- The §3 check 5 query, the tick-history query, the packs select and the clients select all run as written.

Steps:

1. **OK.** On main, the proxy skips `api/worker`, and the worker route checks the secret first, so `401 {"error":"Unauthorized"}` is the app's own answer. A missing `NEXT_PUBLIC_SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` makes `createAdminSupabase` throw, giving `500 "Engine failed"`. These match the code:
   - the `APP_URL` words (`webhook-endpoints.tsx:296`);
   - the Google redirect `GOOGLE_CALLBACK_PATH`;
   - the scopes `gmail.send` and `calendar.events` (`connectors/google/spec.ts:10-11`);
   - `GOOGLE_BASE_URL`.

   The quoted Google sentence is the first sentence of `GOOGLE_NOT_SET_UP`, which also says "Ask whoever runs the app.". That is fine.
2. **OK.** Optional, Low: the fix "upgrade it under Database, Extensions" is probably not how Supabase does it. On Supabase, pg_cron's version comes with the project's Postgres image. Safer words: "If it is older, stop and ask: the project's Postgres needs an upgrade (Settings, Infrastructure)." §3 check 1 (`:98`) and step 4 (`:286`) have the same "upgrade" wording. Either way, a PostgreSQL 16+ project, which §1 requires, already has pg_cron 1.5 or later.
3. **OK.**
   - **The count.** `git diff --name-only --diff-filter=A origin/main -- supabase/migrations` lists 51 today. `20261011050730` is `origin/main`'s newest migration.
   - **The re-stamp.** 22 engine files still sort before it. That is expected until the EN92 (3) re-stamp, and the step's "listed above an applied one → stop" line catches it if the re-stamp is missed.
   - **Dependencies.** `package.json` is the same on `origin/main` and HEAD, so the Staging worktree needs no `npm install` after the checkout.
   - **Nit.** `db push` asks `[Y/n]` before it applies.
4. **OK.** The jobs, schedules and remedy command are exactly as in the database and the migrations.
5. **OK.** On main, the proxy redirects an unauthenticated `/api/engine` to `/login`. The release's proxy skips `api/engine`, so `401 {"error":"Unauthorized"}` comes from the engine route and shows the release is live.
   - **Nit.** If main is updated by a merge commit rather than a fast-forward, the Production deployment shows that merge commit, not "the release commit".
6. **OK.**
7. **OK.**
   - All 13 pack files are version 2, and `origin/main`'s same 13 are version 1. `packs/base/b2b.json` exists.
   - The expected line matches `scripts/seed-packs.ts:46` exactly.
   - The seed compares only `key@version` pairs that exist in the files, so v1 is never touched.
   - Shell variables win over `.env.local`.
8. **OK.** The block's names match the triggers:
   - `delete_connection_secret` deletes `coalesce(vault_secret_name, 'conn_' || provider || '_' || client_id)`;
   - `webhook_endpoint_deleted` deletes `'conn_hook_' || old.id`;
   - `delete_ghl_secret` deletes `'ghl_token_' || client_id`.

   The block also passes the constraints: provider `google`, status `connected`, `direction = 'out'` with an `https://` URL. The only correction is the §4 note at `:149` (above).
9. **OK.**
   - `clients.timezone` defaults to `'UTC'`.
   - `clients_timezone_check` (`private.check_client_timezone`) refuses a name not in `pg_timezone_names`.
   - No screen changes a client's zone. `settings.ts:63` is the locations form, and `clients.ts` sets the zone only at creation.
10. **OK.**
    - The hook route answers `404` with `Cache-Control: no-store` for any well-formed unknown id, and the 24-character id matches `PUBLIC_ID`.
    - The screen words exist as quoted: "Add inbound webhook", "Browse templates", "For every business" and "Email not sent: …" (`describe.ts:165`).
    - "AI agency" appears on every client that is not funding or credit repair, because `galleryFor` offers every template except the status-only ones.
11. **OK.** `return_message` exists. The arithmetic holds: 2,880 calls a day at 30 s and 1,440 at one a minute.

**Order (named risk).**
- New code never meets the old schema: the database is step 3, main is step 5.
- No step needs a value from a later step.
  - The step-5 check needs `WORKER_SECRET` (step 1).
  - Steps 7 and 10 need main deployed (step 5) and `engine_url` (step 6).
  - Step 8 needs `db push` (step 3).
  - Time zones (step 9) come before any workflow is switched on (step 10, optional).
- Old main keeps working on the new schema in the window between steps 3 and 5:
  - the engine's triggers on `contacts`, `opportunities` and `tasks` are security definers;
  - the only revoke on a main table is member update/delete on `consents`, and main only inserts consents.

**Secrets (named risk).** The doc holds placeholders only (`<WORKER_SECRET>`, `<ref>`, `<service role key from the dashboard>`) and dummy Vault values (`not-a-real-token`, `not-a-real-secret`). A scan for JWTs, `sb_*` keys, hex keys and Google client ids found nothing.

## Out-of-Scope Observations

- **The guard scan does not see an alias made through a property.** `tests/unit/admin-client-guard.test.ts:109-133` checks `x.admin` non-strictly, so a property alias passes. I ran a probe in the scratchpad with the scan copied: each of these returns `[]`:
  - `const svc = deps.admin; svc.from("contacts")`
  - `runStep({ db: deps.admin })`
  - `runStep({ ...ctx, admin: deps.admin })`

  run.ts destructures `admin` from `deps`, so a natural edit uses the bare name, which the scan catches. Close this when the test is next touched: treat a `x.admin` whose parent is a declaration or a property assignment as a use.
- **The spec still describes the old 429 behaviour.** Spec §4.5's row "Rate limit | 429 | Waits for Retry-After; uses no attempt" (`docs/superpowers/specs/2026-10-09-automation-engine-design.md:171`) is now stale under EN93. Correct it at the next spec amendment.
- **§4 claims a local superuser that does not exist.** It still says "Locally the database owner is a superuser" (noted by the implementer).
- **`curl` in Windows PowerShell.** In Windows PowerShell 5.1, `curl` is an alias for `Invoke-WebRequest`, which rejects `-X` and `-i`. The doc's `curl` lines (§6, §9 steps 1, 5 and 10) need `curl.exe` there, or PowerShell 7. Typing `WORKER_SECRET` on a command line also leaves it in the PSReadLine history file. This convention was already in the doc, and Renan still types the secret himself.
- **A Preview deployment of the release branch.** If Vercel builds Previews and the Preview env points at the staging database, that Preview runs new code on the old schema until step 3. This is harmless, but do not check anything on the Preview URL.
