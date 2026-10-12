# E1 release fix wave (EN93) — report

BASE 88164d0. Branch feat/automation-engine. Written as the work goes (the container can restart).

## 1. C-I1: the counsel hold survives a save while its workflow is in Deleted — commit a309f5e

**What changed**
- `src/lib/actions/connections.ts`: `saveSendingRules` reads the stored holds first (`storedHolds`, a failed read stops the save with "Could not save the sending rules. Please try again." and writes nothing), then reads this client's workflows once for the ticked ids plus the stored ids (`select id, deleted_at … in(ids)`). A ticked id that is not this client's is still refused ("Choose workflows of this client"). A stored id whose workflow has `deleted_at` set is kept whatever the form sends; a stored id whose workflow is gone (purged after 90 days) drops away; an unticked live workflow is released as before. Option (b) of the review, server side, so a stale form or a form with no boxes cannot drop the hold.
- `src/app/(app)/clients/[clientId]/settings/connections/page.tsx`: loads the client's workflows with `deleted_at` (no longer filtered); live ones become boxes, held ones in Deleted are passed as `heldInDeleted`.
- `src/components/sending-rules-form.tsx`: new required prop `heldInDeleted`. Admins see, inside the "Hold the messages of these workflows" group (drawn when there is a live workflow or a held one in Deleted), the line "Also held: <name> (in Deleted). A workflow in Deleted keeps its hold; restore it to clear the hold." No box for it: unticking would have no effect, so the form only names it. Staff's read-only "Held workflows" now reads "<name> (in Deleted)"; a purged one still reads "A deleted workflow".
- `tests/unit/actions/connections.test.ts`: new test "a hold on a workflow in Deleted survives a save of the sending rules, whatever the form sends (final review C-I1)": stored [11, 12 in Deleted, 13, 14 purged], form sends [11] → saved [11, 12]; form with no boxes → [12]; first save (no row) → only the ticked; a failed holds read → no write. Asserts the one workflows read is scoped by `client_id` and covers both id sets.
- `tests/e2e/users.ts`: `setWorkflowDeleted(id, deleted)` and `heldWorkflowIds(clientId)` (service role, local only).
- `tests/e2e/connections.spec.ts`: new test "a counsel hold on a workflow stays while the workflow is in Deleted, and after it is restored": an owner holds a published "Spring promo", it goes to Deleted, the page names it "(in Deleted)" with no box, a save of the quiet hours keeps its id in `holds.workflows`, restored its box is ticked again.

**RED → GREEN**
- Unit RED (before the action change): the new test failed — `{ ok: false, fieldErrors: { held_workflow_ids: "Choose workflows of this client" } }` (the old length check), so no save at all. GREEN: `tests/unit/actions/connections.test.ts` 16/16.
- E2E RED (action fixed, page not yet): failed at "Also held: Spring promo (in Deleted)…" (received "Hold the messages of these workflowsSpeed to lead"). GREEN after the page/form change: 1 passed (16.7 s).
- E2E against the original bug: with only `connections.ts` put back to BASE (page fix kept), the test failed at `expect(await heldWorkflowIds(clientId)).toContain(promoId)` — received `[]`: the save dropped the hold. Restored the fix afterwards (diff checked).
- Typecheck clean; eslint clean on the six files.

## 2. D-I1 + A-M4 + every hosted step: one ordered release section in docs/go-live.md — commit 9ba762a

