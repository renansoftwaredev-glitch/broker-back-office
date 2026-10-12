# Task 19 report: demo recorder, demo seed, the E1 gate

Status: NEEDS_CONTEXT. Everything in the brief is built, tested and committed. The whole E1 gate is green (counts below).
- Ruling needed: two of the brief's verbatim sample values show the demo doing something the shipped engine never does. That conflicts
  with "Facts only" (dispatch-common.md) and with docs/demo.md's own rule ("Nothing in it promises something the app cannot do today").
- I built both exactly as the brief says. Either option below is a small, data-only change.
- Checkout /home/user/trifecta-crm, branch feat/automation-engine, BASE dae100e (tree clean at start, no foreign changes).

Commits (staged by path, cloud-context trailer, not pushed). They sit on the controller's ledger-only commits 6b5c743..d70fc08, which
touch `.superpowers/` only:
- 31f52d1 test(demo): prove the one demo path covers every send, webhook and executor; the CSV import check can fail
- bc78c32 feat(demo): demo agencies run workflows for real with every message recorded as Demo: not sent
- aaaed00 docs(demo): the demo's workflows, its sample runs and "Demo: not sent"

## Ruling needed (two sample lines)

### 1. Northside's "one blocked NO_CONSENT with its task"

The send gate never blocks a transactional email for consent.
- Where: `private.send_gate` rule 3, `supabase/migrations/20261010185448_send_gate_fixes.sql:152`. It blocks NO_CONSENT only when
  `v_sms or p_purpose = 'marketing'`.
- Speed to lead (`packs/shared/workflows.json`, Task 17) sends only transactional emails. With the live gate, this lead's emails would be
  sent.
- As seeded, the run log reads "Blocked: no email consent → task created" on "We got your request". That tells a prospect the app holds
  back auto-replies for consent, and it does not.

Options:
- **A.** Keep it as sample data, as the brief says.
- **B (my recommendation).** The same run for a phone-only lead.
  - engine_begin then blocks the email with NO_EMAIL, and the on_fail task is "Email not sent: they have no email address. Contact them
    another way."
  - I captured exactly this from the real engine for a demo client (log below).
  - The change: the third Northside run uses `{ blocked: "NO_EMAIL" }`, and `leads()` picks a contact with a phone and no email for it
    (the plan has some: about 8 % of contacts with phones have no email). One test row and one docs sentence change with it.

### 2. Clearflow's "one failed run (CONNECTION_MISSING)"

No client can get this run with the shipped template:
- Every Speed to lead send has `on_fail: task`. step.ts `fail()` in task mode makes a task, and the run goes on to completion.
- A demo client never meets CONNECTION_MISSING at all: step.ts:650 skips it (the carry notes this).

The HQ flag, the "Workflow problems" banner and the run log all render the failed run correctly. But the run's own step says "if this
fails: create a task".

Options:
- **A.** Keep it, labelled as seeded sample data. docs/demo.md already says so, and why.
- **B.** Make it a path the demo engine really takes.
  - The demo owner publishes Speed to lead v2 with the first email set to "stop the run" (workflow_publish as the owner: the builder's
    path).
  - The failed run is then a phone-only lead: NO_EMAIL, then the on_fail stop, then `failed NO_EMAIL`.
  - HQ still shows "Workflow failing", and the log reads "Blocked: they have no email address → the run stopped".
  - Cost: an owner-made v2 (the workflow shows v2 and an audit row) and about 30 seed lines. CONNECTION_MISSING goes.
- **C.** Keep CONNECTION_MISSING on such a v2. This fixes the on_fail mismatch only; a demo client still never meets CONNECTION_MISSING.

My lean: **1B and 2A.**

## EN85: what the existing demo path covered, and what I extended

Covered already (Task 9), as one mechanism:
- run.ts `readClient` reads `agencies.is_demo` once per client per tick.
- step.ts:571 records any executor as `{status: done, providerRef: "demo"}` without calling it. That covers `webhook.send` (ctx.post) and
  every future connector executor.
