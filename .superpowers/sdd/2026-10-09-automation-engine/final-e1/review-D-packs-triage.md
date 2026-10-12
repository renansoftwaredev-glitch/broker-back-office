# Final E1 review, area D: packs, scripts, product docs, and triage of deferred and parked items

Reviewer: opus, read-only, on the frozen copy `/home/user/review-e1` (5a7c3b6). Diff `D-packs-scripts-docs.diff` (base 20282ad) read in two passes: docs and packs (lines 1–560), then scripts (560–1667). Outside the diff I opened only what a named risk needed (listed under "Checked").

**Release:** Fix first. The packs, the seed and the demo guard are safe for a hosted database. One hosted step is missing from `docs/go-live.md` and from EN92 (5): seeding the version 2 packs. Without it, staging keeps only version 1, so new clients get no workflow templates and every client's Workflow templates page is empty. The fix is a few doc lines plus one command Renan runs. No triage item has to be fixed before staging.

## Critical

None.

## Important

**I1. No step seeds the version 2 packs on staging** (`docs/go-live.md:142`; EN92 (5) names only `engine_url` and the Vercel env).
- **What:** EN64 ships Task 17's content as version 2 of all 13 packs: the shared Speed to lead template, the AI agency checklist workflows, the `web_lead` tag and the new never lines. `seed:packs` adds v2 to a database that already holds v1 and leaves v1 alone (checked below).
- **Why it matters:**
  - Nothing in the release tells Renan to run it. `go-live.md` §5 covers only the first seeding, and its sentence "Published pack versions are immutable: re-running is safe and changes nothing" now reads as "no need to re-run".
  - The New client form (`src/app/(app)/clients/new/page.tsx:18-24`), the template gallery (`.../workflows/templates/page.tsx:23,33`, `latestPacks`) and `addTemplate` (`src/lib/actions/workflows.ts:185-187`) all read stored pack rows.
  - With v1 only, the gallery has nothing to offer on any staging client, and new clients get no Speed to lead. That is the main E1 feature, and Renan or Dave will see it missing on day one.
- **Fix:**
  - In `go-live.md` §5 step 2, add: "After a release that bumps pack versions (the automation engine: every pack is version 2), run `npm run seed:packs` again from the released `main`. It adds only the versions the database lacks and never changes a stored one. Expected: `Seeded 13 new pack(s); …`."
  - Reword "changes nothing" to "never changes a stored version".
  - Add the pre-check from step 7 below: a key that already has a v2 without `workflows` makes the seed stop with "Pack <key> v2 changed; bump its version".
  - Add the step to the EN92 (5) sequence (see the hosted list).

## Minor

