# Task 19 review: demo recorder, demo seed, E1 gate (dae100e..db100ed)

**Spec Compliance:** ✅ The brief's Interfaces (as EN85 reshapes them), carries 1–10 and rulings EN86, EN89 and EN90 are met. recorder.ts is rightly absent (EN85). Northside's blocked run is NO_EMAIL (EN89). Clearflow runs on an owner-published v2 and fails NO_EMAIL (EN90). The funding client has nothing on (EN86). docs/demo.md has the three required edits. The ride-along can now fail. One quality issue needs a fix or a ruling (I1).

⚠️ Could not verify:
- I did not run `tests/integration/demo.test.ts`: it drains the matcher queue, which needs a `demo:reset` I may not run. I could not apply the mutants either (the checkout is read-only). Instead I traced each EN85 mutation claim by reading each test against each check (below).
- The E1 gate counts and the e2e 252/252 run come from the report only. e2e was not re-run after db100ed. I confirmed that no e2e spec reads the seeded demo clients (grep of tests/e2e for the client names, demo-owner and `is_demo`), which is the reason the report gives.
- I did not read the seed's printed HQ line (`agency_hq_summary` needs an aal2 session). I checked the rows behind it: exactly one failed run, and it is Clearflow's.
- The "captured from a real engine run" files were deleted. I checked the seed's row shapes against the SQL and step.ts instead (named risk 2).

## Named-risk checks run

1. **EN85: one demo path that covers everything.**
   - grep of `src/lib/automation`, `src/app/api/engine/route.ts` and `src/lib/connectors/webhooks/send.ts`: `ctx.post` is reached only from `sendWebhook`, an executor. `ctx.providers.email`/`.sms` are reached only from `sendMessage` (step.ts:648-649). `runAction` sends every action to `sendMessage` or `runOutside`, and the route and `kick.ts` only call `runEngine`.
   - So there are exactly two outside points, step.ts:571 (executors) and step.ts:687 (senders), both keyed on `ctx.demo`. `ctx.demo` comes from run.ts:80, read once per client per tick (run.ts:95).
   - No second switch exists: `ctx.demo` appears only at step.ts:571/650/663/687/691.
   - The gate runs first: in `sendMessage`, `begin()` (engine_begin → `private.send_gate`, lease migration :76-83) comes before `if (ctx.demo) providerId = "demo"` (:687). A gate refusal returns through `gateDecision` before any provider code.
   - Mutation trace, by reading:
     - Removing the :687 check: the email, text, fallback and mixed-tick tests all fail, because their fake senders record a send.
     - Removing the :571 check: the webhook test fails because the fake `post` records the URL. The executor test fails because the spy is called; `executorFor` reads `EXECUTORS[kind]` at call time, so the spy is what runs.
     - Never reading `is_demo` (run.ts): every demo test fails.
     - A parallel switch before `engine_begin`: both gate tests fail (a message would be recorded instead of blocked or held).
   - These agree with the report's M1–M6.
2. **Demo seed.**
   - Definers go through `owner.session`: `workflow_publish`, `workflow_set_enabled`, `agency_hq_summary`. The draft save is a direct update through the same session (RLS applies). The service role (`db`) is used only for `.from()` inserts and updates of opportunities, tasks, contact tags, enrollments, step_runs, messages, activities and enrollment_events, which have no member definer.
   - The EN90 publish mirrors `publishWorkflow` (src/lib/actions/workflows.ts:233-269): strict parse, `publishErrors`, settings read, then `workflow_publish` with `connectionProviders(neededConnectors(def), settings)`.
   - SQL after the reset:
     - Messages: 4 rows, all `status demo`, `provider demo`, `provider_id null`, all Northside email. None is `sent`.
     - Clearflow `speed_to_lead`: v1 has on_fail task, v2 has on_fail stop and is current. Audit: `workflow.published` ×2 and `workflow.enabled` ×1.
     - Runs: Clearflow has 1 failed run (n_reply01, visit 3, NO_EMAIL, ended_at null, version 2). Northside has 3 completed runs (visit 7). Trifecta has 4 completed runs (3 `t_sales01`, 1 `t_onboard01`). The funding client has nothing on and no runs.
     - History reason codes are only NO_EMAIL and WAIT_TIMEOUT. NO_EMAIL is real: engine_begin (20261010213747:79-80) and describe.ts:30.
   - Shapes checked against the code:
     - `engine_apply` writes a `done` step run (20261010205103), so a step run on a blocked step with a task is right.
     - `fail()` in stop mode calls `engine_stop` first, then flushes the held `blocked` line. So the history order `failed` then `blocked {then: stop}`, with no step run, is right.
     - `engine_finish` writes step_done `{step_run_id, message_id}` and an activity with an `opportunity_id` only for opportunity subjects.
     - `checklist_add` writes `{kind, opportunity_id, stage_id, added}` (20261011154034:118).
   - The Northside phone-only lead has SMS consent and no opt-out, so the gate answers `send` and NO_EMAIL is the block the engine gives.