- step.ts:650 needs no sender for a demo client.
- step.ts:687 uses provider id "demo" instead of calling `providers.email` / `providers.sms`.
- `engine_finish(p_provider_ref 'demo')` sets the message to `demo`, with provider_id null, sent_at and the timeline activity.
- describe.ts shows such a message as "Demo: not sent".
- The gate (engine_begin) runs before all of this, so holds and blocks still happen.

Every network path today goes through those two points:
- sends: sendMessage, including a blocked text's email fallback;
- executors: EXECUTORS holds only `webhook.send`. `internal_notice` has no executor yet, so it is NOT_BUILT for every client.
- `liveProviders()` is empty.

Nothing needed extending, so no second switch exists. `src/lib/connectors/recorder.ts` was not created: no test or later task needs
injectable fakes. The tests use the fixture's fakeEmail/fakeSms and a fake post.

## Built, file by file

### `tests/integration/demo.test.ts` (new, 8 tests)

The real engine, with a demo fixture agency (`is_demo`) and a real one.
- The brief's two tests:
  - an email calls no provider; the message is `demo` with provider_id null, the step run has provider_ref `demo`, there is one `email`
    activity, and describeEvent reads "Demo: not sent";
  - an outbound webhook posts nothing, and the endpoint records no delivery.
- A text with its first-text STOP line.
- "no connector executor runs": every EXECUTORS entry is spied. `EXECUTOR_SAMPLES` must list every executor kind, so a connector task
  that adds an executor must add a sample.
- The gate still runs: a text without consent is blocked with its task, and a text at night is held QUIET_HOURS.
- A blocked text's email fallback is recorded "Demo: not sent".
- In one tick, a demo client's email is recorded and a real client's goes to its provider.

### `tests/integration/engine.test.ts`

The brief's first test moved from here to demo.test.ts, so it has one home. Count 42 → 41.

### `supabase/tests/import_contacts_bulk.test.sql` (ride-along 9)

Workflow `wv` watches the CSV import's tag `csv`, and the matcher runs before the no-run check. plan 16 → 17.

### `scripts/demo-data.ts`

- `demoWorkflows(client, now, packs): DemoWorkflowPlan` returns `{ on, runs }`. Types: DemoRun, DemoRunStep, DemoRunTask.
- Lead runs walk the pack's own Speed to lead template (the strict parser).
  - Texts come from the engine's `renderText`; on_fail task titles from `failureTitle`.
  - A step kind the walk does not know stops the seed.
  - Timing: start at the lead + 20 s, steps 2 s apart, the 15-minute wait, the wake at the next tick (+25 s).
  - Contacts: made by hand, at least 1 h old, with an email; those without a deal first.
  - A run's task is done 40 min after it was made once it was due more than a day ago; otherwise it stays open. So no sample run leaves
    work overdue by days.