- **M1. The doc says nothing runs without `engine_url`, but some runs do** (`docs/go-live.md:96`). It says "While `engine_url` is missing the job does nothing (no automation runs)". In fact the inbound webhook route's kick (`src/lib/automation/kick.ts:12-24`, `after()` → `runEngine`) runs the engine inside the app after every delivery. A webhook-started run therefore goes as far as its first wait even without the secret; only the 30-second cron tick, waits and the other triggers stop. Reword: "the cron tick does nothing: only the short run after a webhook delivery happens, and waits never resume".
- **M2. Two new cron jobs are not in the doc's checks** (`docs/go-live.md:98-100`). The checks cover `engine-tick` and `engine-maintenance`, but the engine also schedules `workflow-purge` (`27 3 * * *`, `20261011175741_workflow_trash.sql:218`) and `stale-deal-sweep` (`35 * * * *`, `20261011191726_stale_deals.sql:117`). Add both to the `cron.job` and `job_run_details` checks.
- **M3. Forward references to links and routes E1 does not ship** (`docs/go-live.md:176, 183`). The `APP_URL` row mentions "unsubscribe and review links … OAuth addresses", and the Firewall paragraph asks for rules on `/u/*` and `/r/*`. E1 ships no `/u/`, `/r/` or OAuth route (`src/app/(public)` has only `d` and `p`; `src/app/api/hooks/in` is the only hook). Harmless, but say "webhook addresses now; unsubscribe, review and OAuth links as they ship", and mark the `/u/*` and `/r/*` rules "when those routes ship".
- **M4. The expected `/api/engine` answer can differ on staging** (`docs/go-live.md:181`). The doc expects `{"events":0,"started":0,"steps":0}`. On a database with live data, events queued since `db push` are counted (and set aside) by the first call, so `events` can be above 0. Say "`started` and `steps` 0 while no workflow is on".
- **M5. Stale pack version in the demo doc** (`docs/demo.md:42`). It says "`create_client_with_pack`, with the loaded pack's version, 1". The demo now creates clients on version 2 (`loadAllPacks`, every pack v2). Say "the loaded pack's version".
- **M6. The roadmap does not record E1** (`docs/product/ROADMAP.md:26`). Row 4 still reads "builds right after the Proposal Generator". Record "E1 (Tasks 1–19, 67, 68, 73–80) on staging <date>" at the merge.
- **M7. The Speed to lead follow-up is classed as transactional** (`packs/shared/workflows.json:38-44`). `n_nudge01` ("we have not heard back from you yet… Reply with a good time to talk") is `purpose: "transactional"`, so the gate never checks marketing consent for it (EN89, `send_gate_fixes.sql:152`).
  - The first auto-reply answers the lead's own request and reads as transactional.
  - A chaser asking for a time to talk is closer to commercial under CAN-SPAM's primary-purpose test.
  - Nothing is sent in E1 (`liveProviders()` returns `{}`), so this blocks nothing. Add it to the counsel packet before Task 21 (Gmail) ships, and change it to `marketing` if counsel says so (that is a pack v3 under EN64).
- **M8. Task 20 would ride along in the release** (EN92 (2)–(4)). The release branch is cut from `feat` after Task 20, so Task 20 (Google OAuth) ships without this final review. It also adds hosted steps: a Google Cloud OAuth client with redirect `https://trifecta-crm.vercel.app/api/oauth/google/callback`, plus `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in Vercel. Without them, "Connect Google" fails on staging. Either cut the release at the reviewed head plus the fix wave, or add Task 20's steps to the list below (conditional step 0).
- **M9. The demo doc's port is right only after the dca4a38 revert** (`docs/demo.md:3`, "(54321)"). `tests/unit/scripts/demo-safety.test.ts` pins 55321 on this branch. Both are correct once dca4a38 is reverted (merge checklist (1)); no other action.

## Hosted setup Renan must do (E1 release, in order)

0. **If Task 20 is in the release** (M8): in the Google Cloud project, create an OAuth client (Web) with redirect `https://trifecta-crm.vercel.app/api/oauth/google/callback`, and add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to Vercel Production (see the Task 20 brief).
1. **Vercel → Settings → Environment Variables (Production), before the release deploys:** add `APP_URL=https://trifecta-crm.vercel.app` (no trailing slash). A variable reaches only deployments made after it is saved; if it is added later, redeploy. Confirm `WORKER_SECRET` is still set: the engine uses the same secret as the sync worker.
2. **Before `db push`, on the staging project (SQL editor):**
   - `select extversion from pg_extension where extname = 'pg_cron';` must be 1.5 or later. The engine-tick migration picks `30 seconds` or `* * * * *` from the version installed when it runs (EN44).
   - From the Staging worktree, checked out at the release commit: `npx supabase migration list`. Only engine migrations may be pending, and every one must sort after staging's newest applied migration (main's `20261011050730`). A pending migration listed before an applied one means the EN13 re-stamp is missing: stop.
3. **`npx supabase db push`** (staging) from that worktree.
   - Do it **before** main is pushed if Vercel deploys main automatically. Then the old code briefly runs on the new schema, which works. The other way round, the new code runs on the old schema and the Workflows and Connections pages fail until the push.
   - What I checked: main's callers of the re-created functions keep working. `agency_hq_summary` is the same name with an extra column. `contacts_in_segment` has a new third argument that defaults to null. `import_contacts` keeps its signature. The functions it drops are engine-only.
