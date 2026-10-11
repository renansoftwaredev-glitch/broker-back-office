# Task 14 report: test run, execution log, bulk actions and the contact's Automations

Status: DONE_WITH_CONCERNS (every check passes; the concerns are choices that need a nod and limits named below)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 3eb160e.
Commit: `623c4c0 feat(workflows): exact test run, plain-words run log, bulk retry, skip and remove` (25 files, staged by path; tree clean
afterwards; not pushed).
Read first: task-14-brief.md, task-14-carries.md, dispatch-common.md, progress.md (all rulings and every Task 14 carry: REENTRY_*, set-aside
events, LOOP_NODE_VISITS retry, WEBHOOK_* words, the freed message's step_run_id), preflight.md (T14 rows, EF45), task-4, 9, 10, 13 reports
(fix rounds included), the plan's Task 14 and spec §4, §9, the shipped code and migrations it consumes (send_gate / send_gate_preview,
enrollments_act newest body in 20261011002348_engine_cron_fixes.sql, engine_finish/engine_hold, search_contacts, contacts_in_segment),
and `node_modules/next/dist/docs/01-app/01-getting-started/07-mutating-data.md` and `03-api-reference/03-file-conventions/page.md`
(params and searchParams are promises; server functions are dispatched one at a time; refresh from the client with router.refresh, as the
app already does).

## Built, file by file

### Database: `supabase/migrations/20261011041628_workflow_test_log.sql` (made with `npx supabase migration new workflow_test_log`)
- `public.workflow_test_log(p_workflow_id bigint, p_contact_id bigint, p_steps jsonb) returns bigint`: definer, `search_path=''`;
  workflow not in the trash (else 42501), `require_client_access`, aal2 (42501), contact of the same client (else 23503); steps must be an
  array of at most 600 objects, each a known history kind, `reason_code` null or `^[A-Z0-9_]{1,64}$`, `node_id` null or a step id (else
  22023). Inserts one `test = true`, `completed` run (contact subject, `version_id` null, `started_by` = member, `ended_at` now) and the
  normal log: a `started` line (actor = the member) and one line per step (`kind`, `reason_code`, `node_id`, `test = true`, no actor:
  the steps are the engine's). A step's `detail` keeps only whitelisted keys with checked shapes (`until` ISO-Z, `branch` number or
  "else", `channel` sms/email, `then` a lowercase word, `key` the placeholder grammar), so no message text or field value can be stored.
- `public.send_gate_preview` re-created with two new trailing params `p_send_anyway boolean default false, p_at timestamptz default null`
  (old 6-arg signature dropped first; its only body was in 20261010182040_send_gate.sql; no app code called it yet). The 6-argument calls
  in `send_gate.test.sql` still work through the defaults.
- `public.client_closed_until(p_client_id, p_at) returns timestamptz`: the workflow-level closed-day pause for members (the engine's
  `engine_closed_until` is service-role only). Access + aal2.
- `public.workflow_set_aside_events(p_workflow_id) returns table (id, kind, error_code, created_at)`: newest 50 events of the client whose
  kind is one of the workflow's `trigger_kinds` and that the matcher set aside with an `error_code` (a `manual` one only on the workflow it
  names). Access + aal2. (progress.md carry: "show events set aside with an error_code".)
- All four: revoke from public and anon, grant to authenticated, postgres-owned definers.
- EN13: re-stamped before the merge like the other engine migrations; nothing depends on the stamp.

### `supabase/tests/workflow_test_log.test.sql` (new, 26)
Owner logs a test (run row shape; the log lines in order with whitelisted detail and the member only on the start line; run counts leave
it out); refusals (another client's contact 23503, trashed workflow 42501, unknown kind / non-code reason / non-step node id / non-array
22023); gate preview defaults to now, answers for a later time (closed day holds to the reopening), `send_anyway` passes the closed day;
`client_closed_until` for tomorrow and today; set-aside events by trigger kind and the manual one by workflow; assigned staff may log and
read; another agency's owner and an owner without MFA get 42501 on all of them; grants (anon no, authenticated yes) and the definer /
search_path / one-signature check. `send_gate.test.sql`: one regprocedure line changed to the new signature.

