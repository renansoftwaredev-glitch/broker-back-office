### Task 78: The Workflows list: folders, search and filters, Needs attention, delete and restore

Runs after Task 77 (Amendments B9). GHL: nested folders with "Move to folder" (https://help.gohighlevel.com/support/solutions/articles/155000001684-workflows-nested-folders); search and filters by trigger, action, tag, status, last-updated date and editor, with smart lists saved above the list (https://help.gohighlevel.com/support/solutions/articles/155000003974-workflows-advanced-filters-smart-list); tabs All, Needs review with a count, Deleted with restore, and Active (seen live 2026-10-10, `docs/research/ghl/builder-observed.md`, "Workflows list page"; the rule behind "Needs review" was not documented in the research); deleted workflows restorable by admins for 90 days, returning as Draft without their folder permissions (https://ideas.gohighlevel.com/changelog/restore-deleted-workflows). Trifecta: one level of folders; filters in the URL, which holds no contact data, so a bookmark is a saved view (smart lists are not built); "Needs attention" with its rule in words; restore brings the workflow back Off with its versions, folder and history.

**Used by:** clients with many workflows (packs, the gallery in Task 80, bulk-built flows).

**Files:**
- Create: `src/lib/automation/list-filter.ts`, `supabase/migrations/<stamp>_workflow_trash.sql`, `supabase/tests/workflow_trash.test.sql`, `tests/unit/automation/list-filter.test.ts`
- Modify: `src/lib/actions/workflows.ts` (`deleteWorkflow`, `restoreWorkflow`, `moveToFolder`), `src/lib/actions/common.ts` (`CODE_MESSAGES` `WF006` "Turn the workflow off before deleting it."), `src/lib/automation/load.ts` (`loadWorkflows` returns deleted rows only for the Deleted view), `src/components/workflow-list.tsx`, `"src/app/(app)/clients/[clientId]/workflows/page.tsx"`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 3 (`workflows.folder`, `deleted_at`, no delete grant), Task 4 (`WF007`), Task 13 (`WorkflowRow`, Needs, `workflow_run_counts`).
- Produces (SQL):
  - `public.workflow_delete(p_workflow_id bigint) returns void` (definer; `require_client_admin`, then aal2): the workflow must be off (`WF006`); sets `deleted_at = now()`; audit `workflow.deleted`. Its paused runs stay paused.
  - `public.workflow_restore(p_workflow_id bigint) returns void` (same checks): clears `deleted_at`; it stays off; audit `workflow.restored`.
  - `private.purge_deleted_workflows() returns int`, scheduled `workflow-purge` at `'27 3 * * *'`: deletes workflows whose `deleted_at` is more than 90 days old (GHL's restore window); versions, runs and step runs cascade; `enrollment_events` stay (no FK, Task 3) until their partition is dropped.
- Produces (TS, `list-filter.ts`): `type ListParams = { q?: string /* 1–80 */; status?: "on" | "off" | "draft" | "attention" | "deleted"; folder?: string; trigger?: string }`; `parseListParams(searchParams: Record<string, string | string[] | undefined>): ListParams` (unknown keys and values are dropped); `needsAttention(row: WorkflowRow): boolean` (failed runs > 0, or Needs not empty while on); `filterWorkflows(rows: WorkflowRow[], p: ListParams): WorkflowRow[]`.
- List screen: a search box and selects for Status, Folder and Trigger, sent as `searchParams` (workflow names, statuses, folder names and trigger kinds only); links "All · On · Off · Needs attention (N) · Deleted"; rows grouped under folder headings ("No folder" first); each row's menu has "Move to folder" (existing names, or "New folder" with a name field) and, for owners and admins on an Off workflow, "Delete" with one confirmation ("Delete <name>? You can restore it for 90 days."); the Deleted view shows "Deleted Oct 9 · removed for good Jan 7" and "Restore".
- **Usability acceptance:** an owner finds a workflow by typing part of its name; moving it to a folder takes two clicks; a deleted workflow comes back from Deleted with one click, Off, with its versions and history.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/workflow_trash.test.sql (guard block; client A; workflows woff (off, 2 versions) and won (on); D admin, S staff assigned to A;
-- superuser fixtures: wold deleted 91 days ago with a run and its events, wnew deleted 89 days ago)
select throws_ok($$select workflow_delete((select woff from fx))$$, 'CR007', null, 'staff cannot delete a workflow');   -- S
select throws_ok($$select workflow_delete((select won from fx))$$, 'WF006', null, 'a workflow that is on cannot be deleted');   -- D
select lives_ok($$select workflow_delete((select woff from fx))$$, 'an admin deletes a workflow that is off');
select throws_ok($$select workflow_set_enabled((select woff from fx), true)$$, 'WF007', null, 'a deleted workflow cannot be turned on');
select lives_ok($$select workflow_restore((select woff from fx))$$, 'and restores it');
select is((select action from audit_log order by id desc limit 1), 'workflow.restored', 'restoring is audited');   -- superuser read
select is((select row(deleted_at is null, enabled, (select count(*) from workflow_versions v where v.workflow_id = w.id))::text from workflows w where id = (select woff from fx)), '(t,f,2)', 'a restored workflow is off with its versions');
select is(private.purge_deleted_workflows(), 1, 'the purge removes a workflow deleted 91 days ago and keeps one deleted 89 days ago');
select isnt_empty($$select 1 from enrollment_events where workflow_id = (select wold from fx)$$, 'its run history stays');
select is((select count(*) from cron.job where jobname = 'workflow-purge'), 1::bigint, 'the purge is scheduled');
```

```ts
// tests/unit/automation/list-filter.test.ts
test("parseListParams keeps q, status, folder and trigger and drops anything else", ...)
test("Needs attention holds workflows with failed runs, or with needs while on", ...)
test("filters combine: folder Sales and status off", ...)
// tests/e2e/workflows.spec.ts
test("an owner moves a workflow into a folder and filters by it; the URL holds filters only", ...)
test("an owner deletes an off workflow and restores it from Deleted", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/automation/list-filter.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/list-filter.ts supabase/migrations/*_workflow_trash.sql supabase/tests/workflow_trash.test.sql src/lib/actions/workflows.ts src/lib/actions/common.ts src/lib/automation/load.ts src/components/workflow-list.tsx "src/app/(app)/clients/[clientId]/workflows/page.tsx" tests/unit/automation/list-filter.test.ts tests/e2e/workflows.spec.ts src/lib/database.types.ts`, then `git commit -m "feat(workflows): folders, search and status filters, Needs attention, delete with 90-day restore"`.

---

