# Task 77 report: add contacts to a workflow in bulk, now, at a set time or in batches (+ EN75, EN76, carries 1–13)

Status: DONE_WITH_CONCERNS (every check passes; the concerns are limits and follow-ups, listed at the end)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE ef782b0.
Commit: `6f28103 feat(workflows): add contacts in bulk now, at a set time or in batches, with a consent preview` (20 files, staged by
path; tree clean afterwards; not pushed).
Read first: task-77-brief.md, task-77-carries.md, dispatch-common.md, progress.md (EN39, EN46, EN70, EN75, EN76, the Task 77 carries),
preflight.md (T77 rows, EF1, EF11, EF12, EF28), task-3/4/6/10/73/76 reports with fix rounds, the plan's Global Constraints and Task 77, the
newest SQL bodies it touches (`engine_match_events` in `20261011133619_engine_waits.sql`, `contacts_in_segment` in
`20261011130111_segments_client_day.sql`, `enrollment_start_manual`, `require_client_*`, `private.audit`, the send gate's latest-consent
read), `node_modules/next/dist/docs/01-app/01-getting-started/07-mutating-data.md` (server functions from event handlers, `useTransition`
pending state; no new Next API is used), and the supabase-postgres-best-practices skill (partial indexes, SKIP LOCKED, RLS `(select …)`).

## Built, file by file

### `supabase/migrations/20261011162312_enrollment_jobs.sql` (made with `npx supabase migration new enrollment_jobs`; EN13 noted)
- `public.enrollment_jobs`: client conventions (`client_id` cascade, `unique (client_id, id)`, `created_at`/`updated_at` + `set_updated_at`),
  `workflow_id` with the composite FK `(client_id, workflow_id) → workflows on delete cascade`, and the brief's columns and checks verbatim
  (`selection_label` 1–100, `total` 1–10,000 [A], `start_at`, `batch_size` 1–1,000 [A], `every_minutes` 5–10,080 [A], the
  both-or-neither check, `cancelled_at`, `created_by uuid default auth.uid() references auth.users on delete set null`) plus
  `cancelled_contacts int not null default 0 check (between 0 and total)` (deviation 1). Indexes `(client_id, workflow_id)` (FK) and
  `(created_by)` (EF28). RLS on; `revoke all` then `select` to authenticated (policy `client_id = any (array(select
  private.accessible_client_ids()))`), full to service_role; no member writes.
- `enrollments_job_idx on enrollments (job_id) where job_id is not null` (the status counts a job's runs).
- `private.enrollment_job_contacts(p_client_id, p_selection) returns setof bigint` (invoker, stable, `search_path=''`, revoked from every
  API role; only the definers call it, after their access check): exactly one of `{segment_id}` (a saved list of the client, else `23503`),
  `{filter}` or `{ids}`; anything else `22023`. Lists and filters go through `contacts_in_segment` in its 2-argument form (carry 4: the
  newest, EN70 body), so preview and add agree with the contact list. Ids: numbers only, more than 10,000 elements → `WF005`, then only
  this client's contacts that exist (other clients' ids and missing ids are dropped silently, repeats collapse). Id order, each once.