### `src/lib/automation/describe.ts` (new, no server imports)
- `REASON_TEXT` (every code the engine writes, Tasks 4–13, including REENTRY_NEVER/LIVE, NO_CONTACT, NO_PHONE, NO_EMAIL, TEXT_TOO_LONG,
  UNKNOWN_PLACEHOLDER, MISSING_VALUE, GATE_ERROR, RATE_LIMIT, CONNECTION_INVALID/MISSING, TRANSIENT, INTERRUPTED, UNEXPECTED, WORKFLOW_OFF,
  STALE, every WEBHOOK_* code, MAPPING_INVALID, BAD_SIGNATURE, MISSING_HEADERS, the funding guard codes, 23503/23514, the publish-check
  codes, the brief's exact sentences) and `reasonText(code)`, which also words the built codes: `DB_<state>` and bare SQLSTATEs (busy class
  40/53/57/58/55P03 vs refused), `<P>_TIMEOUT`, `<P>_NETWORK`, `<P>_HTTP_<n>` (status 0 = "no answer", carry 4).
- `failureTitle` (moved here from step.ts, so the executor's task titles and the test run say the same words).
- `stepLabel` (moved here from step-card.tsx so the server pages can use it), `stepName` (an email by its subject, a text by its first
  40 authored characters, anything else by its label), `triggerSummary` (moved from load.ts: "Tag added: vip"), `startReason` ("Started
  when: …", "Started by hand by <email>", "Test run", fallback "Started by a trigger"), `runStatus` (status in words; a run paused at
  LOOP_NODE_VISITS reads "Paused: the run reached 500 steps. Remove it; Retry and Skip would pause it again.", carry 2), `atTime`,
  `describeEvent(e, ctx)` with the brief's signature plus an optional `ctx.branchLabel`: "Held: quiet hours, sends 9:00 AM Tue (contact's
  zone America/Chicago)" (date added when more than 6 days out; unknown zone reads in Eastern time), "Blocked: no SMS consent → task
  created", "Sent: email «Thanks for your request»", "Not sure it was sent: the provider did not answer. It will not be sent again.",
  "Demo: not sent", "Not started again: …" for the matcher's lines, and a sentence for every other kind.

### `src/lib/automation/test-run.ts` (new, no server imports)
`simulateRun(def, lookups)`, `TestStep`, `TestStepKind` (= the history kinds it logs), `GateDecision`, `TestLookups`. Walks the tree like
step.ts: the workflow's closed-day pause before each step; waits fast-forwarded ("Would wait 1 day, until Mon 10:00 AM America/Chicago."),
until-waits, if_passed, WAIT_MAX; an event wait goes down its timeout path ("No reply in the test: goes on after 15 minutes."); branches by
`lookups.matches`; go_to counts; exit; approval and record waits stop as NOT_BUILT (as the executor does). Messages in the executor's
order (purpose, contact, connection, status-only copy rules, placeholders, content gate, 1,600 characters, then the gate asked for the
simulated time, holds followed up to 3 times, ZONE_NEEDED / GATE_ERROR stop there, a first text gets the name and STOP line); blocks
follow the email fallback / opted-out / on_fail exactly as gateDecision; failures follow on_fail with the same task titles. Each message
is rendered with the contact's real data and returned in `rendered` (never logged). `ponytail:` record steps' own checks (field exists,
a deal to move) are not simulated.

