# Grant platform Phase 5 (agency operations, stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Working application management for many grant customers: leads, dated milestones with reminders, document checklists, numbered versions with internal and written client approval, recorded submissions and funder updates, outcomes and closeout, an agency board and analytics of recorded numbers only.

**Architecture:** Additive Postgres tables and security-definer writers on top of the Phases 1–2 grant schema, one stage-guard trigger, a daily pg_cron reminder function, pure TypeScript modules under `src/lib/grants/ops/`, server actions in `src/lib/actions/grant-*.ts`, and pages under `/clients/[clientId]/grants/`. Milestones are CRM tasks; client requests are existing document links; e-signature is the CRM's own signing system.

**Tech Stack:** Next.js 16 (breaking changes: read `node_modules/next/dist/docs/` first), Supabase Postgres with RLS and pgTAP, pg_cron, Vitest, Playwright with axe.

**Spec:** `docs/superpowers/specs/2026-11-16-grant-operations-phase-5-design.md`. Also read `docs/superpowers/specs/2026-11-16-grant-platform-contracts-v1.md` (C-1 to C-9) and the Phases 1–2 spec `docs/superpowers/specs/2026-11-13-grant-intelligence-design.md`.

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

---

### Task 0: Worktree environment (no commit)

- [ ] **Step 1:** In `supabase/config.toml`, set `project_id = "AI_CRM_Platform_GrantOps"` and the ports of the Global Constraints; run `git update-index --skip-worktree supabase/config.toml`. Write `.env.local` for this worktree only from `.env.example` with the local keys `supabase status` prints and `APP_URL=http://localhost:3600` (never copy another worktree's `.env.local`, never read the main one).
- [ ] **Step 2:** Take the lock, `npx supabase start`, `npx supabase db reset`, `npm run demo:seed`, `npm run seed:grants`, release the lock.
- [ ] **Step 3:** Baseline: `npm run typecheck`, `npm run lint`, `npm test`, then with the lock `npm run test:db`. Record counts in the ledger. Expected: only the known baselines fail.

### Task 1: Foundation: lead, prep track, stage guard, codes and labels

**Files:**
- Create: `supabase/migrations/20261125000100_grants_ops_foundation.sql`, `supabase/tests/grants_p5_foundation.test.sql`, `src/lib/grants/ops/contract.ts`, `src/lib/grants/ops/words.ts`, `src/lib/actions/grant-ops.ts`, `tests/unit/actions/grant-ops.test.ts`
- Modify: `src/lib/actions/common.ts` (GR501 to GR518), `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`, `tests/unit/grants/error-codes.test.ts` (if it lists codes), `supabase/tests/schema.test.sql` (new columns)

**Interfaces:**
- Produces (SQL): columns `grant_applications.lead_user_id uuid`, `grant_applications.prep_track text check (prep_track in ('platform','outside'))`; trigger `grant_ops_prep_track_once` (refuses changing a non-null `prep_track`, 22023); `public.grant_application_lead_set(p_application_id bigint, p_user_id uuid) returns void`; `private.grant_ops_reachable_users(p_workspace_id bigint) returns uuid[]` (owners and admins of the agency plus `grant_workspace_staff` of the workspace); trigger `grant_ops_lead_cleanup` after delete on `grant_workspace_staff` (clears matching leads, notifies `private.grant_admins`); trigger function `private.grant_ops_stage_guard()` before update of `stage` on `grant_applications` with only the `prep_track = 'outside'` strategy refusal (GR512) in this task (Tasks 7, 9, 10 re-create it with their rules).
- Produces (TS): `contract.ts` exports `OPS_CONTRACT_VERSION = "1.0"`, `MilestoneKind`, `PackageKind`, `VersionStatus`, `ApprovalDecision`, `ApprovalMethod`, `SubmissionChannel`, `FunderEventKind`, `OutcomeDecision`, `OpsSnapshot`, `OpsStep`, `OpsStepKey` exactly as contract C-3; `words.ts` exports `SUBMISSION_LINE` = "The client reviews, signs and submits. We never submit or certify for them." and `AWARDS_LINE` = "These are the amounts recorded from funder notices. They do not predict future awards."; action `setApplicationLead(input: { applicationId: number; userId: string }): Promise<ActionResult<{ application_id: number }>>`.

- [ ] **Step 1: Write the failing pgTAP test** `grants_p5_foundation.test.sql` with these assertions:
  - owner sets a lead who is assigned staff: `lead_user_id` equals the user, one `audit_log` row `grant_application.lead_set`, one notification for the lead;
  - lead not on the workspace and not owner or admin: `throws_ok(…, 'GR501')`;
  - staff of the workspace takes an application with no lead: lives; the same staff replacing an existing lead: `throws_ok(…, 'GR004')`;
  - unassigned staff: `throws_ok(…, '42501')`;
  - deleting the lead's `grant_workspace_staff` row clears `lead_user_id` and notifies owners and admins;
  - `update grant_applications set prep_track = 'outside'` then `= 'platform'` as the database owner: `throws_ok(…, '22023')`;
  - with `prep_track = 'outside'`, `update … set stage = 'strategy_in_progress'` as the database owner: `throws_ok(…, 'GR512')`;
  - with `prep_track` null, `update … set stage = 'drafting'` from `strategy_approval` as the database owner: `lives_ok` (other phases' moves pass, C-1).
- [ ] **Step 2:** `npm run test:db -- supabase/tests/grants_p5_foundation.test.sql`. Expected: FAIL (column `lead_user_id` does not exist).
- [ ] **Step 3:** Write the migration with the Interfaces above. Notification text: "You lead the {company} application for {grant title}." link `/clients/{client}/grants/applications/{id}`, key `gops:lead:{application}`.
- [ ] **Step 4:** Add the codes, labels (`grant_application.lead_set`, `grant_application.outside_move`, and every Phase 5 label of spec §8 now, so later tasks only use them), the TS modules and the action. Write `tests/unit/actions/grant-ops.test.ts`: `setApplicationLead` rejects a non-numeric id with the house invalid result and passes the database code through `CODE_MESSAGES` (GR501 shows its words).
- [ ] **Step 5:** Run the pgTAP file, `npx vitest run tests/unit/actions/grant-ops.test.ts tests/unit/audit/labels.test.ts tests/unit/grants/error-codes.test.ts`, `npm run gen:types`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(grants): Phase 5 foundation (lead, prep track, stage guard, codes, labels)`

### Task 2: Milestones as CRM tasks, and the date plan

**Files:**
- Create: `supabase/migrations/20261125000200_grants_ops_milestones.sql`, `supabase/tests/grants_p5_milestones.test.sql`, `src/lib/grants/ops/milestones.ts`, `tests/unit/grants/ops/milestones.test.ts`
- Modify: `src/lib/actions/grant-ops.ts`, `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`

**Interfaces:**
- Consumes: Task 1 (`private.grant_ops_reachable_users`).
- Produces (SQL): table `grant_milestones` (spec §5.2) with `unique (workspace_id, id)`; `public.grant_milestone_add(p_application_id bigint, p_kind text, p_due_at timestamptz, p_due_tz text, p_assignee uuid) returns bigint` (creates the task on the workspace's primary contact, title `'Grant milestone: ' || <kind words>`, description = the application link only); `public.grant_milestone_plan(p_application_id bigint) returns jsonb` (`{ "made": [ids], "too_late": [kinds] }`).
- Produces (TS): `milestonePlan(input: { closeAt: string | null; closeDate: string | null; closeTz: string; basis: "stated" | "source_default" | "unknown"; rolling: boolean; now: Date }): { kind: MilestoneKind; dueAt: string; offsetDays: number }[] | { error: "GR502" }` and `MILESTONE_WORDS: Record<MilestoneKind, string>`; actions `addMilestone`, `planMilestones`.

- [ ] **Step 1: Write the failing unit test** `milestones.test.ts`:
  - `closeAt = "2027-03-15T21:00:00Z"`, tz `America/New_York`, basis `stated`, now 2027-02-01: four items with offsets 14, 7, 4, 2, each `dueAt` at 17:00 New York wall time on its day;
  - a deadline 2027-03-23 17:00 New York (after the 2027-03-14 clock change) with the 14-day milestone before the change: the wall time stays 17:00 and the UTC instant differs by one hour from a naive subtraction;
  - basis `unknown` with `closeDate = "2027-03-15"`: every `dueAt` is 09:00 New York;
  - `rolling: true` or no date: `{ error: "GR502" }`;
  - now 2027-03-10: only `submit_by` remains; the others are absent from the result.
- [ ] **Step 2:** `npx vitest run tests/unit/grants/ops/milestones.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement with `Intl.DateTimeFormat` wall-time arithmetic (the helpers in `src/lib/grants/time.ts` first, if they fit).
- [ ] **Step 4: Write the failing pgTAP test** `grants_p5_milestones.test.sql`: add creates one task with `due_at`, `assignee_user_id`, contact = primary contact, title starting "Grant milestone:" and containing neither the grant title nor the company name; plan on a live grant makes 4 rows and returns too-late kinds; plan on a rolling grant `throws_ok(…, 'GR502')`; assignee not reachable: GR501; five-role read test; deleting the task deletes the milestone; `test_data` true for a fixture grant's application.
- [ ] **Step 5:** Write the migration (the SQL plan mirrors `milestonePlan`; the unit test and a pgTAP case use the same three dates so the two agree). Run both tests and `gen:types`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(grants): milestones as CRM tasks and the date plan`

### Task 3: Document checklist and client requests

**Files:**
- Create: `supabase/migrations/20261125000300_grants_ops_checklist.sql`, `supabase/tests/grants_p5_checklist.test.sql`, `src/lib/grants/ops/checklist.ts`, `tests/unit/grants/ops/checklist.test.ts`, `src/lib/grants/ops/sources/checklist-source.ts`, `src/lib/actions/grant-checklist.ts`
- Modify: `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`

**Interfaces:**
- Consumes: Task 1.
- Produces (SQL): table `grant_package_items` (spec §5.3) with `check (source <> 'funder_research' or (citation_url is not null and citation_quote is not null))` and the seed-flag guard on `source = 'fixture'`; `private.grant_package_item_status(i public.grant_package_items, p_deadline timestamptz, p_now timestamptz) returns text`; writers `grant_package_item_add(p_application_id, p_title, p_kind, p_required, p_citation_url, p_citation_quote) returns bigint`, `grant_package_item_set(p_item_id, p_grant_document_id)`, `grant_package_item_accept(p_item_id)`, `grant_package_item_waive(p_item_id, p_note)`, `grant_package_request_link(p_application_id, p_item_ids bigint[], p_link_id bigint)`.
- Produces (TS): `checklistStatus(item: PackageItemRow, deadline: string | null, now: Date): PackageStatus` and `checklistCounts(items, deadline, now): { required; ready; missing; expiring }`; `interface ChecklistSource` (contract C-4) with `StaffChecklistSource`; actions `addChecklistItem`, `attachChecklistDocument`, `acceptChecklistItem`, `waiveChecklistItem`, `askClientForItems`.

- [ ] **Step 1: CODE CHECK** `src/lib/actions` `createDocumentLink` and `document_link_create`: the request item shape for a `document` request and what it returns. `askClientForItems` calls the existing action and then `grant_package_request_link` with its link id. Record the shape in the ledger.
- [ ] **Step 2: Write the failing unit test** `checklist.test.ts`: one case per status of spec §5.3; `valid_until` exactly equal to the deadline date counts as `accepted` [A: valid through that day]; `valid_until` one day before is `expires_before_deadline`; a past `valid_until` is `expired` even with no deadline; `waived` counts as ready; counts over a mixed list.
- [ ] **Step 3:** Implement `checklist.ts`. Run. Expected: PASS.
- [ ] **Step 4: Write the failing pgTAP test**: add, set, accept by assigned staff; waive by staff `throws_ok(…, 'GR004')`, by an admin lives and needs a 10 to 1,000-character note; set with another workspace's document: `throws_ok(…, '23503')`; the SQL status equals the TS status for the same seven cases; a `fixture` item without the seed flag: GR008; a `funder_research` item without a quote fails its check; five-role read test.
- [ ] **Step 5:** Migration, actions, `gen:types`. Run. Expected: PASS.
- [ ] **Step 6: Commit** `feat(grants): application document checklist and client requests`

### Task 4: Versions, fingerprints and internal approval

**Files:**
- Create: `supabase/migrations/20261125000400_grants_ops_versions.sql`, `supabase/tests/grants_p5_versions.test.sql`, `src/lib/grants/ops/fingerprint.ts`, `src/lib/actions/grant-versions.ts`, `tests/integration/grants/versions.test.ts`
- Modify: `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`

**Interfaces:**
- Consumes: Task 3 (`checklistCounts` SQL twin for GR516).
- Produces (SQL): table `grant_application_versions` (spec §5.4); `public.grant_version_begin(p_application_id bigint, p_grant_document_id bigint, p_source text, p_export_ref text) returns bigint` (supersedes older versions; moves `ready_to_submit` back to `client_review` with an event); `public.grant_version_fingerprint_set(p_version_id bigint, p_fingerprint text, p_byte_size int)` (service role; `fingerprinting → registered`; tells owners and admins); `public.grant_version_internal_approve(p_version_id bigint, p_note text)`; `public.grant_version_withdraw(p_version_id bigint, p_note text)`; `private.grant_version_current(p_application_id bigint) returns bigint`.
- Produces (TS): `fingerprintStoredObject(admin: Supabase, storagePath: string): Promise<{ sha256: string; bytes: number }>` (downloads the stored object, hashes with `crypto.subtle` or `node:crypto`, discards); `registerVersion(input)` exactly as contract C-2; `approveVersionInside(input: { versionId: number; note?: string })`; `withdrawVersion(input: { versionId: number; note: string })`.

- [ ] **Step 1: CODE CHECK** the vault storage bucket's policies and upload code (`src/lib/vault/`): stored objects are never overwritten (no update policy, unique `storage_path`). If an object can be overwritten, stop BLOCKED (spec D5-6 rests on it).
- [ ] **Step 2: Write the failing pgTAP test**: begin gives `fingerprinting`, `version_no` 1, then 2 supersedes 1; begin with `platform_export` and no `export_ref` fails; begin with another workspace's document: 23503; fingerprint set by `authenticated`: permission denied; set by service role gives `registered`; internal approve by staff: GR004; on `fingerprinting`: GR503; on a superseded version: GR504; with an incomplete checklist and no note: GR516, with a note: lives; with the latest decision `ineligible`: GR513; a new version on a `ready_to_submit` application moves it to `client_review` with an event row; five-role read test.
- [ ] **Step 3:** Migration and `gen:types`. Run pgTAP. Expected: PASS.
- [ ] **Step 4: Write the failing integration test** `versions.test.ts`: upload a small PDF through the existing vault upload helper of the grants integration tests, `registerVersion`, then the stored row's `fingerprint` equals `sha256` of the bytes the test downloads from storage itself; a version whose object is missing stays `fingerprinting` and the action returns the GR503 words.
- [ ] **Step 5:** Implement `fingerprint.ts` and the actions (member session first, then `createAdminSupabase` through `scopedDb` for the download and `grant_version_fingerprint_set`). Run with the lock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(grants): application versions with stored-file fingerprints and internal approval`

### Task 5: Daily reminders

**Files:**
- Create: `supabase/migrations/20261125000500_grants_ops_reminders.sql`, `supabase/tests/grants_p5_reminders.test.sql`, `src/lib/grants/ops/deadlines.ts`, `tests/unit/grants/ops/deadlines.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 3, 4.
- Produces (SQL): `public.grant_ops_daily(p_now timestamptz) returns jsonb` (service role; returns counts per notice kind); `cron.schedule('grants-ops-daily', '0 12 * * *', $$select public.grant_ops_daily(now())$$)` through the house cron call pattern of `20261114001800_grants_sync_cron.sql`.
- Produces (TS): `deadlineThreshold(closeAt: string, now: Date): 14 | 7 | 3 | 1 | 0 | null` (the largest threshold reached today in UTC days, for display and the unit twin).

- [ ] **Step 1: Write the failing unit test** for `deadlineThreshold`: 15 days out null; 14 days out 14; 2 days out 3; same day 0; past null.
- [ ] **Step 2: Write the failing pgTAP test**, every case calling `grant_ops_daily` with a fixed `p_now`:
  - a live application 14 days from its deadline: one notice each to the lead and the assigned staff; a second call the same day adds none (`repeats` unchanged, no new row);
  - the grant's `close_at` moved a week later after dates were planned: one "check your dates" notice to the lead, key on the new deadline;
  - a submitted application gets no deadline notices;
  - a milestone task due in 2 days notifies its assignee; a task overdue by 4 days notifies the assignee and the lead; the next day adds nothing; 7 days later adds one;
  - an assignee removed from the workspace who still reaches the client account gets no notice naming the customer (Review Focus 5);
  - a required item missing 10 days before the deadline: one weekly notice to the lead;
  - a version `registered` for 3 days: one notice to owners and admins;
  - an accepted document whose `valid_until` falls before the deadline: one notice to the lead, never repeated;
  - a version `internal_approved` 4 days ago with no client decision: one notice to the lead, one more 7 days later;
  - test-data applications get notices too (staff test the flow), and every text starts with "Test data:";
  - a Deleted client gets nothing.
- [ ] **Step 3:** Migration (each rule one `insert` through `private.grant_notify` with the keys of spec §6), `gen:types`. Run both tests. Expected: PASS.
- [ ] **Step 4: Commit** `feat(grants): daily grant deadline and milestone reminders`

### Task 6: Outside-track moves

**Files:**
- Create: `supabase/migrations/20261125000600_grants_ops_outside.sql`, `supabase/tests/grants_p5_outside.test.sql`
- Modify: `src/lib/actions/grant-ops.ts`

**Interfaces:**
- Consumes: Tasks 1, 4.
- Produces (SQL): `public.grant_application_outside_move(p_application_id bigint, p_to_stage text, p_note text) returns void`: `eligibility_review` or `client_information_needed` → `drafting` (owner or admin; sets `prep_track = 'outside'`; needs the latest check `eligible` for a live grant, or any decision but `ineligible` for a test-data grant; grant not Closed; workspace active), `drafting → client_review` (assigned staff; needs a current version `internal_approved`). Writes `grant_application_events` and audit `grant_application.outside_move`; tells the lead.
- Produces (TS): `moveOutsideTrack(input: { applicationId: number; toStage: "drafting" | "client_review"; note: string })`.

- [ ] **Step 1: Write the failing pgTAP test**: live NEEDS VERIFICATION start: GR513; live ELIGIBLE start by an admin: stage `drafting`, `prep_track = 'outside'`, one event; by staff: GR004; Closed grant: GR006; archived workspace: GR014; fixture NEEDS VERIFICATION start: lives and the application's next Phase 5 rows get `test_data = true`; `drafting → client_review` with no internally approved version: GR518; with one: lives; a `platform` application cannot use this function (22023).
- [ ] **Step 2:** Migration, action, `gen:types`. Run. Expected: PASS.
- [ ] **Step 3: Commit** `feat(grants): outside-track preparation moves`

### Task 7: Client approval with written evidence

**Files:**
- Create: `supabase/migrations/20261125000700_grants_ops_approvals.sql`, `supabase/tests/grants_p5_approvals.test.sql`, `src/lib/grants/ops/approval.ts`, `tests/unit/grants/ops/approval.test.ts`
- Modify: `src/lib/actions/grant-versions.ts`, `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`

**Interfaces:**
- Consumes: Task 4 (`private.grant_version_current`).
- Produces (SQL): table `grant_client_approvals` (spec §5.5), append-only (a `before update or delete` trigger raising 42501 for every role, the service role included); `private.grant_version_approved(p_version_id bigint) returns bigint` (the approval id in force, or null); `public.grant_client_approval_record(p jsonb) returns bigint` (keys: `version_id`, `decision`, `approver_contact_id`, `approver_name`, `approver_title`, `authority_confirmed`, `method`, `evidence_document_id`, `signing_request_id`, `client_decided_at`, `note`); `public.grant_client_approval_revoke(p_approval_id bigint, p_note text) returns bigint`. `private.grant_ops_stage_guard` re-created with the `ready_to_submit` rule (GR505).
- Produces (TS): `approvalStatement(v: { versionNo: number; funder: string; grantTitle: string; fileName: string; pages: number; fingerprint: string; company: string; agencyName: string }): string` (the spec §5.5 words exactly, `fingerprint.slice(0, 12)`); `APPROVAL_STATEMENT_VERSION = "p5-approval-1"`; actions `recordClientApproval`, `revokeClientApproval`.

- [ ] **Step 1: Write the failing unit test** `approval.test.ts`: every placeholder filled; the output contains "does not submit or certify it for us" and "does not promise any result"; it contains none of the words in the house banned-words list used by `tests/unit/grants` word scans (promise words, odds words, vendor names); a fingerprint shorter than 64 hex characters throws.
- [ ] **Step 2: Write the failing pgTAP test**:
  - approved, `signed_document`, evidence in the workspace, approver contact at the company, authority true: stage `client_review → ready_to_submit`, event row, lead told;
  - approver contact of another company in the same client account: GR507;
  - `phone` or `in_person` with `approved`: GR515; with `changes_requested`: lives, stage stays, a task for the lead;
  - `signed_document` without evidence: GR506; evidence of another workspace: 23503;
  - authority false: GR514;
  - version not current: GR504; version not `internal_approved`: GR505;
  - latest decision `ineligible`: GR513;
  - revoke: a `revoked` row, stage back to `client_review`, `grant_version_approved` null;
  - `update` or `delete` of an approval row as `authenticated`, `service_role` and the owner role used by the API: refused;
  - the stage guard: `update grant_applications set stage = 'ready_to_submit'` as the database owner with no approval: GR505;
  - five-role read test.
- [ ] **Step 3:** Migration, `approval.ts`, actions, `gen:types`. Run both. Expected: PASS.
- [ ] **Step 4: Commit** `feat(grants): written client approval of an exact application version`

### Task 8: Client approval by CRM e-signature

**Files:**
- Create: `supabase/migrations/20261125000800_grants_ops_esign.sql` (only if a database helper is needed), `tests/integration/grants/esign-approval.test.ts`
- Modify: `src/lib/actions/grant-versions.ts`

**Interfaces:**
- Consumes: Task 7; the existing signing functions.
- Produces (TS): `sendApprovalForSignature(input: { versionId: number; approverContactId: number; expiresDays: number }): Promise<ActionResult<{ signingRequestId: number }>>` (a written signing document whose text is `approvalStatement(...)`, title "Grant application approval"); `recordSignedApproval(input: { versionId: number; signingRequestId: number })` (calls `grant_client_approval_record` with `method = 'e_signature'`).

- [ ] **Step 1: CODE CHECK** `src/lib/actions/signing.ts`, `src/lib/signing/document.ts` and `supabase/migrations/20261015034558_signing_written.sql`: a written (`source = 'text'`) document can be created and sent to one contact by a server action without changing any signing file, and its emails pass `private.send_gate`. If any change to shared signing code would be needed, stop BLOCKED and ask Renan (spec §5.5).
- [ ] **Step 2: Write the failing integration test**: send creates a signing request for the approver contact whose stored text contains the version's 12-character fingerprint; recording before it is signed returns GR506's words; after the local test helper completes the signature, recording gives an approval with `method = 'e_signature'` and the request id; a request addressed to another contact is refused (GR507); a request of another client account: 23503.
- [ ] **Step 3:** Implement; add the database check that `signing_request_id`'s request is `signed`, addressed to `approver_contact_id`, if Task 7's function does not already check it (re-create with full body). Run with the lock. Expected: PASS.
- [ ] **Step 4: Commit** `feat(grants): client approval by the CRM's e-signature`

### Task 9: Submissions and funder updates

**Files:**
- Create: `supabase/migrations/20261125000900_grants_ops_submissions.sql`, `supabase/tests/grants_p5_submissions.test.sql`, `src/lib/actions/grant-submissions.ts`
- Modify: `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`

**Interfaces:**
- Consumes: Task 7 (`private.grant_version_approved`), Task 2 (`grant_milestone_add`).
- Produces (SQL): tables `grant_submissions` (with generated `on_time`) and `grant_funder_events` (spec §5.6); `public.grant_submission_record(p jsonb) returns bigint` (keys: `version_id`, `submitted_at`, `submitted_tz`, `submitted_by_name`, `channel`, `confirmation_number`, `confirmation_document_id`, `requested_cents`, `supersedes_id`, `note`; sets `deadline_at` from the grant, `submitted_by_party = 'client'`; stage → `submitted`; completes the open `submit_by` milestone task; tells owners and admins); `public.grant_funder_event_record(p jsonb) returns bigint` (a `follow_up_due_at` makes a `follow_up` milestone; `rejected_technical` moves `submitted → ready_to_submit`). `private.grant_ops_stage_guard` re-created with the `submitted` rules (GR509).
- Produces (TS): `recordSubmission`, `recordFunderEvent`.

- [ ] **Step 1: Write the failing pgTAP test**: no approval in force: GR505; neither confirmation number nor receipt: GR508; recorded: stage `submitted`, event, `submit_by` task done, `on_time` true one minute before `close_at`, false one minute after, null with unknown `close_at`; a resubmission with `supersedes_id` before the deadline lives; `rejected_technical` moves back to `ready_to_submit` and the approval stays in force; a plain owner `update` from `submitted` to `ready_to_submit`: GR509; `follow_up_due_at` creates a milestone task for the lead; confirmation number with an SSN shape is refused by the sensitive guard; five-role read test.
- [ ] **Step 2:** Migration, actions, `gen:types`. Run. Expected: PASS.
- [ ] **Step 3: Commit** `feat(grants): recorded submissions and funder updates`

### Task 10: Outcomes, closeout and retention dates

**Files:**
- Create: `supabase/migrations/20261125001000_grants_ops_outcomes.sql`, `supabase/tests/grants_p5_outcomes.test.sql`
- Modify: `src/lib/actions/grant-submissions.ts`, `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`

**Interfaces:**
- Consumes: Task 9; `public.grant_retention_assign` (Phase 1, owner or admin).
- Produces (SQL): tables `grant_outcomes` (append-only) and `grant_closeouts` (`unique (application_id)`) (spec §5.7); `public.grant_outcome_record(p jsonb) returns bigint` (keys: `submission_id`, `decision`, `decided_on`, `notice_document_id`, `amount_awarded_cents`, `award_number`, `period_start`, `period_end`, `match_required_cents`, `feedback_summary`, `feedback_score_text`, `feedback_document_id`, `supersedes_id`, `correction_note`); `public.grant_closeout_record(p jsonb) returns bigint` (keys: `application_id`, `final_report_on`, `closed_out_on`, `closeout_document_id`, `note`). `private.grant_ops_stage_guard` re-created with the outcome rule (GR510).
- Produces (TS): `recordOutcome`, `recordCloseout`.

- [ ] **Step 1: CODE CHECK** `grant_retention_assign` and `grant_retention_assignments`: how an assignment's event date for `final_financial_report` and `award_closeout` is set, and whether calling the function from another definer keeps the caller's role check. Record it.
- [ ] **Step 2: Write the failing pgTAP test**: award without notice: GR510; award without amount or with 0: GR511; award recorded: stage `awarded`, event, owners, admins and lead told; decline with notice: `declined`; `withdrawn` needs no notice; a second outcome without `supersedes_id`: 22023; a correction by staff: GR004, by an admin: lives and the newest row is the outcome; update or delete of an outcome row refused for every role; closeout before an award: GR517; closeout by an admin sets `event_date` on the application's matching retention assignments and `vault_documents.retain_until` is recomputed; a legal hold still blocks `grant_dispose_confirm`; `feedback_score_text` is stored as written; five-role read test.
- [ ] **Step 3:** Migration, actions, `gen:types`. Run. Expected: PASS.
- [ ] **Step 4: Commit** `feat(grants): outcomes, closeout and retention event dates`

### Task 11: Application page sections and the next step

**Files:**
- Create: `src/lib/grants/ops/next-step.ts`, `tests/unit/grants/ops/next-step.test.ts`, `src/lib/grants/ops/snapshot.ts`, `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/ops-sections.tsx` and one component file per section beside it (`team-dates.tsx`, `checklist-section.tsx`, `versions-section.tsx`, `submission-section.tsx`, `funder-updates.tsx`, `outcome-section.tsx`), `tests/e2e/grants-ops-journey.spec.ts`, `scripts/seed-grants-ops.ts`
- Modify: `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/page.tsx` (one line: render `<OpsSections … />`), `package.json` (script `seed:grants-ops`)

**Interfaces:**
- Consumes: every earlier task's actions.
- Produces (TS): `getOpsSnapshot(db: Supabase, applicationId: number): Promise<OpsSnapshot | null>` and `opsNextStep(snapshot: OpsSnapshot, stage: Stage, role: "owner" | "admin" | "staff"): OpsStep | null` exactly as contract C-3.

- [ ] **Step 1: Write the failing unit test** `next-step.test.ts`, one case per `OpsStepKey` in order: no lead → `choose_lead`; no milestones and a deadline → `plan_dates`; no checklist → `build_checklist`; outside `drafting` with no version → `register_version`; registered version and staff role → `approve_inside` with `who = 'owner_or_admin'`; `client_review` → `get_client_approval` with `who = 'ask_client'`; `ready_to_submit` → `record_submission` whose `why` is `SUBMISSION_LINE`; `submitted` → `record_decision`; awarded with no `report_due` → `add_reporting_dates`; awarded with final report → `record_closeout`; closed out → null; a test-data snapshot keeps the same steps.
- [ ] **Step 2:** Implement `next-step.ts` and `snapshot.ts`. Run. Expected: PASS.
- [ ] **Step 3:** Build the sections. Each section shows one primary action from `opsNextStep`, its empty state (spec §10), `TestDataNote` on test rows, times with zones, fingerprints as the first 12 characters with a tooltip "A fingerprint identifies this exact stored file. Any change to the file gives a different fingerprint." Run the `impeccable` skill in Operate mode on the page.
- [ ] **Step 4:** Write `scripts/seed-grants-ops.ts` (sets `app.grants_seed = 'on'`; on a fixture grant from `seed:grants`, one workspace and one NEEDS VERIFICATION application; also the C-2 `platform_export` fixture version from `tests/fixtures/grants/phase4/export.json`, marked test data).
- [ ] **Step 5: Write the e2e journey** `grants-ops-journey.spec.ts` (spec §12): admin chooses a lead, plans dates, adds two checklist items, asks the client (link created), starts the outside track, uploads the final file, approves inside with a note, records a written approval with an evidence PDF, records the submission with a confirmation number, a funder update with a follow-up, an award with a notice and amount, reporting dates and closeout; every row shows "Test data"; axe passes on the page after each section changes; a staff user of another workspace opening the application URL gets not-found.
- [ ] **Step 6:** `npm run seed:grants-ops`, then `npx playwright test tests/e2e/grants-ops-journey.spec.ts --workers=1`. Expected: PASS.
- [ ] **Step 7: Commit** `feat(grants): application page operations sections and next step`

### Task 12: Board, Deadlines and My grant work

**Files:**
- Create: `supabase/migrations/20261125001200_grants_ops_views.sql`, `supabase/tests/grants_p5_views.test.sql`, `src/app/(app)/clients/[clientId]/grants/board/page.tsx`, `src/app/(app)/clients/[clientId]/grants/board/deadlines/page.tsx`, `src/app/(app)/clients/[clientId]/grants/my-work/page.tsx`, `tests/e2e/grants-ops-board.spec.ts`
- Modify: `src/lib/nav.ts` (three items in a `// Phase 5` block), `tests/unit/nav.test.ts` (if it lists items)

**Interfaces:**
- Produces (SQL, security invoker): `public.grant_ops_board(p_client_id bigint) returns table (...)` (one row per application the caller reaches: ids, customer, grant, stage, column key, lead, `close_at`, `close_tz`, next milestone, checklist counts, `test_data`); `public.grant_ops_deadlines(p_client_id bigint, p_from timestamptz, p_to timestamptz)`; `public.grant_ops_my_work(p_client_id bigint)`.

- [ ] **Step 1: Write the failing pgTAP test**: staff assigned to workspace A see only A's rows in all three; admin sees all; another agency's member sees none; column keys map the 13 stages to the 7 columns of spec §10 with `withdrawn` flagged; deadlines between `p_from` and `p_to` only; my-work lists the caller's open milestone tasks, overdue first.
- [ ] **Step 2:** Migration, `gen:types`, pages, nav. Run pgTAP. Expected: PASS.
- [ ] **Step 3: Write the e2e spec**: the board shows the journey application in its column with "Test data"; the lead filter narrows it; the deadline filter 7 days hides an application 20 days out; Deadlines lists the planned milestones by week; My grant work shows the admin's tasks; a second staff member sees an empty board ("No applications yet. Start one from the Grant Finder."); axe passes on all three pages; the menu shows the three items for an admin and two for staff.
- [ ] **Step 4:** Run it with `--workers=1`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(grants): agency board, deadlines and my grant work`

### Task 13: Analytics of recorded numbers

**Files:**
- Create: `supabase/migrations/20261125001300_grants_ops_analytics.sql`, `supabase/tests/grants_p5_analytics.test.sql`, `src/lib/grants/ops/analytics.ts`, `tests/unit/grants/ops/analytics.test.ts`, `src/app/(app)/clients/[clientId]/grants/analytics/page.tsx`, `tests/e2e/grants-ops-analytics.spec.ts`

**Interfaces:**
- Produces (SQL): `public.grant_ops_analytics(p_client_id bigint, p_from date, p_to date, p_lead uuid default null) returns jsonb` (owner or admin, else GR004; keys `workload`, `throughput`, `compliance`, `submitted`, `awards`, `excluded_test_rows`).
- Produces (TS): `shapeAnalytics(raw: unknown): AnalyticsView` (zod-parsed) and `medianLine(values: number[]): string` ("median 12 days, 7 applications", or the values when fewer than `MEDIAN_MIN_N`).

- [ ] **Step 1: Write the failing pgTAP test** on a fixed data set of 6 live applications written in the test (2 awarded with 150,000.00 and 40,000.00, 1 declined, 1 withdrawn after submission, 1 submitted and waiting, 1 in drafting) plus 2 test-data applications: workload counts per lead equal hand counts; `submitted` sums `requested_cents` of the newest submission per application only (a superseded resubmission counts once); `awards` sum = 19,000,000 cents, counts awarded 2, declined 1, withdrawn 1; a corrected outcome counts once at its corrected value; `excluded_test_rows` = the test rows; on-time counts equal `on_time` values; throughput counts stage entries per month from `grant_application_events` and the median days `submitted → awarded` over the 2 awards equals the hand value; staff caller: GR004.
- [ ] **Step 2: Write the failing unit test**: `medianLine([12])` lists "12 days (1 application)"; `medianLine([3, 12, 20])` is "median 12 days, 3 applications"; even counts take the mean of the two middle values, rounded to whole days; `shapeAnalytics` rejects a negative sum.
- [ ] **Step 3:** Migration, module, page (each figure says what it counts, with `AWARDS_LINE` under awards and "N test-data records not counted"). `gen:types`. Run both. Expected: PASS.
- [ ] **Step 4: Write the e2e spec**: an admin sees the panels and the test-data line; the page contains no `%` sign next to awards and none of the words "rate", "chance", "likely", "predict" except inside `AWARDS_LINE`; staff opening the URL get not-found; axe passes.
- [ ] **Step 5:** Run with `--workers=1`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(grants): agency analytics from recorded rows only`

### Task 14: Fixtures for the Phase 3 and 4 interfaces, and contract tests

**Files:**
- Create: `tests/fixtures/grants/phase3/submission-rules.json`, `tests/fixtures/grants/phase4/export.json` (if Task 11 did not), `tests/unit/grants/ops/contract.test.ts`, `tests/integration/grants/ops-contract.test.ts`
- Modify: `src/lib/grants/ops/sources/checklist-source.ts` (add `FixtureChecklistSource`)

**Interfaces:**
- Produces: `FixtureChecklistSource implements ChecklistSource` (reads the JSON; every item `source = 'fixture'`, needs the seed flag).

- [ ] **Step 1:** Both JSON files start with `"_note": "TEST DATA: stands in for the unfinished Phase 3 (or 4) interface. Never shown as live."`.
- [ ] **Step 2: Write the failing tests**: `contract.test.ts` pins `OPS_CONTRACT_VERSION = "1.0"` and the exact key sets of `OpsSnapshot` and `OpsStep` (a removed key fails); `ops-contract.test.ts` registers the C-2 fixture version through `registerVersion` with `source = 'platform_export'` and runs approval, submission and outcome on it, then shows analytics leave it out; `FixtureChecklistSource` items without the seed flag are refused (GR008).
- [ ] **Step 3:** Implement the fixture source. Run with the lock. Expected: PASS.
- [ ] **Step 4: Commit** `test(grants): fixtures and contract tests for the Phase 3 and 4 interfaces`

### Task 15: Stage 1 gate and report

**Files:**
- Create: `.superpowers/sdd/2026-11-16-grant-operations-phase-5/stage-1-report.md`
- Modify: `.superpowers/sdd/2026-11-16-grant-operations-phase-5/progress.md`

- [ ] **Step 1:** With the lock, run every gate command. Rerun any failure alone and label it (load flake or real).
- [ ] **Step 2:** A fresh reviewer (not an implementer) checks the branch against the spec, the contracts, the Review Focus and the five-role read tests, and lists findings by severity.
- [ ] **Step 3:** The report lists what was run with counts, what is not built (the bridge tasks B1 to B5 of the dependency map), open questions Q1 to Q6 with the defaults used, and every CODE CHECK result.
- [ ] **Step 4: Commit** `docs(grants): Phase 5 stage 1 gate report`

## Bridge tasks (after Phases 3 and 4 merge; not part of stage 1)

Each gets its own brief when its phase merges. They add to stage 1 and change nothing built.
- **B1** `FunderResearchChecklistSource` from approved `submission_rule` profile items (C-4), with citations required.
- **B2** Phase 5 steps appended to Phase 3's `guideFor()` (C-3); remove the standalone next-step line where the guide shows.
- **B3** Proposal to Phase 3: Application Readiness counts the Phase 5 checklist (Phase 3 owns the change).
- **B4** Phase 4 exports call `registerVersion`; `export_ref` becomes a foreign key; the C-2 fixture stays for tests. Before the key is added, the bridge first finds every live `platform_export` version row (today any member can register one by RPC) and refuses or converts each, so the foreign key migration cannot fail on them.
- **B5** Analytics add strategy and writing durations from Phase 3 and 4 rows.
