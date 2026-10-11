# Task 78 report: the Workflows list: folders, search and filters, Needs attention, delete with a 90-day restore (+ EN77–EN79, carries 1–15)

Status: DONE_WITH_CONCERNS (every check passes; the concerns are rulings to confirm and small follow-ups, listed at the end)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE fe36971.
Commit: `8a1c371 feat(workflows): folders, search and status filters, Needs attention, delete with 90-day restore` (16 files, staged by
path; tree clean afterwards; not pushed).
Read first: task-78-brief.md, task-78-carries.md, dispatch-common.md, progress.md (EN45b, EN46, EN75–EN80, every Task 78 carry), preflight.md
(T78 rows), task-3/4/13/14/76/77 reports with every fix round and task-77-review.md, the plan's Global Constraints, amendments (B9) and Task 78,
the newest SQL bodies touched or relied on (`enrollments_act` in `20261011002348_engine_cron_fixes.sql`, `engine_effect`'s runs_exit in
`20261011154034_engine_other_workflows.sql`, `engine_claim` in `20261010235721_engine_cron.sql`, `engine_lease`, `engine_start_queued`,
`engine_match_events` in `20261011133619_engine_waits.sql`, `workflow_set_enabled`, `hq_engine_problems`, `workflow_problems`, the
`workflows_update` policy), and `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/page.md` (`searchParams` is a
promise) and `01-getting-started/07-mutating-data.md` (no new Next API: server actions from event handlers, `router.refresh` as the app does).

## Built, file by file

### `supabase/migrations/20261011175741_workflow_trash.sql` (made with `npx supabase migration new workflow_trash`; EN13 noted)
- `workflows_update` re-created from its only body (`20261010165720_engine_tables.sql`) with `and deleted_at is null` in `using` and
  `with check` (carry 4, Task 3 m3). Everything else restated (to authenticated, `accessible_client_ids()`).
- `public.workflow_delete(p_workflow_id bigint) returns void`: definer, `search_path=''`, `require_client_admin` (aal2 inside); locks the
  workflow `for update`; already in the trash → no-op; on → `WF009` (EN77); sets `deleted_at = now()`. EN78: then locks its live runs that
  are not paused (`active`, `failed`, not test) in id order, with whether a lease is live, exactly as runs_exit does: a `started` step run of
  a run no executor holds becomes `unknown`/`INTERRUPTED` with its message and a `step_unknown` line; a run its executor holds keeps its
  step for that executor's `engine_finish` (EN37). The runs become `exited`/`WORKFLOW_DELETED` (lease cleared) with an `exited` history
  line by the caller ("Ended: the workflow was deleted"). Paused runs stay paused. Audit `workflow.deleted` `{"runs": n}`. Revoke from
  public, anon; grant to authenticated.
- `public.workflow_restore(p_workflow_id bigint) returns void`: same checks; not in the trash → no-op; clears `deleted_at` (it is off, as a
  deleted workflow always is); audit `workflow.restored`. Versions, folder, history and ended runs stay as they are.
- `private.enrollments_act` re-created from its newest body (a difflib diff shows only the added two lines): Retry and Skip skip runs whose
  workflow is in the trash (`not exists (… deleted_at is not null)`). The workflows are still locked `for key share` first, so a delete in
  progress (`for update`) makes it wait and the run read (a new statement) sees it. Remove is unchanged (it may still end such a run).
  Revoke restated.
- `private.purge_deleted_workflows() returns int`: definer, `search_path=''`; deletes workflows with `deleted_at < now() - 90 days`, locked
  first `for update skip locked` (a workflow being restored this instant waits for the next night); versions, runs, step runs and
  `enrollment_jobs` go by their cascading foreign keys; `enrollment_events` stay (no FK; their own 13-month window drops them). Revoked from
  public, anon, authenticated, service_role. `cron.schedule('workflow-purge', '27 3 * * *', 'select private.purge_deleted_workflows()')`, the
  same idempotent form as `engine-maintenance`.