3. **Safety guard.**
   - `scripts/shared.ts` is not in the diff, and `localServiceClient()` is still the first call in `main()`.
   - The new imports (`hq/summary`, `hq/flags`, `publish-check`, `needs`, `definition`, `describe`, `placeholders`, `catalog`, `checklists`) read no env and create no client.
   - Every new write goes through `db` or `owner.session`, and both come from the guarded setup.
4. **engine.test.ts −17.**
   - The removed test was the old "a demo agency's send calls no provider…" test. It toggled `is_demo` on the shared fixture and checked only message status and activity type.
   - demo.test.ts:99-118 replaces it and checks more: provider_id null, body, sent_at, the step run's `provider_ref demo`, the activity body, the run status and "Demo: not sent".
   - The one setup it drops (a demo client with an email sender configured) runs through the same :687 branch. The text test covers that branch with `sms_provider` set and a sender passed. Coverage moved; nothing was lost.
5. **import_contacts_bulk ride-along.**
   - `wv` watches tag `csv`, and every CSV row adds `csv`. The matcher (`engine_match_events(1000)`) runs before the no-run check.
   - Within one pgTAP transaction, `automation_events.created_at` defaults to `now()` and the EN39 trigger stamps `enabled_at := now()` (20261010235721:39). They are equal, so EN39 does not skip the events, and a queued tag event would start a run. The assertion can fail, which agrees with the report's RED by redefinition.
   - The file has 17 assertions for `plan(17)`. The guard block is unchanged.
6. **docs/demo.md.**
   - Counts match the database: Northside 28 contacts / 31 deals (3 "web lead"); Clearflow 25 / 25 (1); Trifecta 26 / 29, with checklist tasks on 4 deals and 40 tasks; Summit 30 / 32; Hartley 24 / 22; Funding 26 / 24. That is four "Demo: not sent" emails.
   - The new text adds no AI or tool names to client-facing copy (seeded texts pass `clientCopyProblem` and `claimProblems` in the unit file), and it promises no results.
   - Two sentences overstate (I1, M2).
7. **Focused unit run:** `npx vitest run tests/unit/scripts/demo-data.test.ts` gives 95/95, with no stray output.

## Strengths

- EN85 is handled exactly as ruled. There is no second switch. The proof runs the real engine against the local database with a demo agency and a real one in one tick. `EXECUTOR_SAMPLES` must equal `Object.keys(EXECUTORS)`, so every future connector executor is pulled into the proof (the global carry).
- The gate is proven to run for demo clients, with both a block (no SMS consent, with its task) and a hold (QUIET_HOURS). The email fallback of a blocked text is also recorded "Demo: not sent".
- `seedWorkflows` is ordered with care:
  - effects are written before switch-on, so EN39 means nothing the seed queues can start a run;
  - switch-on goes through `workflow_set_enabled` (enabled_at and the audit row);
  - the runs go to tables no trigger watches.
  - It checks that every planned step exists in the live version, and it ends with a real post-condition: `agency_hq_summary` as the owner (aal2), with the page's own `toHqRows`/`clientFlags`.
- The plan walks the pack's own template, with texts from `renderText` and task titles from `failureTitle`. It follows on_fail exactly as `fail()` does, and an unknown step kind or mode stops the seed rather than invent a result. EN90's change is applied once (`withChanges`) and used by both the plan and the seed.
- The phone-only lead is drawn after every random draw, so the rest of the plan is unchanged. Timing invariants (start after the lead or stage entry, end by now, nothing overdue by days) are tested at 7 instants.
- The ride-along fix is minimal and correct, and the RED evidence matches the SQL (`now()` parity).

## Issues

### Critical
None.

### Important