### `src/lib/actions/workflows.ts`
- `runWorkflowTest({ id, contact_id })` → `{ steps }`: any member; reads the stored draft and strict-parses it (refusal "Fix N steps
  before a test run." with fieldErrors); the contact (same client, else "Contact not found."); `clientFacts` (now exported from load.ts,
  plus the agency's `is_demo`); lookups: `contacts_in_segment(...).select("id").eq("id", contact)` (22023 = no match, as the executor),
  `send_gate_preview` with `p_send_anyway` and `p_at`, plus engine_begin's NO_EMAIL rule, `client_closed_until`; `canSend` from the
  connection status (demo agencies count as connected); `statusOnly` from the pack. Logs through `workflow_test_log` with codes and times
  only. No write of any kind otherwise.
- `retryRuns`, `skipRuns`, `removeRuns({ ids })` → `{ count }`: zod (1–100 ids); the runs read under RLS; `requireClientAdmin` for each
  run's client (CR007 words for staff); Retry/Skip leave out runs paused with LOOP_NODE_VISITS (carry 2); then `enrollment_retry` /
  `enrollment_skip` / `enrollment_remove`, i.e. `enrollments_act` (EN46; no client-side path re-runs anything).
- `startManualRun({ workflow_id, contact_id })` → `{ id }` (the queued event): any member; `enrollment_start_manual` (WF004 words).
- `findContactRuns({ workflow_id, q })` → `{ runs: { id, contact_name, status, node_id, started_at }[] }`: `search_contacts` (POST, error
  logged by code only), then that workflow's runs for the matches; `status` is in words ("Test run" for a test).

### `src/lib/automation/load.ts`
`clientFacts` exported (+ `demo`); `triggerSummary` moved to describe.ts; carry 9 (below); new `RUN_STATUSES`, `STEP_RESULTS`,
`PAGE_SIZES`, `RunLogFilters`, `parseRunFilters` (only known codes, positive numbers, real `YYYY-MM-DD` days, sizes 25/50/100, step ids),
`RunRow`, `LogLine`, `loadRunLog(clientId, workflowId, filters)` (runs with exact count, version/from/to in the client's zone, the open
run's timeline up to 300 lines, the steps view's results without test lines, only the referenced versions' definitions, contact names and
zones, messages' channel and demo status joined in, member emails for "by", step options, set-aside events in words) and
`loadContactRuns(clientId, contactId)` (newest 20 non-test runs with workflow name, status, step now, link; startable = on, not
trashed, with a `manual` trigger kind).

### Pages and components
- `src/app/(app)/clients/[clientId]/workflows/[workflowId]/runs/page.tsx` (title "Run log", h1 "Run log: <name>"): views Runs / Steps
  (`?view=steps`); status links (All, Active, Paused, Failed, Completed, Ended) that keep the address to the filters only
  (`…/runs?status=failed`); a GET form for version, from, to, size; the run table; "Find a contact's runs"; the steps view with a GET form
  (step, result) and its table; a run's timeline (`?run=<id>#timeline`, with "by <email>" for a person's lines and "Close the timeline");
  "Events that could not start this workflow"; "History is kept for 13 months."
- `src/components/run-log.tsx` (client): `RunTable` (checkbox column for owners and admins with "Select the run of <name>" names, "Select
  all on this page" / "Clear the selection", "N selected", Retry / Skip this step / Remove, each through `ConfirmDialog` titled with the
  count, e.g. "Retry 3 runs?", with what it does; the result in a `role="status"` line that takes focus, e.g. "3 runs will try again.",
  plus "N runs could not: …" when the database acted on fewer; the "Test" badge; "No runs match." inside the component so the announcement
  survives an empty refresh) and `FindRuns` (a `method="post"` form; results below with links to each timeline).
- `src/components/test-run.tsx` (client): the builder's "Test run" section: what a test does and does not do, a `method="post"` search
  form (reuses `searchContacts`, a POST), a radio list (one match is chosen for you), "Run test" (in line with the saves through
  `enqueue`), then the steps in an ordered list with each rendered message in a blockquote, and "Nothing was sent or changed." The result
  takes focus. No `role="status"` here: the builder's save status stays the page's only status.
- `src/components/contact-automations.tsx` (client) and the contact page: a new "Automations" section (right column, after
  Opportunities): the contact's runs (workflow link to the run, status, step now) and "Start a workflow" (`method="post"`, members).
- `src/components/workflow-builder.tsx`: "Run log" link beside "All workflows"; the Test run section before Versions.

### Changes to shipped engine code (small, deliberate)
- `src/lib/automation/step.ts`: `REASON_WORDS` and `failureTitle` replaced by describe.ts's (identical words for every code it had; codes
  it lacked now get words instead of "it could not be done"; the unit test with `TEST_HTTP_404` still reads "it could not be done");
  every hold's history line now carries `until` (`p_detail: { until, ...detail }`), so the log can say when it goes on; the gate's
  `blocked` line carries `{ channel, then }` (email / none / the on_fail mode), so the log can say "→ task created". No change to what the
  executor does.
- `src/components/step-card.tsx`: `stepLabel` imported from describe.ts.

## Carries