4. **Right after the push:** `select jobname, schedule from cron.job order by jobname;` must list:
   - `engine-maintenance` `17 3 * * *`
   - `engine-tick` `30 seconds`
   - `stale-deal-sweep` `35 * * * *`
   - `workflow-purge` `27 3 * * *`
   - the existing `sync-worker` and `vault-dispose`

   If `engine-tick` says `* * * * *`: upgrade pg_cron, then run `select cron.schedule('engine-tick', '30 seconds', 'select private.call_engine_tick()');` once (go-live §3 step 1).
5. **Push main** (Renan's approval; Vercel deploys).
6. **Vault secret** (SQL editor), once: `select vault.create_secret('https://trifecta-crm.vercel.app/api/engine', 'engine_url');`. `worker_secret` already exists from the sync worker.
7. **Seed the version 2 packs (I1).**
   - First run `select key, version, definition ? 'workflows' as has_templates from public.packs order by key, version;`. Expected: v1 rows only. If any key already has a v2 without templates, stop: the seed would refuse with "Pack <key> v2 changed" and the packs must ship as v3.
   - Then, in a terminal on the released `main` (go-live §5 checks), set `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` of staging in the shell and run `npm run seed:packs`. Expected: `Seeded 13 new pack(s); 0 already up to date`. Close the terminal.
   - Re-run the select: every key now has a v2 with `has_templates = true`, and v1 is untouched.
8. **Checks, a few minutes later:**
   - (a) `curl -X POST https://trifecta-crm.vercel.app/api/engine -H "Authorization: Bearer <WORKER_SECRET>"` answers 200 with `started` and `steps` 0 (`events` may be above 0: changes made since the push are set aside). Without the header it answers 401.
   - (b) `select status, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'engine-tick') order by start_time desc limit 4;` shows `succeeded` about 30 s apart, and Vercel's logs show `POST /api/engine` 200. A 401 means `worker_secret` and `WORKER_SECRET` differ.
   - (c) On a test client:
     - Settings → Connections shows a webhook address starting with `https://trifecta-crm.vercel.app/api/hooks/in/`, not "not set".
     - Workflows → Templates lists Speed to lead (and, on the agency's own client, the two checklist workflows).
     - Create a new test client: it is created on version 2, and Speed to lead is installed, switched off.
     - Optionally post one test lead to a lead webhook and switch Speed to lead on. E1 has no email provider, so each email step becomes a staff task ("CONNECTION_MISSING"); that is expected.
9. **The next day:**
   - `engine-maintenance` (03:17 UTC), `workflow-purge` (03:27 UTC) and `stale-deal-sweep` (hourly) show `succeeded` in `cron.job_run_details`.
   - If `engine-maintenance` failed, read the error. It also deletes `cron.job_run_details` rows older than 7 days, and a "permission denied" there rolls back that night's partition and retention work.
   - Check Vercel function usage: the tick is 2,880 calls a day.
10. **Optional, Vercel Firewall:** rate-limit `/api/hooks/*` (for example 60 a minute per IP). The `/u/*` and `/r/*` rules wait until those routes ship (M3).

## Triage of the deferred and parked lines in `progress.md`

The grep (`minor (deferred)|parked|Parked|polish pass`) matches 23 lines. Each item on a line has its own row. Two lines found with a broader `deferred` search are added at the end. **Result: 0 MUST FIX; 38 CAN WAIT (36 from the 23 grep lines, 2 from the extra lines); 1 not an item.**

The candidates closest to the bar were checked in the frozen code:
- **L167 (digits):** `fold` is still NFKC only (`src/lib/proposals/modules.ts:86`).
- **L122 (double-encoded tokens):** still not redacted (`src/lib/automation/redact.ts:10-15` and `private.redact_text` in `20261010185448_send_gate_fixes.sql`, both `%2f` only).
- **L54 (stage kind):** `describe` still drops `stage_kind` (`src/lib/automation/catalog.ts:370-375`).
- **L416/L428 (keys in summaries):** `triggerSummary` still prints keys (`src/lib/automation/describe.ts:203-213`).
- **L104 (texting):** no texting reaches anyone in E1 (`src/lib/automation/providers.ts:6-8` returns `{}`).

None of these was fixed by a later task. None is reachable as a real leak or wrong send on staging.

| Ledger line | Item | Decision | Why |
| --- | --- | --- | --- |
| 31 | Task 0 m5: `tests/e2e/app-url.ts` shares a name with `src/lib/app-url.ts` | CAN WAIT | Cosmetic, test-only. |
| 36 | Parked: an empty `GHL_MOCK_PORT` means unset (ruled: empty = unset for every local env value) | CAN WAIT | Local test setup only; a port clash fails loudly. |
| 36 | Task 0: default `http://localhost:3000` written twice (e2e `app-url.ts`, `seed-demo.ts` via `parseAppUrl`) | CAN WAIT | Local default; never reaches staging. |
| 36 | Task 0: `local-ports.test.ts:3-4` comment wording | CAN WAIT | Comment. |
| 54 | Task 1: describe drops `stage_kind` when `stage_key` is set (`catalog.ts:373`) | CAN WAIT | Still present. Only a contradictory "stage X + kind won" trigger is described without its kind. The builder offers either a stage or a kind; rare and no data risk. |
| 54 | Task 1: `max_days 0` + `timeout_minutes` adds a second, misleading message (`definition.ts`) | CAN WAIT | Wording of a refusal; nothing wrong is saved. |
| 54 | Task 1: "every core action has a sample" — connector tasks must add samples | CAN WAIT | Process carry for Tasks 11+ (GLOBAL CARRY l.479 covers demo samples); not a runtime gap. |
| 72 | Task 2: a `go_to` back past an approval with no new draft needs a second approval | CAN WAIT | Stricter than needed, so the safe side. |
| 86 | Task 3: 42501 tests pass a null message | CAN WAIT | Test precision only. |
| 104 | EN28 (12): the four content classes for funding and credit texting, a counsel item parked ("lawyer later") | CAN WAIT | E1 sends no text: `liveProviders()` is `{}`, and the GHL and Twilio texting tasks (27, 28, 70, 72) are not in E1. **Must be settled before funding texting ships.** |
| 122 | Task 5: double-encoded `%252Fd%252F` tokens not redacted | CAN WAIT | Still present in TS and SQL. A double-encoded token is not a working link until decoded twice, and E1 stores message bodies only for demo sends. It needs an outside form to post a double-encoded live `/d/` link. Fix with the next redaction change (both twins). |
| 124 | Task 5: `clients.timezone` still accepts EST and UTC (closed-day midnights only) | CAN WAIT | The app's forms offer only `Intl.supportedValuesOf("timeZone")` plus UTC; only direct writes reach EST. The effect is limited to closed-day midnights. |
| 124 | Task 5: optional `discard plans;` before the member block | CAN WAIT | Test hygiene. |
| 167 | Parked: `fold`/`findSensitive` do not map non-ASCII decimal digits (Arabic-Indic etc.), noted "fix at the final review" | CAN WAIT | Still present (`modules.ts:86`). It is a gap in a guard against accidental entry, and F's guard on `main` (already on staging) has the same limit, so E1 adds no exposure. Nobody types a card in those digits by accident. A real fix needs the TS `fold` and the SQL twins (`private.mask_sensitive`, `reject_sensitive`) changed together so they stay in step; that is more than this release's fix wave should carry. Log it for the next F or engine content change. |
| 167 | Parked: `hasWord` on raw text adds a redundant prefix for NFD names | CAN WAIT | Harmless (ledger). |
| 366 | Task 76 M4: a gone or trashed target workflow gets "turn it on" words | CAN WAIT | Wording; no leak (ledger). |
| 366 | Task 76 M5: the last-failure 40001 words say "tries again" | CAN WAIT | Wording on a rare serialization failure at the last attempt; the run state is right. |
| 366 | Task 76 M6: a crashed executor after a removal leaves a run stuck at "started" | CAN WAIT | Needs a process crash at one instant; no double send. |
| 370 | Task 76 complete (M4–M6 parked) | CAN WAIT | Same items as l.366. |
| 402 | Task 78 M4: a race at the purge minute reads "Sign in again with MFA" | CAN WAIT | Only at 03:27 UTC on day 90 of a trashed workflow; wrong words, no data effect. |
| 416 | Task 79 M3: list and run-log trigger summaries show keys ("Deal has not moved: 14, sales, quote_sent"); a deleted stage shows "Choose a stage" | CAN WAIT | Still present (`describe.ts:203-213`). A staging user will see it, but it is cosmetic, correct and consistent with the other triggers' summaries. Belongs to the words polish pass. |
| 428 | Task 79: the sweep's hourly cost grows with workflows × stale deals (2.1 s at 76k deals × 2) | CAN WAIT | Staging volume is far below that. |
| 428 | Task 79: a catch-up's `created_at` can be milliseconds in the future | CAN WAIT | Harmless (ledger). |
| 428 | Task 79: EN84 publish-while-on limit | CAN WAIT | As ruled. |
| 428 | Task 79: M3 rest (keys in summaries, "Choose a stage") | CAN WAIT | Same as l.416. |
| 434 | Copies (gallery "(copy)", Duplicate) have no key, so a step naming a workflow by key reaches only the original | CAN WAIT | Ruled and accepted; documented limit. |
| 435 | Task 80: the Workflows list's Needs column shows connectors only, not missing pipelines or fields | CAN WAIT | The gallery card lists them before adding, and the builder flags a missing record. |
| 441 | Gallery Needs wording for missing pipelines and fields differs from the builder's | CAN WAIT | Ruled (M1): two correct wordings until the polish pass. |
| 448 | Task 80: the "A trigger that is not available" fallback sentence | CAN WAIT | Unreachable for published templates (ledger). |
| 448 | Task 80: an if/else or split adds preview lines beyond its one step | CAN WAIT | No shipped template has that shape. |
| 463 | Merge: `import_contacts_bulk.test.sql:129-132` EXPLAINs a copy of the lookup, not the real call | CAN WAIT | Test precision; `query_speed.test.sql` guards the real path. |
| 478 | Task 19: sample runs are dated before their workflow's switch-on | CAN WAIT | Local demo only, visible only in the Audit log's order. |
| 485 | Task 19 M1: no test compares the seed's sample-run rows with real engine output | CAN WAIT | Local demo only; the seed already re-reads HQ and the Needs rule and stops on drift there. |
| 489 | Task 19: `seed-demo.ts` sends the web-lead row to `webhook_delivery` without `prepareImportRows` | CAN WAIT | Local demo with synthetic clean rows (no SSN or card), and the seed is refused on any hosted URL. Fix the comment when the seed is next touched. |
| 489 | Task 19: cosmetic `null as unknown as` casts | CAN WAIT | Cosmetic. |
| 489 | Task 19: demo endpoints store `preset` null (the route defaults to "generic") | CAN WAIT | Local demo; the same behaviour as a real endpoint with no preset. |
| 493 | EN92 (the release ruling, names "parked line") | n/a | Not an item. |
| 19 (extra, "Deferred") | `scripts/add-member.ts` has no local-only guard | CAN WAIT | By design: go-live §5 runs it against production. It skips the demo agency. |
| 361 (extra, "deferred") | EN32b: text-back guard on Add-to-workflow deferred to Task 83 (tripwire test) | CAN WAIT | No call trigger exists in E1; the tripwire test fails once one registers. |

## Checked

- **Pack versions (EN64):**
  - All 13 pack files are `version: 2`, and main's files at 20282ad are `version: 1` (`git show 20282ad:packs/base/b2b.json`).
  - The v2 changes against v1 are exactly: the version bump, `web_lead` in each base's tags (overlays inherit it), the four never lines reworded to "Never take card numbers; send a payment link instead" (b2b loses "Stripe"), the ai-agency checklist workflows, and `packs/shared/workflows.json` merged into every base by `withShared` (`src/lib/packs/load.ts:19-26`).
  - No engine migration writes `public.packs`; they only read it.
- **`seed:packs` on a hosted database that already holds v1** (`scripts/seed-packs.ts`):
  - `loadAllPacks` returns only the v2 files. The edit check compares only `key@version` pairs that exist in the files, so stored v1 rows are never compared or changed. Every `key@2` missing from the database is inserted. Re-running is then "0 new, 13 up to date".
  - Shell variables win over `.env.local` (`process.loadEnvFile` does not override them), as go-live §5 relies on.
  - Edge: a stored v2 that differs (for example one made by following the old "bump to version 2" note) makes the seed stop and insert nothing. Hence the pre-check in step 7.
  - The New client form and the gallery pick the newest version per key (`clients/new/page.tsx:22-24`, `gallery.ts:58-62`), so v1 and v2 coexist safely.
  - Local DB (read-only select): only v2 rows, each with `workflows` (1 template; ai-agency 3 per its content test).
- **Templates honest** (`packs/shared/workflows.json`, `packs/overlays/ai-agency.json`):
  - The copy is "We got your request…", "Following up on your request…" and "Call {{contact.first_name}} about their request", with placeholders `contact.first_name`, `business.name` and `business.phone`.
  - No AI, tool or CRM name. No result or approval promised ("We will get back to you shortly" is a service line, not a result).
  - The funding pack gets Speed to lead installed off, with no funding talk.
  - `content.test.ts:818-834` runs `clientCopyProblem` on every send text of every pack, and forbids marketing SMS for status-only packs.
  - The only open question is the purpose class (M7).
- **Scripts against a hosted database:**
  - `scripts/shared.ts` adds only pure helpers (`parsePort`, `parseAppUrl`, `portOf`); `localServiceClient` and `isLocalApiUrl` are unchanged (http, a loopback host, the `[api]` port from `config.toml`, and the key printed by `supabase status`).
  - `seed-demo.ts main()` calls `localServiceClient()` before any request; `parseAppUrl` and `demoKek` run before any write.
  - The new `seedWorkflows` uses only that service client and the demo owner's session on the same URL: no `fetch` to `APP_URL`, no `/api/engine` call, no provider. Leads go through the `webhook_delivery` RPC, not the route, so no kick runs.
  - `seed-packs.ts`, `add-member.ts` and `reset-mfa.ts` are unchanged and intentionally hosted-capable.
  - The e2e and integration helpers keep their `isLocalUrl` refusals (`tests/e2e/users.ts:24`, `tests/integration/db.ts:19`).
  - The demo-safety port pins move with dca4a38 only (`git show --stat dca4a38`).
- **`docs/go-live.md` against the code:**
  - The `engine_url` and `worker_secret` reads, trimming and no-op when missing: `20261010235721_engine_cron.sql:457-478`.
  - The `30 seconds` or `* * * * *` choice: `:481-484`.
  - The maintenance order and the 5-second lock: the newest body in `20261011191726_stale_deals.sql`.
  - The `/api/engine` 500, 401 and 200 shapes: `src/app/api/engine/route.ts:15-24`.
  - `APP_URL` is the only new env var besides `WORKER_SECRET` (`.env.example`, `grep process.env` on the src diff); missing, the Connections page degrades to "not set" (`settings/connections/page.tsx:18-24`).
  - The proxy excludes `/u/` and `/r/`, but no route exists there (M3).
- **`docs/demo.md` against the seed:** the client counts, the runs (Northside 3 completed, Clearflow 1 failed on v2 with "stop", Trifecta 4 checklist runs), funding off, the HQ assertion and the Needs assertion all match `demo-data.ts` and `seed-demo.ts`. The only stale fact is M5.
- **Backward compatibility for the push order (step 3):** I checked main's callers of the engine's re-created functions. `contacts_in_segment` gains a defaulted `p_contact_id`, and the dropped two-argument form is replaced in the same migration. `agency_hq_summary` is dropped and re-created in one migration with an added column; old code that lacks `workflow_problems` gets no flag and no error (`flags.ts:95`).
- **Not done:**
  - No unit run: the frozen copy has no `node_modules` (a `npx vitest` attempt failed at startup and left no file behind; `git status` clean). I relied on static reading and the ledger's Task 17 and Task 19 gate counts.
  - I did not run `demo-safety.test.ts`, because it calls `supabase status`.
  - SQL migration safety beyond the cron and backfill lines quoted here is area A's.
