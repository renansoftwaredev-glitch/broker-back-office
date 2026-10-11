# Task 78 review: the Workflows list (folders, search and filters, Needs attention, delete with a 90-day restore)

Reviewed: `fe36971..8a1c371` (one commit, 16 files), worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine.
Read: review-common.md, dispatch-common.md, task-78-brief.md, task-78-carries.md, task-78-report.md, the diff, progress.md (EN37, EN45b, EN46,
EN75, EN77–EN80, the lock-order carry, N1, the closing correction to EN78), preflight rows for T78.
Checked outside the diff (each for a named risk): the newest bodies of `enrollments_act`, `runs_exit` (in `engine_effect`), `engine_claim`,
`engine_finish`, `engine_start_queued`, `workflow_publish`, `workflow_restore_version`, `workflow_move_runs`, `workflow_set_enabled`,
`enrollment_job_create`, `workflow_set_aside_events`, `workflow_run_counts`, `workflow_problems`, `hq_engine_problems`, `agency_hq_summary`,
`require_client_admin` and `accessible_client_ids`; the `workflows` table, grants and policies; the `set_updated_at` trigger scope; every
foreign key into the engine tables; the `cron.schedule` forms; every `private.audit` code against `AUDIT_LABELS`.
Ran (read-only): `npx vitest run` on list-filter, load, actions/workflows and audit/labels tests: 4 files, 51/51 passed. Local selects
(`npx supabase db query --local`): the two definers, the purge and `enrollments_act` are applied with `search_path=""`; ACLs
`{postgres, authenticated}` for delete and restore, `{postgres}` only for the purge and `enrollments_act`; the `workflows_update` policy
has `deleted_at IS NULL` in USING and WITH CHECK; `cron.job` holds `workflow-purge` `27 3 * * *` `select private.purge_deleted_workflows()`
as postgres, next to `engine-maintenance` `17 3 * * *`. I did not run the pgTAP file: it writes (inside a rolled-back transaction) and the
dispatch forbids writes.

## 1. Spec Compliance: ✅

Every brief item is built: `list-filter.ts` with the exact `ListParams`, `parseListParams`, `needsAttention`, `filterWorkflows`; the three SQL
functions and the schedule; `loadWorkflows` returns the trash only for the Deleted view; the screen has the search box, the Status, Folder and
Trigger selects, the five view links with the count, folder headings ("No folder" first), the row menu (Move to folder, New folder, Delete for
owners and admins on an Off workflow), one confirmation with the brief's words, and the Deleted view's dates and Restore; the brief's tests
(with WF009 for WF006, EN77); the commit subject. Carries 1–15 are met (table in section 7), with I1 below as the one gap in carry 4's intent.

⚠️ Not verified by me:
- pgTAP counts (47/47, 3348/56) and the e2e runs (30/30 x3): not re-run (writes; servers).
- Keyboard behaviour of the Base UI menu beyond what the e2e drives (Enter on the trigger, Escape back to the trigger).
- Focus after a failed Delete, Restore or Move: implemented, but no test exercises it (M3).

## 2. Strengths

- `workflow_delete`'s settle loop is the newest `runs_exit` body line for line (idle `started` step → `unknown`/`INTERRUPTED`, message
  `unknown`, `step_unknown` line with a null actor; a held run keeps its step for `engine_finish`, lease cleared). Only the selection
  (this workflow, `active` and `failed`, not test) and the exit (`exited`/`WORKFLOW_DELETED`, actor = the admin) differ, as EN78 asks.
- The pgTAP file proves the hard parts with real fixtures: an idle begun send settles unknown with its message and history; a held begun send
  is recorded `sent:gm-1` without the lease and moves nothing; the claim skips the deleted workflow's run; Retry and Skip return 0 and leave a
  `SELF_TRIGGER` pause as it was; the bulk add's two waiting contacts start nothing, before or after restore and switch-on, and count as
  skipped; the purge takes versions, runs, step runs and jobs and keeps run history. SQL mutants were run against it.
- `enrollments_act` re-created from its newest body (`20261011002348_engine_cron_fixes.sql`); a diff of the two bodies shows exactly the
  two added lines. The existing `FOR KEY SHARE` on the workflows makes a concurrent delete serialize with Retry/Skip correctly.