| Carry | How it is met | Test |
|---|---|---|
| 1 reason words | `REASON_TEXT` + `reasonText` patterns | describe.test.ts scans `src/lib/automation`, `src/lib/connectors` and every engine migration (stamp ≥ 20261010165720, funding files left out) for code literals in `"…"`/`'…'`; each must have words or sit in a short list of non-reasons with why (POST, UTC, Node error names, ZN001, WF codes in CODE_MESSAGES …). Mutant: deleting REENTRY_LIVE fails it naming four files. |
| 2 LOOP_NODE_VISITS | status words say Retry/Skip would pause it again; Retry/Skip actions leave those runs out, the result says why | describe + workflows action test (mutant caught) |
| 3 set-aside events | `workflow_set_aside_events` + "Events that could not start this workflow" in words | pgTAP (2 + access) |
| 4 status 0 | `reasonText("WEBHOOK_HTTP_0")` = "no answer" (the endpoint card itself is Task 15) | describe test |
| 5 enrollments_act, CR007, zod, client from RLS | as above | action tests (staff refused, no RPC) |
| 6 test runs never send | `simulateRun` has no client and no fetch; the action writes only through `workflow_test_log`; the panel says what a test does | test-run "nothing is applied" (fetch stubbed to throw); action test asserts no insert/update/upsert/delete call and no text in the log payload; e2e: no task, no run on the contact afterwards |
| 7 Try again → Saving… | `flush()` dispatches an edit before re-sending a failed edit | auto-save test (red with the old file, green after) |
| 8 switch overrides | cleared whenever the `rows` prop changes (store-previous-props pattern); override is a plain boolean | e2e "turns a workflow on in 2 clicks" |
| 9 unpublished | `JSON.stringify(draftOf(live))` vs `JSON.stringify(draftOf(draft))` | load test (red with the old file) |
| Rules | `migration new`; definers `search_path=''`, explicit grants; no new table (no rls/schema/access fixture rows needed); Next 16 page props; tables with headers and captions, live regions, focus after actions, ≥24 px targets, `method="post"` forms (GET only for read-only filters) | pgTAP, e2e axe |

## TDD evidence
- pgTAP: the new file failed first (`function workflow_test_log(...) does not exist`, 0 of 26), then one fixture bug (date `at time zone`)
  fixed, 26/26.
- test-run.test.ts was written before test-run.ts: red on the missing module; first run after implementing 8/9 (a trailing period in the
  task phrase), then 9/9. Mutants (each alone, then restored): gate asked for `lookups.now` instead of the simulated time → the closed-gate
  test fails; event wait not taking its timeout path → the wait test fails; block fallbacks off → the block test fails.
- describe.ts was written just before its tests (all 15 green on the first run); mutant: one REASON_TEXT key removed → the source-scan
  test fails.
- Actions: written before their tests (17 green at once); mutants: LOOP_NODE_VISITS filter removed → the bulk test fails; gate `p_at`
  from `new Date()` → the test-run action test fails.
