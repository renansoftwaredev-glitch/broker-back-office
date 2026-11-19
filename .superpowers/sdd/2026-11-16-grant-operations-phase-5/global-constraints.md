# Phase 5 global constraints (from the plan; binds every task)

## Global Constraints

Every task's requirements include this section. An implementer sees only this section and their own task.

**House rules (Phases 1–2 and 3, still binding)**
- Read `AGENTS.md`, then the guide for what you touch in `node_modules/next/dist/docs/`, before writing Next.js code.
- No new npm dependency. No model call anywhere in Phase 5.
- Words promise no result, give no odds or chance, and name no AI tool or vendor. An award count is never called a rate or a chance.
- Logs hold codes and ids only. Never read `.env.local`, `.demo/login.md` or anything in `client-audits/`.
- Git: stage files by name, never `git add -A`, never `git stash`, no push, no force-push, never `supabase db push`, `--linked`, `--db-url` or `config push`. Nothing is merged or deployed. Commit only in this worktree.
- **Ports for this worktree only:** Supabase API 60321, DB 60322, shadow 60320, Studio 60323, Inbucket 60324, analytics 60327, pooler 60329; app 3600 (`APP_URL=http://localhost:3600`); Docker project id `AI_CRM_Platform_GrantOps`. `supabase/config.toml` changes are local (`git update-index --skip-worktree supabase/config.toml`) and never committed.
- **The e2e lock** (ruling P5-8, the task's own rule). A full `test:e2e` run waits while `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` names another holder. `npm ci`, `supabase start` and `test:db` on this worktree's own stack need no lock. `test:int` never runs while another worktree's e2e is running (check the process list). Take it with `(set -o noclobber; echo "grant-ops <task> <UTC>" > "<lock>")`, remove it when the run ends. A targeted e2e file runs without the lock with `--workers=1`. Never run integration beside e2e. Never kill a process you did not start.
- **Machine load.** Never wait for a quiet machine. A failing file is rerun alone: passes alone = load flake (ledger note, move on); fails alone = real.
- **Functions.** Member writers are `public`, `security definer`, `set search_path = ''`, check reach (`private.grant_workspace_ids()`) and role inside, write `private.audit(agency, client, action, object_type, object_id, before, after, auth.uid())`, `revoke execute … from public, anon`, `grant execute … to authenticated`. Service-role functions are `public`, granted to `service_role` only. Helpers called from SQL only live in `private` with every execute revoked. Notices are sent only inside SQL writers with `private.grant_notify(client_id, user_ids, text, link, key)`.
- **Tables.** ids `bigint generated always as identity`; `created_at`, `updated_at` with `private.set_updated_at`; `client_id`, `workspace_id` and composite foreign keys; RLS on; `revoke all … from public, anon, authenticated, service_role`, then `grant select … to authenticated` (and `service_role` where a service function reads it); select policy `workspace_id = any (array(select private.grant_workspace_ids()))`; no member write policy. Every person-written text column gets the `private.grant_reject_sensitive` trigger. Every document reference is `foreign key (workspace_id, <col>) references public.grant_documents (workspace_id, vault_document_id)`. Every task that adds a table runs the **five-role read test**: unassigned staff of the agency, staff of another workspace in the same client account, a member of another agency, a partner, anonymous: 0 rows each.
- **Test data (C-8).** Every Phase 5 table has `test_data boolean not null`, set by the writer as `o.data_origin <> 'live'` from the application's grant. No function takes it as input. Fixture-only inserts need `app.grants_seed = 'on'` (GR008).
- **Additive only (C-6).** No Phases 1–2 function body changes. No value is added to `grant_jobs.kind`, `grant_documents.kind`, `vault_access_log.reason`, the vault classes, `grant_sources.coverage` or any other closed list. No column, trigger or value is added to `tasks`, `notifications`, `document_links`, `signing_*`, `audit_log` or `vault_documents`. Shared list files get a `-- Phase 5` / `// Phase 5` block.
- **Migrations** are `supabase/migrations/20261125NNNN00_grants_ops_<topic>.sql`, NNNN = task number zero-padded to 4 digits (Task 1 = `20261125000100`), a fix round adds 10. Letters and underscores only after `_grants_`. pgTAP files `supabase/tests/grants_p5_<topic>.test.sql`. After a migration run `npm run gen:types` and stage `src/lib/database.types.ts`. A re-created Phase 5 function carries its full body and grants.
- **Screens.** House components only (`PageHeader`, `Section`, `Collapsible`, `EmptyState`, `StatusBadge`, `TestDataNote`, `WorkspaceTabs`). Each page says in one sentence what it is for, has one primary action, gives every term a tooltip, gets an `impeccable` pass (Operate mode), passes axe in its e2e spec, refuses a non-funding client with `notFound()` and gates on module `grant_desk`. Actions use the `attempt` / `begin` / `requireModule` shape of `src/lib/actions/grant-applications.ts`. Times show with their zone (F2).
- **Flow.** Each task's reviewer checks its Flow (spec §9): where the result lands, who is told, the next step.

**Error codes (spec §5.10)**, added to `CODE_MESSAGES` in `src/lib/actions/common.ts` in a `// Phase 5` block, words exactly as in the spec: GR501 to GR518. Reused: GR004, GR005, GR006, GR008, GR014, 42501.

**Values, used exactly**

| Name | Value |
|---|---|
| `MILESTONE_PLAN` | client_documents 14, internal 7, client_approval 4, submit_by 2 (days before the deadline) |
| `UNKNOWN_TIME_PLAN_HOUR` | 09:00 in the grant's `close_tz` |
| `DEADLINE_NOTICE_DAYS` | 14, 7, 3, 1, 0 |
| `MILESTONE_NOTICE_DAYS` | 2, 0; overdue on day 1, then every 7 days; lead added after 3 days overdue |
| `CHECKLIST_WARN_DAYS` | 14 (weekly notice) |
| `INTERNAL_APPROVAL_WAIT_DAYS`; `CLIENT_APPROVAL_WAIT_DAYS` | 2; 3 |
| `APPROVAL_STATEMENT_VERSION` | `p5-approval-1` |
| `MEDIAN_MIN_N` | 3 |
| `DEADLINES_WINDOW_DAYS` | 60 |
| Cron | `grants-ops-daily` at `0 12 * * *` |
| Text limits | title 200, summary 1,000, feedback 4,000, score text 100, confirmation number 100, notes 10 to 1,000 |

**Step conventions**
- Unit `npx vitest run <file>`; database `npm run test:db -- <file>` then the full `npm run test:db`; integration `npm run test:int -- <file> --maxWorkers=2`; e2e `npx playwright test <file> --workers=1`. Only the full e2e run takes the lock; integration waits while another e2e runs.
- **Gate commands:** `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:int -- --maxWorkers=2`, `npm run test:db`, `npm run test:e2e -- --workers=2` (lock held). Known baselines that may fail: 2 unit demo-safety tests (P5) and pgTAP `funding_f1_hq` #47 (P6).
- "FAIL" means the new assertions fail for the stated reason. "PASS" means the file passes and `typecheck` and `lint` are clean.
- "Commit" means: `git add` each path in the task's Files by name (plus `src/lib/database.types.ts` after a migration), then `git commit -m "<message given>"`.
- **CODE CHECK steps.** Read the named code before writing what depends on it, and write the result to the ledger as `CODE CHECK <task>: <what was seen>`. If it differs from what the task assumes, stop the task with status BLOCKED. Never change shared code to make the assumption true.
- pgTAP setup follows `supabase/tests/grants_applications.test.sql` (agency, client, users, workspaces, a live and a fixture grant).

## Review Focus

The five inputs most likely to bite a person using this, each with its test in the owning task.

1. **A deadline that is not a plain date.** 5:00 PM Eastern on the day clocks change; a deadline with no stated time; a rolling grant; a deadline moved after dates were planned. The plan keeps the zone, uses 09:00 for an unknown time and says so, plans nothing for rolling (GR502), and a moved deadline sends one "check your dates" notice. Tests in Task 2 (`milestonePlan`) and Task 5.
2. **An approval that no longer matches the file.** A new version after approval; an approval revoked after `ready_to_submit`; the same file uploaded again. A new version voids the approval and moves the stage back; a revoked approval moves it back; a re-upload is a new version that needs its own approval. Tests in Tasks 4, 7 and 9.
3. **Evidence from the wrong place.** An approver contact at another company in the same client account; an evidence document of another workspace; a signing request sent to another contact or not yet signed. Each is refused (GR507, 23503, GR506). Tests in Tasks 7 and 8.
4. **Numbers counted twice.** A corrected resubmission, an outcome correction, a test-data award, a withdrawn application. Each submission and outcome counts once (the newest not superseded), test data never counts and the page says how many were left out. Tests in Task 13.
5. **A person who lost access.** A lead removed from the workspace; a task assignee who still reaches the client account but no longer works on this customer. The lead is cleared and admins are told; reminders naming the customer go only to the current workspace audience. Tests in Tasks 1 and 5.


## Controller rulings that bind tasks
- PF-1: `grant_milestones.label` (optional, <= 200 chars, sensitive guard) shown only on Phase 5 pages; the CRM task title stays "Grant milestone: <kind words>".
- PF-2: internal approval of a version on an outside-track application at `drafting` moves it to `client_review` (event). `grant_application_outside_move` only starts the track (-> drafting).
- PF-3: client approval of a version not `internal_approved` raises GR518 ("Approve this version inside the agency first.").
- PF-4: the "client approval waiting" reminder belongs to Task 7 (it re-creates `grant_ops_daily` with full body).
- P5-8: only a full e2e run takes the machine lock; integration never runs beside another worktree's e2e run.
- T1-a: readers (reminders, snapshot, board) treat a lead who is not in `private.grant_ops_reachable_users(workspace)` as no lead; an assignee must be in it (GR501).
- T2-b: `private.grant_ops_deadline(p_application_id)` (migration 20261125000210) is the only source of "the funder's deadline" for every Phase 5 function: approved current-version review first, then `close_at`, then the close date.
- T3-a: client document requests go through `public.grant_package_request(p_application_id, p_item_ids bigint[], p_expires_at, p_due_at) returns bigint` (creates the document link in SQL); the action issues the token with `issueDocumentLink`.
- T3-b: checklist status takes dates: SQL `private.grant_package_item_status(i, p_deadline date, p_today date)`, TS `checklistStatus(item, deadline: string | null, today: string)`, `checklistCounts(items, deadline, today)`; callers pass `deadline_date` from `private.grant_ops_deadline` and today in the deadline's zone (America/New_York when none).
- Every task runs the full unit suite (`npm test`) once before committing; known baselines may fail (demo-safety 2, sam-listings load timeout).
- T5-a: deadline days are calendar days in the deadline's zone (America/New_York when none); `deadlineThreshold(closeAt, tz, now)`.
- T5-b: pgTAP fixtures compute dates from `now()` and pass `p_now` relative to them; no file depends on a fixed calendar date.
- P5-11: pgTAP runs need a stack without the e2e seed rows (the demo agency's protected grant documents abort the guard deletes). Order: `npx supabase db reset` → `npm run test:db` → `npm run demo:seed`, `npm run seed:grants`, `npm run seed:grants-ops` → e2e.