**I1. Speed to lead's sample runs start from "New lead" for leads that no lead source exists to deliver** (`scripts/demo-data.ts:1442-1450` `leads()`, `scripts/seed-demo.ts:658` `seedWorkflows`, `docs/demo.md:74`)
- **What.** Speed to lead's only trigger is `lead.received` ("New lead"). Only a delivery to a lead-source webhook queues that event: `src/lib/connectors/webhooks/spec.ts:2-4` and `webhook_delivery` (20261011122555:121).
  - Neither Northside nor Clearflow has any webhook endpoint (`webhook_endpoints`: 0 rows for every demo client).
  - `leads()` picks contacts "made by hand (an import starts no runs)". A contact made by hand queues `contact.created`, never `lead.received`, so the comment's reason is wrong.
  - The seeded Northside runs belong to hand-entered leads whose sources are Referral, Yelp and Facebook.
- **Why.**
  - EN89 and EN90 ruled that the demo shows only what the real engine does. The real engine cannot start these runs in these clients as seeded.
  - It shows on screen. The Workflows list (load.ts:72 counts "webhooks" only when the client has an endpoint; needs.ts `CONNECTOR_WORDS`) shows Speed to lead On with "Add a webhook for this client first" next to three runs "Started when: New lead". The report's concern 4 names only the email-sender need and misses this one.
  - docs/demo.md:74 says each run "is what the engine itself records for a demo client in that situation", which is not quite true.
- **Fix.** Before the runs, as the demo owner, create one inbound lead-source endpoint per Speed-to-lead client through the Webhooks page's definer: `webhook_endpoint_create(p_client_id, p_direction 'in', p_name 'Website form', p_lead_source true)`. Then draw (or make) the run leads with that endpoint's source. This is one definer call per client and a `leads()` filter, and it also clears the second "Needs" line. The other option is a controller ruling to accept it, with docs/demo.md saying the leads were entered by hand and the runs are illustrative.

### Minor

- **M1. The engine-fidelity check is not committed** (`docs/demo.md:74`, `scripts/seed-demo.ts:658-1103`).
  - The seed hand-writes the engine's row shapes: history order, detail keys, visit numbers, no step run on a stop, step run before message.
  - The proof was throwaway integration files that were deleted. Nothing fails if engine output changes and the seed drifts.
  - Fix: commit one demo integration test that runs Speed to lead for a demo client (a lead with an email, a phone-only lead, and the v2 stop) and compares its `enrollments`/`step_runs`/`enrollment_events`/`messages` rows (kinds, reasons, detail keys, visits) with what `seedWorkflows` writes for the same plan.
- **M2. docs/demo.md:64 implies the demo ticks.** It says "A demo client's workflows run for real whenever the engine runs (in a deployed app, the 30-second tick…)", but the demo is local-only (docs line 3). Locally `engine-tick` has no `engine_url`, so new demo leads start nothing until `/api/engine` is called (report concern 2). Fix: add one plain sentence saying that locally the engine runs only when `/api/engine` is called or a webhook kicks it.
- **M3. Engine error lines may print during demo.test.ts** (demo.test.ts:107-262 `tick()`; engine-fixture.ts:38 defaults `log` to `console`).
  - The no-consent block calls `fail()`, which logs "engine: a step failed" to stderr. The report shows no test output, and I could not run the file, so this is unconfirmed. engine.test.ts does the same.
  - Fix: pass a capturing `log` (as hooks-out.test.ts:123 does) and assert it holds codes and ids only.
- **M4. demo.test.ts:66 comment is wrong.** It says neighbouring zones are "at most 3 hours apart", but São Paulo (−3) to London in BST (+1) is 4 h. The 7-hour windows still always hold a zone, so the tests are sound; fix the comment.
- **M5. tests/unit/scripts/demo-data.test.ts:460 has a near-tautological flag check.** It feeds `workflow_problems: runs.length`, counting all runs rather than failed ones, so it only shows that `clientFlags` maps 1 to "Workflow failing". Use `runs.filter((r) => r.status === "failed").length`. The real proofs are the `flagsOf` test and the seed's HQ check.
- **M6. scripts/demo-data.ts:1243 repeats a check inside a loop.** `spec.deals.some((row) => row[4]?.checklist)` runs for every deal inside the `forEach`, repeating :1221's check. Hoist both into one `const viaWorkflow`.
- Acknowledged and not re-raised: the controller's deferred minor that sample runs are dated before their workflow's switch-on (EN39), visible only in the Audit log's order.

## Assessment

**Task quality:** Needs fixes

**Reasoning:** EN85 is proven by one path that covers every send, webhook and executor, with the gate first. The seed respects aal2 definers, EN39, EN86, EN89 and EN90, and the database state matches the docs. But the Speed to lead sample runs start from a "New lead" event that no lead source in the demo could deliver, the same class of defect EN89/EN90 were ruled against. A fix of one owner definer call per client (or a ruling) closes it.