- `public.enrollment_job_preview(p_workflow_id, p_selection) returns table (total, already_in, no_marketing_sms, no_marketing_email)`:
  security definer, `search_path=''`, `require_client_access` (aal2 inside); a workflow in the trash or of another agency → `42501`.
  `already_in` = contacts with a live (`active`/`paused`/`failed`, not test) run of the workflow. The consent counts read the latest row per
  channel (`captured_at desc, id desc`, the send gate's order) and count `is distinct from 'granted'`, so no row counts as not agreed
  (carry 6). It only informs; the send gate stays the only thing that holds a message.
- `public.enrollment_job_create(p_workflow_id, p_selection, p_selection_label, p_start_at, p_batch_size, p_every_minutes) returns bigint`:
  `require_client_admin` (CR007 for staff); the workflow row is locked `for key share` first (as the matcher locks it; carry 1) and must be
  on, not deleted, with `manual` in `trigger_kinds` and its live version's subject `contact` → else `WF004`. Start null = now; more than
  365 days away → `22023`. The selection is resolved once (snapshot): > 10,000 → `WF005`, none → `WF008` (deviation 2); last batch time
  `start + (total-1)/batch_size × every_minutes` more than 365 days from now → `WF006` (EN76). Nothing is written on any refusal. Then the
  job row and ONE set-based insert of every event (carry 7): kind `manual`, source `job:<id>`, external id `<id>:<contact id>` (the queue's
  unique key makes it once per job and contact), subject the contact, payload `{"match": {"workflow_id": w}, "actor": auth.uid(), "job_id":
  id}`, `not_before = start + make_interval(mins => (n-1)/batch_size × every_minutes)` (all at start without batches). The job's and the
  events' `created_at` are `clock_timestamp()` taken after the workflow lock (deviation 6, EN39). Audit `workflow.bulk_started`, object
  `workflow`/w, after `{"job_id", "contacts"}`, actor the caller (ids and counts only).
- `public.enrollment_job_cancel(p_job_id) returns int`: `require_client_admin`; locks the job row, deletes the job's unprocessed events
  `for update skip locked` (an event the matcher holds this instant is left to it), sets `cancelled_at = coalesce(cancelled_at, now())` and
  adds the count to `cancelled_contacts`; runs already started go on. Audit `workflow.bulk_cancelled` `{"job_id", "contacts"}`.
- `public.enrollment_job_status(p_job_id) returns table (pending, started, skipped, next_at)`: `require_client_access`; no locks; one
  statement (one snapshot): unprocessed events, runs with this `job_id`, `skipped = greatest(total - pending - started - cancelled_contacts,
  0)` (carry 2: started + skipped + pending (+ cancelled) = total; matched events are deleted after 7 days by Task 10's maintenance, so
  skipped is derived, not counted), and the earliest pending `not_before`.
- All four public functions: security definer, `search_path=''`, revoke from public and anon, grant to authenticated.
- No existing function was re-created: the matcher already starts nothing before `not_before`, copies `actor` → `started_by` and `job_id`
  into the run, skips events older than the workflow's `enabled_at` (EN39, so EN75 needs no matcher change), and a deleted contact starts
  no run (its lookup finds nothing; carry 5, tested).

### `src/lib/actions/workflows.ts`
- `previewBulkAdd({ workflow_id, selection })` (any member): zod, then `enrollment_job_preview`; returns the four counts.
- `startBulkAdd({ workflow_id, selection, at, batch })` (owners/admins: `requireClientAdmin`, then the definer again): `selection` is a zod
  union of `{segment_id}`, `{filter: segmentFilterSchema}` and `{ids}` (1–10,000, repeats removed); `at` is the `datetime-local` text
  (`YYYY-MM-DDTHH:MM`) read with `wallClockToIso` in the CLIENT's zone (`clients.timezone`, read through RLS), never the browser's; a
  spring-forward gap moves on by the gap (Task 74's helper). Refused at the field: not a real time ("Enter a date and time."), more than a
  minute past ("Pick a time that has not passed yet."), over a year ("Pick a time within the next year."). `batch {size, every, unit}`: size
  1–1,000 ("Use 1 to 1,000 contacts per batch."), `every × unit` 5 minutes to 7 days ("Leave at least 5 minutes between batches." / "Leave
  7 days or less between batches."). The label is made on the server, never taken from the browser: the saved list's name, `Everyone who
  matches: <describeFilter sentence>` with the client's custom field labels, or `N chosen contacts`, cut to 100 characters (code points).
  Database refusals go through `dbFailure`/`CODE_MESSAGES`. Returns the job id and the snapshot's total.
- `cancelBulkAdd({ id })` (owners/admins): reads the job through RLS, `requireClientAdmin`, `enrollment_job_cancel`; returns the count.
- The selection only ever travels in the server action's request body.

### `src/lib/actions/common.ts`
`CODE_MESSAGES`: `WF005` "Pick 10,000 contacts or fewer." (verbatim), `WF006` "The last batch would start more than a year from now. Use
bigger batches or a shorter gap." (verbatim, EN76), `WF008` "No contacts match, so nothing was started.".

### `src/lib/automation/describe.ts`
- `FORMER_MEMBER = "a former team member"` (the words `load.ts` already used for a member who is gone; `load.ts` now uses the constant).
- `startReason(run, def, memberName, jobLabel?)`: a run with `job_id` reads "Added in bulk by <name> (<list>)"; with `started_by` null (the
  person's account deleted, FK set null) "Added in bulk by a former team member (<list>)"; the label is left out when the page did not read
  the job. Other runs unchanged.
- `bulkState(job, pending, workflow)`: "Adding", "Done", "Cancelled: N not added", or "Stopped: the workflow was turned off" when events are
  left and the workflow is off or its `enabled_at` is newer than the job (EN75; never "waiting" forever).

### `src/lib/automation/load.ts`
- `loadWorkflow` also returns `bulk: { lists (the client's saved lists, id + name), startable (enabled and a manual trigger) }`.
- `loadRunLog`: `RUN_COLUMNS` gains `job_id`; reads the 10 newest jobs of the workflow, each one's `enrollment_job_status`, and the labels of
  any older job a shown run came from; `startReason` gets them; returns `bulk: BulkRow[]` (label, total, started, skipped, waiting, next
  batch in the client's zone or "—" when stopped or done, state words from `bulkState`, `canCancel` for owners/admins while events wait).

### `src/components/bulk-add.tsx` (new, client)
"Add contacts" card in the builder: Who (a native select, "Choose a saved list, or everyone who matches" first, then the lists, then
"Everyone who matches", which shows the builder's own `FilterRows` condition rows); the preview sentence in an `aria-live` paragraph,
refreshed 400 ms after the last change (e.g. "312 contacts. 40 are already in this workflow and will be skipped. 25 have not agreed to
marketing texts: their texts will not be sent." plus the email sentence when it applies); When (radios Now / At a set time with
`type="datetime-local"`, hint "In the client's time zone (<zone>)."); Spread out (checkbox "Add them in batches", then "Contacts per batch",
"Every" and "Minutes, hours or days"); Start (owners and admins; `useTransition`, disabled while pending, so a double click makes one job;
a refused Start shows the reason in a `role="alert"` and puts focus back on Start). Staff see the form and the preview with "Only owners and
admins start a bulk add." A workflow that cannot be started by hand shows only "Add the 'Started from a contact' trigger and turn the
workflow on first." The result reads "Adding 5 contacts: 2 now, then 2 every 1 day. The run log shows how far it has got." `method="post"`,
labels in words, no role="status" (the builder's save status stays the page's one status).

### `src/components/workflow-builder.tsx`, `src/components/run-log.tsx`, `src/app/(app)/clients/[clientId]/workflows/[workflowId]/runs/page.tsx`
- The builder renders `<BulkAdd>` after Publish (inside the builder's context, so the condition rows offer the client's custom fields).
- `BulkAdds` in `run-log.tsx`: the "Bulk adds" section of the run log: a table (List, Contacts, Started, Skipped, Waiting, Next batch,
  Status, and for owners/admins "Cancel the rest" with the list's name for screen readers), a line saying what Skipped means and that
  turning the workflow off stops the batches still waiting, one confirmation ("Cancel the rest of <list>?", "N contacts waiting for their
  batch will not be added. Runs already started go on.", "Yes, cancel the rest"), then "N contacts will not be added." announced and
  focused. The scrolling card is focusable (axe `scrollable-region-focusable` once no button is left). The run log page renders it.

### Tests
- `supabase/tests/enrollment_jobs.test.sql` (new, 46): every brief assertion with its text (staff CR007; preview `(5,1,4)`; WF004; WF005
  with nothing written; offsets `[0,0,60,60,120]`; one run matched now with k1 skipped; cancel 3; 1 run kept; `workflow.bulk_cancelled`;
  another agency sees no job) plus: latest-consent rules (newest time, then highest id, no row = not agreed) and the email count; preview over
  the limit still counts (10,001); bad selection shape `22023`; WF004 for a deal-subject workflow; WF006 (EN76); a start over a year
  `22023`; WF008; batches under 5 minutes `23514`; refused adds write no job and queue nothing; one event per contact in contact order;
  event kind, external id and exact payload; the job row (snapshot count, schedule, created_by); `workflow.bulk_started` with counts and ids
  only; the clock stamp (EN39); the run's contact, `started_by` and `job_id`; staff see the job and its status `(3,1,1,next in 60 min)` and
  get CR007 on cancel; status after cancel `(0,1,1,)` and `cancelled_contacts 3`; ids: another client's, a missing and a repeated id are not
  counted, another client's contact gets no event; a contact deleted after the add starts no run and counts as skipped; EN75 (a drip, off
  and on, the remaining batch starts nothing, status `(0,2,2,)`); another agency's preview and status `42501`; no direct insert; the four
  functions are definers with an empty search_path that members call and anon does not; the helper is callable by no API role.
- Guards: `rls.test.sql` (fixture row per client; verbs `SELECT`), `schema.test.sql` (read-only grant branch and description),
  `access.test.sql` (rows for A, B, C). Plan counts unchanged.
- `tests/integration/engine-bulk.test.ts` (new, 4, the brief's): scheduled add (nothing on a tick before its time, nothing a minute
  before, all three after; status `pending 3 → 0`, `next_at` = the time); drip of 3 batches of 2 a day (2, still 2 a minute short, 4, 6;
  status adds up); the send gate (marketing text: the consenting contact is texted, the other is not, history `blocked NO_CONSENT`, run
  completes with the next step's tag; the preview said `no_marketing_sms 1`); the run log reason via `startReason` with the owner's email
  and the list's name. `tests/integration/db.ts`: `Fixture.advanceBulkAdd(jobId, minutes)` (superuser, local only) moves a job's waiting
  `not_before` earlier, as time passing would.
- `tests/unit/automation/describe.test.ts` (+2): bulk start reasons (person, removed person, member gone, unread list, no job);
  `bulkState` for each state (EN75 off, and off then on).
- `tests/unit/actions/workflows.test.ts` (+5): client-zone time with the 2027-03-14 02:30 Chicago gap → `08:30Z`, 50 a day = 1,440
  minutes, "now" sends nulls; filter and id labels (repeats removed); field refusals and staff before any RPC; WF004/5/6/8 and CR007 in
  words; preview body and cancel for owners/admins only.
- `tests/e2e/workflows.spec.ts` (+2): the brief's "an owner adds a saved list in batches, sees the preview, and cancels the rest" (the
  not-startable message; a filter matching nobody refused in words with focus kept on Start; the exact preview sentence; batches of 2 a day;
  nothing in the URL; after the first match the Bulk adds row reads 5 / 1 / 1 / 3 / next time / Adding; the run's "Added in bulk by
  e2e-workflows-owner@example.com (Last year's customers)"; Cancel the rest with one confirmation; "3 contacts will not be added." focused;
  "Cancelled: 3 not added"; no codes; 375 px; axe) and "staff preview a bulk add and see the list, with no Start or Cancel" (axe).
  `tests/e2e/users.ts`: `seedPublishedWorkflow` takes `trigger: "manual"`; `seedBulkList` (contacts tagged for a new saved list, some with
  marketing text consent); `seedLiveRun`.

## Carries

| Carry | How it is met | Test |
|---|---|---|
| 1 Lock order | create: workflow `for key share` first, touches no run; cancel: job row, then events `skip locked`; status: no locks | pgTAP (behaviour); reasoning in the migration header |
| 2 EN75 | matcher unchanged (EN39 + off workflows match nothing); `skipped` in the status; "Stopped: the workflow was turned off" in the list | pgTAP off+on mid-drip `(0,2,2,)`; unit `bulkState` |
| 3 EN76 | WF006 with the verbatim words; nothing written | pgTAP, unit |
| 4 contacts_in_segment | newest (EN70) body, 2-argument form, for lists and filters alike | pgTAP (list, filter, big filter) |
| 5 ids, deleted contacts | foreign/missing ids dropped silently; a contact deleted before its batch starts no run (the matcher already refuses) and counts as skipped | pgTAP |
| 6 consent | latest row by `captured_at desc, id desc`; no row = not agreed; preview only | pgTAP, integration (gate still decides) |
| 7 exactly once | one set-based insert; unique `(client_id, source, external_id)`; Start disabled while pending (`useTransition`) | pgTAP (one event per contact) |
| 8 throughput | measured: see below; far under an hour, so no ponytail note | temporary integration test (not committed) |
| 9 time zone | `wallClockToIso` with `clients.timezone` on the server; gap moves forward | unit (2027-03-14 02:30 Chicago) |
| 10 words, privacy | selection in the body only; audit ids and counts; "a former team member"; no AI or tool names; plain words for WF004/5/6/8, CR007 | pgTAP audit, unit, e2e (no codes, URL clean) |
| 11 roles | owners/admins start and cancel; staff preview and see the list without buttons; another agency sees nothing | pgTAP, unit, e2e |
| 12 accessible | labels in words, fieldsets, live preview, alert + focus on Start after a refusal, one click + one confirmation, focused result | e2e + axe |
| 13 rules | `migration new`; no function re-created; definers `search_path=''`; back-dated fixture clients; EN13; `demo:reset` after the matcher tests | — |

## Throughput (carry 8, local, measured 2026-10-11)

A client with 10,000 contacts, a workflow (manual trigger, one "add tag" step), one bulk add of all 10,000 released at once:
- `enrollment_job_create` (resolve a filter of 10,000 + one set-based insert of 10,000 events): about 0.4 s (417 ms and 401 ms).
- Matching only (`engine_match_round(50)` in a loop, as `run.ts` calls it with `EVENT_BATCH = 50`): 10,000 runs started in 201 rounds,
  25.2 s (126 ms a round).
- Full engine ticks (`runEngine`, 35 s budget, matching interleaved with claims of 25 and their steps): tick 1 matched all 10,000 events and
  ran 5,700 steps in 36.7 s; tick 2 ran the other 4,300; every run completed after 54.6 s in 2 ticks. (A tick runs every 30 s on pg_cron.)
So 10,000 contacts released at once are all started within the first tick (about half a minute); no ponytail note was needed. Real
workflows with sends take longer to finish their steps (provider calls, send-gate holds), but matching is not the bottleneck.

## TDD evidence

- Red (tests first, empty migration, after a reset): `npm run test:db` → 3 files fail: `access.test.sql:117` and `rls.test.sql:128`
  `relation "enrollment_jobs" does not exist`; `enrollment_jobs.test.sql` test 1 `42883 function enrollment_job_create(...) does not exist`.
  `npm run test:int -- tests/integration/engine-bulk.test.ts` → 4 failed (`PGRST202`, the function is not there). Unit: 6 failed (the
  three actions do not exist; `startReason` ignores `job_id`). e2e: both new tests failed (no "Add contacts" region).
- Green: pgTAP file 45/45 after two fixture fixes of mine (agency 1's members cannot read client C's contact through RLS, so its id moved into
  `fx`; `proconfig` compared with `@> array[...]`), then 46/46 with the clock-stamp test; integration 4/4 after two test-helper fixes (send
  `null`, not undefined, so PostgREST finds the function; the superuser update returns JSON); e2e 2/2 after axe found the scrolling table
  without a focusable control once nothing was left to cancel (fixed with `tabIndex={0}`), and one wrong expectation of mine in the staff test
  (by then 2 contacts were already in).

## Counts (each run once in this worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Check | Result |
|---|---|
| `npm run test:db` | 55 files, 3286 tests, PASS (3240 + 46) |
| `npm test` (unit) | 149 files, 4046 passed (4035 + 11) |
| `npm run test:int` | 21 files, 175 passed (171 + 4); then `npm run demo:reset` |
| `npm run test:int -- tests/integration/engine-bulk.test.ts` | 4 passed |
| `npx playwright test` (the whole suite: `tests/e2e/users.ts` changed) | 242 passed (14.0 min) on :3100, including `workflows.spec.ts` with its 2 new tests; then `npm run demo:reset`; no server left running (3100 and 4699 free) |
| `npm run gen:types` | additive (the table and four functions); a second run after the final reset: no change |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run demo:reset` | run after the integration run and again after the e2e run |

## Deviations (and why)

1. `enrollment_jobs.cancelled_contacts` (not in the brief): carry 2's "started + skipped + pending = total" cannot be worked out after a
   cancel without knowing how many the cancel removed (processed events are deleted after 7 days, so they cannot be counted later).
2. `WF008` "No contacts match, so nothing was started." (not in the brief): an empty selection would otherwise fail the `total` check as a
   generic error. Plain words on every refusal (carry 10).
3. The audits carry `{"job_id", "contacts"}` (the brief shows `{"contacts": n}`): the job id says which add was cancelled; ids and counts
   only.
4. `enrollment_job_status` returns `(pending, started, skipped, next_at)` (carry 2 adds `skipped`).
5. The selection is resolved by one private helper (`private.enrollment_job_contacts`) that preview and create share; when parity Task 25
   moves `contacts_in_segment` to 3 arguments, only this helper is re-created (the plan's note names preview and create).
6. The job's and its events' `created_at` are `clock_timestamp()` after the workflow lock, not the transaction's `now()`: an add that waited
   for a switch-on would otherwise stamp its events before `enabled_at` and the matcher (EN39) would pass them all by. Same fix as Task 76's
   `run_start`. Tested.
7. Files: `page.tsx` (the builder route) is unchanged; the builder's data comes from `loadWorkflow` (`load.ts`) and `<BulkAdd>` renders inside
   `workflow-builder.tsx`, so the condition rows (`FilterRows`) get the client's custom fields from the builder's context. Also changed
   beyond the list: `runs/page.tsx` (renders the Bulk adds list), `load.ts`, `tests/integration/db.ts` (`advanceBulkAdd`),
   `tests/unit/automation/describe.test.ts`, `tests/unit/actions/workflows.test.ts`.
8. The label is made on the server from the selection (not sent by the browser).
9. Times: the action refuses a time more than a minute past or more than a year ahead at the field; SQL refuses a start over 365 days with
   `22023` (a direct RPC caller gets the generic message) and lets a past start begin at once.
10. "Who" starts unchosen ("Choose a saved list, or everyone who matches"), so nothing is counted until the owner picks; Start then says
    "Choose who to add.".
11. The preview also says the email count ("N have not agreed to marketing emails: their marketing emails will not be sent.") when it is
    above 0; the text sentence is the brief's.
12. The run log shows the 10 newest bulk adds of the workflow.
13. `useTransition` as carry 7 asks; the rest of the codebase still uses a `busy` state for the same thing.

## Concerns for later tasks

1. **`already_in` counts live runs only** (the brief's definition). With re-entry "never" a contact whose earlier run ended is skipped too
   but not counted; with "queue" a contact already in is queued rather than skipped, though the preview says "will be skipped". A later
   pass could word the preview from the workflow's re-entry setting.
2. **The text sentence is the brief's** ("their texts will not be sent"): it is about marketing consent; a transactional text with its own
   consent still goes. The gate decides each message either way.
3. **Head of line**: a drip's future events sit in the matcher's partial index `(id) where processed_at is null`; each round scans past
   them (the plan's ponytail note already names 100,000 waiting events as the point for their own index). Fine at 10,000 per job.
4. **Cancel with SKIP LOCKED**: an event the matcher is processing at that very moment is not removed (it may start a run); the count says
   how many were removed, and the status still adds up.
5. **Skipped is derived**: a run deleted with its contact (cascade) moves from Started to Skipped in the list.
6. The run log calls `enrollment_job_status` once per shown job (at most 10 RPCs a page).
7. Parity Task 25 (filters v2) re-creates `private.enrollment_job_contacts` on the 3-argument `contacts_in_segment`; when trash lands, it
   adds `deleted_at is null` there (plan note l.3896).
8. EN13: the migration stamp sorts after this branch's newest today; re-check at the merge.

## Fix round 1

Commit: `5c8f7cc fix(workflows): bulk-add preview follows re-entry, Enter never starts it, one DST rule, honest bulk-add list` (16 files,
staged by path; tree clean; not pushed). `6f28103` and its migration are untouched. Review: task-77-review.md (0 C / 2 I / 7 M); ruling EN80.

### Changes

| Item | Where | Change |
|---|---|---|
| I1 (SQL) | new `supabase/migrations/20261011172141_enrollment_job_preview_reentry.sql` (`migration new`) | `enrollment_job_preview` dropped and created again from its only body (the return type grows), grants restated. After the access check it reads the live version's `settings.reentry` (the matcher's default `after_end`). `already_in` counts any non-test run of the workflow for `never` (the matcher's REENTRY_NEVER), otherwise a live run. Returns a new column `reentry` (smaller than a second query in the loader, and the words come from the same read as the count). |
| I1 (words) | `describe.ts` `bulkPreviewSentence` (moved out of `bulk-add.tsx` so it is unit-tested) | after_end: "N are already in this workflow and will be skipped."; never: "N have been in this workflow before and will be skipped."; queue: "N are already in this workflow; they will start again when their current run ends." (singular forms "has", "is … it … its"). `BulkPreview` gains `reentry`. |
| I2 | `bulk-add.tsx` | Start is `type="button"` with `onClick`; the form's `onSubmit` only calls `preventDefault()`. Enter in any field starts nothing. |
| M3 / EN80 | `src/lib/time.ts` `wallClockToIso` (every caller) | A time in a spring-forward gap is now the moment the clocks change (2:30 → 3:00), found by halving the span between the two offsets to the first minute with the new offset (changes fall on whole minutes): the engine's `private.local_instant` rule. Repeated times stay the first occurrence. `test-run.ts`'s ponytail note about the two rules differing is replaced (Task 74 concern 3 closed). |
| M4 | `load.ts` | `canCancel = powers.admin && status.pending > 0` (a repeat cancel is allowed and keeps the first `cancelled_at`). |
| M5 | `describe.ts` `bulkState`, `load.ts` | The workflow's `trigger_kinds` is read; with no `manual` the row says "Stopped: the workflow no longer starts by hand" and shows no next-batch time. |
| M6 | `actions/workflows.ts` | An id selection's label is "N chosen contacts" with N = the preview's count of the ids that are this client's live contacts (the same count the job's total will have). Shares one helper (`countSelection`) with `previewBulkAdd`. |
| M7 | `enrollment_jobs.test.sql` | An owner at aal1 gets 42501 from preview, create, cancel and status. |
| M8 | `describe.ts`, `run-log.tsx` | "Cancelled: 1,000 not added" uses `formatCount`. Skipped now reads "Skipped: already in this workflow, the workflow was turned off or no longer starts by hand, or the contact was deleted." |
| M9 | `actions/workflows.ts` `clipLabel` | Every label passes `stripSensitive` (an SSN or card number becomes "[removed]") before it is cut and stored; the comment now says condition values are kept as typed except those numbers. |

### Tests (written first; red, then green)

- `enrollment_jobs.test.sql`: plan 46 → 55. Fixtures gain workflows wn (never) and wq (queue) and runs (wm: k5 ended; wn: k3 ended, k4 live; wq:
  k1 live). New: `(1,after_end)` (an ended run does not count), `(2,never)` (ended runs count), `(1,queue)`; the four aal1 refusals; EN80 pins
  `private.local_instant('2027-03-14 02:30','America/Chicago') = 08:00Z` and `('2026-11-01 01:30','America/New_York') = 05:30Z`. Red: `column
  "reentry" does not exist`. (The aal1 and EN80 rows pin behaviour that already held.)
- `tests/unit/time.test.ts`: the three gap cases now expect the change (NY 07:00Z, Berlin 01:00Z, Sydney 16:00Z); a new case pins 8 gap and
  overlap readings to the instants `private.local_instant` returned for them in the local database (Chicago 2027 gap, NY, Berlin, Sydney both
  ways, Lord Howe's half-hour gap). Red: 4 failed.
- `tests/unit/automation/describe.test.ts`: the preview sentence for each mode, singular and plural, the email count, over the limit, none;
  `bulkState` for no manual trigger and the formatted cancelled count. Red: 2 failed.
- `tests/unit/actions/workflows.test.ts`: the DST case now expects `2027-03-14T08:00:00.000Z` with a corrected comment (EN80); the filter label
  with an SSN-shaped value reads "[removed]"; ids `[3,4,3,99]` with the preview counting 2 give "2 chosen contacts"; the preview returns
  `reentry`. Red: 2 failed.
- `tests/e2e/workflows.spec.ts` (owner test): Enter in "Contacts per batch" and "Every" posts no server action and creates no bulk add
  (`countBulkAdds` in `users.ts`), then Start does. Red: the Enter posted a server action (and made a second job).
- `tests/integration/engine-bulk.test.ts`: the preview's expected row gains `reentry: "after_end"`.

### Commands and outputs (in the worktree)

| Command | Output |
|---|---|
| `npx supabase db reset && npm run seed:packs && npm run demo:seed` | OK, 13 packs, demo reseeded |
| `npm run test:db` | 55 files, 3295 tests, PASS (3286 + 9) |
| `npm test` | 149 files, 4048 passed (4046 + 2) |
| `npm run test:int` | 20 files passed, 174 tests; the bulk file's one failure was my own expectation missing the new `reentry` field. After the fix, `npm run test:int -- tests/integration/engine-bulk.test.ts`: 4 passed. Then `npm run demo:reset` |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 28 passed (2.1 min); then `npm run demo:reset`; ports 3100 and 4699 free |
| `npm run gen:types` | the preview's new `reentry` column only; no change on a second run after the reset |
| `npm run typecheck` / `npm run lint` | clean |

### Notes and concerns

- EN80 changes `wallClockToIso` for every caller, as the ruling asks: the wait-until card, the run log's date filters, the contact forms,
  checklists and conditions now read a skipped time as the change. The only effect is on one night a year, in a gap, and only for a time typed
  inside it. Every test that pinned the old rule was updated (3 cases in `time.test.ts`, 1 in the actions test); no other test depended on it.
- A "Started from a contact" trigger can carry an "Only for contacts who…" filter. Contacts a bulk add selects who fail that filter are skipped
  by the matcher, but the preview does not count them. This is not in the review; flagged for a later pass.
- Concerns 2–8 of the first report stand; concern 1 (re-entry wording) is fixed by I1.

## Fix round 2

Commit: `fe36971 fix(workflows): bulk-add preview counts the contacts the start filter will skip` (7 files, staged by path; tree clean; not
pushed). `6f28103` and `5c8f7cc` are untouched. Asked for: concern 2 of fix round 1 (the "Started from a contact" trigger's own filter).
Concern 1 (EN80 for every caller) was accepted.

### Changes

| Item | Where | Change |
|---|---|---|
| Preview counts the start filter | new `supabase/migrations/20261011173211_enrollment_job_preview_filter.sql` (`migration new`) | `enrollment_job_preview` dropped and created again from its newest body (`20261011172141`), grants restated, with a new column `filtered_out`. It reads the live version's `manual` triggers whose params fit `{"workflow_id": w}`, as `engine_match_events` does. A contact starts when any of them has no filter, or its filter passes through `public.engine_contact_matches` (`contacts_in_segment` with `p_contact_id`, the E1 form: the matcher's own check). A filter that cannot be read (22023) passes nobody, as in the matcher. Whether a filter reads does not depend on the contact, so each is tried once in its own block, and one that raises is left out. That avoids a subtransaction per contact. No manual trigger at all counts nobody here (create refuses with WF004). |
| Counted once | same | Under "never" and "after_end", a contact both already in and filtered out counts as already in, as asked. Under "queue" it counts as filtered out (deviation below). |
| Words | `describe.ts` `bulkPreviewSentence` | After the already-in sentence: "N do not match this workflow's start filter and will be skipped." ("1 does not match …"). |
| Types | `actions/workflows.ts` `BulkPreview` (+ `filtered_out`), `database.types.ts` (regenerated: the one column) | — |

### Deviation

Under "queue", a contact that is already in and fails the filter is counted as filtered out, not as already in. The matcher checks the
trigger's filter before re-entry (`engine_waits.sql` l.221-239 before l.276-326). Such a contact is never queued, so "they will start again when
their current run ends" would be false for it. Under "never" and "after_end" the contact is skipped either way, so the instruction (count it as
already in) holds there. A pgTAP row pins each case.

### Tests (written first; red: `column "filtered_out" does not exist`, and the unit sentence test failed)

- `enrollment_jobs.test.sql`: plan 55 → 61. Fixtures: k2 and k3 tagged vip; wfv (after_end) and wfq (queue) start only vip contacts; wf2 has two
  manual triggers (one filter on a deleted field, one for vip); k1 is in live runs of wfv and wfq, and k2 of wfq. New rows:
  - a trigger with no filter gives `filtered_out` 0;
  - wfv `(1,2)`: k1 is counted once, as already in;
  - wfq `(1,3)`: under queue, k1 counts as filtered out and k2 as queued;
  - wf2 `(0,3)`: either trigger starts a contact; an unreadable filter passes nobody;
  - agreement: an add to wfv, then the matcher starts exactly 2 runs (5 − 1 − 2: k2 and k3).
- `describe.test.ts` (+1): the filter sentence in plural and singular; the earlier sentence tests now pass `filtered_out: 0`.
- `engine-bulk.test.ts`: the preview's expected row gains `filtered_out: 0`.

### Commands and outputs (in the worktree)

| Command | Output |
|---|---|
| `npx supabase db reset && npm run seed:packs && npm run demo:seed` | OK, 13 packs, demo reseeded |
| `npm run test:db` | 55 files, 3301 tests, PASS (3295 + 6) |
| `npm test` | 149 files, 4049 passed (4048 + 1) |
| `npm run test:int -- tests/integration/engine-bulk.test.ts` | 4 passed |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 28 passed (2.3 min); then `npm run demo:reset`; ports 3100 and 4699 free |
| `npm run gen:types` | the preview's `filtered_out` column only; no change on a second run after the reset |
| `npm run typecheck` / `npm run lint` | clean |

### Notes

- Each preview call runs `contacts_in_segment` once per selected contact per filtered manual trigger, through the contact's primary key (E1):
  about one indexed lookup per contact and trigger. That is fine at 10,000. The matcher does the same per event.
- Concerns 2–8 of the first report stand.