- Trifecta: rows can carry `checklist: true` (Discovery held, Proposal sent, Contract out, and Hartley & Cole's Build).
  - Their checklist tasks are dated from the stage entry (+22 s) with `checklistTasks`.
  - They are assigned as checklist_add assigns them (the deal's owner, or nobody), and done when past due.
  - `checklistRuns` makes one run per such deal, using the template whose trigger watches that deal's pipeline.
  - Other packs keep the "add checklist button" behaviour, so the funding client is unchanged.
- Summit, Hartley & Cole and Trifecta Funding: nothing on (EN86 for funding).

### `scripts/seed-demo.ts`

- Tasks are inserted with ids kept (inOrder), plus created_at and the checklist assignee.
- `seedWorkflows` runs per client, right after the client exists:
  1. It writes what the runs did: the deal "<first name> web lead" (value 0, first pipeline, first open stage), the `web_lead` tag and the
     tasks. Contacts, deals and tasks are the only tables that queue automation events.
  2. It switches the workflows on as the owner does: `workflow_set_enabled`, which sets enabled_at (EN39) and writes the audit row. So
     nothing the seed queued can start a run.
  3. It writes the runs, step runs, messages (status from the plan, always `demo`), activities and history. No automation event watches
     these tables.
- Checks: every planned step exists in the installed version, and a run's deal goes to the first pipeline by position.
- At the end it reads `agency_hq_summary()` as the demo owner (aal2), applies `toHqRows` and `clientFlags`, and throws unless "Workflow
  failing" is on exactly the clients with a failed sample run. This is carry 4's asserting check.

### `tests/unit/scripts/demo-data.test.ts` (+13)

- The brief's two tests, with verbatim names.
- Only Northside, Clearflow and Trifecta switch anything on; the funding client never does (EN86).
- Northside's three runs, step by step.
- Trifecta's four checklist runs.
- Workflow texts pass `clientCopyProblem` and `claimProblems`.
- At each of the 7 instants: runs start after their lead or stage change, end by now, and leave nothing overdue by days.
- The HQ-flag test feeds the plan's runs: Clearflow = overdue_work, workflow_failing, payment_problem.
- The checklist test checks due dates from the run time, and that the funding client keeps the button behaviour.

### `docs/demo.md`

- "Not in the demo": sends are recorded as "Demo: not sent".
- Northside has 31 deals, with Speed to lead on.
- Clearflow has 25 deals: "A payment problem and a failing workflow".
- Trifecta's checklists come from its workflows.
- The HQ summary gains "one workflow failing (Clearflow)".
- A new "Workflows" section: what is on, each sample run, what demo.test.ts proves, and that the failed run and the blocked sends are
  seeded sample data.

## RED then GREEN

### demo.test.ts

All 8 pass against the shipped short-circuit, which is the EN85 proof. RED by mutation: each mutant was applied alone, the file run, and
the original restored.

| Mutant | Tests that fail |
|---|---|
| M1: sender called for a demo client (step.ts:687) | 4 |
| M2: executors called (:571) | 2 |
| M3: demo send needs a sender (:650) | 3 |
| M4: is_demo never read (run.ts) | 6 |
| M5: every client treated as demo | 1 (the mixed tick) |
| M6: a parallel demo switch before engine_begin, skipping the gate | 6 (both gate tests included) |

### Ride-along 9

A scratch copy redefines import_contacts without engine.bulk right before the CSV import, inside the file's transaction (rolled back).
- Old file: only "queued no event" fails; :137 passes, so it could not fail.
- New file: tests 15, 16 (the matcher started 50) and 17 (50 runs) fail.
- Real function: 17/17.

### demo-data.test.ts

- RED 1: the committed demo-data.ts gives "TypeError: demoWorkflows is not a function"; no tests ran.
- RED 2: demoWorkflows stubbed to switch nothing on gives 12 failed / 83 passed.
- GREEN: 95/95.

### Engine fidelity

A throwaway integration file (deleted, never staged) ran the real engine on Speed to lead for a demo client and printed every row. The
seed mirrors those rows:
- the history kinds, their order and the detail shapes;
- visits 1..7, with two at the wait;
- the message with provider "demo";
- the activity, the deal and the tasks.

Checked after `demo:reset` with SQL, and by rendering each seeded line through describeEvent:
- "Demo: not sent"
- "Blocked: no email consent → task created"
- "Waiting until …"
- "The time to wait ran out: went on"
- "Failed: nothing is connected to send this"
- "Started when: New lead" and "Started when: Deal entered a stage: sales"

## E1 gate (carry 7)

| Step | Result |
|---|---|
| `npx supabase db reset` | 0 (33 s) |
| `npm run seed:packs` | 0, "0 new, 13 already up to date" |
| `npm run demo:seed` | 0; 6 clients, 158 contacts, 159 deals (+4 made by the runs), 155 tasks (+5 made by the runs) |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` | 153 files, 4115 passed (4102 at the merge gate + 13) |
| `npm run test:int` | 22 files, 183 passed (176 + 8 demo − 1 moved) |
| `npm run test:db` | 59 files, 3443 tests, PASS (3442 + 1) |
| Whole e2e, run 1 | no test ran: "Timed out waiting 120000ms from config.webServer"; Next warned "Slow filesystem detected" for .next/dev (1.6 GB) |
| Whole e2e, run 2 (whole suite again) | **252 passed (26.3 min)**, pinned Chromium 156 |
| `npm run demo:reset` | 0 |

- Run 1 of e2e: ports 3100/4699 were free, and the only next-server process was Supabase Studio's. It is infrastructure, not a test.
- Carry 10: neither timing failure repeated. workflows.spec.ts:97 and :1118 both passed, so no test change was made.
- Browser: per cloud-context.md as it now reads, e2e ran with plain `npx playwright test` (the pinned Chromium 156 in /opt/pw-browsers;
  PLAYWRIGHT_BROWSERS_PATH is already set in the environment). That supersedes the scratch Chromium 141 path in my dispatch.
- Afterwards: nothing left on 3100/4699, and no dev server, playwright, vitest or tsx process.

## HQ check (carry 4)

The demo:seed and both demo:resets each printed `Agency HQ: "Workflow failing" on Clearflow Plumbing (Demo)`. That line comes from the
seed's check:
- `agency_hq_summary()` is read as the demo owner (aal2);
- the page's own rule is applied: `toHqRows`, then `clientFlags`;
- the seed throws unless the flagged clients equal those with a failed sample run.

The unit test also asserts it from the plan: Clearflow's flags are overdue_work, workflow_failing, payment_problem, and no other client has
workflow_failing.

## Deviations (with reasons)

1. `demoWorkflows(client, now, packs)` takes `packs`. The brief's signature has two arguments, but the runs must use the pack's own
   templates and texts (EN64, carry 2), and a pure plan cannot load them itself.
2. The sample runs also write what their steps did: the deal, the `web_lead` tag, the call task and the on_fail tasks. Without them the
   run log would show "Done: Create a deal" for a deal that does not exist.
3. Trifecta's existing three checklists now come from the checklist workflows, plus Hartley & Cole's Build checklist, dated from the stage
   change. Trifecta tasks go 33 → 40. With the workflows on, the button story no longer fits, and the brief asks for runs of both workflows.
4. The demo test moved out of engine.test.ts. recorder.ts was not created (EN85).
5. The HQ check lives in the seed. An e2e cannot sign in as the demo owner without .demo/login.md, which I may not read.

## Concerns for later tasks

1. **EN39 and the sample dates.** The sample runs are dated before their workflow's `enabled_at` and its `workflow.enabled` audit row
   (both seed time, set the normal way per carry 2). Only the Audit log's order shows this.
2. **Locally the engine does not tick.** `engine-tick` has no `engine_url` secret here. New demo runs start only when /api/engine is
   called or a webhook kicks the engine. The docs state the deployed behaviour only.
3. **Tasks 21+.**
   - Senders through sendMessage and executors through runExecutor are covered by the demo path automatically.
   - A connector that sends outside those two would bypass it.
   - demo.test.ts fails until each new executor adds a sample to `EXECUTOR_SAMPLES`.
4. **Speed to lead needs `google`** (EN63), and the demo clients have no email sender. So the Workflows list's Needs column reads "Choose
   an email sender…" for Northside and Clearflow, while their runs show recorded emails. This is accurate for a real client.
5. **Leftover fixture agencies.** demo.test.ts flags its own fixture agency `is_demo`. If a run is killed mid-file, the next `demo:reset`
   deletes that leftover too.
6. **e2e start-up.** The first e2e start on this container timed out at the 120 s webServer limit (cold dev compile on a slow filesystem).
   If it recurs, the gate could warm `.next` first. I did not change the timeout (carry 10's rule).

## Log (as written during the task)


- Read the shipped demo path: run.ts readClient (`demo: agencies.is_demo`, cached per client per tick), step.ts:571 (executors), :650
  (no CONNECTION_MISSING for demo), :663/:687 (sends: provider "demo", no sender call), engine_finish (p_provider_ref 'demo' -> message
  status demo, provider_id null, sent_at, timeline activity). EXECUTORS holds only webhook.send; internal_notice has no executor yet
  (NOT_BUILT for every client). liveProviders() is empty. So every network path today goes through those two short-circuits.
- Commit 31f52d1 (test-only): tests/integration/demo.test.ts (8 tests, real engine, a demo fixture agency and a real one); the brief's
  first test moved there from engine.test.ts (42 -> 41); import_contacts_bulk.test.sql plan 16 -> 17 (ride-along 9).
  - The 8 pass against the shipped short-circuit (EN85: coverage proof). RED by mutation (each applied alone, file run, restored):
    M1 sender called for demo (step.ts:687) -> 4 fail; M2 executors called for demo (:571) -> 2 fail; M3 demo send needs a sender
    (:650) -> 3 fail; M4 is_demo never read (run.ts) -> 6 fail; M5 every client demo -> 1 fails (the one-tick mixed test); M6 a parallel
    demo switch before engine_begin (skips the gate) -> 6 fail, both gate tests included.
  - Ride-along 9 RED: a scratch copy redefines import_contacts without engine.bulk right before the CSV import, inside the file's own
    transaction (rolled back). Old file: only "queued no event" fails, :137 passes (it could not fail). New file: tests 15, 16 (matcher
    started 50) and 17 (50 runs) fail. Real function: 17/17 via `npx supabase test db`.
  - recorder.ts NOT created (EN85): no test or later task needs injectable fakes; the tests use the fixture's fakeEmail/fakeSms and a
    fake post. liveProviders() stays the only sender registry; a connector's sender or executor is covered by the same two checks.
- Captured what the engine itself writes for a demo client's Speed to lead run (a throwaway integration file, deleted, never staged):
  history `started` (node n_deal01, version 1, {}), `step_done` per step with the effect's detail ({kind: deal_create, opportunity_id},
  {kind: tag_add, contact_id}, {message_id, step_run_id}, {kind: none} twice at the wait, {kind: task_create, task_id}), the executor's
  held lines after them (`waiting {until}`, `resumed WAIT_TIMEOUT`, `blocked <reason> {channel, then: task}`), `completed`; step runs at
  visits 1..7 (two at the wait); messages status demo, provider "demo", provider_id null, sent_at; one email activity per message; the
  deal "<first name> web lead" (value 0, first pipeline, first open stage, no owner); tasks with no assignee. The seed mirrors exactly
  this (checked after `demo:reset` with SQL and by rendering the seeded lines through describe.ts's describeEvent).
- Commit bc78c32 (scripts/demo-data.ts, scripts/seed-demo.ts, tests/unit/scripts/demo-data.test.ts):
  RED 1: committed demo-data.ts -> "TypeError: demoWorkflows is not a function", no tests ran. RED 2: demoWorkflows stubbed to switch
  nothing on -> 12 failed / 83 passed (the 5 new workflow tests and the HQ-flag test at all 7 instants). GREEN: 95/95; tests/unit/scripts
  232/232. `npm run demo:reset`: OK, prints `Agency HQ: "Workflow failing" on Clearflow Plumbing (Demo)`.
- Commit aaaed00: docs/demo.md (+ the seed's per-client line counts the deals and tasks the runs made).
- Note: the controller committed ledger-only commits (6b5c743..d70fc08, .superpowers/ only) on the branch while I worked; my commits sit on
  d70fc08. cloud-context.md changed meanwhile: e2e now runs with plain `npx playwright test` (pinned Chromium 156 in /opt/pw-browsers,
  PLAYWRIGHT_BROWSERS_PATH already set in the environment), superseding the scratch Chromium 141 path in my dispatch. The gate follows it.
- E1 gate started 03:3x UTC (background script: db reset, seed:packs, demo:seed, typecheck, lint, unit, int, pgTAP, whole e2e, demo:reset).
- Gate so far: db reset 0 (33 s); seed:packs 0 ("0 new, 13 already up to date"); demo:seed 0 (prints `Agency HQ: "Workflow failing" on
  Clearflow Plumbing (Demo)`); typecheck clean; lint clean; npm test 153 files / 4115 passed (4102 at the merge gate + 13 new).
- Gate: test:int 22 files / 183 passed (176 + 8 demo - 1 moved); test:db 59 files / 3443 PASS (3442 + 1). Whole e2e started 03:39 UTC.
- Gate e2e run 1 (03:39): no test ran. "Error: Timed out waiting 120000ms from config.webServer" (Next: "Slow filesystem detected" for
  .next/dev, 1.6 GB). Ports were free; the only next-server process is Supabase Studio's. Then demo:reset ran (OK). Re-run of the whole
  suite started 03:42: "Running 252 tests using 1 worker".

## Rulings EN89/EN90

Commit: db100ed `fix(demo): sample runs show only what the engine does (no email, a stopped step)`. 4 files, staged by path, not pushed:
scripts/demo-data.ts, scripts/seed-demo.ts, tests/unit/scripts/demo-data.test.ts, docs/demo.md.

### What changed

**EN89, Northside.** The blocked run is the newest hand-made lead with a phone and no email (`leads(..., phoneOnly)`), with outcome
`{ blocked: "NO_EMAIL" }`.
- Both emails are blocked. Each block makes the step's task: "Email not sent: they have no email address. Contact them another way."
- The two other runs are leads with an email, as before.
- The walker now follows each step's own "What if it fails" exactly as step.ts `fail()` does:
  - task → the task, then go on;
  - stop → the run fails at that step;
  - any other mode stops the seed.
- The old `stop` outcome (CONNECTION_MISSING) is gone.

**EN90, Clearflow.**
- `DemoWorkflowPlan` gains `changes`. Clearflow's is `[{ workflow: speed_to_lead, node: n_reply01, onFail: { mode: "stop" } }]`.
- `withChanges(def, key, changes)` is exported, and both the plan and the seed use it.
- The seed (`seedWorkflows` stage 0), as the demo owner (aal2), does what the builder does:
  1. checks the changed definition (strict parse + `publishErrors`);
  2. saves the draft (`update ... eq updated_at`);
  3. calls `workflow_publish(p_workflow_id, p_expected_updated_at, p_needs = connectionProviders(neededConnectors(def), settings))`, as
     `publishWorkflow` does;
  4. only then switches the workflow on and writes the run on the live version (v2).
- Every contact the plan draws for Clearflow has an email. So Clearflow gains one lead: "Website form", phone-only, 30 h ago, the first
  free made-up name and 555-01xx number. It is added after every random draw, so the rest of the plan is unchanged (25 contacts).
- The run fails at n_reply01, visit 3, `NO_EMAIL`, ended_at null. There is no step run for that step and no task.
- History: started, step_done ×2, `failed NO_EMAIL`, `blocked NO_EMAIL {channel: email, then: stop}`.

### The engine's own rows for EN90

A throwaway integration file, deleted and never staged, ran the real engine for a demo client: Speed to lead with n_reply01 set to
`{mode: stop}`, and a phone-only contact. It recorded:
- the run: failed, node n_reply01, visit 3, error NO_EMAIL, ended_at null;
- history `started`, `step_done {deal_create}`, `step_done {tag_add}`, `failed NO_EMAIL {}`, `blocked NO_EMAIL {then: stop, channel: email}`;
- step runs at n_deal01 (1) and n_tag001 (2) only;
- no message, no task.

The seed writes exactly this.

EN89's shape (`step_done {task_create}` then `blocked NO_EMAIL {then: task}` on both emails, two "Email not sent: they have no email
address…" tasks) is the capture logged earlier.

### Evidence

**RED.** The updated unit file against the pre-ruling demo-data.ts (given a no-op `withChanges` export so it imports): 3 failed / 92
passed. The three are exactly the EN89 Northside test, the EN90 Clearflow test, and the "only Clearflow publishes a change" assertion.

**GREEN.**

| Check | Result |
|---|---|
| `npx vitest run tests/unit/scripts/demo-data.test.ts` | 95/95 |
| `npm test` | 153 files / 4115 passed |
| `npm run test:int -- tests/integration/demo.test.ts` | 8/8 |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run demo:reset` | twice, both OK, each printing the two lines below |

What each `demo:reset` printed:
- `Clearflow Plumbing (Demo): 25 contacts, 24 deals, …` with `Workflows: Speed to lead version 2 published by the owner; Speed to lead on;
  1 sample run (1 failed), which made 1 deal and 0 tasks; 0 emails recorded "Demo: not sent"`
- `Agency HQ: "Workflow failing" on Clearflow Plumbing (Demo)`: the seed's own asserting check, kept.

**Checked in the database after the first reset.**
- Clearflow's Speed to lead has v1 (on_fail task) and v2 (on_fail stop, current, published_by set, needs {google}).
- The run is on v2, failed, n_reply01, visit 3, NO_EMAIL. Its contact has no email and phone +17735550100.
- Audit: workflow.published (pack install), workflow.published (the owner's v2), workflow.enabled, each with an actor.
- The run log's own words, through describeEvent:
  - Northside: "Blocked: they have no email address → task created" ×2, with its two done tasks.
  - Clearflow: "Failed: they have no email address", then "Blocked: they have no email address → the run stopped". runStatus reads
    "Failed: they have no email address".

**e2e.** No spec reads the seeded demo data. A grep of tests/e2e for the demo client names, demo-owner and is_demo finds only
`createMemberInDemoAgency` (users.ts:440, used by demo-badge.spec.ts). It builds its own demo agency with "E2E Demo client", so no e2e run
was needed.

No shared app code changed (scripts and their test only), so the full gate was not re-run, per the ruling.

### docs/demo.md

- Clearflow row:
  - the owner set the first email to stop the run when it cannot go out;
  - 25 contacts, one a web lead who left only a phone number.
- Northside sample run: the third lead left no email address, so both emails were blocked with their tasks.
- Clearflow sample run: the owner changed "What if it fails" from "Create a task" to "Stop the run" and published version 2; the run
  stopped, failed.
- Closing note: each run is what the engine records for a demo client in that situation.
- "NO_CONSENT", "no email consent" and "nothing is connected" no longer appear.

## Fix round 1

Commit: 3e56ae6 `fix(demo): demo leads arrive through a lead webhook; quiet demo tests`. Five files, staged by path, not pushed:
scripts/demo-data.ts, scripts/seed-demo.ts, tests/unit/scripts/demo-data.test.ts, tests/integration/demo.test.ts, docs/demo.md.
Rulings applied: EN91, plus review minors M2–M6. M1 is deferred by ruling.

### I1 / EN91: Speed to lead's leads come through a lead webhook

**What a real delivery writes.** I captured it in a rolled-back transaction: `webhook_delivery` on an inbound lead-source endpoint, with
the generic preset's row `{first_name, last_name, email, phone, source}`.
- The contact: the form's `source`, `imported_at` null, no owner, no location, tags `{}`, created_at = now, no consents (the generic
  mapping names none).
- One `lead.received` event: source `hook:<endpoint id>`, the external id, subject contact, payload
  `{"match":{"source":"webhook","created":true,"endpoint_id":<id>}}`.
- No contact.created event: the import runs with engine.bulk, then the import mark is cleared.

**demo-data.ts.**
- `DemoContact.delivered` and `Spec.webLeads` replace `phoneOnlyLead`.
- `webLead()` adds each web lead after every random draw:
  - a first and a last name the client does not use yet, and the first free 555-01xx number of the office's area code;
  - an email address or none;
  - source `WEB_LEAD_SOURCE` = "Website form", `hoursAgo` before now.
- Northside's web leads: 76 h (with email), 50 h (phone only), 12 h (with email). Clearflow's: 30 h (phone only).
- `DemoWorkflowPlan.webhook` is "Website form" where Speed to lead is on, otherwise null.
- `webLeadRuns()`: each Speed to lead run belongs to a delivered web lead. With an email address its emails are recorded "Demo: not sent";
  with only a phone number they are blocked with NO_EMAIL.
- The old `leads()` pick of hand-made contacts is gone.
- Counts: Northside 28 → 31 contacts; Clearflow stays 25 (its phone-only lead is now delivered).

**seed-demo.ts.**
- `seedClient` inserts only the hand-made contacts. It throws if a web lead is not last, or if any deal, task, note or consent points at
  one.
- `seedWorkflows` stage 0b runs before any effect or switch-on:
  1. the demo owner (aal2) calls `webhook_endpoint_create(client, 'in', 'Website form', null, null, p_lead_source true, null)`; the
     secret is dropped;
  2. each web lead is delivered with `webhook_delivery`, through the service role, as the route calls it after checking the sender
     (precedent: the funding link's route-side definers);
  3. the contact is dated when the lead came in;
  4. the endpoint's last delivery and status are set (200), as the route records them.
- The lead's `lead.received` event is queued before the switch-on (EN39), so it starts nothing now. The run records it as
  `caused_by_event_id`.
- At the end, beside the HQ check, as the owner, for every client with workflows on: webhooks are read, along with the live versions of
  the workflows that are on. It applies `workflowNeeds(def, status)` with "webhooks" set up iff the client has a webhook (load.ts
  clientFacts' own rule), and throws if any line mentions a webhook.

**Database after the reset.**

| Check | Result |
|---|---|
| Endpoints | Northside and Clearflow each have "Website form": in, lead source, enabled, last_status 200, a Vault secret name; one `webhook.created` audit row each |
| Delivered contacts | source "Website form", imported_at null, no owner, tags `{web_lead}` (from the run) |
| Their events | `lead.received`, `hook:<id>`, match `{source: webhook, created: true, endpoint_id}`, unprocessed |
| Runs | each run's `caused_by_event_id` = its lead's event; Northside 3 completed, Clearflow 1 failed |

### M2–M6

- **M2 (docs/demo.md).** "Locally nothing runs it on a schedule: it runs when `/api/engine` is called, or right after a webhook delivers a
  lead (a hosted app runs it every 30 seconds, `docs/go-live.md`)." A new paragraph explains the lead webhook, the delivery, Connections
  showing the last delivery, and the seed's no-hint check. Counts: "24 to 31 contacts"; Northside 31 contacts.
- **M3 (demo.test.ts).** Every tick gets a capturing logger (`engineTick`). After each test every captured line must be `engine: …` with
  only code/runId/nodeId/clientId keys, and no address, number or text. The blocked-text test asserts the captured
  `["engine: a step failed", {code: "NO_CONSENT", runId, nodeId, clientId}]`.
- **M4.** The zone comment now says neighbours are at most 4 hours apart (São Paulo to London in British summer time), so one always falls
  in a 7-hour span.
- **M5.** The Clearflow flag check feeds `runs.filter(failed).length`.
- **M6.** `viaWorkflow` is computed once, for both checklist branches.

### RED / GREEN

**RED.** The updated unit file against db100ed's demo-data.ts (with only the `WEB_LEAD_SOURCE` export added so it imports): 4 failed /
92 passed. The four are the webhook row of "only Northside, Clearflow and Trifecta…", the new EN91 test, the Northside test (leads not
delivered) and the Clearflow test (lead not delivered).

The EN91 unit test is meaningful both ways: it shows `workflowNeeds` asks for a webhook without one, and does not with one.

**GREEN.**

| Command | Output |
|---|---|
| `npx vitest run tests/unit/scripts/demo-data.test.ts` | 96 passed (96) |
| `npm test` | 153 files, 4116 passed |
| `npm run test:int -- tests/integration/demo.test.ts` | 1 file, 8 passed, 18.8 s; nothing else printed |
| `npm run typecheck` | ✓ Types generated successfully, tsc clean |
| `npm run lint` | clean |
| `npm run demo:reset` ×2 | identical; lines below |

The full `test:int` output: the vitest header, `Test Files 1 passed (1)`, `Tests 8 passed (8)`, and the timing. No log line, no warning.

Each `demo:reset` printed:
- `Northside Heating & Air (Demo): 31 contacts, …` / `Workflows: Website form lead webhook made by the owner, 3 leads delivered to it;
  Speed to lead on; 3 sample runs (0 failed), which made 3 deals and 5 tasks; 4 emails recorded "Demo: not sent"`
- `Clearflow Plumbing (Demo): 25 contacts, …` / `Workflows: Speed to lead version 2 published by the owner; Website form lead webhook made
  by the owner, 1 lead delivered to it; Speed to lead on; 1 sample run (1 failed), …`
- `Agency HQ: "Workflow failing" on Clearflow Plumbing (Demo)`
- `Workflows list: no workflow that is on asks for a webhook (Northside Heating & Air (Demo), Clearflow Plumbing (Demo), Trifecta (Demo))`

No e2e spec reads the seeded demo (unchanged from the rulings round). Only scripts, their tests and docs changed, so the full gate was not
re-run.

### Note

The delivered leads' `lead.received` events stay queued until something drains the queue. EN39 then skips them, as it does the seed's
other events, so they never start a run. Their `created_at` is the seed time; only the contact is dated back.