### `supabase/tests/workflow_trash.test.sql` (new, 47; guard block from rls.test.sql; client A back-dated a day)
The brief's ten assertions (with `WF009` for the on workflow, EN77) plus: staff cannot restore; staff move a workflow into a folder and that
writes the folder only (draft, `updated_at`, versions unchanged); an owner at aal1 gets 42501; the delete is audited with its actor; members
still see a deleted workflow but an update of its name, draft or folder changes nothing (the policy); name and folder kept after restore.
EN78 on a workflow with six runs: its failed and looping runs are workflow problems before the delete and none after (carry 11); a waiting
run and a failed run end `exited:WORKFLOW_DELETED`; paused runs (`WORKFLOW_OFF`, `SELF_TRIGGER`) stay paused; the ended run's line names
the reason and the admin; the audit counts 4 runs; an idle begun send is `unknown:INTERRUPTED` (step run and message) with `step_unknown`
then `exited` lines; a held begun send stays `started`, `engine_finish` records `sent:gm-1` without the lease and returns false, and the
run stays ended; `engine_claim` never hands out an active run of the deleted workflow; Retry and Skip of a paused run return 0 while the
workflow is deleted and the run stays `paused:SELF_TRIGGER`; restore brings it back off, ended runs stay ended, paused runs wait, history is
there. Bulk add: a job made while on, then off and deleted: its waiting contacts start nothing, nor after restore and switch-on, and the
job counts them as skipped `(0,0,2)`. Purge: removes the 91-day one only, takes its versions, runs, step runs and bulk add, keeps its run
history; scheduled once at `27 3 * * *` with that command; the purge is a definer with an empty search_path no API role runs; delete and
restore are definers members call and anon does not.

### `src/lib/automation/list-filter.ts` (new, no server imports)
`LIST_STATUSES`, `type ListStatus`, `type ListParams = { q?, status?, folder?, trigger? }`; `parseListParams(searchParams)`: q trimmed 1–80,
status one of the five, folder trimmed 1–60 characters (code points, as `char_length`), trigger a registered kind (`triggerSpec`); a key
given twice reads its first value; anything else is dropped. `needsAttention(row)`: not in the trash and (failed runs > 0, or needs not
empty while on). `filterWorkflows(rows, p)`: the trash only in the Deleted view; on / off (not on, drafts included) / draft (never
published) / attention; folder exact; trigger by kind; q as part of the name, any case.

### `src/lib/automation/load.ts`
- `WorkflowRow` gains `kinds` (trigger kinds, for the Trigger filter), `folder`, `deleted` ("Deleted Oct 9 · removed for good Jan 7", the
  client's zone, the purge's 90 days).
- `loadWorkflows(clientId, { deleted })`: without it, `deleted_at is null` as before; with it (the Deleted view only) every row, the trash
  included.
- `loadContactRuns`: a run of a workflow in the trash reads "<name> (deleted)" and links to the Deleted list (its run log is a 404 until it is
  restored).

### `src/lib/actions/workflows.ts`
- `deleteWorkflow({ id })`: `adminOf` (a trashed or missing workflow is "Workflow not found.", staff CR007 before the database), then
  `workflow_delete`; WF009 in words.
- `restoreWorkflow({ id })`: reads the workflow through RLS (the trash included), `requireClientAdmin`, then `workflow_restore`.
- `moveToFolder({ id, folder })`: zod (trimmed, 1–60 characters by code points, "Enter a folder name" / "Use 60 characters or fewer";
  null = out of its folder); `update({ folder }).eq("id").is("deleted_at", null)`: the folder only, so no version, the draft and its stamp
  stay (the `set_updated_at` trigger ignores `folder`). No admin check: row-level security decides who may edit (carry 7).
- `duplicateWorkflow` copies the folder (EN79): `readWorkflow` reads `folder`, `insertDraft` takes an optional `folder`.
- `saveWorkflowDraft`'s update adds `.is("deleted_at", null)` (carry 5): a stale tab gets WF001, never a write into the trash.
- Retry and Skip (`actOnRuns`) refuse runs of a deleted workflow in words: "This workflow was deleted. Restore it before you retry or skip
  its runs." (the SQL filter is the backstop); Remove is unchanged.
- Ride-along 14: the bulk-add comment now says a spring-forward time is the moment the clocks change, as `private.local_instant` reads it
  (EN80).