- Carries 7 and 9: tests run against the committed files first (red), then green.
- e2e: first run failed on test selectors (labels "Contact"/"Start a workflow" also matched a form's name), and the timeline showed "(by …)"
  on every test line, which led to the actor-only-on-start change in the migration; then 16/16.

## Counts (in this worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Check | Result |
|---|---|
| `npm run test:db` | 43 files, 2845 tests, PASS (2819 + 26) |
| `npm test` | 137 files, 3622 passed (3588 + 34: describe 15, test-run 9, workflows actions 6, auto-save 1, load 2, pgTAP guard case for the new file 1) |
| `npm run test:int` | 13 files, 132 passed; then `npm run demo:reset` |
| `npm run gen:types` | additive (client_closed_until, workflow_set_aside_events, workflow_test_log, send_gate_preview's two optional args); no further change after the reset |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test` workflows + contact-page specs (port 3100): workflows, clients-contacts, crm-flow, design, document-link, funding-hq, agency-os, pipelines-tasks, settings | 101 passed (workflows 16 = 9 + 7 new) |
| afterwards | `npm run demo:reset` again (the e2e matcher consumed queued demo events); unit 3622 again after the last test edit; port 3100 free; no background process |

New e2e tests (`tests/e2e/workflows.spec.ts`, after the nine of Task 13): edit, publish, then a test run shows the log and sends nothing
(type "Wen", one match chosen, Run test: four steps in words, the email rendered for Wendy, "Nothing was sent or changed.", the URL has no
"Wen"; the run log row has the Test badge and its timeline; the contact has no task and no run); the contact page shows its automations
(Start a workflow → the engine's match → "Lead follow-up / Active / Step 1: Wait" with a link to the run); the run log says why each run
started and when its next step runs ("Started by hand by e2e-workflows-owner@example.com", "Started when: Tag added: vip" after a real tag
event, "Next step at" a time, "—" for a test); bulk retry of failed runs (Failed filter → `…/runs?status=failed`; one Remove with "Remove
1 run from this workflow?"; then seedFailedRuns 3 → Select all → Retry → "Retry 3 runs?" → "3 runs will try again.", focused); finding a
contact's runs keeps the name out of the URL (as staff: no bulk buttons; two results; the timeline opens with `?run=<id>`; staff see the
contact's Automations); the steps view filters by step and result with the filters in the URL only (`?view=steps&step=<id>&result=held`,
one "Held: quiet hours, sends …" row); 375 px and axe for the run log, the steps view, the contact page, a timeline and the builder with
a test's steps (no codes in the text). Helpers in `tests/e2e/users.ts`: `addContact`, `seedFailedRuns(clientId, workflowId, n)` (EF45,
one helper for Task 16), `tagContact`, `matchEvents` (service role `engine_match_round`, the tick's first stage only), `seedStepResults`.

## Deviations (and why)
1. **`simulateRun`'s `gate` takes a fifth argument `at: Date`** and `send_gate_preview` gains `p_send_anyway`/`p_at`: the brief's preview
   always answered for now with send_anyway false, so a message after a one-day wait, or a send-anyway step, would have been judged wrong.
2. **`TestStep` carries `reason` and `detail`** (codes and times only) so the steps can be logged in the normal format; `text` and
   `rendered` are never sent to the database.
3. **`TestLookups` gains optional `canSend` and `statusOnly`**, so "nothing is connected" and F's copy rules show in the test as they
   would at run time.
4. **Extra SQL** beyond `workflow_test_log`: `client_closed_until` (the pause needs a member path) and `workflow_set_aside_events`
   (carry 3; members cannot read `private.automation_events`).
5. **A test run's `version_id` is null even when the workflow is published**: it runs the draft, which may differ from the live version
   (Task 3's column comment said null only for a never-published draft). Its lines use the draft's step names.
6. **Test-run status is `completed` whatever the simulation found** (brief), so a test run is never retried, counted or flagged; its
   timeline shows what would have failed.
7. **No kick on a manual start**: the engine starts the run on its next tick (30 s); the UI says "within a minute". Calling `kickEngine`
   from the action would also run every due run in the database during e2e. Add the kick when speed matters.
8. **Step names**: an email is named by its subject, a text by its first 40 authored characters (the template as written, never the
   rendered message), every other step by its label ("«Create a task»").
9. **No page 2**: the run log shows the newest 25/50/100 with the total ("Showing the newest 25 of 120 runs."); date filters narrow it.
10. **Steps view leaves test lines out** (like the cards' 30-day counts); the runs view shows test runs with their badge.
11. **Files beyond the brief's list**: load.ts, step.ts, step-card.tsx, use-auto-save.ts, workflow-builder.tsx, workflow-list.tsx (carries
    and shared words), the pgTAP file, send_gate.test.sql (one signature line), load.test.ts, auto-save.test.ts, workflows.test.ts.

## Concerns for later tasks
1. **contacts_in_segment for one contact** works out the whole segment (`ponytail:` note in the action); fine for a test run, a
   one-contact member check if clients get large. Task 73 replaces `matches` anyway.
2. **The steps view and timeline name steps from the run's version**; lines written before Task 14 have no `until` in held details and no
   `channel/then` on blocked lines, so they read "Held: quiet hours" and "Blocked: …" without the time or the follow-up.
3. **Retry/Skip of a run at its 500th step** is refused in the action only; `enrollment_retry` called directly still re-pauses it (the
   engine pauses it again at once, so no harm, but the database does not say so).
4. **Run log member names are emails** (no display names yet, EN42); a member who left reads "a former team member".
5. **REASON_TEXT keeps "GoHighLevel"** in one sentence (Task 9's approved words; tool names already show to members in Needs). It is
   staff-facing; nothing here reaches a funding or credit client's customer.
6. **Task 15** still owns the webhook endpoint's own "no answer" display; Task 16 can reuse `seedFailedRuns` and `workflow_set_aside_events`
   for per-client counts.
7. The pre-existing dev-server line "The destination stream errored while writing data" appears once per workflows e2e run (Task 13 note).

## Fix round 1

Commit: `fix(workflows): pinned history details, honest test-run words, latest log lines, folded webhook values` (hash in the final
message and `git log`). 623c4c0 is untouched. No SQL changed in this round (no migration, pgTAP not re-run).

| Item | Where | Change |
|---|---|---|
| 1 pinned details | `tests/unit/automation/step.test.ts` (new describe "history details the run log reads", 4 tests) | exact `p_detail` of a gate hold (`{ until }`), of a TRANSIENT hold (`{ until, code }`), and the blocked line's detail for a NO_CONSENT block (`{ channel: "sms", then: "task" }`) and for one with an email fallback (`{ channel: "sms", then: "email" }`; the fallback's own begin is held, so the history write succeeds and is seen). Mutants: hold detail without `until` → 2 fail; blocked line without detail → 2 fail. step.ts itself is unchanged. |
| 2 test-run words | `load.ts` runRow, `findContactRuns` | a test run shows "Test finished: nothing was sent" (stored status stays `completed`); e2e expectation updated |
| 3 one zone | `load.ts` describe, `describe.ts` (`LogContext.zoneOf`, `atTime(…, zoneOf)`) | the run log shows times in the contact's zone, else the client's, labelled "(the client's zone America/Chicago)" (the same zone the test run's own words use); with no zone given at all, Eastern time; the comment now says the gate opens at the later of New York's and Los Angeles's hours for an unknown zone. Unit tests for the client label (wait and hold); e2e timeline and steps-view expectations updated. |
| 4 latest lines | `load.ts` | the timeline reads the newest 301 lines (created_at, id descending), keeps 300 and shows them oldest first; "Showing the latest 300 lines." when older ones were left out (`timeline.cut`) |
| 5 repeat announced | `run-log.tsx` `confirm()` | `setNotice("")` first, so the same result sentence a second time is announced again and takes focus |
| 6 workflow off | `run-log.tsx`, `load.ts` (`workflow.enabled`), runs page | RunTable gets `enabled`. With the workflow off, Retry says "N runs wait for the workflow to be switched on, then go on from the step they stopped at." and Skip "… then go on to their next step." (no "will try again"); their question adds "The workflow is off: they wait until it is switched on." The "could not" sentence now reads "only failed or paused runs can be retried, or paused because the workflow is off: switch it on; a run that reached 500 steps can only be removed" (and the same for Skip). |
| 7 test-run cap | `test-run.ts`, `describe.ts` (`TEST_STOPPED`: "the workflow kept looping, so the test stopped") | the walk stops with "The test stopped here: the workflow kept looping." (kind `paused`, reason `TEST_STOPPED`) before the steps can pass 600, so `workflow_test_log` never refuses it (at most 12 lines per step is the margin); `closedUntil` is asked once per day of the client's (cache keyed by the client's local date). New test: 15 go-backs around an event wait and a held email stop at ≤ 600 steps with that line, and the closed-day lookup is asked once; the "lookups are the only calls" test now expects one closed-day question. Mutant: cap removed → the new test fails. |
| 8 first 50 matches | `findContactRuns` | uses the page of 50 `search_contacts` answers; when the 51st comes back the result carries `note`: "Showing runs for the first 50 matching contacts; type more of the name." shown above the results. Unit test (51 answers → 50 ids asked, the note). |
| 9 EN41 webhooks | `src/lib/connectors/webhooks/send.ts` `redact` | after the link patterns, the card/SSN check runs on `fold(value)`; a value with a hit goes out folded and masked, any other value as it was. Test: fullwidth-digit card, en-dash SSN, zero-width separators masked; fullwidth letters with no number kept as typed. Red with the old file (1 failed), green after. |

### Commands and outputs (worktree; DB as left by the first round's reset and seeds)

| Command | Output |
|---|---|
| touched unit files (`tests/unit/automation`, `tests/unit/connectors`, `tests/unit/actions/workflows.test.ts`) | 723 passed |
| `npm test` | 137 files, 3628 passed (3622 + 6: step 4, webhooks-send 1, test-run 1) |
| `npm run test:int` | 13 files, 132 passed; then `npm run demo:reset` |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 16 passed; then `npm run demo:reset` again (the spec's matcher call consumes queued demo events) |

No dev server or background process left running; port 3100 free.
