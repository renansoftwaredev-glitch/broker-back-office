# Task 78 carries (binding, on top of task-78-brief.md)

Read `task-3-report.md`, `task-4-report.md`, `task-13-report.md`, `task-14-report.md`, `task-76-report.md` and `task-77-report.md` (with fix rounds) for the exact names that shipped.

1. **Code clash (EN77):** WF006 is already taken by Task 77 (EN76, last batch more than a year away), and WF008 too. "Turn the workflow off before deleting it." uses **WF009**, everywhere the brief says WF006 for delete: SQL, `CODE_MESSAGES` and the pgTAP test.
2. **Live runs on delete (EN78):** today an off workflow's runs keep going, because `engine_claim` does not check `enabled`. A deleted workflow must never send.
   - `workflow_delete` ends its live, not-paused runs through the newest `runs_exit` path, keeping the exactly-once rules (EN45b/EN46: a step mid-send settles as unknown and is never re-sent). Each gets the history line "Ended: the workflow was deleted".
   - Paused runs stay paused, as the brief says.
   - Claim, Retry, Skip and resume never move a run of a deleted workflow. Refuse with plain words.
   - Pending bulk-add events (Task 77) for a deleted workflow start nothing. The Bulk adds status shows "Stopped" (EN75's words may say "the workflow was deleted").
   - The confirmation adds "N contacts still in it will be removed." when N > 0.
   - Restore brings the workflow back Off with its versions, folder and history. Ended runs stay ended.
   - Tests: a waiting run ends on delete; a mid-send step is never re-sent; a paused run stays paused and cannot be retried while the workflow is deleted.
3. **Lock order:** lock the workflow before its runs, or use SKIP LOCKED, in delete, restore and the purge.
4. **workflows_update policy (Task 3 m3):** re-create it from its newest body with `and deleted_at is null`, so members cannot edit a deleted workflow through the API. Restate everything else. pgTAP test.
5. **saveWorkflowDraft (Task 14 carry):** its update adds `.is("deleted_at", null)`, so trashing a workflow does not move `updated_at` and a stale tab cannot save into the trash. Test it.
6. **Duplicate copies the folder (EN79):** a duplicate lands in the same folder as the original, like GoHighLevel. Test it.
7. **Folder names:** 1–60 characters, trimmed. They live only in `workflows.folder`, with one level. Check the column's existing constraint, and if there is none, validate with zod only. Moving a workflow writes `folder` and nothing else: no new version, and it does not change the draft.
   - Who may move: whoever may edit the workflow today, through the existing policy.
8. **Filters in the URL:** use only `parseListParams` keys (q 1–80, status, folder, trigger). Never put contact data in the URL. Unknown values are dropped, not echoed.
9. **Needs attention:** the rule appears in words on the page: "failed runs, or something it needs while on". The count in the link matches the filtered list.
10. **Purge:**
    - `private.purge_deleted_workflows()` is definer with `search_path=''`. Revoke it from public, anon, authenticated and service_role.
    - It cascades versions, runs, step runs and `enrollment_jobs`. `enrollment_events` stay.
    - Run history older than its own 13-month window is not touched here.
    - The schedule `workflow-purge` at `'27 3 * * *'` uses the same `cron.schedule` idempotent form as `engine-maintenance`.
11. **HQ problems:** `hq_engine_problems` already joins `deleted_at is null` (Task 17 M2). Check that a deleted workflow drops out of every problem source and of Needs attention.
12. **Accessibility:**
    - Menus are keyboard-operable.
    - After a failed Delete, Restore or Move, focus stays on the row's menu button (accessibility carry).
    - The delete confirmation is one dialog.
13. **Rules:** follow dispatch-common.md.
    - Create a new migration with `npx supabase migration new` in the worktree.
    - Re-create functions and policies from their NEWEST bodies, and restate their grants.
    - Definers use `search_path=''`.
    - Use back-dated fixture clients.
    - EN13.
    - Run `npm run demo:reset` after tests that run the matcher.

## Rides along (Task 77 re-review minors)
14. `src/lib/actions/workflows.ts` ~:465: the comment still says a time in the spring-forward gap "moves on by the gap, as Task 74's waits do". Since EN80 it becomes the moment the clocks change (`private.local_instant`). Fix the comment.
15. `load.test.ts`: add a case with a cancelled bulk-add job and `pending > 0` that expects `canCancel: true` (this pins Task 77 M4).