- `workflow_run_counts`' `active + failed` (not test) is exactly the delete's selection, so the confirmation's number is what ends.
- The URL handling is tight: only four keys, folder and trigger values no workflow has are dropped before they are echoed, and the e2e checks
  the address key by key plus a crafted `?status=wendy&folder=Nowhere&contact=31`.
- Good small decisions: `moveToFolder` writes `{ folder }` only and relies on RLS (carry 7); the `set_updated_at` trigger already ignores
  `folder` and `deleted_at`, so neither a move nor a delete breaks an open builder tab; a contact's run of a trashed workflow says "(deleted)"
  and links to the Deleted list instead of a 404.

## 3. Issues

### Critical
None.

### Important

**I1. A workflow in the trash can still be changed through three definers (report concern 4).**
- `supabase/migrations/20261010173449_workflow_functions.sql:230` `workflow_restore_version`: any member, staff included
  (`require_client_access`), overwrites a trashed workflow's draft and moves its `updated_at`. It is reachable by a direct RPC and by the
  app's own server action `restoreWorkflowVersion` (`src/lib/actions/workflows.ts:231`), which has no trash check.
- `:110` `workflow_publish` (owners and admins, direct RPC; the app's action reads with `deleted_at is null`): adds a version to a trashed
  workflow and sets its `current_version_id`, `trigger_kinds` and `next_fire_at`.
- `20261010175504_workflow_functions_locks.sql:72` `workflow_move_runs` (owners and admins, direct RPC; `adminOf` blocks the app): re-versions
  the paused runs EN78 keeps for the restore.
- Why it matters: nothing sends, because the workflow is off and WF007 blocks switch-on. But carry 4's stated goal is "members cannot edit a
  deleted workflow through the API", and the brief promises that a restore brings back the workflow as it was, with its versions. A staff
  member can change what comes back without restoring it first.
- Cheapest fix: one new migration that re-creates the three functions from those newest bodies, restating their revokes and grants.
  - `workflow_publish`: after its `for update` select, add `if v_w.deleted_at is not null then raise ... using errcode = 'WF007'`.
  - `workflow_move_runs`: add `deleted_at` to its `for update` select, with the same check.
  - `workflow_restore_version`: add the same pre-check, plus `and w.deleted_at is null` in the update's WHERE. That condition is re-checked
    under the row lock, so a delete that commits first wins.
  - Error code: WF007 alone needs no new code. Its words could become "Restore this workflow from Deleted first." Otherwise add a WF010,
    "Restore this workflow before changing it."
  - Tests: three pgTAP assertions on a trashed workflow (staff `restore_version`, admin `publish` and `move_runs` are refused), plus one
    showing the draft and version count are unchanged.

### Minor

**M1. `src/lib/audit/labels.ts:58`: Task 77's `workflow.bulk_started` and `workflow.bulk_cancelled` have no labels (report concern 3).**
- What they show today: `auditLabel` falls back to the code (`labels.ts:81`), so on Agency → Audit the action cell shows the raw
  `workflow.bulk_started` twice, as the label and again as the code below it.
- Scope: a scan of every literal `private.audit(...)` code in the migrations finds only these two missing. The label test's claim ("every
  action code the database writes") is therefore false.
- Fix (ride-along, one file plus its test): add the two labels, e.g. "Added contacts to a workflow in bulk" and "Cancelled the rest of a bulk
  add", and add both codes to `CODES` in `tests/unit/audit/labels.test.ts`.

**M2. `src/components/workflow-list.tsx:237-245`, `:469-476`: focus is lost after a successful Delete or Restore.**
- What happens: the dialog's `onClose` focuses the row's menu button, then `router.refresh()` removes that row. Focus falls to `<body>`. The
  same happens to the Restore button.
- Why it matters: the live region announces the result, but keyboard and screen-reader users lose their place (WCAG 2.4.3).
- Fix: after a success, focus a stable target, e.g. the notice paragraph with `tabIndex={-1}`, or the list's heading or caption.

**M3. Carry 12's "focus stays on the row's menu button after a failed Delete, Restore or Move" has no test (report concern 3).**
- In `tests/e2e/workflows.spec.ts`, a `page.route` that aborts the server action's POST drives the "Could not reach the server" path. After
  that, `toBeFocused()` on the row's "Actions for …" button, or on Restore, takes a few lines.

**M4. `20261011175741_workflow_trash.sql:42`, `:94`: a row that disappears while the function waits for its lock reads as success.**
- What happens: if the nightly purge deletes the workflow while `workflow_restore` waits on `for update`, `v_w` is all nulls. The
  `deleted_at is null` branch returns and the page says "Restored X. It is off." for a workflow that is gone. `workflow_delete` would
  likewise write a `workflow.deleted` audit row for a missing workflow.
- How likely: very rare. It needs a restore at 03:27 UTC on day 90.
- Fix: `if not found then raise exception 'client not found' using errcode = '42501'; end if;` after each `select ... for update`.

**M5. Nit: `src/lib/actions/workflows.ts:526-528`: the ride-along 14 comment reflow left a broken short line.**
- The line "at once, or `batch.size` contacts every" is cut short. The content is right. Rejoin the lines.

### Notes (not findings against this task)
- **For Task 80:** the trash keeps a pack workflow's `key`, and `unique (client_id, key)` covers trashed rows.
  - What follows: for 90 days `apply_pack` skips that template (`where not exists ... w.key = t.key`), and an `addTemplate` insert would
    fail with 23505 ("That already exists.").
  - Fix there: say "It is in Deleted; restore it", or check `deleted_at` first.
- **For the controller:** delete requires Off, and switching off pauses every active run (`WORKFLOW_OFF`). So in practice the confirmation's
  N is the failed runs.
  - The waiting contacts stay paused through the trash, as EN78 rules, and resume when the restored workflow is switched on again. That is
    the same as any off→on, and the dialog does not mention them.
  - Leave it as ruled unless you want one more sentence in the dialog.
- **Known parked class (Task 76 M6):** a run its executor holds keeps its `started` step. If that executor then dies, the step stays
  `started` on an ended run forever. Nothing is re-sent. Same as `runs_exit`.

## 4. Answers to the dispatch's questions

### 1. Concern 4: a trashed workflow can still be changed through other definers
Yes, it is a real gap (I1).
- `workflow_restore_version`: any member, staff included, can call it, by direct RPC or through the app's own `restoreWorkflowVersion`
  action.
- `workflow_publish` and `workflow_move_runs`: owners and admins, by direct RPC only.
- Nothing sends, but it defeats carry 4's goal and the "comes back as it was" promise.
- Cheapest fix: one migration with a `deleted_at` guard in each function, re-created from its newest body, refusing with WF007. Details in I1.

### 2. Concern 3: the bulk-add audit codes
- Today they show the raw code (`workflow.bulk_started` / `workflow.bulk_cancelled`) as the label on Agency → Audit, with the code again
  beneath it (M1).
- They are the only two audit codes in the migrations without a label.

### 3. Concern 7: bulk adds of a deleted workflow
Acceptable.
- Delete requires Off, so EN75 has already stopped the bulk add. pgTAP shows its waiting contacts start nothing, before or after a restore
  and switch-on, and are counted as skipped.
- The Bulk adds list lives in the run log, which returns 404 while the workflow is in the trash, so nothing wrong can show there.
- After a restore, "Stopped: the workflow was turned off" is literally true. Carry 2 said EN75's words *may* name the deletion.

### 4. Concern 6: empty GET fields in the URL
Acceptable.
- They are only the four list keys with empty values, e.g. `?q=&status=off&folder=Sales&trigger=`. The run log's GET form does the same.
- Nothing puts contact data in the URL:
  - `href()` builds from the parsed filters only.
  - The contact page's link to a trashed workflow is `?status=deleted`, with no contact id.
  - Status and trigger are fixed values.
  - Folder must be a folder a live workflow has.
  - `q` is free text the person types into "Search by name", which matches workflow names only.
- The e2e checks the keys and that a crafted `contact=31` is dropped.

### 5. EN78 as built

**Do active and failed runs end through the newest `runs_exit` path, with exactly-once intact?** Yes.
- The loop is the same code as `engine_effect`'s `runs_exit` (`20261011154034_engine_other_workflows.sql:231`).
- On a run no executor holds, a `started` step becomes `unknown`/`INTERRUPTED`, with its message, and is never sent again.
- A run an executor still holds keeps its step. `engine_finish` records the outcome without the lease and returns false.
- The lease is cleared, so `engine_begin` cannot start a new send. An `exited` run is not retryable (`enrollments_act` takes only `failed`
  and `paused`).
- pgTAP covers both the idle and the held case.

**Do paused runs stay paused?** Yes.
- The selection is `active`/`failed` only. Tested with `WORKFLOW_OFF` and `SELF_TRIGGER` runs, before and after restore.

**Do Retry, Skip and resume refuse a run of a deleted workflow?** Yes.
- Retry and Skip are refused in SQL (the `not exists` added after the existing workflow key-share lock) and in words by the action
  ("This workflow was deleted. Restore it before you retry or skip its runs."). Remove still ends them, as before.
- Resume through switch-on is refused with WF007.
- Every other path that starts or moves a run checks `enabled` and/or `deleted_at`: the claim (`w.enabled or e.test`), the queued re-entry
  (`enabled and deleted_at is null`), the matcher and `enrollment_job_create`.
- The progress.md correction stands: `engine_claim` needed no change.

**Does the confirmation count match what ends?** Yes.
- `workflow_run_counts` gives `active + failed` (not test), which is exactly `workflow_delete`'s selection.
- `enrollments_one_live` allows one live run per subject, so runs equal contacts, or deals for a deal workflow, where "contacts" is the
  brief's wording.
- It is the count at page load. The e2e shows "2 contacts still in it will be removed." and then two "Ended: the workflow was deleted"
  runs in the run log.

### 6. The SQL

**Definers, guard order, grants and revokes.**
- `workflow_delete`, `workflow_restore` and the purge are `security definer` with `search_path=''`.
- Guard order: `require_client_admin` first, with aal2 inside it (`accessible_client_ids` requires `aal = aal2`), the same as
  `workflow_set_enabled`. An owner at aal1 gets 42501 (tested).
- Delete and restore: revoked from public and anon, granted to authenticated. Service_role is not granted (ACL checked).
- The purge: revoked from all four roles (ACL is postgres only).
- `enrollments_act` stays invoker, as it was, with its revoke restated.

**The `workflows_update` policy.**
- Its only body is in `20261010165720_engine_tables.sql:287`; no later migration touches it.
- Re-created with `deleted_at is null` in USING and WITH CHECK, `to authenticated` restated (checked in `pg_policy`).
- The column grant (`update (name, draft, folder)`) is unchanged.

**The purge: cascade, schedule and lock order.**
- Cascade, from the foreign keys in `pg_constraint`:
  - `workflow_versions`, `enrollments` and `enrollment_jobs` cascade from `workflows`; `step_runs` cascades from `enrollments`.
  - `enrollments → workflow_versions` is NO ACTION. It is checked at the end of the statement, when both are gone, and the test's purged run
    is on a version.
  - Nothing else references these tables. `messages.enrollment_id` and `enrollment_events` have no foreign key and stay.
- Schedule: `cron.schedule('workflow-purge', '27 3 * * *', …)`, the same idempotent form as `engine-maintenance`, ten minutes after it.
- Lock order: the workflow rows are locked first, `for update skip locked`, before the cascade. An executor always holds the workflow's key
  share before its run, so it can never hold a run the purge needs while the purge holds the workflow.

**Functions re-created from their NEWEST body.**
- Only `enrollments_act`. The previous newest body, `20261011002348_engine_cron_fixes.sql:16`, diffs to exactly the two added lines
  (comment and `not exists`).
- `engine_claim` is rightly not re-created.

**Lock order of delete and restore.** Workflow `for update` first, then the runs in id order: the same order as `engine_lease`,
`enrollments_act`, the matcher and `enrollment_job_create`. `runs_exit` takes no workflow lock, and both lock runs in id order, so no cycle.

### 7. Carries 1–15

| # | Verdict | Evidence |
|---|---|---|
| 1 WF009 | ✅ | SQL `errcode = 'WF009'`, `CODE_MESSAGES.WF009`, pgTAP, unit; WF006/WF008 untouched |
| 2 EN78 | ✅ | see section 5; the three named tests are in pgTAP; bulk-add events start nothing (tested) |
| 3 Lock order | ✅ | delete and restore lock the workflow first; the purge uses SKIP LOCKED |
| 4 `workflows_update` | ✅ policy, ⚠️ intent | policy and pgTAP correct; I1 leaves three definers open |
| 5 `saveWorkflowDraft` | ✅ | `.is("deleted_at", null)` + unit; delete does not move `updated_at` (trigger scope), so a stale tab gets WF001 |
| 6 Duplicate's folder | ✅ | `insertDraft` takes `folder`; the member insert grant includes `folder`; unit checks it |
| 7 Folder names | ✅ | zod trim, 1–60 code points (matches `char_length`), backed by the column check; writes `{ folder }` only; RLS decides who; pgTAP shows staff move it with no version and no stamp change |
| 8 URL keys | ✅ | only the four keys; unknown values dropped; no contact data (section 4.4) |
| 9 Needs attention | ✅ | the exact words on the page; the count is `filterWorkflows(all, {...filters, status: "attention"})`, the same list the link opens; the trash is excluded |
| 10 Purge | ✅ | definer, `search_path=''`, four revokes, cascade (FKs checked), events stay, idempotent schedule |
| 11 HQ problems | ✅ | every source of `workflow_problems`, `hq_engine_problems` and `agency_hq_summary` joins `deleted_at is null` (read); pgTAP shows the workflow drops out; `needsAttention` excludes the trash |
| 12 Accessibility | ✅ with M2, M3 | Base UI menus (keyboard e2e), focus back on the menu button after a failure or a dismissed dialog, one confirmation dialog, one live region, `rowgroup` headings, `nav` with `aria-current`, `role="search"` form, axe with a menu open |
| 13 Rules | ✅ | `migration new` stamp; newest bodies; definers `search_path=''`; back-dated client; EN13 noted; `demo:reset` per report |
| 14 Ride-along | ✅ (M5 nit) | the comment now names `private.local_instant` / EN80 |
| 15 Ride-along | ✅ | `load.test.ts`: a cancelled job with `pending: 1` → `canCancel: true` |

Report deviations 1–8: all accepted.
- 1: `engine_claim` is not re-created; it already checks `enabled`.
- 2: failed runs end too.
- 3: the GET form sends its four fields even when empty.
- 4: "Off" includes never-published drafts.
- 5: the bulk-add status words are unchanged.
- 6: delete and restore are no-ops when there is nothing to do.
- 7: extra files, each justified.
- 8: `data: null` from the actions; the audit carries the run count.

## 5. Assessment

**Task quality:** Needs fixes

**Reasoning:** The list, filters, trash and EN78 run handling are correct, tested and built on the newest bodies, with exactly-once intact.
One gap remains: a trashed workflow can still be changed through three definers, one of them open to staff (I1). It goes against carry 4's
stated goal and costs one small migration, so it is the single required fix. M1–M5 can ride along.

---

# Re-review: fix round 1 (`8a1c371..a26b905`, commit a26b905)

Read: `review-8a1c371..a26b905.diff` and the report's "Fix round 1" section.

Ran:
- `npx vitest run` on actions/workflows, audit/labels, list-filter and load: 4 files, 52/52 passed.
- Read-only local selects: all five functions are applied as security definers with `search_path=""`, and their ACLs are
  `{postgres, authenticated}`.
- `git diff 8a1c371 a26b905 -- supabase/migrations/`: only the new `20261011185029_workflow_trash_guards.sql`. No committed migration was
  edited.

Not re-run: pgTAP and e2e (both write).

## Verdict: Approved

## 1. Each finding fixed, with tests that would fail without the fix

**I1: fixed.**
- `workflow_publish` and `workflow_move_runs` refuse with WF007 after their row lock.
- `workflow_restore_version` adds `and w.deleted_at is null` to its update, which is re-checked under the row lock, and says WF007 when the
  trash is the reason nothing changed.
- pgTAP (on the trashed `woff`) would fail without the fix:
  - staff `restore_version` → WF007;
  - admin `publish` → WF007. It passes the current stamp, so WF001 cannot mask the guard;
  - admin `move_runs(…, true)` → WF007;
  - draft, versions and stamp are unchanged `(t,2,t)`.
- The report's red run matches: tests 12–15 and 18 failed, and publish had made version 3.
- Unit: `restoreWorkflowVersion` maps WF007 to its words.

**M1: fixed.**
- Two labels were added, and both codes are in the test's `CODES`.
- The test fails without them, because the fallback returns the raw code, which breaks the label pattern.

**M2: fixed.**
- After a successful Delete, Restore or Move, focus goes to the notice paragraph (`tabIndex={-1}`, focused by an effect on a counter).
- The `settled` ref stops a dialog that closed after success from sending focus back to a menu button that is about to disappear.
- Cancel, Escape and a refusal still return focus to the menu button.
- e2e `toBeFocused()` on both success sentences was red before the change, per the report.

**M3: fixed.**
- `page.route` aborts server-action POSTs. A failed Delete then leaves "Actions for Old promo" focused, with the dialog closed and the
  words shown. A failed Restore keeps focus on Restore.
- These assertions would fail if the focus code were removed.

**M4: fixed in code; covered by a manual probe, not by pgTAP (N1).**
- `if not found then raise … 42501` comes after each `for update`.
- The report's two-session probe shows the old restore body returning success for a purged workflow, and the new bodies raising.

**M5: fixed.** The comment is rejoined.

## 2. Re-created functions against their newest bodies

Each function diffed against its previous definition:

| Function | Previous newest body | Diff |
|---|---|---|
| `workflow_publish` | `20261010173449` (its only body) | `create or replace` + the 3-line guard |
| `workflow_restore_version` | `20261010173449` (its only body) | the `deleted_at` condition + the 4-line WF007 branch |
| `workflow_move_runs` | `20261010175504` (newest; the node-id array and `locked_until = null` are kept) | `v_deleted` declared, read in the same `for update` select, plus the guard |
| `workflow_delete` | `20261011175741` | only the `if not found` block |
| `workflow_restore` | `20261011175741` | only the `if not found` block |

For all five:
- Grants restated as before (revoke public and anon, grant authenticated).
- `search_path=''` kept.
- Guard order kept: `require_client_admin` / `require_client_access` first (aal2 inside), then the lock, then the new check.
- Signatures unchanged, so `gen:types` has no change.

## 3. WF007's words, "This workflow is in Deleted. Restore it first."

The words are right for every caller.
- **Switch-on, publish, move runs:** the app first reads with `deleted_at is null`, so it normally says "Workflow not found." WF007 shows only
  when a delete commits between that read and the call, and then it is the true reason.
- **Restore version:** the one path staff can reach. "Restore it first" names an owner or admin action. It is still accurate, and the
  builder of a trashed workflow is a 404 anyway.
- **Leftovers:** no test or UI still uses the old wording (grep).

## 4. M4's 42501: nothing leaks

- `dbFailure` never passes on the raw text ("workflow not found").
- 42501 is the same answer as a client out of reach, so it reveals nothing about whether the workflow ever existed.
- On that race the page would read "<name> was not restored: You do not have access to this client. Sign in again with MFA and retry."
  That is misleading guidance, but not a leak (N2).

## 5. Regressions: none found

- `apply_pack` publishes only new, untrashed workflows.
- `workflow_move_runs` keeps its Task 4 lock-fix body.
- The run log's and the builder's `ConfirmDialog` are unchanged.
- The Turn-on dialog does not use `onClose`.
- A Move from the menu (no dialog) is unaffected by `closeSettled`, which does nothing on a closed dialog, so `settled` is never left set.
- `say("")` does not move focus.
- No e2e or unit test asserted the old WF007 words.

## Findings (nits; no change required)

**N1. The two new M4 pgTAP assertions would also pass without the fix.**
- `wold` is already purged, so `require_client_admin(null)` raises 42501 before the new `if not found` branch. The branch is proved only by
  the two-session probe, because one pgTAP session cannot reach it.
- Optional: say so in the test's comment.

**N2. The words on M4's race are misleading.**
- The 42501 → "Sign in again with MFA" message is the wrong advice for a workflow the purge just took.
- A code the actions map to "Workflow not found." would read better. It only happens at 03:27 UTC on day 90.

**Task quality:** Approved
**Reasoning:** I1 and M1–M5 are fixed with minimal diffs from the newest bodies, and grants, `search_path` and guard order are intact. The
tests discriminate, except M4's branch, which pgTAP cannot reach and a manual probe covered. No regression found.