### `src/lib/actions/common.ts`, `src/lib/automation/describe.ts`, `src/lib/audit/labels.ts`
`CODE_MESSAGES.WF009` "Turn the workflow off before deleting it." (EN77; WF006 stays the bulk add's). `REASON_TEXT.WORKFLOW_DELETED` "the
workflow was deleted" (run status and history: "Ended: the workflow was deleted"; the source scan of engine codes needs it). Audit labels
`workflow.deleted` "Deleted a workflow", `workflow.restored` "Restored a workflow" (the pinned label test lists every code the database
writes).

### `src/components/workflow-list.tsx`
- `WorkflowList` takes `rows` (filtered), `total` (workflows outside the trash), `deleted` (the Deleted view), `folders` and a `filters`
  node from the page. One live region (`aria-live="polite"`, red for a refusal) holds what happened, above the list, so it survives rows
  changing. Empty states: "No workflows yet" (none at all), "No workflows match. Change the search or the filters above.", and in Deleted
  "Nothing is in Deleted. A deleted workflow waits here for 90 days, then goes for good."
- `WorkflowTable`: one `<tbody>` per folder, "No folder" first then by name, each under a `<th scope="rowgroup">` heading (headings only when
  a shown row has a folder). Each row's first cell gains an "Actions for <name>" menu button (Base UI menu, keyboard-operable: Enter/arrows/
  Escape, focus back on the button): "Move to folder" lists the other folders (two clicks), "No folder" when it is in one, "New folder…" (a
  dialog: "Move <name> to a new folder", field "Folder name", Move, `method="post"`); for owners and admins on a workflow that is off,
  "Delete" opens one `ConfirmDialog`: "Delete <name>?", "You can restore it for 90 days." plus "N contacts still in it will be removed."
  when N (active + failed runs: what the delete ends) is above 0. Results: "Moved <name> to Sales.", "Took <name> out of its folder.",
  "Deleted <name>. You can restore it from Deleted for 90 days.". After a failed Move, Delete (the dialog closes) or a server failure from New
  folder, focus is put back on the row's menu button (carry 12); a folder-name refusal stays in the dialog's field.
- `DeletedTable` (caption "Deleted workflows"): Name, "In the trash" ("Deleted Oct 9 · removed for good Jan 7") and, for owners and admins,
  "Restore" (visible word first, name for screen readers; `focusableWhenDisabled`, so focus stays on it after a refusal). "Restored <name>.
  It is off.".
- `ConfirmDialog` gains an optional `onClose` (the builder and run log are unchanged).

### `src/app/(app)/clients/[clientId]/workflows/page.tsx`
`parseListParams(await searchParams)`; `loadWorkflows` with the trash only for `status=deleted`; a folder or trigger no workflow has is dropped
(never echoed); links "All · On · Off · Needs attention (N) · Deleted" (`nav` "Workflow views", `aria-current`), each keeping q, folder and
trigger, N = the rows the attention link opens (same filters); "Needs attention: failed runs, or something it needs while on."; a GET form
(`role="search"`, "Find workflows", keyed by the filters so a view link resets its fields): "Search by name" (type search, 80), Status
(All, On, Off, Draft only, Needs attention, Deleted), Folder (All folders + names), Trigger (Any trigger + the kinds in use by their labels),
Show. The problems banner reads the rows outside the trash.

### Tests (besides the pgTAP file)
- `tests/unit/automation/list-filter.test.ts` (new, 3): the brief's three.
- `tests/unit/actions/workflows.test.ts` (+3, 3 changed in place): delete and restore (owner, WF009 words, restore reads the trash, a
  missing one, staff before the database); move (payload `{ folder }` only, `deleted_at is null`, no admin check, null, 1–60 with an emoji
  counted once, not found); Retry/Skip refused in words for a trashed workflow while Remove works; save adds `["is","deleted_at",null]`;
  Duplicate's payload keys include `folder` = the original's (EN79).
- `tests/unit/automation/load.test.ts` (+3): trash only for the Deleted view with folder, kinds and the dates in words; ride-along 15: a
  cancelled bulk add with `pending > 0` has `canCancel: true`; a contact's run of a trashed workflow (written after its 3-line change).
- `tests/unit/audit/labels.test.ts`: the two labels (assertions added in place).
- `tests/e2e/workflows.spec.ts` (+2, at the end of the serial file): "an owner moves a workflow into a folder and filters by it; the URL
  holds filters only" (search "review req" → one row; New folder "Sales" from the menu; a second workflow joins by keyboard Enter on the
  menu button + one click; headings "No folder", "Sales"; Folder Sales + Status Off → one row; the address has exactly the four keys and
  only status and folder filled; reopening that address shows the same; `?status=wendy&folder=Nowhere&contact=31` → fields empty, rows
  shown, neither word on the page; Needs attention (N) opens N rows and the rule shows; 375 px, no codes, axe with a menu open) and "an owner
  deletes an off workflow and restores it from Deleted" (the on workflow's menu has no Delete, Escape closes it and focus is back on its
  button; "2 contacts still in it will be removed."; the Deleted view's dates; axe; Restore in one click; back Off with v1; the run log shows
  two runs "Ended: the workflow was deleted").