**What changed (docs/go-live.md only)**
- New **section 9 "Release the automation engine (E1)"**, 11 numbered steps in the brief's order, each with its check: (1) Vercel Production env — `APP_URL=https://trifecta-crm.vercel.app`, `WORKER_SECRET` = Vault `worker_secret`, confirm `NEXT_PUBLIC_SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY`, optional `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (redirect, APIs, consent screen and the 100 test users stated inline, since the Task 20 brief is in the ledger that is dropped before merge; without them Google stays "not set up yet"), `GOOGLE_BASE_URL` unset; Deployment Protection not on the production domain (check: unauthenticated `POST /api/worker` → the app's own `401 {"error":"Unauthorized"}`); 60 s functions and `after()`; (2) pg_cron ≥ 1.5 before the database step; (3) Staging worktree `git fetch` + `git checkout --detach origin/<release branch>`, then `migration list` (pending = exactly the files `git diff --name-only --diff-filter=A origin/main -- supabase/migrations` lists, 51, all after `20261011050730`; one listed above an applied one → stop: re-stamp missing), `db push --dry-run` (stop if it asks for `--include-all`), `db push`, then `to_regprocedure('private.backfill_stage_entered_at()') is null`; why before main; (4) `cron.job` table of all six jobs with schedules (engine-maintenance `17 3 * * *`, engine-tick `30 seconds`, stale-deal-sweep `35 * * * *`, sync-worker, vault-dispose, workflow-purge `27 3 * * *`), each once, and the re-schedule fix; (5) push main, check the engine's own 401; (6) `vault.create_secret('https://trifecta-crm.vercel.app/api/engine', 'engine_url')`, what happens without it, and the unprocessed-events count falling to ~0; (7) `seed:packs` from the released main: the pre-check select (v1 only; a v2 already there → stop, ship v3), the `b2b.json` version-2 check, expected `Seeded 13 new pack(s); 0 already up to date`, the after-check, and what existing vs new clients get; (8) the §4 block again; (9) client time zones (select, and the SQL `update` since no screen changes a client's zone after creation); (10) `/api/engine` with the bearer (`started`/`steps` 0, `events` may be > 0), tick history, the hooks 404 with `no-store`, a test client's webhook address, templates and a new client's Speed to lead Off, optional Firewall rule; (11) next day: the nightly jobs query and Vercel usage (2,880 engine calls a day).
- Section 3 (A-M4): check 1 lists all four engine jobs (plus sync-worker, vault-dispose); new check 4 says what workflow-purge and stale-deal-sweep do and what their failure hides; new check 5 is one query for the last run of the three nightly/hourly jobs. The `engine_url` sentence is now true (D-M1): the tick does nothing, but the kick still runs the engine for a few seconds after each webhook; queued events are harmless.
- Section 4: retitled "Deleting a client deletes its secrets"; the block now also makes a `google` connection with its secret and an outbound webhook with its `conn_hook_<id>` secret, and checks all three secrets are gone after the client delete. **Run on the local database:** `OK: deleting a client deletes its GHL token, its connection secrets and its webhook secrets`, nothing left behind (rolled back); with `webhook_endpoint_deleted` disabled inside the block it fails with `FAILED: a secret outlived its client` (the trigger is enabled again after the rollback). The doc's block was extracted and diffed against the tested file: identical.
- Section 5 step 2: "re-running is safe and changes nothing" → "re-running is safe, adds only the versions the database lacks and never changes a stored one", plus a pointer to section 9 step 7 for a release that bumps pack versions.
- Section 6: rows for `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (optional) and `GOOGLE_BASE_URL` (not set); the `/api/engine` check says `events` can be above 0 on a database with data (D-M4).
- The intro points a release on a running deployment to section 9.

**Checks run**: every new SQL statement ran on the local database (cron list, nightly query, packs select, clients select, unprocessed events count, the backfill-function check, the vault block and its negative). Facts checked against code: cron schedules (migrations), seed output (`scripts/seed-packs.ts`, 13 packs all v2 with workflows via `loadAllPacks`), Google words (`connections.ts`, `google-connect.tsx`), webhook words (`webhook-endpoints.tsx`), the gallery showing every pack's templates (`galleryFor`), main's proxy (no `/api/engine` exclusion, so the step 5 check expects the engine's own 401, not a 404), no client time zone action (`clients.ts`, `settings.ts`).

## 3. B-minor: a receiver that always answers 429 ends — commit 128ab7d

**What changed**
- `src/lib/automation/step.ts` (`providerFailed`, case `rate_limit`): a 429 takes the next rung of the ladder like a transient failure: `retryDelayMs(attempt, first_failed_at, now)`; while a rung is left it holds with `RATE_LIMIT`, `p_attempt = attempt + 1`, until `now + max(Retry-After, rung delay, 30 s)` (the Retry-After is never undercut, the 30 s floor stays); past the last rung (attempt 6, or past 72 h after a first failure recorded by an earlier transient) it records the step `failed` with the provider's code (e.g. `WEBHOOK_HTTP_429`) and stops the run `failed` with `RATE_LIMIT` (`detail: { code }`), read as "the provider asked to slow down": the dead letter, as a transient failure past the ladder ends. The step is still freed by `engine_hold` on each RATE_LIMIT hold (unchanged SQL). No SQL change.
- `src/lib/connectors/webhooks/send.ts`: header comment says a 429 waits on the ladder (EN93).
- `tests/unit/automation/step.test.ts`: the old "keeps the attempt" test now expects `p_attempt` 3 from 2 (30 s floor for Retry-After 0); new "waits for the longer of its Retry-After and the rung" (Retry-After 120 s at attempt 0 → 120 s, attempt 1; rung 4 with jitter 0.5 → 1 h beats Retry-After 5 s, attempt 4); new "past the ladder's last rung a rate limit fails the step and the run (the dead letter), in words" (attempt 6 → `engine_begin, engine_finish (failed, TEST_HTTP_429), engine_stop (failed, RATE_LIMIT, {code})`).
- `tests/integration/hooks-out.test.ts`: the 429 case now expects `attempt` 1 and no step run left (freed), then, with the run at attempt 6 and due, one more 429 tick leaves the run `failed / RATE_LIMIT` and the step run `failed / WEBHOOK_HTTP_429`.

**RED → GREEN**
- Unit RED: the 3 rate-limit tests failed (`p_attempt` stayed, and at attempt 6 the names were `[engine_begin, engine_hold]`: held again, forever). GREEN: step.test.ts + errors.test.ts 116/116; `tests/unit/automation` + `tests/unit/connectors` 980/980.
- Integration RED with BASE's step.ts: `expected +0 to be 1` (the attempt). GREEN with the fix: hooks-out.test.ts 11/11.
- eslint and tsc clean on the touched files.

**Note:** spec §4.5's table row "Rate limit | 429 | Waits for Retry-After; uses no attempt (R44, R45)" is superseded by EN93 (the spec file is not changed here).

## 4. B-minor: ruling 53 names engine_match_round; the guard covers run.ts's direct service-role calls — commit d5d6535

**What changed**
- `tests/unit/admin-client-guard.test.ts` (the ruling 53/54 guard):
  - The ALLOWED notes now name ruling 53's cross-client exceptions: the claim functions `engine_match_round`, `engine_fire_schedules`, `engine_claim_polls`, `engine_claim`, the engine's read of a run's client row by id, and `webhook_endpoint_resolve` (pinned in `ENGINE_DIRECT_CALLS`).
  - New test "ruling 53: the engine's files call the service-role client directly only for the cross-client calls": reads the syntax tree (TypeScript compiler API, as `tests/unit/plans/module-guard.test.ts` does) of every file under `src/lib/automation/**`, `src/app/api/engine/**`, `src/app/api/hooks/**`, `src/app/api/oauth/**`, and lists every use of the client held as `admin` (or `x.admin` used as a client): a direct call with a literal name (`rpc engine_claim`), a call with a name that is not a literal, an element access, a hand-off to anything but `scopedDb` / `readClient` (run.ts's client-row read), a shorthand or property value, an alias, a rename in a destructure, and any `createAdminSupabase()` that is not stored as `admin` or handed straight to `scopedDb`. The list must equal the six pinned lines exactly (hooks route `webhook_endpoint_resolve`; run.ts `from clients` and the four claim RPCs).
  - New test "the ruling 53 scan catches what it must": the allowed shapes give nothing (declarations, `powers.admin`, words in strings, scopedDb/readClient, `{ admin: createAdminSupabase() }`); 13 violation shapes each give their line (`admin.from(table)`, a newline before `.rpc` with a template name, `admin["from"]`, `admin.storage.from`, `deps.admin.rpc(...)`, `runStep(deps.admin)`, `{ ...ctx, admin }`, `{ db: admin }`, `runStep(ctx, admin)`, `const service = admin`, `{ admin: service } = deps`, `createAdminSupabase().from(...)`, `const sr = createAdminSupabase()`).
- `tests/unit/automation/polls.test.ts`: its regex pin of run.ts's direct calls moved into the guard test above (extended, not duplicated); its header points there. Its behaviour tests (polls through scopedDb) stay.
- `src/lib/automation/run.ts`: header comment (already naming `engine_match_round` with the other claims) now says the guard test pins the list.
- Not changed: ruling 53's text in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` says "the engine's claim functions" without names, so nothing there names a wrong function. The plan's Global Constraints line 178 (`docs/superpowers/plans/2026-10-09-automation-engine.md`, never staged) still lists `engine_match_events`: for the controller.

**RED → GREEN**
- RED: with a violation appended to run.ts (`runStep({ ...ctx, admin })` and `admin\n    .from("contacts")`), the old polls.test.ts pin still passed (10 of 11 passed), while the new scan failed listing `run.ts: ShorthandPropertyAssignment` and `run.ts: from contacts`. run.ts restored (no diff).
- GREEN: admin-client-guard.test.ts + polls.test.ts 10/10; eslint and tsc clean.

## 5. E2E timing: the gallery waits for hydration after the search — commit dab4ff1

**What changed**
- `tests/e2e/workflows.spec.ts` (test "a client with no workflows adds Speed to lead from the gallery…", :1189): `await hydrated(page)` right after `toHaveURL(…?q=lead&category=$)`. The GET search is a page load; the offline Add click that follows needs React's handler.

**Evidence**
- `npx playwright test tests/e2e/workflows.spec.ts` twice in a row on Chromium 156: 35 passed (4.6 m), then 35 passed (4.6 m). (The flake itself shows only under the whole suite's load, as Task 20's report says; no RED reproduced alone.)

## Gate (after all five commits, HEAD 9ba762a)

| Run | Result |
| --- | --- |
| `npm test` (full unit) | 155 files, **4159 passed** (Task 20's 4155 + 1 connections + 2 step (one test rewritten) + 2 guard − 1 moved from polls) |
| `npm run test:int` (full; hooks-out.test.ts touched) | 23 files, **193 passed** |
| `npm run test:db` | not run: no SQL changed |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npx playwright test tests/e2e/workflows.spec.ts` ×2 in a row (Chromium 156) | **35/35**, then **35/35** (4.6 m each) |
| `npx playwright test tests/e2e/connections.spec.ts` (covers the sending rules form) | **10/10** (9 + the new counsel-hold test); the dev server's "destination stream errored" line is the known pre-existing one |
| `npm run demo:reset` | done (HQ line "Workflow failing" on Clearflow, no On workflow asks for a webhook) |

The whole e2e suite was not run: the only shared helper change is two new exports in `tests/e2e/users.ts` (no existing helper changed); the brief's list was run, and the release branch's full gate (EN92 (4)) runs every spec.

## Commits (by path, cloud-context trailer, not pushed)
- a309f5e fix(engine): E1 release fixes — counsel hold kept for deleted workflows
- 128ab7d fix(engine): E1 release fixes — bounded 429 retries
- d5d6535 fix(engine): E1 release fixes — ruling 53 scan covers the engine's direct service-role calls
- dab4ff1 fix(engine): E1 release fixes — gallery e2e waits for hydration after the search
- 9ba762a docs(go-live): release the automation engine (E1) in one ordered section

## Concerns
1. **429 bound is by rungs, not by a 72 h total.** `engine_hold` sets `first_failed_at` only for TRANSIENT, CONNECTION_INVALID and GATE_ERROR, so a run that only ever meets 429s ends after the 6th rung (the ladder's waits add up to at most ≈35 h), but each wait honours a Retry-After of up to 72 h (the clamp), so a receiver that keeps asking for 72 h could hold a run up to ~6 × 72 h before the dead letter. Bounded, as EN93 asks; a strict 72 h total would need `engine_hold` to set `first_failed_at` for RATE_LIMIT (a migration, newest body from 20261010213747). Spec §4.5's row "429 … uses no attempt (R44, R45)" is superseded by EN93; the spec file was not edited.
2. **The counsel hold is kept by the action, not the database.** `saveSendingRules` keeps stored holds on workflows in Deleted; an admin writing `messaging_settings.holds` directly through the API (RLS allows admins) could still drop one. The brief chose the action (option b); a database guarantee would be a trigger. A held workflow in Deleted cannot be released without restoring it first (the form says so); a purged workflow's id drops at the next save.
3. **Plan text:** the plan's Global Constraints (line 178, `docs/superpowers/plans/2026-10-09-automation-engine.md`, never staged) list `engine_match_events` among ruling 53's claim functions; the runtime calls `engine_match_round`. Ruling 53 itself says "the engine's claim functions" (no name to fix). The guard test now names and pins the real list.
4. **go-live step 9.3 says "51 at this release"** (engine migrations not on main). The command beside it is the source of truth; update the number if any migration lands before the release is cut. The re-stamp (EN92 (3)) keeps the count.
5. **Small doc items left (CAN WAIT):** §4 keeps its earlier sentence "Locally the database owner is a superuser" (on this stack `postgres` reports `rolsuper = false`; the block still passes as `postgres`); D-M3's forward references (`APP_URL` row naming unsubscribe/review links; §6's `/u/*` and `/r/*` Firewall rules — §9 marks them as waiting); `.env.example` has no Google pair (Task 20), so §6 says "plus the optional Google pair".
6. No client time zone screen exists after creation; §9 step 9 gives the SQL `update` (the zone trigger refuses an unknown name).