## TDD evidence
- pgTAP red first (no migration): `workflow_delete(bigint) does not exist` and 27 of 37 run failed; the file stopped at test 37. Green
  47/47 after the migration.
- Unit red: list-filter could not import; 6 failed in load/actions (trash filter, save filter, Duplicate folder, delete/restore, move,
  Retry/Skip words); green after implementing (one wrong test of mine: it reset the fake's registrations; one Duplicate assertion updated in
  place for EN79).
- e2e written before the UI; first run: 1 failure of my own test data ("review" also matched "Review wording"), then green. A later run
  failed axe `color-contrast` with the menu mid fade-in, and another left the menu open because Escape was pressed before it opened, so the
  next click hit the modal menu's backdrop (a 30 s timeout): the test now waits for the menu's items and its animations. Then 3 runs in a
  row 30/30.
- SQL mutants (applied together in this DB, the file run, then a fresh reset): the old `workflows_update` → tests 11 and 15 fail; delete
  without the settle loop → 23, 24, 25 fail; the old `enrollments_act` → 30 and 32 fail.

## Counts (in this worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Check | Result |
|---|---|
| `npm run test:db` | 56 files, 3348 tests, PASS (3301 + 47) |
| `npx supabase test db supabase/tests/workflow_trash.test.sql` | 47/47 |
| `npm test` | 150 files, 4060 passed (4049 + 11: list-filter 3, load 3, actions 3, pgTAP-file guard 1, team-check's case for WF009 1) |
| `npm test -- tests/unit/automation/list-filter.test.ts` | 3 passed |
| `npm run test:int` | 21 files, 175 passed; then `npm run demo:reset` |
| `npm run gen:types` | the two new functions only (6 lines); no change on a second run after the reset |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 30 passed (28 + 2), three runs in a row after the last test change |
| specs that open the workflows list (agency-os, connections, hq, sync-settings, design, clients-contacts), with workflows.spec | 102 run: 100 passed, the workflows test above failed on the mid-animation axe check (fixed, then 3 green runs of workflows.spec), its next test did not run; the six other specs all passed |
| afterwards | `npm run demo:reset`; ports 3100 and 4699 free; no server or background process left |

## Carries

| Carry | How it is met |
|---|---|
| 1 EN77 | WF009 in SQL, `CODE_MESSAGES` and pgTAP; WF006/WF008 untouched |
| 2 EN78 | runs_exit's exactly-once path in `workflow_delete`; history "Ended: the workflow was deleted"; paused runs stay; claim/Retry/Skip/resume never move a deleted workflow's run (claim already needs `enabled`, see deviation 1; Retry/Skip filtered in SQL and refused in words; switch-on is WF007; matcher and queued re-entry need `deleted_at is null`); bulk-add events start nothing (tested); confirmation sentence; restore off with versions, folder, history; ended runs stay ended. The three named tests are in pgTAP |
| 3 Lock order | delete and restore lock the workflow `for update` before any run (as `engine_lease` and `enrollments_act`); the purge uses `for update skip locked` on workflows before the cascade |
| 4 workflows_update | re-created with `deleted_at is null`, pgTAP |
| 5 saveWorkflowDraft | `.is("deleted_at", null)`, unit |
| 6 EN79 | Duplicate copies the folder, unit |
| 7 Folders | 1–60 trimmed (code points), the existing `workflows.folder` check backs it, zod in the action; writes `folder` only; RLS decides who |
| 8 URL filters | only the four keys; unknown keys and values dropped; no contact data (e2e) |
| 9 Needs attention | rule in words; the count is computed with the same filters as the list the link opens (e2e) |
| 10 Purge | definer, `search_path=''`, revoked from all four roles; cascades versions, runs, step runs, enrollment_jobs; events stay; `cron.schedule` idempotent form |
| 11 HQ | every source of `workflow_problems` (and so `hq_engine_problems` and `agency_hq_summary`'s same sources) joins `deleted_at is null`; pgTAP shows a deleted workflow drops out; Needs attention excludes the trash (unit) |
| 12 Accessibility | Base UI menus (keyboard e2e), focus back on the row's menu button after a failure or a closed dialog, one confirmation dialog, live region, labels in words |
| 13 Rules | `migration new`; newest bodies; definers `search_path=''`; back-dated fixture client; EN13 noted; `demo:reset` after the matcher tests |
| 14 Ride-along | the DST comment now says EN80 |
| 15 Ride-along | load.test case: cancelled job with `pending > 0` → `canCancel: true` |

## Deviations (and why)
1. **`engine_claim` is not re-created.** EN78's premise ("engine_claim does not check `enabled`") does not hold for its newest body
   (`20261010235721_engine_cron.sql:341`: `and (w.enabled or e.test)`), and a deleted workflow is always off (WF009 to delete, WF007 to switch
   on), while test runs are written completed. pgTAP proves the claim skips an active run of a deleted workflow. Adding
   `w.deleted_at is null` would be defence in depth only; say if wanted.
2. **"Live, not paused" = `active` and `failed`.** Failed runs end with the delete (they are live and not paused); the confirmation's N counts
   active + failed runs, the ones the delete ends.
3. **The GET filter form sends its four fields even when empty** (`?q=&status=off&folder=Sales&trigger=`), like the run log's form; only list
   keys ever appear. Stripping empty fields needs a client form; not done.
4. **"Off" includes never-published drafts** (the switch shows them Off); "Draft only" is the status for never published.
5. **Bulk-add status words are unchanged.** The run log (where the Bulk adds list lives) is a 404 for a trashed workflow, so "the workflow was
   deleted" could never show; after a restore the workflow is off and the existing "Stopped: the workflow was turned off" is shown (EN75).
6. **Delete of a workflow already in the trash and restore of one that is not are no-ops** (no audit row).
7. **Files beyond the brief's list:** `describe.ts` (reason words), `audit/labels.ts` + its test, `tests/unit/actions/workflows.test.ts`,
   `tests/unit/automation/load.test.ts`; `loadContactRuns` (a trashed workflow's run no longer links to a 404).
8. Delete and restore actions return `data: null`; `workflow.deleted`'s audit carries `{"runs": n}`.

## Concerns for later tasks
1. **Confirm deviation 1** (no `engine_claim` change).
2. **Audit labels missing for Task 77's `workflow.bulk_started` and `workflow.bulk_cancelled`** (the label test says it lists every code the
   database writes; those two are not in it). Not touched here.
3. **Focus after a failed Delete, Restore or Move** is implemented but has no e2e (a refusal is hard to provoke from the page).
4. **SQL-level edits of a trashed workflow through other definers:** `workflow_restore_version` (any member) can still write a trashed
   workflow's draft, and `workflow_publish` / `workflow_move_runs` do not refuse one. The app never calls them for a trashed workflow (its
   builder is a 404 and the actions read with `deleted_at is null`), and it cannot be switched on, so nothing sends; a later pass can add the
   check if wanted.
5. **progress.md's client-purge carry** ("delete Vault secrets with no connections row for a deleted client", "Task 78 or client delete") is
   about deleting clients, not workflows; not done here, for the client-delete task.
6. **EN13:** `20261011175741_workflow_trash.sql` is a new engine migration to re-stamp with the others before the merge.
7. `demo:seed` and `demo:reset` print the demo login file's path; I did not open it, nor `.env.local`.

## Fix round 1

Commit: `a26b905 fix(workflows): a deleted workflow takes no version, publish or move; focus after delete and restore; bulk-add audit labels`
(9 files, staged by path; tree clean; not pushed). `8a1c371` and its migration are untouched. Review: task-78-review.md (0 C / 1 I / 5 M).

### Changes

| Item | Where | Change |
|---|---|---|
| I1 | new `supabase/migrations/20261011185029_workflow_trash_guards.sql` (`migration new`; EN13 noted) | Re-created from their newest bodies, grants restated; a scripted difflib diff shows only these lines. `workflow_publish` (`20261010173449`): after its `for update`, a workflow in the trash → `WF007`. `workflow_move_runs` (`20261010175504`): reads `deleted_at` in its `for update` select, in the trash → `WF007`. `workflow_restore_version` (`20261010173449`): the update adds `and w.deleted_at is null` (re-checked under the row lock, so a delete that commits first wins); when nothing was updated and the workflow is in the trash → `WF007`, otherwise `23503` as before. |
| I1 words | `src/lib/actions/common.ts` | `WF007` now reads "This workflow is in Deleted. Restore it first." It fits switch-on, publish, a version into the draft and moving runs. `restoreWorkflowVersion` shows it through `dbFailure` (unit test). The old switch-on wording test was changed in place. |
| M1 | `src/lib/audit/labels.ts` + `tests/unit/audit/labels.test.ts` | `workflow.bulk_started` "Added contacts to a workflow in bulk", `workflow.bulk_cancelled` "Cancelled the rest of a bulk add"; both in `CODES` and asserted. |
| M2 | `src/components/workflow-list.tsx` | The notice paragraph is `tabIndex={-1}` with a ref. `say(text, error, focus)` bumps a counter, and an effect focuses the notice after it renders. Delete, Restore and Move (whose row moves to another folder group) focus it on success. A dialog that closes after its action succeeded no longer sends focus back to the menu button (`settled` ref, `afterDialog`). Cancel, Escape and a refusal still do. |
| M3 | `tests/e2e/workflows.spec.ts` | `page.route` aborts every POST that carries `next-action`. A Delete that does not get through reads "Old promo was not deleted: Could not reach the server. Check your connection and try again.", closes the dialog and leaves "Actions for Old promo" focused. A refused Restore says "… was not restored: …" and keeps focus on Restore. After the real Delete and Restore, the result sentence is focused (M2). |
| M4 | same migration | `workflow_delete` and `workflow_restore` (`20261011175741`) raise `42501` "workflow not found" when the row is gone by the time they hold its lock. |
| M5 | `src/lib/actions/workflows.ts` | The bulk-add comment lines are rejoined. `restoreWorkflowVersion`'s comment names WF007. |

### Tests (written first; red, then green)
- `workflow_trash.test.sql` 47 → 53, run on the trashed `woff`:
  - Red before the migration: tests 12–15 and 18 failed. Staff `restore_version`, admin `publish` and `move_runs` caught no exception; publish had added version 3.
  - Green after it:
    - staff `workflow_restore_version` → WF007;
    - admin `workflow_publish` → WF007;
    - admin `workflow_move_runs(…, true)` → WF007;
    - draft, version count and `updated_at` are unchanged `(t,2,t)`;
    - after the purge, `workflow_restore` and `workflow_delete` of the purged `wold` → 42501.
- M4's lock path cannot happen in one pgTAP session, so a two-session probe ran on committed probe data. That data was deleted afterwards, then a fresh reset.
  - Probe setup: an agency `probe-t78` with an owner at aal2, a workflow deleted 91 days ago and one not deleted.
  - Session A ran `private.purge_deleted_workflows()` (or a plain delete) and held its transaction for 3 s. Session B called `workflow_restore` or `workflow_delete` 1 s later.
  - With the fixed bodies, B waited for A's commit, then raised `ERROR: workflow not found` (both functions).
  - With `workflow_restore`'s Task 78 body put back, B returned with no error after A committed, while the workflow no longer existed (count 0). That is the bug: the page would have said "Restored".
- Unit:
  - `restoreWorkflowVersion` with WF007 → "This workflow is in Deleted. Restore it first." (new).
  - The WF007 mapping assertion was updated in place.
  - The labels test gained the two codes.
  - Red: 3 failed; then green.
- e2e:
  - Red with the M2/M3 assertions: the M3 refusal path already passed, and M2 failed: the "Deleted …" sentence was not focused.
  - Green after the change.

### Commands and outputs (in the worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Command | Output |
|---|---|
| `npm run test:db` | 56 files, 3354 tests, PASS (3348 + 6) |
| `npm test` | 150 files, 4061 passed (4060 + 1) |
| `npm run test:int` | 21 files, 175 passed; then `npm run demo:reset` |
| `npm run gen:types` | no change (no signature changed) |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 30 passed, before the reset and again after it; then `npm run demo:reset` |
| afterwards | ports 3100 and 4699 free; no server or background process left |

### Notes
- The other specs that open the workflows list were not run again; only focus handling changed there.
- Concerns 1, 5 and 6 of the first report stand: the `engine_claim` ruling, the client-purge carry, and EN13 for both new migrations.
  - Concern 2 (bulk labels) is fixed by M1.
  - Concern 3 (no focus e2e) is fixed by M3.
  - Concern 4 (other definers) is fixed by I1.
