# GHL Parity Pack Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add GHL-PARITY gaps 1–11 to the core CRM: smart lists with a usable contact list, deal filters with totals and paging, bulk contact and deal actions, CSV export, Ctrl K search, required lost reasons, cross-pipeline moves, duplicate merge with undo, team roles with per-client assignment and an audit log, a 30-day trash, and deal CSV import.

**Architecture:** Staff access narrows in one helper, `private.accessible_client_ids()`, so every existing RLS policy follows. Writes users cannot make directly (trash, merge, bulk runs, team, export logging) are `security definer` RPCs that check access, role and aal2 first and write their `audit_log` row in the same transaction; filter readers stay `security invoker`. Bulk runs are stepped 500 items at a time from the browser with the user's JWT; CSV export streams from one POST route handler and is never stored.

**Tech Stack:** As the core plan: Next.js 16 App Router, TypeScript strict, Supabase (Postgres, Auth TOTP, pg_cron), zod 4, libphonenumber-js, papaparse, Vitest (unit + `test:int` integration), Playwright, pgTAP. Only possible new dependency: shadcn `Command` (cmdk) for Ctrl K, if the design pass has not added it.

**Spec:** `docs/superpowers/specs/2026-10-08-ghl-parity-pack-design.md` (authority, including §12 owner decisions), on top of `docs/superpowers/specs/2026-10-07-core-crm-design.md`. Controller rulings 1–41 in `.superpowers/sdd/2026-10-07-core-crm/progress.md` are binding conventions. Executors read the spec section named in each task.

## Before Task 19

- Core Tasks 16–18 must be complete. This plan changes their outputs: `src/lib/sync/import.ts` (16), the worker and `pg_cron` (17), `tests/e2e/mock-ghl.ts` (18), and it uses `npm run test:int` with `tests/integration/*.test.ts` (ruling 3).
- **Design pass dependency (spec §5.7, §11 step 0).** The design pass (DESIGN-DIRECTION §9 steps 1–3: tokens, Petrona, restyled Button/Badge/Tabs/Table/Card/Input/Sidebar, client-switcher `DropdownMenu`, `Command`) is a separate piece of work, not in this plan. Run it before or alongside Tasks 19–22 (database work), so UI Tasks 23, 24, 26, 27, 29, 31, 33, 34, 36, 38 and 39 are built in the final style. The ledger requires telling Renan when design work starts. If it has not landed when a UI task starts, that task adds only the unstyled shadcn component it needs (`npx shadcn@latest add command|checkbox|popover|table`), restyles nothing, and uses native `<dialog>` as `src/components/delete-contact-button.tsx` does. Pieces the spec names as design-pass-dependent (sticky header with `aria-sort`, 52 px rows, "Showing 1–25 of 1,284", stage column count and total, Lost badge with reason, destructive button, full-strength focus rings) are built here with whatever components exist and restyled later.
- **Optional spec items are dropped** (spec §4 allows it): plain-English filter sentence, sort by custom field, "Not duplicates", Merge in the bulk bar, "Two-factor set up" column, deal-import closed-date column, native GHL lost-reason mapping.
- **Team & roles runs first (ledger ruling, Renan 2026-10-09).** Tasks 19, 20 and 24 run in that order as one branch from `main` after the Proposal Generator merges, before the funding pack; the other parity tasks run later. Their text below already carries the Team & roles pre-flight (`.superpowers/sdd/2026-10-08-ghl-parity-pack/team-roles-preflight.md`, amendments A1–A27) and rulings TR1–TR5 (`progress.md`); each amendment is cited where it applies.

## Global Constraints

From the parity spec (verbatim):
- "Every rule of the core CRM still holds: server actions validate input with zod, every query filters by `client_id`, row-level security (RLS) does the access checks, no contact data goes in URLs or logs (ruling 30), and every migration grants table and function access explicitly (rulings 6, 7, 11, 12)."
- "Same conventions as core spec §5: `bigint generated always as identity` keys, `created_at` and `updated_at` with the trigger, every foreign key column indexed, an index starting with `client_id` on every client table, composite foreign keys on `(client_id, id)`, RLS on, and no grants until the migration gives them (ruling 7)."
- "All functions use `set search_path = ''` and schema-qualified names, and revoke execute from `public` and `anon` (ruling 12)."
- Definer RPCs: "`security definer`, in `public` (so PostgREST exposes them), with `set search_path = ''`. Their first statement checks the caller through the `private` helpers: client access, role and aal2. They revoke execute from `public` and `anon` (ruling 12) and grant it to `authenticated`."
- Readers "stay `security invoker`, so RLS applies as the caller. They also filter `deleted_at is null` and `client_id` themselves, because a definer function or the service role may call them".
- "Errors are told apart by SQLSTATE, never by message text (Task 7 pattern). New codes start at `CR004` (§9)." Messages are exactly the §9 table.
  - **Numbering (rulings PF1, TR1):** `CR004` already ships as the GHL "sync job queued or running" code, so every §9 code shifts up by one: parity uses `CR005`–`CR015` (owner/admin-only is `CR007`, last owner `CR011`, owner role `CR012`; Task 20 holds the full list in `CODE_MESSAGES`). Tasks 19, 20 and 24 are written with the shifted codes; text after Task 24 still uses §9's numbers, and its dispatch applies the same shift.
- "**Rows about contacts hold ids and counts, never contact field values.**"
- "Service-role code bypasses RLS: the worker, the purge, the team invite and the export's owner-email lookup. Each filters `client_id` (`scopedDb`) and `deleted_at` itself (§5.6) and runs only after an access check made with the user's JWT."
- "No contact data in URLs or logs. Search and unsaved contact filters travel in POST bodies (ruling 30). Deal filter parameters are ids and enums. Export file names hold ids. Database errors are logged by code only (existing `dbFailure`)."
- "MFA stays mandatory: every helper checks `aal2`." Role matrix §8.1 is "enforced in the database; the UI only hides what the database refuses".
- Definer functions: "Each one starts with its access check and filters every statement by the client id it checked. pgTAP calls each one as an outsider, as staff without an assignment, as staff with one, and as an admin." (Fixture names used below: outsider O, unassigned staff S0, staff SA assigned to client A, admin D, owner M; clients A and B in agency 1, C in agency 2.)
- "Bulk runs never stop on one bad record." "Every merge, unmerge, trash, restore, permanent delete and import chunk is one transaction".
- Tests: "one Playwright spec per UI feature, each with its own member and TOTP factor (rulings 29 and 32). Fixtures use phone numbers that pass `isValid()` (ruling 21). Where a test needs a fictional 555-01xx number that `isValid()` rejects, it is inserted with SQL."

From the core spec and plan (verbatim):
- "Server-side code (server actions and route handlers) does all writes. The browser never receives the Supabase service-role key or any GHL token." "Authorization never reads `user_metadata`."
- "Money is stored as integer cents. Phone numbers are stored in E.164 format (+15551234567). Times are `timestamptz`."
- "UI: Tailwind CSS and shadcn/ui components. Keyboard accessible, WCAG 2.2 AA contrast." "Secrets and contact data are never written to logs."
- "Schema changes are made with `supabase migration new <name>`; never hand-invent migration filenames." "Pin dependency versions and commit the lockfile."

From the ledger (binding):
- Every form has `method="post"` (ruling 32); e2e helpers wait for hydration (`hydrated()` in `tests/e2e/helpers.ts`).
- Client-table policies use `client_id = any (array(select private.<helper>()))` (ruling 8), never a per-row helper call.
- Custom values: merge provided keys, validate the merged result, never re-convert stored values (rulings 22, 23). Phones: `normalizePhone` with `isValid()` (ruling 21). Actor and `created_by` come from the session, never from input (ruling 20).
- Board moves commit only on an explicit action (ruling 33). Dragging always has a non-drag alternative (WCAG 2.5.7).
- After every migration run `npm run gen:types`. A task that adds a table updates both pgTAP guard files in the same commit (PF4(b); TR2 keeps the fixtures in both): one fixture row in `supabase/tests/rls.test.sql` (its "member with MFA sees rows in every public table" check), its policy verbs in the `rls.test.sql` verb `case` and its grant line in the `schema.test.sql` grant-matrix `case` when they differ from the default, and, for a client table, one fixture row per client (A, B, C) in `supabase/tests/access.test.sql` (its fixture guard fails otherwise) plus its name in `pg_temp.admin_only()` when assigned staff cannot read it.
- Stage only the task's files (`git add <paths>`), never `git add -A` or `git add .`. Write regex escapes with Write/Edit, not Bash heredocs.

## Review Focus

1. **Staff member with zero client assignments** (every invited staff member starts this way, and every demoted admin may): lands on `/hq` after sign-in and sees "No clients are assigned to you yet. Ask an owner or admin." there and on `/clients`, reaches no row anywhere, and Ctrl K "All my clients" returns nothing; no error page. Tests: Task 19 `staff with no assignment sees no row in any client table`; Task 24 e2e `staff with no assignment sees the empty state` (on `/hq` and `/clients`, A22); Task 27 `staff with no assignment finds nothing in All my clients`.
2. **"Select all matching" over a very large set under the 8 s statement timeout**: a 100,000-target run is created and each 500-item step finishes; 100,001 targets are refused with `CR012` before anything is written. Tests: Task 32 `bulk_runs_scale.test.sql` (`100,000-target run is created and stepped under an 8 s statement timeout`, `100,001 targets raise CR012`).
3. **Trashed contacts reaching GHL**: a trashed contact, and its deals, tasks and notes, are never sent, even when they are already mapped; a GHL contact mapped to a trashed contact is skipped with "In the Trifecta trash; restore it to import changes". Tests: Task 22 integration `trashed contact, its deal, task and note never reach GHL`, unit `import skips a GHL contact mapped to a trashed contact`.
4. **Merging two contacts that are both linked to GHL**: the survivor keeps its link, the merged contact's GHL id goes to `ghl_left` and the audit row, the next export creates nothing and never writes to the merged GHL id. Tests: Task 37 `both contacts linked to GHL: survivor keeps its link, merged link goes to ghl_left`; Task 38 integration `after merging two GHL-linked contacts the export makes no create call and never writes the merged GHL id`.
5. **CSV formula injection, including values that already start with an apostrophe**: `=`, `+`, `-`, `@`, tab and CR cells are neutralised on export and come back unchanged through the CSV import, including a stored `'=1+1`. Test: Task 35 unit `formula cells are escaped and survive a round trip`.

## Task map

| Task | Builds (spec) | Build step (§11) | Type |
|---|---|---|---|
| 19 | Client assignments and access helpers (7.9 DB) | 1 | DB (pgTAP) |
| 20 | Audit log, settings trigger, team functions, role plumbing (7.9 DB + actions) | 1 | DB (pgTAP) + logic (Vitest) |
| 21 | Trash database, purge job (7.10) | 2 | DB (pgTAP) |
| 22 | Trash in service-role sync code (5.6) | 2 | logic (Vitest + integration) |
| 23 | Trash screens (7.10 UI) | 2 | UI (Playwright) |
| 24 | Team and Audit log screens, role-aware UI (7.9 UI) | 3 | UI (Playwright) |
| 25 | Contact filter v2 and segment ownership (7.1 DB) | 4 | DB (pgTAP) + logic (Vitest) |
| 26 | Contact list: sort, paging, columns, builder, segments (7.1 UI) | 4 | UI (Playwright) + integration |
| 27 | Global search, Ctrl K (7.5) | 5 | DB + logic + integration + UI |
| 28 | Deal filter functions, views table, URL parameters (7.2 DB) | 6 | DB (pgTAP) + logic (Vitest) |
| 29 | Deal board and list: filters, search, totals, paging, views (7.2 UI) | 6 | UI (Playwright) + integration |
| 30 | `private.move_deal`: lost reason, cross-pipeline (7.6, 7.7 DB) | 7 | DB (pgTAP) |
| 31 | Lost-reason dialog, Move to pipeline, Require switch (7.6, 7.7 UI) | 7 | UI (Playwright) + logic |
| 32 | Bulk run engine for contacts (7.3 DB) | 8 | DB (pgTAP) |
| 33 | Contact selection, bulk bar, run dialog, Bulk actions log (7.3 UI) | 8 | UI (Playwright) + integration |
| 34 | Bulk deal actions (7.7) | 9 | DB + UI (Playwright) + integration |
| 35 | CSV export engine and route (7.4) | 10 | logic + DB + integration |
| 36 | Export dialog (7.4 UI) | 10 | UI (Playwright) |
| 37 | Duplicates, merge, undo (7.8 DB) | 11 | DB (pgTAP) |
| 38 | Duplicates and merge screens (7.8 UI) | 11 | UI (Playwright) + logic + integration |
| 39 | Deal CSV import (7.11) | 12 | DB + logic + integration + UI |

Order: Team & roles first, 19→20→24 (pulled forward, see "Before Task 19"); later 21→22→23, then 25–29 (spec allows steps 4–6 in parallel once 21 is in), 30→31, 32→33→34, 35→36, 37→38 (35–38 may run in parallel with each other's pairs), 39 last.

## Build-time checks (controller, spec §12)

- Add to the Task 17 manual GHL check list: opportunity update accepts a new `pipelineId` (Task 30 moves); task or note update under another contact's id answers 404 (Task 37 merge); whether opportunity update accepts `contactId` (merged contacts' deals stay on the old GHL contact until it does; ledger Task 15 minor); how the native lost-reason field takes values.
- Go-live checklist: Vercel streamed-response limits and rows per function time limit (sizes the 100,000-row export cap, Task 35); hosted `statement_timeout` for `authenticated` (Task 32 scale test assumes 8 s).

---

## File Structure

```
supabase/migrations/*_{client_assignments,audit_log,trash,segments_v2,search_records,opportunity_filters,
                      move_deal,bulk_runs,bulk_deals,export_begin,merge_contacts,import_opportunities}.sql
supabase/tests/{access,audit_team,trash,segments_v2,search_records,opportunity_filters,move_deal,
                bulk_runs,bulk_runs_scale,bulk_deals,export_begin,merge_contacts,import_opportunities}.test.sql
src/lib/actions/{trash,team,search,deals,views,bulk,merge}.ts        new server actions
src/lib/actions/{common,contacts,segments,opportunities,settings,import,ghl,clients}.ts   changed
src/lib/data/team.ts                 getClientTeam, getAgencyTeam (server-only; with actions/team.ts, the only Team & roles files that import @/lib/supabase/admin)
src/lib/team/users.ts                Role, findUserByEmail (moved from scripts/shared.ts), emailsById, inviteToAgency (takes the admin client as a parameter)
src/lib/audit/diff.ts                settings before/after → field changes
src/lib/segments/schema.ts           filter v2 (zod)
src/lib/contacts/{list-params,list-query,merge}.ts
src/lib/opportunities/{filter-params,board-query,lost-reason,prepare-import}.ts
src/lib/bulk/label.ts                selection labels
src/lib/csv/write.ts                 RFC 4180 + formula escaping
src/lib/export/{columns,stream}.ts   CSV rows and the streamed response
src/app/(app)/agency/{team,audit}/page.tsx
src/app/(app)/clients/[clientId]/contacts/{trash,duplicates,merge}/page.tsx
src/app/(app)/clients/[clientId]/bulk/page.tsx, bulk/[runId]/page.tsx
src/app/(app)/clients/[clientId]/export/route.ts
src/components/{contacts-tabs,trash-contact-button,erase-contacts-dialog,team-table,invite-member-form,client-checklist,
  contact-filter-builder,column-chooser,command-palette,deal-filter-bar,deal-list,saved-views,lost-reason-dialog,
  move-pipeline-dialog,bulk-bar,bulk-run-dialog,deal-bulk-bar,export-dialog,merge-review,undo-merge-button}.tsx
tests/unit/team/{fake-admin.ts,invite.test.ts}
tests/integration/{invite,session,trash-sync,contact-list,search,deal-paging,bulk-runs,bulk-deals,export,merge-export,deal-import}.test.ts
tests/e2e/{trash,team,contact-list,search,deal-filters,lost-reason,bulk-contacts,bulk-deals,export,merge,deal-import}.spec.ts
```

---

### Task 19: Client assignments and access helpers

**Type:** DB (pgTAP), plus the deal-value cap in TypeScript. **Spec:** §5.1, §6.1 `client_assignments`, §6.2 `clients` and settings tables, §6.3 helpers, §8.2 item 1, §7.9 AC 1–3, 6, 8. **Pre-flight:** A1–A10; rulings PF1, PF4(a)(b), PF15, PF18, TR1–TR3. AC 8 holds except for the agency's own `ai-agency` client (TR3): owners assign staff to it explicitly.

**Files:**
- Create: `supabase/migrations/<stamp>_client_assignments.sql` (`npx supabase migration new client_assignments`), `supabase/tests/access.test.sql`
- Modify (guards, same commit; A3, A4, A5):
  - `supabase/tests/rls.test.sql`: after the fixtures (`:63`) a superuser `client_assignments` row S `4444…` → A (TR2: this file keeps its fixtures and per-table checks, so S's existing checks hold and the funding plan's "S staff `4444…` (assigned to A)" is true); verb `case` `:309`: `client_assignments` joins the `'SELECT'` list; helper guard `:280-293`: the signature list and the name list gain `private.admin_agency_ids()`, `private.is_agency_admin(bigint)`, `private.require_client_access(bigint)`, `private.require_client_admin(bigint)` (22 expected privileges, count `7` → `11`), plus the new assertion in Step 1; `select plan(65)` → `plan(66)`.
  - `supabase/tests/schema.test.sql:126`: `client_assignments` joins the `'authenticated:SELECT,'` list.
- Modify (staff actors that reach nothing once access needs an assignment; A6). Each adds superuser `client_assignments` rows next to its `agency_members` fixture:
  - `supabase/tests/import_contacts.test.sql` (M `1111…`, staff → its agency-1 clients), `move_opportunity.test.sql` (M → its client), `search_contacts.test.sql` (M → A), `segments.test.sql` (M → A; M3 `3333…`, staff in both agencies → its client in each).
  - `supabase/tests/apply_pack.test.sql`: actor M becomes `'owner'` (`:27`; the header at `:17` now says an owner applies packs); add `staff cannot apply a pack: settings write refused` (staff assigned to the client gets `42501`).
  - `supabase/tests/agency_hq_summary.test.sql`: S → A, B and T; `:161` keeps `array['A', 'B', 'T']`.
  - `supabase/tests/client_billing.test.sql`, `proposals.test.sql`, `proposal_functions.test.sql`: S → the client its refusals use, so each refusal tests the role, not missing access.
- Modify (carries; A9): `src/lib/money.ts`, `src/lib/actions/opportunities.ts:13`, `tests/unit/actions/opportunities.test.ts`, `docs/go-live.md` (§1 step 2, after the duplicate-location query), `src/lib/database.types.ts` (`npm run gen:types`)

**Interfaces:**
- Consumes (current `main`): `private.agency_ids_with_role(p_roles text[])` (`20261009024521_proposal_tables.sql:15`); `private.admin_client_ids()` (`20261008173921_client_billing.sql:8`); `private.accessible_client_ids()`, `private.is_client_admin(bigint)` (`20261007212353_rls_hardening.sql:13,24`); `private.has_client_access(bigint)` (`20261007211123_rls.sql:17`); policies `clients_insert` (`20261007211123_rls.sql:76`), `clients_update` (`20261007212353_rls_hardening.sql:65`) and the settings tables' `<table>_insert|_update|_delete` (loop at `20261007212353_rls_hardening.sql:90-97`); `public.create_client_with_pack(bigint, text, text, jsonb, text, int)`, security invoker (`20261007220747_apply_pack.sql:81`).
- Produces (SQL). Every function has `set search_path = ''`, revokes execute from `public, anon, authenticated` and grants only what is listed. Changed functions use `create or replace` on the bases above; changed policies are dropped and re-created.
  - Table `public.client_assignments` (spec §6.1, A4): `id bigint generated always as identity primary key`, `agency_id bigint not null`, `client_id bigint not null`, `user_id uuid not null`, `created_at`, `updated_at` and the `set_updated_at` trigger; `constraint client_assignments_client_user_key unique (client_id, user_id)` (target of the funding plan's `client_grants` foreign key); FK `(agency_id, client_id)` → `clients (agency_id, id)` on delete cascade; FK `(agency_id, user_id)` → `agency_members (agency_id, user_id)` on delete cascade; indexes `(user_id, client_id)`, `(agency_id, client_id)`, `(agency_id, user_id)`. On `clients`: `constraint clients_agency_id_id_key unique (agency_id, id)`. RLS on; `revoke all on public.client_assignments from anon, authenticated, service_role; grant select on public.client_assignments to authenticated; grant select, insert, update, delete on public.client_assignments to service_role`. Policy `client_assignments_select` for select to authenticated using `client_id = any (array(select private.accessible_client_ids()))`; no write policy (Task 20's definer functions write it).
  - `private.client_ids_of(p_user uuid) returns setof bigint` (PF15, A2): `stable security definer`; the clients of agencies where `p_user` is owner or admin, plus clients with a `client_assignments` row for `p_user`; no aal check. **No grant**: granted, it would let any member list another user's clients.
  - `private.accessible_client_ids()` (changed): `client_ids_of(auth.uid())` when the JWT `aal` is `aal2`, else no rows. `private.has_client_access(p_client_id bigint) returns boolean` (changed): `p_client_id in (select private.accessible_client_ids())`. Grants unchanged.
  - `private.admin_agency_ids() returns setof bigint` = `select * from private.agency_ids_with_role(array['owner', 'admin'])` (A2: one implementation of the rule). `private.is_agency_admin(p_agency_id bigint) returns boolean` = `p_agency_id in (select private.admin_agency_ids())`. Both `stable security definer`, granted to `authenticated`.
  - `private.admin_client_ids()` (changed, same meaning: the clients of `admin_agency_ids()`; the proposal policies at `20261009024521_proposal_tables.sql:99-144` rely on it); `private.is_client_admin(p_client_id bigint)` (changed): `p_client_id in (select private.admin_client_ids())`. Grants unchanged.
  - `private.require_client_access(p_client_id bigint) returns void`: `stable security definer`; raises `42501` 'client not found' unless accessible. `private.require_client_admin(p_client_id bigint) returns void`: `42501` when not accessible, **`CR007`** when accessible but not owner/admin (A1, TR1). Both granted to `authenticated`. Every later definer RPC calls one of them first.
  - `private.backfill_client_assignments() returns int` (PF18, A8, TR3): `volatile`, revoked from everyone including `service_role`; inserts `(agency_id, client_id, user_id)` for every staff member × every client of their agency **except clients whose `pack_key = 'ai-agency'`** (AF8: Trifecta's own client holds fees), `on conflict (client_id, user_id) do nothing`; returns the rows inserted. The migration calls it once.
  - Trigger `clients_timezone_check` `before insert or update of timezone on public.clients`, function `private.check_client_timezone()` (no grant): raises `22023` unless `new.timezone in (select name from pg_catalog.pg_timezone_names)` (A9: an invalid zone fails `agency_hq_summary`, and `/hq` is the sign-in landing page).
  - `alter table public.opportunities add constraint opportunities_value_cents_cap check (value_cents <= 100000000000)` ($1,000,000,000.00; A9: larger sums overflow `agency_hq_summary`). Nothing clamps: a clamped value is an invented number.
  - Policies: `clients_insert` with check `(select private.is_agency_admin(agency_id))`; `clients_update` using `id = any (array(select private.admin_client_ids()))` with check `(select private.is_agency_admin(agency_id))`. Insert, update and delete on `field_definitions`, `pipelines`, `pipeline_stages`, `locations` use `client_id = any (array(select private.admin_client_ids()))` (update keeps a `with check`, `rls.test.sql:319-321`); their select policies stay.
- Produces (TS, A9): `export const MAX_VALUE_CENTS = 100_000_000_000` in `src/lib/money.ts`; `value_cents` at `src/lib/actions/opportunities.ts:13` gains `.max(MAX_VALUE_CENTS, "Enter $1,000,000,000.00 or less")`. The GHL import (`src/lib/sync/import-records.ts:53`) is unchanged: an over-cap deal fails as one logged record.

- [ ] **Step 1: Write the failing tests.** `supabase/tests/access.test.sql` opens with `begin;`, `select plan(n);` and the guard block copied from `rls.test.sql:9-14`. Fixtures (superuser): agency 1 with clients A and B, agency 2 with client C; owner M, admin D, staff SA (assigned A), staff S2 (assigned A), staff S0 (no assignment), outsider O; one row in every client table for each client; a pack `testpack` version 1 inserted by this file (as `apply_pack.test.sql` does). Ids go in temp table `fx` (`grant select on fx to authenticated`); `:X` below stands for `(select x from fx)`. Temp helpers: `pg_temp.as(p_user uuid, p_aal text)` sets the claims and `role authenticated`; `pg_temp.leaks(p_client bigint) returns text[]`: the tables (every `public` table with a `client_id` column, read from `information_schema.columns`, not a hand list, plus `clients` by `id`) where the current role sees ≥1 row of `p_client`; `pg_temp.hidden(p_client bigint) returns text[]`: the tables of that list where it sees none; `pg_temp.admin_only() returns text[]` = `{audit_log, client_billing, contact_merges, proposal_versions, proposals}` ∩ existing tables (A7); `pg_temp.tables_without_fixture() returns text[]`: the tables of that list missing a row for A, B or C as superuser (A10); `pg_temp.helpers_agree() returns boolean`. The `private` schema is closed to API roles (`schema.test.sql:133-135`), so `private.*` calls run as superuser with the actor's claims set.

```sql
-- superuser, first block after the fixtures (a fresh state, PF18): delete from client_assignments; add client T to agency 1 with pack_key 'ai-agency'
select is(private.backfill_client_assignments(), 6, 'backfill inserts one row per staff member and client of their agency');
select set_eq($$select user_id, client_id from client_assignments$$,
  $$values (:SA, :A), (:SA, :B), (:S2, :A), (:S2, :B), (:S0, :A), (:S0, :B)$$, 'backfill pairs are staff × their own agency''s clients');
select is((select count(*) from client_assignments where client_id = :T), 0::bigint, 'backfill does not assign staff to an ai-agency client');
select is(private.backfill_client_assignments(), 0, 'backfill is idempotent');
-- superuser: delete client T and every assignment; re-insert SA → A and S2 → A
select is(pg_temp.tables_without_fixture(), '{}'::text[], 'every client table has a fixture row for A, B and C');
-- as SA, aal2
select is(pg_temp.leaks(:B), '{}'::text[], 'staff on A sees nothing of B in any client table');
select is(pg_temp.hidden(:A), pg_temp.admin_only(), 'staff on A sees every client table of A except admin-only ones');
-- as S0, aal2 (Review Focus 1)
select is(pg_temp.leaks(:A) || pg_temp.leaks(:B), '{}'::text[], 'staff with no assignment sees no row in any client table');
select is((select count(*) from clients), 0::bigint, 'staff with no assignment sees no client');
-- as M, then as D, aal2
select is(pg_temp.hidden(:A) || pg_temp.hidden(:B), '{}'::text[], 'owner/admin read both clients without assignments');
select is(pg_temp.leaks(:C), '{}'::text[], 'owner of agency 1 sees nothing of agency 2');
-- as M at aal1; as O at aal2
select is(pg_temp.leaks(:A), '{}'::text[], 'aal1 member reaches no client');
select is(pg_temp.leaks(:A), '{}'::text[], 'outsider reaches no client');
-- superuser: delete SA's assignment; then as SA
select is(pg_temp.leaks(:A), '{}'::text[], 'removing an assignment cuts access on the next query');
-- superuser: re-insert SA → A
select ok(pg_temp.helpers_agree(), 'has_client_access(id) equals id in accessible_client_ids() for every user and client');
select throws_ok($$insert into client_assignments (agency_id, client_id, user_id) values (:agency1, :C, :SA)$$, '23503', null,
  'cannot assign a member to another agency''s client');   -- superuser (as SA it would raise 42501)
-- superuser: delete S2's agency_members row
select is((select count(*) from client_assignments where user_id = :S2), 0::bigint, 'removing a member removes their assignments');
-- as SA
select throws_ok($$insert into field_definitions (client_id, object, key, label, type) values (:A, 'contact', 'k2', 'K2', 'text')$$, '42501', null, 'staff cannot add a field');
select is_empty($$update pipelines set name = 'x' where client_id = :A returning id$$, 'staff cannot rename a pipeline');
select is_empty($$update clients set name = 'x' where id = :A returning id$$, 'staff cannot edit client details');
select throws_ok($$select create_client_with_pack(:agency1, 'X', 'UTC', '{"name":"L"}', 'testpack', 1)$$, '42501', null, 'staff cannot create a client');
-- as D
select isnt_empty($$update pipelines set name = 'x' where client_id = :A returning id$$, 'an admin renames a pipeline');
select ok((select create_client_with_pack(:agency1, 'X', 'UTC', '{"name":"L"}', 'testpack', 1)) is not null, 'admin creates a client and sees it');
-- superuser with SA's claims (A1, TR1)
select throws_ok($$select private.require_client_admin(:A)$$, 'CR007', null, 'staff on A is refused as not owner or admin');
select throws_ok($$select private.require_client_admin(:B)$$, '42501', null, 'staff cannot reach B');
select lives_ok($$select private.require_client_access(:A)$$, 'assigned staff passes require_client_access');
-- superuser with D's claims, then S0's
select lives_ok($$select private.require_client_admin(:A)$$, 'an admin passes require_client_admin');
select throws_ok($$select private.require_client_access(:A)$$, '42501', null, 'unassigned staff fails require_client_access');
-- as D (A9)
select throws_ok($$select create_client_with_pack(:agency1, 'Z', 'Mars/Olympus', '{"name":"L"}', 'testpack', 1)$$, '22023', null, 'an invalid time zone is refused on create');
select throws_ok($$update clients set timezone = 'Nowhere/City' where id = :A$$, '22023', null, 'an invalid time zone is refused on update');
select lives_ok($$update clients set timezone = 'America/Chicago' where id = :A$$, 'America/Chicago passes');
select lives_ok($$update clients set timezone = 'UTC' where id = :A$$, 'UTC passes');
select throws_ok($$update opportunities set value_cents = 100000000001 where client_id = :A$$, '23514', null, 'a deal value above $1,000,000,000.00 is refused');
select lives_ok($$update opportunities set value_cents = 100000000000 where client_id = :A$$, 'a deal value of exactly $1,000,000,000.00 passes');
```

`supabase/tests/rls.test.sql` gains, after the helper guard (A3):

```sql
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['private.backfill_client_assignments()', 'private.client_ids_of(uuid)']) f, unnest(array['anon', 'authenticated']) r),
  array[false, false, false, false], 'client_ids_of and backfill_client_assignments are executable by neither anon nor authenticated');
```

Vitest, `tests/unit/actions/opportunities.test.ts` (A9):

```ts
test("a deal value above MAX_VALUE_CENTS is a field error", ...) // value_cents 100_000_000_001 → fieldErrors.value_cents "Enter $1,000,000,000.00 or less"; no opportunities.insert call
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db` and `npm test -- tests/unit/actions/opportunities.test.ts`. Expected: FAIL (`access.test.sql`: relation "client_assignments" does not exist; the unit test gets no field error).
- [ ] **Step 3: Implement.** `npx supabase migration new client_assignments`, then write the migration as the Interfaces say; update the pgTAP files listed under Files; add `MAX_VALUE_CENTS` and the `.max`. In `docs/go-live.md` §1 step 2, after the duplicate-location query, add this migration's pre-check (both queries must return no rows before `db push`; otherwise fix those rows by hand first):

```sql
select id, timezone from public.clients where timezone not in (select name from pg_timezone_names);
select id, client_id, value_cents from public.opportunities where value_cents > 100000000000;
```

  Run `npx supabase db advisors` and fix every security warning; `npm run gen:types`.
- [ ] **Step 4: Run** `npx supabase db reset && npm run test:db && npm test && npm run typecheck && npm run lint`. Expected: PASS for every pgTAP file (the A6 files included) and every Vitest file.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_client_assignments.sql supabase/tests/access.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/import_contacts.test.sql supabase/tests/move_opportunity.test.sql supabase/tests/search_contacts.test.sql supabase/tests/segments.test.sql supabase/tests/apply_pack.test.sql supabase/tests/agency_hq_summary.test.sql supabase/tests/client_billing.test.sql supabase/tests/proposals.test.sql supabase/tests/proposal_functions.test.sql src/lib/money.ts src/lib/actions/opportunities.ts tests/unit/actions/opportunities.test.ts docs/go-live.md src/lib/database.types.ts`, then `git commit -m "feat(db): per-client staff assignments, admin-only settings, time-zone and deal-value checks"`.

---

### Task 20: Audit log, settings trigger, team functions and role plumbing

**Type:** DB (pgTAP) + logic (Vitest + integration). **Spec:** §5.5, §6.1 `audit_log`, §6.3 team rows and `ghl_connection_save`, §7.9 (roles, team rules, `checkTeam`, client creation), §9 codes. **Pre-flight:** A11–A18; rulings PF1, PF2, PF5, PF6 (base corrected by A15), PF7, PF19, PF27, PF28, PF29, TR1, TR5. If review loops, the seam is the database (migration, `audit_team.test.sql`) versus the TypeScript.

**Files:**
- Create: `supabase/migrations/<stamp>_audit_log.sql` (`npx supabase migration new audit_log`), `supabase/tests/audit_team.test.sql`, `src/lib/team/users.ts`, `src/lib/data/team.ts`, `tests/unit/team/fake-admin.ts`, `tests/unit/team/invite.test.ts`, `tests/unit/actions/team-check.test.ts`, `tests/unit/data/team.test.ts`, `tests/integration/invite.test.ts`
- Modify:
  - `src/lib/actions/common.ts` (`dbFailure` `:37-45`, `teamErrors`/`checkTeam` `:124-145`, new exports), `src/lib/actions/clients.ts:25`, `src/lib/actions/ghl.ts` (`saveGhlConnection`; the rpc at `:70`), `src/lib/data/load.ts:43-57`, `scripts/add-member.ts`, `scripts/shared.ts:95-104` (re-exports `findUserByEmail` from `@/lib/team/users`)
  - Guards (A12): `supabase/tests/rls.test.sql` (one `audit_log` fixture row for client A; verb `case` `:309`: `audit_log` joins the `'SELECT'` list), `supabase/tests/schema.test.sql:119-132` (grant matrix: the `|| 'service_role:…'` suffix at `:131` moves into each branch, so each branch returns the whole expected string; new first branch `when c.relname = 'audit_log' then 'authenticated:SELECT,service_role:SELECT'`; the description at `:132` names it), `supabase/tests/access.test.sql` (`audit_log` fixture rows for A, B and C)
  - `ghl_connection_save` callers (A15): `supabase/tests/sync_infra.test.sql:57` (signature `public.ghl_connection_save(bigint,text,text,uuid)`), `tests/unit/actions/ghl.test.ts:56` (payload gains `p_actor`)
  - Unit tests: `tests/unit/actions/{clients,contacts,opportunities,tasks}.test.ts` (`checkTeam` now also reads `client_assignments`; `companies.ts` passes no people, so its test is unchanged), `tests/unit/actions/billing.test.ts` (`getAgencyRole`, beside the `getMemberRoles` test at `:174`), `tests/unit/scripts/add-member.test.ts` (PF28)
  - Re-run, no edit expected (3-argument calls resolve through `p_actor default null` once the old signature is dropped): `supabase/tests/ghl_location.test.sql`, `tests/integration/db.ts:66`, `tests/integration/worker.test.ts:475`, `docs/go-live.md:77`

**Interfaces:**
- Consumes: Task 19 (`private.require_client_access(bigint)`, `private.require_client_admin(bigint)` raising `CR007`, `private.admin_agency_ids()`, `private.is_agency_admin(bigint)`, `private.admin_client_ids()`, `client_assignments` and its `client_assignments_client_user_key`); `getMemberRoles()` and `canManageBilling(roles, agencyId?)` (`src/lib/data/load.ts:48,56`); `findUserByEmail` (`scripts/shared.ts:96`); the latest `ghl_connection_save` body (`20261008113723_ghl_connection_save_for_update.sql:18`).
- Produces (SQL). Every function has `set search_path = ''` and revokes execute from `public, anon`, and from `authenticated` where it says "service_role only" or "no grant".
  - Table `public.audit_log` (spec §6.1, A12): `id bigint generated always as identity primary key`, `agency_id bigint not null` (FK agencies, on delete cascade), `client_id bigint` (no FK), `actor_user_id uuid` (no FK; null = system), `action text not null`, `object_type text`, `object_id text`, `before jsonb`, `after jsonb`, `created_at`, `updated_at` and the `set_updated_at` trigger; `check (char_length(action) <= 100 and action ~ '^[a-z_]+(\.[a-z_]+)+$')`; indexes `(agency_id, created_at desc)`, `(client_id, created_at desc)`, `(actor_user_id)`, `(object_type, object_id)`. RLS on; `revoke all on public.audit_log from anon, authenticated, service_role; grant select on public.audit_log to authenticated, service_role` (append-only for every API role, PF4); policy `audit_log_select` for select to authenticated using `agency_id = any (array(select private.admin_agency_ids()))`.
  - Action names are a naming rule, not a list (A12): `<area>.<verb>`, lower case, which the check enforces. This plan writes `member.invited`, `member.role_changed`, `member.assignments_changed`, `member.removed`, `settings.<table>.<insert|update|delete>`, `client.created`, `client.updated`, `client.deleted`, `ghl.connection_saved`, `contacts.trashed`, `contacts.restored`, `contacts.erased`, `contacts.purged`, `contacts.merged`, `contacts.unmerged`, `export.contacts`, `export.opportunities`, `bulk.started`, `bulk.finished`; the funding plan adds `grant.*`, `lender.*` and `money.*`.
  - `private.audit(p_agency_id bigint, p_client_id bigint, p_action text, p_object_type text, p_object_id text, p_before jsonb, p_after jsonb, p_actor uuid) returns void`: inserts one row; no grant (definer functions and triggers call it).
  - `private.audit_settings()` trigger function: `security definer` (PF19), no grant; `after insert or update or delete for each row` on `field_definitions`, `pipelines`, `pipeline_stages`, `locations`, `clients`. Action `settings.<table>.<insert|update|delete>` or `client.created|updated|deleted`; actor `auth.uid()` (null = system); before/after `to_jsonb(old)`/`to_jsonb(new)`. It writes nothing for: a no-op update (`to_jsonb(old) - 'updated_at' = to_jsonb(new) - 'updated_at'`); a row whose agency no longer exists (PF2: agency deletes cascade, in pgTAP fixtures, `Fixture.cleanup` at `tests/integration/db.ts:50`, e2e `deleteAgency` and `npm run demo:reset`); a settings row whose client has `created_at = now()` or no longer exists (§5.5); a `clients` update whose `old.created_at = now()` (PF5: `apply_pack`'s update inside `create_client_with_pack`).
  - Team functions, `security definer`, granted to `authenticated`; the first statements check aal2 and lock the member's `agencies` row `for update` before counting owners (PF27):
    - `public.set_member_role(p_member_id bigint, p_role text, p_client_ids bigint[] default '{}') returns void`: to owner or admin deletes the member's assignments; to staff makes them equal `p_client_ids`.
    - `public.set_client_assignments(p_member_id bigint, p_client_ids bigint[]) returns void`: makes the member's set equal `p_client_ids`; `22023` on an owner or admin (they reach every client).
    - `public.remove_member(p_member_id bigint) returns void`.
    - Rules in all three (A11): caller not owner or admin of the member's agency → `CR007`; giving, changing or removing the owner role without being an owner → `CR012`; leaving zero owners → `CR011`. Assignment changes touch only the difference (A13): delete the client ids that leave the set, insert the new ones `on conflict (client_id, user_id) do nothing`; never delete all and re-insert (the funding plan's `client_grants` cascade from these rows). Each writes its `member.*` row (ids, roles and client ids only).
  - `public.add_agency_member(p_agency_id bigint, p_user_id uuid, p_role text, p_client_ids bigint[], p_actor uuid) returns bigint` (A14): `security definer`, `service_role` only. When `p_actor` is not null: `CR007` unless `p_actor` is owner or admin of `p_agency_id`; `CR012` when `p_role = 'owner'` and `p_actor` is not an owner. `22023` when `p_role` is owner or admin and `p_client_ids` is not empty. Membership, assignments and `member.invited` (actor `p_actor`) in one transaction; `23505` when already a member; a client of another agency raises `23503` and nothing is kept. Returns the new `agency_members.id`.
  - `public.ghl_connection_save(p_client_id bigint, p_location_id text, p_token text, p_actor uuid default null) returns void` (A15): `drop function public.ghl_connection_save(bigint, text, text)` first (`create or replace` cannot add a parameter, and a second overload would make 3-argument calls ambiguous), then rebuild from `20261008113723_ghl_connection_save_for_update.sql` (client row lock, `CR003`, unique location `23505`, `sync_map` clear, `CR004`) plus a `ghl.connection_saved` row with `after = {"ghl_location_id": ...}` and actor `p_actor`, never the token. `service_role` only, as before.
- Produces (TS):
  - `src/lib/actions/common.ts`:
    - `export const ADMIN_ONLY = "Only owners and admins can do this."`
    - `export const CODE_MESSAGES: Record<string, string>`: spec §9 shifted up by one (A11, TR1), exactly `CR005` "Choose a lost reason. This pipeline requires one."; `CR006` "That lost reason is not in this client's list."; `CR007` "Only owners and admins can do this."; `CR008` "Choose 2 to 10 contacts of this client that are not in the trash."; `CR009` "The merged contact would have more than 50 tags. Remove some tags first."; `CR010` "This merge can no longer be undone. It was already undone, a contact was deleted permanently, or the kept contact is in the trash."; `CR011` "The agency needs at least one owner."; `CR012` "Only an owner can give, change or remove the owner role."; `CR013` "Select 100,000 records or fewer."; `CR014` "Exports are limited to 100,000 rows. Narrow the filter or export in parts."; `CR015` "This bulk action has already finished or was cancelled." `CR004` is not in the map: it stays the GHL code handled at `ghl.ts:79`.
    - `dbFailure` returns `fail(CODE_MESSAGES[error.code])` for a code in the map, before its existing branches.
    - `requireClientAdmin(supabase: Supabase, userId: string, clientId: number): Promise<void>`: RLS reads of the client's `agency_id` and the caller's role in that agency; not owner or admin, or no row → `throw fail(ADMIN_ONLY)`.
    - `requireAgencyAdmin(supabase: Supabase, userId: string): Promise<{ agencyId: number }>` (A16): RLS read of the caller's `agency_members` rows, keeping the owner and admin ones: none → `fail(ADMIN_ONLY)`; more than one → `fail("Your account administers more than one agency, which is not supported yet.")`; one → `{ agencyId }`. A user who owns one agency and is staff in another (`hq.spec.ts:137-160`) gets their own agency.
    - `teamErrors`/`checkTeam`: a person passes when owner or admin of the client's agency, or staff with a `client_assignments` row for the client; otherwise field error `"Not a team member for this client"`.
  - `src/lib/team/users.ts` (no `server-only`: scripts and tests import it; it takes the admin client as a parameter and never imports `@/lib/supabase/admin`):
    - `export type Role = "owner" | "admin" | "staff"`; `export const ROLES: readonly Role[] = ["owner", "admin", "staff"]`; `export type TeamMember = { userId: string; email: string; role: Role }`.
    - `findUserByEmail(db: SupabaseClient<Database>, email: string): Promise<User | undefined>` (moved unchanged from `scripts/shared.ts:95-104`).
    - `emailsById(db: SupabaseClient<Database>, ids: string[]): Promise<Map<string, string>>`.
    - `inviteToAgency(admin: SupabaseClient<Database>, input: { agencyId: number; email: string; role: Role; clientIds: number[]; actor: string | null }): Promise<{ memberId: number | null; emailSent: boolean; emailError: string | null }>` (A17, TR5; used by `scripts/add-member.ts` with actor null and by Task 24's `inviteMember`):
      1. `findUserByEmail`; none → `admin.auth.admin.createUser({ email })` (no password, unconfirmed, sends nothing); `created = true`.
      2. `admin.rpc("add_agency_member", { p_agency_id, p_user_id, p_role, p_client_ids, p_actor })`. On an error other than `23505`: when `created`, `admin.auth.admin.deleteUser(id)` (if that fails, log `{ code, userId }`, never the email), then throw the `{ code, message }` error. `23505` (already a member) goes on to step 3 with `memberId: null`.
      3. Account not confirmed (`email_confirmed_at` null: new, or invited earlier and never accepted) → `admin.auth.admin.inviteUserByEmail(email)` with no options (ruling 50, PF7). An error keeps the membership and returns `emailSent: false, emailError: <the Auth error code>`. A confirmed account gets no email.
      The membership lands before any email, so a failure never leaves an invited user without a membership, and running the same invite again finishes a half-done one. If this Auth version refuses to re-invite an existing unconfirmed account (the unit tests cannot show it; `tests/integration/invite.test.ts`, `auth.spec.ts:90` and `team.spec.ts` can), stop and report: the fallback order (invite first, delete the new account when the membership fails) is a controller decision.
  - `src/lib/data/team.ts` (`import "server-only"`): `getClientTeam(clientId: number): Promise<TeamMember[]>`: owners, admins and staff assigned to the client, read through RLS; emails through `emailsById(createAdminSupabase(), ids)` after that read succeeded.
  - `src/lib/data/load.ts` (A16): `MemberRole = { agency_id: number; role: Role }` with `Role` from `@/lib/team/users` (one role type); `getAgencyRole = cache(async (agencyId?: number): Promise<Role | null>)` built on `getMemberRoles()`: with an id, the role in that agency; without, the strongest across memberships (owner > admin > staff); none → `null`. Per-client UI passes the client's `agency_id`.
  - `createClientWithPack` (`clients.ts:25`): `42501` → "Only owners and admins can create clients."
  - `saveGhlConnection` (`ghl.ts`): `requireClientAdmin` before any GHL call; the rpc at `:70` passes `p_actor: userId`.
  - `scripts/add-member.ts <email> <owner|admin|staff> [--clients 3,4]`: `--clients` takes comma-separated positive integer ids (anything else → the usage error, exit 1); for the single non-demo agency (`:25`, unchanged) calls `inviteToAgency(db, { agencyId, email, role, clientIds, actor: null })`; prints the outcome (added or already a member; invite sent, not needed, or failed with its code plus "Run the same command again to resend.") and exits 1 when the email failed or the address was already a confirmed member.
  - `tests/unit/team/fake-admin.ts`: `fakeAdmin()` returns `{ client, calls }`: a fake service-role client whose `auth.admin.listUsers`, `createUser`, `deleteUser`, `inviteUserByEmail` and `rpc` are `vi.fn`s with programmable results; `calls` records each call's name and arguments in order. Task 24's action tests reuse it.

- [ ] **Step 1: Write the failing tests.** pgTAP `supabase/tests/audit_team.test.sql`: the guard block; fixtures as `access.test.sql`, with fixture clients at `created_at = now() - interval '1 day'` (one pgTAP transaction makes `now()` constant); `:memberX` = the `agency_members.id` of X; `pg_temp.new_audit_rows(p_sql text) returns int` runs the statement and counts the `audit_log` rows it added; `pg_temp.assigned(p_user uuid) returns bigint[]`.

```sql
-- as M: insert, update and delete on audit_log; then the same as service_role
select throws_ok($$insert into audit_log (agency_id, action) values (:agency1, 'x.y')$$, '42501', null, 'nobody can write audit_log');
select throws_ok($$insert into audit_log (agency_id, action) values (:agency1, 'Not An Action')$$, '23514', null, 'action names follow area.verb');   -- superuser
select is((select count(*) from audit_log), 0::bigint, 'staff read no audit_log rows');                                              -- as SA
-- as D: update pipelines set name = 'Renamed' where id = :pA
select is((select action || '|' || (before->>'name') || '|' || (after->>'name') || '|' || actor_user_id from audit_log order by id desc limit 1),
  'settings.pipelines.update|Sales|Renamed|' || :D, 'settings update is audited with before, after and actor');
select is(pg_temp.new_audit_rows($$update pipelines set name = name where id = :pA$$), 0, 'no-op update writes no audit row');
select is(pg_temp.new_audit_rows($$select create_client_with_pack(:agency1, 'N', 'UTC', '{"name":"L"}', 'testpack', 1)$$), 1, 'creating a client with a pack writes only client.created');
select throws_ok($$select set_member_role(:memberSA, 'owner')$$, 'CR012', null, 'an admin cannot make someone an owner');            -- as D
select throws_ok($$select set_member_role(:memberM, 'staff')$$, 'CR011', null, 'the last owner cannot be demoted');                  -- as M
select throws_ok($$select remove_member(:memberM)$$, 'CR011', null, 'the last owner cannot be removed');
select throws_ok($$select set_member_role(:memberS0, 'admin')$$, 'CR007', null, 'staff cannot manage the team');                     -- as SA
-- as D: select set_client_assignments(:memberSA, array[:A, :B])
select is((select id from client_assignments where user_id = :SA and client_id = :A), :saA, 'an unchanged assignment keeps its row');   -- :saA = the fixture row's id (A13)
-- as D: select set_client_assignments(:memberSA, array[:B])
select is(pg_temp.assigned(:SA), array[:B], 'set_client_assignments replaces the set');                                              -- one member.assignments_changed row per call
select throws_ok($$select set_client_assignments(:memberD, array[:A])$$, '22023', null, 'admins are not assigned');
select throws_ok($$select add_agency_member(:agency1, :O, 'staff', '{}', :M)$$, '42501', null, 'authenticated cannot call add_agency_member');
-- as service_role (A14)
select throws_ok($$select add_agency_member(:agency1, :O, 'owner', '{}', :D)$$, 'CR012', null, 'an admin actor cannot add an owner');
select throws_ok($$select add_agency_member(:agency1, :O, 'staff', '{}', :SA)$$, 'CR007', null, 'a staff actor cannot add a member');
select throws_ok($$select add_agency_member(:agency1, :O, 'admin', array[:A], :M)$$, '22023', null, 'owners and admins get no client list');
select throws_ok($$select add_agency_member(:agency1, :O, 'staff', array[:C], :M)$$, '23503', null, 'a client of another agency rolls back the membership');
select is((select count(*) from agency_members where user_id = :O), 0::bigint, 'nothing is kept after the rollback');
select ok((select add_agency_member(:agency1, :O, 'staff', array[:A], :M)) > 0, 'an owner adds staff with a client');               -- then: membership, assignment to A, member.invited with actor :M
select throws_ok($$select add_agency_member(:agency1, :O, 'staff', '{}', null)$$, '23505', null, 'an existing member is refused with 23505');
-- as service_role: select ghl_connection_save(:A, 'loc-a', 'tok-secret', :D)
select ok((select after::text from audit_log where action = 'ghl.connection_saved') !~ 'tok-secret', 'ghl.connection_saved never holds the token');
select is((select actor_user_id from audit_log where action = 'ghl.connection_saved'), :D, 'ghl.connection_saved records p_actor');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['private.audit(bigint,bigint,text,text,text,jsonb,jsonb,uuid)', 'private.audit_settings()']) f, unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false, false, false, false], 'the audit functions are executable by no API role');
-- as D, after every test that uses B
select is(pg_temp.new_audit_rows($$delete from clients where id = :B$$), 1, 'client delete writes one client.deleted, no cascaded rows');
-- superuser, last (PF2)
select lives_ok($$delete from agencies where id = :agency2$$, 'deleting an agency raises nothing');
select is((select count(*) from audit_log where agency_id = :agency2), 0::bigint, 'and leaves no audit row for it');
```

Vitest and integration:

```ts
// tests/unit/actions/team-check.test.ts
test("checkTeam rejects a staff member not assigned to the client", ...)   // fieldErrors { owner_user_id: "Not a team member for this client" }
test("checkTeam accepts an admin without an assignment", ...)
test("CODE_MESSAGES holds CR005 to CR015 and not CR004", ...)               // Object.keys(CODE_MESSAGES).sort() equals the eleven codes
test.each(Object.entries(CODE_MESSAGES))("dbFailure maps %s to its message", ...)
test("requireClientAdmin refuses staff with ADMIN_ONLY", ...)
test("requireAgencyAdmin refuses a staff-only caller with ADMIN_ONLY", ...)
test("requireAgencyAdmin returns the agency that an owner of one and staff of another administers", ...)   // rows [{1, owner}, {2, staff}] → { agencyId: 1 }
test("requireAgencyAdmin refuses an admin of two agencies", ...)           // "Your account administers more than one agency, which is not supported yet."
// tests/unit/actions/clients.test.ts, ghl.test.ts, billing.test.ts
test("createClientWithPack shows 'Only owners and admins can create clients.' on 42501", ...)
test("saveGhlConnection refuses staff before calling GHL", ...)            // error ADMIN_ONLY; fetchFn not called
test("saveGhlConnection passes p_actor = session user", ...)               // payload { p_client_id: 7, p_location_id: "loc123", p_token: TOKEN, p_actor: "user-1" }
test("getAgencyRole(id) is the role in that agency, getAgencyRole() the strongest, and null without a membership", ...)
// tests/unit/data/team.test.ts (vi.mock("server-only", () => ({})), PF29)
test("getClientTeam lists owners, admins and assigned staff only", ...)
// tests/unit/team/invite.test.ts (fakeAdmin)
test("inviteToAgency creates the account without an email, adds the member, then sends the invite", ...) // calls in order: listUsers, createUser({ email }), rpc add_agency_member { p_agency_id: 1, p_user_id: "new", p_role: "staff", p_client_ids: [3, 4], p_actor: "admin-1" }, inviteUserByEmail with [email] only → { memberId: 9, emailSent: true, emailError: null }
test("a failed add_agency_member deletes the account this call created", ...)    // rpc 23503 → deleteUser("new"); throws { code: "23503" }; no inviteUserByEmail
test("a failed add_agency_member keeps an account that existed before", ...)     // existing unconfirmed user; rpc 23503 → no deleteUser
test("an account that never accepted gets the invite again", ...)                // existing, email_confirmed_at null; rpc 23505 → inviteUserByEmail; memberId null
test("a second invite after a failed email adds no second membership and re-sends", ...) // first inviteUserByEmail fails; second run: rpc 23505, inviteUserByEmail again; createUser called once in total
test("a confirmed account is added without an email", ...)                       // emailSent false; no inviteUserByEmail
test("a failed email keeps the member and returns its code", ...)                // inviteUserByEmail { code: "over_email_send_rate_limit" } → { memberId: 9, emailSent: false, emailError: "over_email_send_rate_limit" }; no deleteUser
// tests/unit/scripts/add-member.test.ts: one more row in its spawn test.each table (PF28)
[["a@example.com", "staff", "--clients", "3,x"], "Usage:"],
// tests/integration/invite.test.ts (local Auth and database, A18)
test("inviteToAgency creates the user, the membership and the audit row, and a forced membership failure leaves no user", ...) // a second address with a client id of another agency → throws 23503; findUserByEmail(that address) is undefined
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test`, `npm run test:int -- tests/integration/invite.test.ts`. Expected: FAIL (`audit_team.test.sql`: relation "audit_log" does not exist; Vitest and integration: cannot resolve `@/lib/team/users`).
- [ ] **Step 3: Implement.** `npx supabase migration new audit_log`, then the migration and the TypeScript as the Interfaces say; `npm run gen:types`.
- [ ] **Step 4: Run** `npx supabase db reset && npm run test:db && npm test && npm run test:int && npm run typecheck && npm run lint`. Expected: PASS for every pgTAP file (the unchanged `ghl_location.test.sql` included), every Vitest file and every integration file (`worker.test.ts:475` with its 3-argument call).
- [ ] **Step 5: Commit** `git add supabase/migrations/*_audit_log.sql supabase/tests/audit_team.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql supabase/tests/sync_infra.test.sql src/lib/actions/common.ts src/lib/actions/clients.ts src/lib/actions/ghl.ts src/lib/data/load.ts src/lib/data/team.ts src/lib/team/users.ts src/lib/database.types.ts scripts/add-member.ts scripts/shared.ts tests/unit/team/fake-admin.ts tests/unit/team/invite.test.ts tests/unit/actions/team-check.test.ts tests/unit/data/team.test.ts tests/unit/actions/ghl.test.ts tests/unit/actions/clients.test.ts tests/unit/actions/contacts.test.ts tests/unit/actions/opportunities.test.ts tests/unit/actions/tasks.test.ts tests/unit/actions/billing.test.ts tests/unit/scripts/add-member.test.ts tests/integration/invite.test.ts`, then `git commit -m "feat: audit log, team role rules, one invite path and client-scoped team checks"`.

---

### Task 21: Trash database and daily purge

**Type:** DB (pgTAP). **Spec:** §2.1 item 1, §5.2, §6.2 `contacts`/`tasks`/`opportunities`, §6.3 trash rows, §6.4, §7.10, §8.2 item 4.

**Files:**
- Create: migration `trash`, `supabase/tests/trash.test.sql`
- Modify: `supabase/tests/import_contacts.test.sql`, `supabase/tests/find_shared_contact.test.sql`, and every pgTAP file that deletes contacts as `authenticated` (grep `delete from contacts` after `set local role authenticated`; move to `erase_contacts`); `src/app/(app)/agency/audit/page.tsx` (Audit log area Contacts → `contacts.%`, Task 24 A27)

**Interfaces:**
- Consumes: `private.require_client_access`, `private.require_client_admin` (19); `private.audit` (20).
- Produces:
  - Columns, check, partial indexes, grants and policies on `contacts` and `tasks` exactly as spec §6.2. `revoke delete on opportunities from authenticated`.
  - `private.trash_contact_ids(p_client_id bigint, p_ids bigint[], p_actor uuid) returns bigint[]` — stamps live contacts of the client and their tasks with one `deleted_at`; returns ids trashed. No audit (callers write it).
  - `public.trash_contacts(p_client_id bigint, p_ids bigint[]) returns int` — definer; access; more than one id needs admin (`CR006`); writes `contacts.trashed` (`after = {"ids": [...], "count": n}`).
  - `public.restore_contacts(p_client_id bigint, p_ids bigint[]) returns jsonb` → `{"restored": n, "skipped_merged": n}`; clears the contact's and its same-stamp tasks' `deleted_at`, `deleted_by`; skips contacts with `merged_into_id`; writes `contacts.restored`.
  - `public.list_trash(p_client_id bigint, p_offset int, p_limit int) returns table(id bigint, first_name text, last_name text, email text, phone text, deleted_by uuid, deleted_at timestamptz, purge_on date, merged_into_id bigint, merged_into_name text, total bigint)` — definer, any member who reaches the client; `p_limit` 1–100; `purge_on = (deleted_at + interval '30 days')::date`; newest first.
  - `private.erase_contact_ids(p_client_id bigint, p_ids bigint[], p_with_deals boolean) returns jsonb` → `{"contacts": n, "deals": n, "ghl_left": ["<ghl id>"]}`: deletes `sync_map` rows of the contacts, their tasks, their notes and any deleted deals; deletes deals when chosen; deletes the contacts (existing cascades).
  - `public.erase_contacts(p_client_id bigint, p_ids bigint[], p_with_deals boolean) returns jsonb` — admins; live or trashed; writes `contacts.erased` with ids, counts and `ghl_left`.
  - `private.purge_trash_batch(p_limit int default 1000) returns int` — erases (without deals) up to `p_limit` contacts with `deleted_at < now() - interval '30 days'`, one `contacts.purged` row per client (actor null, ids and count); returns the number erased. Tasks 32 and 37 extend it with `create or replace`.
  - `procedure private.purge_trash()` — loops `purge_trash_batch()` with `commit` between batches until it returns 0 (pgTAP cannot call a procedure that commits, hence the batch function). Cron `purge-trash`, `0 8 * * *`, `call private.purge_trash()`.
  - `import_contacts` and `find_shared_contact`: match only `deleted_at is null` (`create or replace` from each function's latest migration — `import_contacts` is being changed again in the working tree, `20261008044754_import_contacts_fill_only.sql`; grants kept).

- [ ] **Step 1: Write failing pgTAP tests** (`trash.test.sql`; fixtures as access.test.sql, contact Ana with a task, activity, consent, deal, and `sync_map` rows for the contact, task, a note and the deal):

```sql
select is(pg_temp.updatable_columns('contacts'), array['company_id','custom','email','first_name','last_name','location_id','owner_user_id','phone','source','tags'], 'contacts: exactly these columns are updatable');
select is(pg_temp.updatable_columns('tasks'), array['assignee_user_id','contact_id','done_at','due_at','opportunity_id','title'], 'tasks: exactly these columns are updatable');
select throws_ok($$update contacts set deleted_at = now() where id = :ana$$, '42501', null, 'a user cannot set deleted_at');                -- as SA
select throws_ok($$delete from contacts where id = :ana$$, '42501', null, 'a user cannot hard-delete a contact');
select throws_ok($$delete from opportunities where id = :deal$$, '42501', null, 'a user cannot delete a deal');
select throws_ok($$insert into contacts (client_id, deleted_at) values (:A, now())$$, '42501', null, 'insert cannot create a trashed contact');
select is(trash_contacts(:A, array[:ana]), 1, 'staff trashes one contact');
select is((select count(*) from contacts where id = :ana), 0::bigint, 'a trashed contact is hidden from select');
select is((select count(*) from tasks where contact_id = :ana), 0::bigint, 'its tasks are hidden');
select is((select contact_id from opportunities where id = :deal), :ana, 'its deal stays visible and linked');
select throws_ok($$select trash_contacts(:A, array[:c2, :c3])$$, 'CR006', null, 'staff cannot trash two contacts in one call');
select throws_ok($$select erase_contacts(:A, array[:c2], false)$$, 'CR006', null, 'staff cannot delete permanently');
select throws_ok($$select trash_contacts(:A, array[:c2])$$, '42501', null, 'unassigned staff cannot trash');                        -- as S0
select is(restore_contacts(:A, array[:ana]), '{"restored":1,"skipped_merged":0}'::jsonb, 'restore');
select is(pg_temp.child_counts(:ana), pg_temp.child_counts_before, 'restore keeps tasks, activities and consents, tasks visible again');
select is(restore_contacts(:A, array[:merged]), '{"restored":0,"skipped_merged":1}'::jsonb, 'restore skips merged contacts');
select is((select purge_on from list_trash(:A, 0, 50) where id = :ana), (:trashed_at + interval '30 days')::date, 'list_trash shows the purge date');
select is(erase_contacts(:A, array[:ana], false) ->> 'deals', '0', 'erase without deals');                                          -- as D
select is(pg_temp.leftovers(:ana), '{}'::text[], 'erase removes contact, tasks, activities, consents and sync_map rows of contact, tasks and notes');
select is((select contact_id from opportunities where id = :deal), null, 'its deal is unlinked');
select ok((select after::text from audit_log where action = 'contacts.erased') !~ 'Ana|ana@example.com|\+1312', 'the erased audit row holds no name, email or phone');
-- with deals: deal and its sync_map row deleted
select is(private.purge_trash_batch(), 1, 'purge erases the contact trashed 31 days ago and keeps the one trashed 29 days ago');
select is((select count(*) from audit_log where action = 'contacts.purged' and client_id = :A), 1::bigint, 'one contacts.purged row per client');
select is((select schedule from cron.job where jobname = 'purge-trash'), '0 8 * * *', 'purge job scheduled daily at 08:00 UTC');
select is((select count(*) from import_contacts(:A, '[{"email":"ana@example.com"}]') where created), 1::bigint, 'an email matching only a trashed contact creates a new contact');
select is(find_shared_contact(:A, :other, 'ana@example.com', null), null, 'find_shared_contact ignores trashed contacts');
```

- [ ] **Step 2:** Run `npm run test:db`; expected FAIL.
- [ ] **Step 3:** Write the migration; fix the existing pgTAP files listed above. `npm run gen:types`.
- [ ] **Step 4:** Run `npx supabase db reset && npm run test:db`; expected PASS.
- [ ] **Step 5:** Commit `feat(db): contact trash with restore, permanent delete and daily purge`.

---

### Task 22: Trash in the service-role sync code

**Type:** logic (Vitest + integration). **Spec:** §5.6, §7.10 AC 4.

**Files:**
- Modify: `src/lib/sync/store.ts`, `src/lib/sync/export-records.ts`, `src/lib/sync/import.ts`, `tests/unit/sync/fake-store.ts`, `tests/unit/sync/{store,export,import}.test.ts`
- Create: `tests/integration/trash-sync.test.ts`

**Interfaces:**
- Consumes: Task 21 columns; `runExportBatch`, `runImportBatch`, `createSyncStore`, `scopedDb` (core 14–16); `FakeGhl` (`tests/unit/sync/fake-ghl.ts`), fake import GHL (`tests/unit/sync/fake-import-ghl.ts`).
- Produces: `SyncStore.page("contacts" | "tasks", ...)` adds `.is("deleted_at", null)`; new `SyncStore.isContactTrashed(id: number): Promise<boolean>`; `opportunitiesPhase` and `notesPhase` return `"skipped"` (no `logError`) when `contact_id !== null && await store.isContactTrashed(contact_id)`; the import's contacts phase, for a GHL contact mapped to a local contact with `deleted_at !== null`, calls `logError("contact", ghlId, "In the Trifecta trash; restore it to import changes")` and counts it skipped.

- [ ] **Step 1: Write failing tests:**

```ts
test("store.page filters trashed contacts and tasks", ...) // fake scopedDb records .is("deleted_at", null) for contacts and tasks only
test("export skips a deal and a note whose contact is in the trash, without an error", ...) // counts.skipped += 2; store.errors empty; no GHL call for them
test("import skips a GHL contact mapped to a trashed contact", ...) // store.errors = [{ type: "contact", message: "In the Trifecta trash; restore it to import changes" }]
// integration (local Supabase, service role, real createSyncStore + FakeGhl), Review Focus 3:
test("trashed contact, its deal, task and note never reach GHL", async () => {
  // client with live contact L and trashed contact T; T and its deal, task and note already mapped in sync_map
  await runToEnd({ mode: "full" });
  expect(ghl.callsMentioning(T.email, T.ghlId, dealGhlId, taskGhlId, noteGhlId)).toEqual([]);
  expect(await syncErrorCount(jobId)).toBe(0);
  expect(ghl.contacts.has(L.email)).toBe(true);
});
```

- [ ] **Step 2:** Run `npm test -- sync && npm run test:int -- trash-sync`; expected FAIL.
- [ ] **Step 3:** Implement the store method, the page filters and the two phase checks.
- [ ] **Step 4:** Run the same commands; expected PASS. `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat(sync): keep trashed contacts out of GHL export and import`.

---

### Task 23: Trash screens

**Type:** UI (Playwright) + logic (Vitest). **Spec:** §7.10 (move to trash, Trash tab, Delete permanently), §7.10 AC 1, 3.

**Files:**
- Create: `src/lib/actions/trash.ts`, `src/app/(app)/clients/[clientId]/contacts/trash/page.tsx`, `src/components/contacts-tabs.tsx`, `src/components/trash-contact-button.tsx`, `src/components/erase-contacts-dialog.tsx`, `tests/unit/actions/trash.test.ts`, `tests/e2e/trash.spec.ts`
- Modify: `src/lib/actions/contacts.ts` (remove `deleteContact`), contact page, `src/lib/pipelines/board.ts`, `src/components/board-card.tsx`, deal page, pipelines page (contact embed), `tests/unit/actions/contacts.test.ts`
- Delete: `src/components/delete-contact-button.tsx`

**Interfaces:**
- Consumes: Task 21 RPCs; `getClientTeam`, `getAgencyRole(agencyId?: number)` (20; pass the client's `agency_id`).
- Produces:
  - `trashContacts(clientId: number, ids: number[]): Promise<ActionResult<{ trashed: number }>>`, `restoreContacts(clientId: number, ids: number[]): Promise<ActionResult<{ restored: number; skippedMerged: number }>>`, `eraseContacts(clientId: number, ids: number[], withDeals: boolean): Promise<ActionResult<{ contacts: number; deals: number; ghlLeft: string[] }>>` (ids 1–500 each).
  - `BoardCard.contactInTrash: boolean` (a deal with `contact_id` whose embed came back null); card and deal page show "Contact in trash".
  - Contacts tabs: All, Trash (Task 38 adds Duplicates). Trash page: 50 per page (`?page=`), columns name, email, phone, deleted by (team email), deleted on, "Deleted permanently after <date>", "Merged into <name>"; Restore (members); Delete permanently (owners/admins only, `getAgencyRole(client.agency_id)`).
  - Erase dialog: names the contact, lists its deals, checkbox "Also delete these N deals" off by default with the hint from §7.10, the "Trifecta never deletes in GHL…" sentence with the GHL id when mapped.

- [ ] **Step 1: Write failing tests:**

```ts
test("trashContacts maps CR006 to 'Only owners and admins can do this.'", ...)
test("eraseContacts sends p_with_deals and returns ghlLeft", ...)
test("restoreContacts reports skipped merged contacts", ...)
```

`tests/e2e/trash.spec.ts` (own owner member + TOTP): create client and contact "Trash Test" with a task and a deal → Move to trash (dialog names the contact) → contact gone from the list, deal card shows "Contact in trash" → Trash tab shows "Deleted permanently after <today+30>" → Restore → contact back and its task in My tasks → Move to trash again → Delete permanently with deals unchecked → gone from Trash, deal on the board without a contact. Esc closes each dialog and returns focus to its button.

- [ ] **Step 2:** Run `npm test -- trash && npm run test:e2e -- trash`; expected FAIL.
- [ ] **Step 3:** Implement actions, tabs, Trash page, buttons and dialogs.
- [ ] **Step 4:** Run the same; expected PASS. `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat(ui): contact trash, restore and permanent delete`.

---

### Task 24: Team and Audit log screens, role-aware UI

**Type:** UI (Playwright) + logic (Vitest). **Spec:** §7.9 Team screen, Audit log, AC 6–7; §8.1 (staff Settings read-only, no client creation). **Pre-flight:** A19–A27; rulings PF7, TR4 (access is per client; per-deal scoping is not in these tasks), TR5. Runs after Task 20 and after the Proposal Generator's branded invite template is in `supabase/templates/` (`waitForTokenLink` parses that email).

**Files:**
- Create: `src/app/(app)/agency/team/page.tsx`, `src/app/(app)/agency/audit/page.tsx`, `src/lib/actions/team.ts`, `src/components/{team-table,invite-member-form,client-checklist}.tsx`, `src/lib/audit/diff.ts`, `tests/unit/actions/team.test.ts`, `tests/unit/audit/diff.test.ts`, `tests/e2e/team.spec.ts`
- Modify:
  - `src/lib/data/team.ts`, `tests/unit/data/team.test.ts` (A24)
  - Nav (A23): `src/components/app-sidebar.tsx:15,67`: the Agency group gains Team (`/agency/team`) and Audit log (`/agency/audit`) after Plans and prices, behind the existing `offer` prop (owner or admin somewhere, computed at `src/app/(app)/layout.tsx:18`). The prop keeps its name (the funding plan's Tasks 17 and 29 edit the same group); its comment at `:15` lists the three items. `TopBar`'s mobile nav reuses `SidebarContent`, so it needs no change; `tests/unit/app-layout.test.ts` checks only the prop and stays as it is.
  - Clients and landing: `src/app/(app)/clients/page.tsx:17-22` (no "New client" link for staff; staff empty state), `src/app/(app)/clients/new/page.tsx` (`notFound()` for staff), `src/app/(app)/hq/page.tsx:41` (staff empty state, A22)
  - Read-only settings (A21): `src/app/(app)/clients/[clientId]/settings/{fields,pipelines,locations,tags,ghl}/page.tsx` and the editors they render: `src/components/fields-editor.tsx`, `pipeline-editor.tsx` (with `name-form.tsx` and `delete-stage-button.tsx`), `locations-editor.tsx`, `tags-editor.tsx`, `ghl-connection.tsx`. `settings/sync` is not changed.
  - E2E helpers and specs (A20): `tests/e2e/users.ts` (`:176`, `:286`, `:310`, `:347`), `tests/e2e/agency-os.spec.ts:19`, `tests/e2e/hq.spec.ts:27,149`, `tests/e2e/demo-badge.spec.ts:25,52`, `tests/e2e/proposals.spec.ts:38`
  - Demo (A26; `docs/demo.md` "The rule"): `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `tests/unit/scripts/demo-data.test.ts`, `docs/demo.md`

**Interfaces:**
- Consumes (Task 20): `inviteToAgency`, `Role`, `ROLES`, `TeamMember`, `emailsById` (`src/lib/team/users.ts`); `requireAgencyAdmin`, `ADMIN_ONLY`, `CODE_MESSAGES` through `dbFailure` (`common.ts`); `getAgencyRole`, `getMemberRoles`, `canManageBilling` (`load.ts`); `getClientTeam` (`src/lib/data/team.ts`); `set_member_role`, `set_client_assignments`, `remove_member`, `add_agency_member`; `fakeAdmin()` (`tests/unit/team/fake-admin.ts`). Task 19: admin-only `clients_insert`/`clients_update` and settings write policies.
- Produces:
  - `src/lib/actions/team.ts` (`"use server"`). Of the Team & roles files, only this one and `src/lib/data/team.ts` import `@/lib/supabase/admin` (A24; the funding plan's ruling 54 lists them); pages read through them.
    - `inviteMember(input: { email: string; role: Role; clientIds: number[] }): Promise<ActionResult<{ memberId: number | null; emailSent: boolean }>>` (A19): `requireAgencyAdmin`, then `inviteToAgency(createAdminSupabase(), { agencyId, email, role, clientIds: role === "staff" ? clientIds : [], actor: userId })`; no `redirectTo` (ruling 50, PF7); a thrown database error goes through `dbFailure` (`CR007`, `CR012`, `23505`, …). When `emailError` is set, the member stays and the action returns `{ ok: false, error }`: `over_email_send_rate_limit` → "Too many invite emails were sent. Try again in an hour."; `email_address_not_authorized` → "The mail sender cannot reach this address. Set up custom SMTP (docs/go-live.md)."; any other code → "The invite email did not go out. Invite again to resend."
    - `changeMemberRole(input: { memberId: number; role: Role; clientIds?: number[] })`, `setAssignments(input: { memberId: number; clientIds: number[] })`, `removeMember(memberId: number)`, each `Promise<ActionResult<{ memberId: number }>>`, calling the Task 20 RPCs with the session's client.
  - `src/lib/data/team.ts` gains `getAgencyTeam(): Promise<{ agencyId: number; members: { memberId: number; userId: string; email: string; role: Role; clientIds: number[]; confirmed: boolean }[] }>` (A24): the agency from `requireAgencyAdmin`; members and assignments read through RLS; emails and `confirmed` (`email_confirmed_at` set) through the service role after that read. It returns `agencyId` so the pages list that agency's clients only (a member of two agencies sees both agencies' clients in `getClients()`).
  - Team page `/agency/team` (A25): `notFound()` unless `getAgencyRole()` is owner or admin. Heading "Team"; `TeamTable` lists email, role and assigned clients ("All clients" for owners and admins); the button "Invite member" opens `InviteMemberForm`: email, a role select that lists Owner only when the caller is an owner, and `ClientChecklist` (the agency's clients) shown for Staff only. A member who never accepted shows "Invite sent" and an "Invite again" button that re-submits `inviteMember` with their email, role and clients. Change role (moving to Staff asks for clients), Assign clients and Remove use the other three actions. Every form has `method="post"`; Esc closes each dialog and returns focus to its button.
  - `auditDiff(before: Json | null, after: Json | null): { field: string; from: string; to: string }[]` in `src/lib/audit/diff.ts` (ignores `id`, `client_id`, `created_at`, `updated_at`).
  - Audit log page `/agency/audit`: `notFound()` unless `getAgencyRole()` is owner or admin; reads `audit_log` through RLS. URL params (ids, enums and dates only): `member` (user id), `client` (id), `area` (A27: `all`, the default, every action; `team` → `member.%`; `settings` → `settings.%`, `client.%`, `ghl.%`), `from`, `to` (`YYYY-MM-DD`), `page`; 50 per page, newest first. A row shows time, actor (email from `getAgencyTeam()`; "System" for a null actor; "Former member" for a user no longer on the team), action and object; a `settings.*` row expands to `auditDiff` lines "field: old → new". Tasks 21, 35 and 32 add the areas Contacts (`contacts.%`), Exports (`export.%`) and Bulk (`bulk.%`) when their rows exist; the "All" default keeps the funding plan's `grant.`, `lender.` and `money.` rows visible.
  - Staff with no client (not owner or admin of any agency: `!canManageBilling(await getMemberRoles())`) see `<EmptyState icon={Building2} title="No clients are assigned to you yet">Ask an owner or admin.</EmptyState>` on `/clients` and on `/hq`, where sign-in lands (A22); owners and admins keep today's empty states. `/clients/new` is `notFound()` and the "New client" link is hidden for the same condition.
  - Read-only settings (A21): each editor takes `readOnly: boolean` and then shows values as text with no inputs or buttons; each of the five pages passes `readOnly = !canManageBilling(await getMemberRoles(), client.agency_id)` (the settings layout's existing check, `settings/layout.tsx:7`; both reads are cached per request). Settings → Sync stays usable by assigned staff (§8.1: start or cancel GHL sync jobs).
  - `tests/e2e/users.ts` (A20): `createMember(email: string, { role = "owner", clientIds = [] }: { role?: Role; clientIds?: number[] } = {}): Promise<{ email: string; password: string; createdAgencyId: number | null }>` (`:286`); `addMemberToAgency(email: string, agencyId: number, role: "admin" | "staff", clientIds: number[] = [])` (`:176`); `addToSingleAgency(email: string, clientIds: number[])` (`:310`); `seedAgencyWhereStaff(email)` (`:347`) assigns its client "HQ Delta"; all write the membership through `rpc("add_agency_member", { …, p_actor: null })`. New `assignClients(email: string, clientIds: number[]): Promise<void>`: service-role insert into `client_assignments` (agency from each client, `on conflict do nothing`), for specs whose client is created after the member. Never assign e2e staff to an `ai-agency` client.
  - Specs (A20): `agency-os.spec.ts:19` → `createMember(staffEmail, { role: "staff" })`, then `assignClients(staffEmail, [<the spec's client>])` once that client exists, before the staff steps (`:135` loads its Settings to prove there is no Billing tab). `hq.spec.ts:27`: after `seedHqClients`, `assignClients(staffEmail, [alpha, beta, gamma])`, so the staff tiles at `:88` are unchanged; `hq.spec.ts:149` keeps "Delta is reachable as staff" through `seedAgencyWhereStaff`. `demo-badge.spec.ts`: create `PLAIN_CLIENT` first, then `createMember(plainEmail, { role: "staff", clientIds: [plainClientId] })` (`:25`) and `addToSingleAgency(demoEmail, [plainClientId])` (`:52`). `proposals.spec.ts:38`: `assignClients(staffEmail, [<the spec's client>])` once it exists, so the staff checks test the role.
  - Demo (A26): `scripts/demo-data.ts` adds a fictional staff member `demo-staff@trifecta.test` assigned to two demo clients, never the `ai-agency` client; `scripts/seed-demo.ts` deletes and re-creates them on every run as it does the demo owner (`:6-22`), with the membership through `add_agency_member`; `docs/demo.md` lists the login.

- [ ] **Step 1: Write the failing tests:**

```ts
// tests/unit/audit/diff.test.ts
test("auditDiff lists changed fields only", () => expect(auditDiff({ name: "A", position: 1, updated_at: "x" }, { name: "B", position: 1, updated_at: "y" })).toEqual([{ field: "name", from: "A", to: "B" }]));
// tests/unit/actions/team.test.ts (fake-supabase for the session; fakeAdmin behind a vi.mock of @/lib/supabase/admin)
test("inviteMember refuses a staff caller before the admin API is called", ...)   // error ADMIN_ONLY; fakeAdmin calls empty
test("inviteMember adds an existing account without sending an email", ...)      // { ok: true, data: { memberId: 9, emailSent: false } }
test("inviteMember sends no redirectTo", ...)                                     // inviteUserByEmail called with [email] only
test("inviteMember sends no client ids for owners and admins", ...)               // rpc add_agency_member p_client_ids []
test("inviteMember reports a failed email and keeps the member", ...)             // over_email_send_rate_limit → error "Too many invite emails were sent. Try again in an hour."; no deleteUser
test.each([
  ["email_address_not_authorized", "The mail sender cannot reach this address. Set up custom SMTP (docs/go-live.md)."],
  ["unexpected_failure", "The invite email did not go out. Invite again to resend."],
])("inviteMember maps the Auth error %s", ...)
test("changeMemberRole shows the CR012 and CR011 messages", ...)
// tests/unit/data/team.test.ts
test("getAgencyTeam lists every member of the administered agency with email, role, client ids and confirmed", ...)
// tests/unit/scripts/demo-data.test.ts
test("the demo staff member is assigned to two demo clients and never to the ai-agency client", ...)
```

`tests/e2e/team.spec.ts` (`test.describe.serial`; own admin member, `createMember(adminEmail, { role: "admin" })`, with TOTP):
1. Admin → Team: heading "Team", button "Invite member"; the role select has no Owner option.
2. Admin creates clients "E2E Team A" and "E2E Team B" (New client form) and renames a pipeline of "E2E Team A" in Settings.
3. Admin invites `e2e-team-staff@example.com` as Staff with "E2E Team A" checked → the row shows "Invite sent" → `clearMail`, "Invite again" → `waitForTokenLink` reads the second email → staff sets a password and enrolls TOTP → lands on `/hq` → `/clients` shows only "E2E Team A" and no "New client" → Settings → Fields shows no edit controls; Settings → Sync shows the control that starts a sync.
4. `e2e-team-zero@example.com` (`createMember(..., { role: "staff" })`, TOTP) signs in → `/hq` and `/clients` both show "No clients are assigned to you yet" and "Ask an owner or admin." (`staff with no assignment sees the empty state`, Review Focus 1).
5. Admin → Audit log, Area = Team → `member.invited` rows for step 3; Area = Settings → the pipeline rename expands to "name: <old> → <new>".

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/team.test.ts tests/unit/audit/diff.test.ts tests/unit/data/team.test.ts tests/unit/scripts/demo-data.test.ts` and `npx playwright test tests/e2e/team.spec.ts`. Expected: FAIL (modules and pages missing).
- [ ] **Step 3: Implement** the actions, `getAgencyTeam`, pages, nav, empty states, read-only settings, the e2e helper and spec changes, and the demo staff member.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint && npm test`, `npm run test:e2e` (the whole suite: the A20 specs, `auth.spec.ts:90` through `add-member` and the branded invite template, `team.spec.ts`) and `npm run demo:reset`. Expected: PASS; record the pass counts per suite and that `npm run demo:reset` finished.
- [ ] **Step 5: Commit** `git add "src/app/(app)/agency/team/page.tsx" "src/app/(app)/agency/audit/page.tsx" src/lib/actions/team.ts src/lib/data/team.ts src/lib/audit/diff.ts src/components/team-table.tsx src/components/invite-member-form.tsx src/components/client-checklist.tsx src/components/app-sidebar.tsx "src/app/(app)/clients/page.tsx" "src/app/(app)/clients/new/page.tsx" "src/app/(app)/hq/page.tsx" "src/app/(app)/clients/[clientId]/settings/fields/page.tsx" "src/app/(app)/clients/[clientId]/settings/pipelines/page.tsx" "src/app/(app)/clients/[clientId]/settings/locations/page.tsx" "src/app/(app)/clients/[clientId]/settings/tags/page.tsx" "src/app/(app)/clients/[clientId]/settings/ghl/page.tsx" src/components/fields-editor.tsx src/components/pipeline-editor.tsx src/components/name-form.tsx src/components/delete-stage-button.tsx src/components/locations-editor.tsx src/components/tags-editor.tsx src/components/ghl-connection.tsx tests/unit/actions/team.test.ts tests/unit/audit/diff.test.ts tests/unit/data/team.test.ts tests/e2e/team.spec.ts tests/e2e/users.ts tests/e2e/agency-os.spec.ts tests/e2e/hq.spec.ts tests/e2e/demo-badge.spec.ts tests/e2e/proposals.spec.ts scripts/demo-data.ts scripts/seed-demo.ts tests/unit/scripts/demo-data.test.ts docs/demo.md`, then `git commit -m "feat(ui): team management with one invite path, client assignment, audit log and read-only settings for staff"`.

---

### Task 25: Contact filter v2 and segment ownership

**Type:** DB (pgTAP) + logic (Vitest). **Spec:** §7.1 filter format v2, new fields, `p_q`; §6.2 `segments`; §7.1 AC 2, 4–8.

**Files:**
- Create: migration `segments_v2`, `supabase/tests/segments_v2.test.sql`, `tests/unit/segments/schema.test.ts`
- Modify: `src/lib/segments/schema.ts`, `supabase/tests/segments.test.sql` (3-arg calls; ruling 26 expectations; day cap now rejects), `supabase/tests/access.test.sql` (segments fixtures get `created_by`)

**Interfaces:**
- Produces (zod, `src/lib/segments/schema.ts`):
  - `MAX_GROUPS = 10`, `MAX_CONDITIONS = 20`, `MAX_DAYS = 100_000`.
  - `SegmentCondition` fields: existing, plus `owner` (`eq`/`neq` uuid or `"me"`, `is_empty`, `not_empty`), `location_id` and `company_id` (`eq`/`neq` positive int, `is_empty`, `not_empty`), `consent.<sms|email|voice>.<marketing|transactional>` (`eq`/`neq` `"granted" | "revoked" | "not_recorded"`), `opportunity` (`has`/`has_none`, value `{ pipeline_id?, stage_id?, status? }` with ≥1 key), `last_activity_at` (`older_than_days`, `newer_than_days`, `gte`, `lte`).
  - `segmentFilterSchema = { all: SegmentCondition[] } | { any: { all: SegmentCondition[] }[] }`; `type SegmentFilter`. Pack schema keeps passing.
- Produces (SQL):
  - `private.like_escape(p text) returns text` — escapes `\`, `%`, `_` for `ilike ... escape '\'` (the spec's `likeLiteral`; it does not exist yet, so it is defined here, `immutable`, granted to `authenticated`). Used by Tasks 27, 28.
  - `public.contacts_in_segment(p_client_id bigint, p_filter jsonb, p_q text default null) returns setof public.contacts` — drop the 2-arg version first. Adds: `c.deleted_at is null`; v2 groups and limits (`22023`); ruling 26 (empty string is missing for every field); day value > 100,000 is invalid (`22023`, no clamp); new fields per spec table (`"me"` → `auth.uid()`; location/company id must belong to the client; consent uses the latest row by `captured_at desc, id desc`, none = `not_recorded`; `opportunity has` = one deal matching every key, stage must belong to the given pipeline; `last_activity_at` = newest activity of type note, call, sms, email or stage_change, else `created_at`). `p_q` (trimmed, ≤200 chars, null or blank = no search): `ilike` on first name, last name, email and `first_name || ' ' || last_name` using `private.like_escape`; when the text has ≥4 digits, those digits inside `phone`.
  - `segments.created_by uuid` (FK auth.users set null, indexed), `segments.view jsonb not null default '{}'`; insert/update/delete policies exactly as §6.2.

- [ ] **Step 1: Write failing tests.** pgTAP:

```sql
select is(pg_temp.ids($${"any":[{"all":[g1]}, {"all":[g2]}]}$$), array[:c1, :c2, :c3], 'two OR groups return the union with no duplicate rows');
select is(pg_temp.ids($${"all":[{"field":"consent.sms.marketing","op":"eq","value":"revoked"}]}$$), array[:revokedLatest], 'consent uses the latest row');
select is(pg_temp.ids($${"all":[{"field":"opportunity","op":"has","value":{"pipeline_id": :install, "status":"open"}}]}$$), array[:openInstall], 'has an open Install deal ignores a contact whose only Install deal is won');
select throws_ok(pg_temp.q($${"all":[{"field":"opportunity","op":"has","value":{"pipeline_id": :install, "stage_id": :serviceStage}}]}$$), '22023', null, 'stage of another pipeline is invalid');
select ok(:neverTouched = any(pg_temp.ids($${"all":[{"field":"last_activity_at","op":"older_than_days","value":300}]}$$)), 'no activity in 300 days includes a contact never touched');
select ok(not (:importOnly = any(pg_temp.ids(...newer_than_days 300...))), 'import and system activities do not count');
select is(pg_temp.ids_as(:SA, $${"all":[{"field":"owner","op":"eq","value":"me"}]}$$), array[:ownedBySA], 'owner "me" resolves to the caller');
select throws_ok(pg_temp.q(<location of client B>), '22023', null, 'a location of another client is invalid');
select throws_ok(pg_temp.q(<11 groups>), '22023', null, 'more than 10 groups is invalid');          -- and 21 conditions, and older_than_days 100001
select ok(not (:emptyEmail = any(pg_temp.ids($${"all":[{"field":"email","op":"neq","value":"x"}]}$$))), 'ruling 26: an empty email matches only is_empty');
select is(pg_temp.ids($${"all":[]}$$) && array[:trashed, :otherClient], false, 'a segment never returns a trashed contact or another client''s contact');
select is(pg_temp.ids_q('312-555-0142'), array[:chi], 'p_q digits find +13125550142');
select is(pg_temp.ids_q('50%'), array[:literalPercent], 'p_q percent is literal');
select is(pg_temp.ids_q('ana lop'), array[:anaLopez], 'p_q first and last name');
-- as SA: update segments set name='x' where id=:packSegment -> 0 rows; where id=:Dsegment -> 0 rows; own -> 1 row; as D any -> 1 row
select throws_ok($$insert into segments (client_id, name, created_by) values (:A, 's', :D)$$, '42501', null, 'staff cannot insert a segment as someone else');  -- also created_by null
```

Vitest: `v1 {all} filter still parses`; `every pack segment still validates` (`loadAllPacks`); `11 groups fail`; `owner "me" passes, owner "bob" fails`; `opportunity has {} fails`; `consent value "maybe" fails`; `older_than_days 100001 fails`.

- [ ] **Step 2:** Run `npm run test:db && npm test -- segments packs`; expected FAIL.
- [ ] **Step 3:** Implement the migration and the schema. `npm run gen:types`.
- [ ] **Step 4:** Run the same; PASS.
- [ ] **Step 5:** Commit `feat(db): segment filters v2 with OR groups, new fields and search`.

---

### Task 26: Contact list — sort, paging, columns, builder and segments

**Type:** UI (Playwright) + logic (Vitest) + integration. **Spec:** §7.1 list, URL, column chooser, builder, saving; AC 1, 3, 6.

**Files:**
- Create: `src/lib/contacts/list-params.ts`, `src/lib/contacts/list-query.ts`, `src/components/contact-filter-builder.tsx`, `src/components/column-chooser.tsx`, `tests/unit/contacts/list-params.test.ts`, `tests/unit/actions/list-contacts.test.ts`, `tests/integration/session.ts`, `tests/integration/contact-list.test.ts`, `tests/e2e/contact-list.spec.ts`
- Modify: `src/lib/actions/contacts.ts` (add `listContacts`, `countContacts`, `findCompanies`; remove `searchContacts`), `src/lib/actions/segments.ts` (`saveSegment` v2, add `updateSegment`, `deleteSegment`; remove `listSegmentContacts`), `src/lib/contacts/search.ts` (remove `contactSearchFilter`; keep `toListRow`, `TAG_FILTER`), `src/components/contact-list.tsx`, `src/components/contact-table.tsx`, contacts page, `tests/unit/actions/{contacts,segments}.test.ts`, `tests/unit/contacts/search.test.ts`

**Interfaces:**
- Consumes: `contacts_in_segment` 3-arg, `SegmentFilter` (25); `getClientTeam` (20).
- Produces:
  - `CONTACT_COLUMNS = ["name","email","phone","owner","source","location","company","tags","created_at","updated_at"] as const` plus `custom.<key>`; default `["name","email","phone","tags"]`.
  - `type ContactSort` = each of `name | email | phone | source | created_at | updated_at`, optionally prefixed `-`. `name` orders last name, first name, id (nulls last); every sort breaks ties on id.
  - `parseContactListParams(query: Record<string, string | string[] | undefined>, customKeys: string[]): { segmentId: number | null; columns: string[]; sort: ContactSort; size: 25 | 50 | 100; page: number }` — params `segment`, `cols`, `sort`, `size`, `page`; unknown values fall back to defaults. A legacy `tag` param becomes the initial unsaved filter `{ all: [{ field: "tags", op: "contains", value: tag }] }`.
  - `buildContactListQuery(supabase: SupabaseClient<Database>, input: { clientId: number; filter: SegmentFilter; q: string; sort?: ContactSort; count?: "exact" })` — the one query builder; `listContacts`, `countContacts`, the export (35) and the integration test use it. Embeds `locations(name)`, `companies(name)`.
  - `listContacts(input: { clientId: number; segmentId?: number; filter?: SegmentFilter; q: string; sort: ContactSort; page: number; size: 25 | 50 | 100 }): Promise<ActionResult<{ rows: ContactRow[]; total: number }>>`, `ContactRow = ContactListRow & { owner_user_id: string | null; location: string | null; company: string | null; created_at: string; updated_at: string; custom: Record<string, Json> }`.
  - `countContacts(input: { clientId: number; filter: SegmentFilter; q: string }): Promise<ActionResult<{ total: number }>>` (`count: "exact", head: true`; builder debounces 400 ms).
  - `findCompanies(clientId: number, q: string): Promise<ActionResult<{ id: number; name: string }[]>>` (≤20, for the builder's company search).
  - `saveSegment(input: { clientId: number; name: string; filter: SegmentFilter; view: { columns: string[]; sort: ContactSort } })` — dry run `contacts_in_segment(...)` with limit 0 first; `22023` → "This filter is not valid for this client's fields." and no insert; sets `created_by = userId`. `updateSegment(input: { clientId; id; name?; filter?; view? })`, `deleteSegment(clientId: number, id: number)`. `23505` → "A segment with this name already exists."
  - Pack segments (created_by null) show "From the <pack name> pack" and no edit controls for staff.
  - Owner column: the member's email from `getClientTeam`; an owner who cannot reach the client any more shows "<email> (no access)" (email via `emailsById`).
  - Integration helper `tests/integration/session.ts`: `memberClient(opts: { role: Role; clientIds?: number[] }): Promise<{ db: SupabaseClient<Database>; userId: string }>` (aal2 session via TOTP, reusing `tests/e2e/users.ts`); `seedContacts(clientId: number, n: number, make?: (i: number) => Partial<TablesInsert<"contacts">>): Promise<void>` (service role, chunks of 1,000). Tasks 27, 29, 33–35, 38–39 use them.

- [ ] **Step 1: Write failing tests:**

```ts
test("defaults", () => expect(parseContactListParams({}, [])).toEqual({ segmentId: null, columns: ["name","email","phone","tags"], sort: "name", size: 25, page: 0 }));
test("drops unknown columns and sizes", () => expect(parseContactListParams({ cols: "name,custom.system_age,bogus", size: "30" }, ["system_age"])).toMatchObject({ columns: ["name","custom.system_age"], size: 25 }));
test("listContacts sends search text in the rpc body, never in a URL or log", ...) // rpc args include p_q; console.error spy never contains "needle"
test("listContacts '-name' orders last_name desc, first_name desc, id desc", ...)
test("saveSegment dry-runs the filter and refuses 22023 without inserting", ...)
test("saveSegment stores view and created_by", ...)
// integration
test("10,000 contacts sorted by name return pages in order", async () => { /* seedContacts 10,000; owner memberClient; 100 pages of 100 via buildContactListQuery; concatenation is sorted and has 10,000 unique ids */ });
```

`tests/e2e/contact-list.spec.ts` (own owner member): seed 30 contacts (some tagged "Maintenance member", activity dates set with SQL) → builder: "Tag is Maintenance member" AND "Last activity older than 300 days" → live count shown → Save as segment "Lapsed members" → reopen → same rows, columns and sort; `expect(page.url()).not.toContain("Maintenance")`; sort by name ascending and descending across pages (size 25); column chooser adds Source and moves it up with the keyboard; an invalid filter (custom field deleted in another tab) shows the plain error on its row.

- [ ] **Step 2:** Run `npm test -- contacts segments && npm run test:int -- contact-list && npm run test:e2e -- contact-list`; expected FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same; PASS. `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat: contact smart lists with builder, sorting, paging and columns`.

---

### Task 27: Global search (Ctrl K)

**Type:** DB (pgTAP) + logic (Vitest) + integration + UI (Playwright). **Spec:** §7.5.

**Files:**
- Create: migration `search_records`, `supabase/tests/search_records.test.sql`, `src/lib/actions/search.ts`, `src/components/command-palette.tsx`, `tests/unit/actions/search.test.ts`, `tests/integration/search.test.ts`, `tests/e2e/search.spec.ts`
- Modify: `src/app/(app)/layout.tsx` (top-bar trigger and palette), `src/app/(app)/clients/[clientId]/layout.tsx` (passes the client id as default scope)

**Interfaces:**
- Consumes: `private.like_escape` (25); `memberClient`, `seedContacts` (26).
- Produces:
  - `public.search_records(p_q text, p_client_id bigint default null) returns table(kind text, id bigint, client_id bigint, client_name text, title text, detail text, contact_id bigint, opportunity_id bigint)` — invoker; filters `deleted_at is null` and `client_id` (when given); fewer than 2 characters → no rows; up to 8 per kind; contacts by "first last", email, or (≥4 digits) digits inside the E.164 phone; deals by name; tasks by title, open first. Digit extraction and escaping live here only.
  - `globalSearch(input: { q: string; clientId: number | null }): Promise<ActionResult<{ results: SearchResult[] }>>`; `SearchResult = { kind: "contact" | "opportunity" | "task"; id: number; clientId: number; clientName: string; title: string; detail: string | null; href: string }`; `q` trimmed, 2–100 characters, otherwise empty results without a DB call. `href`: contact page, deal page, a task's contact or deal page, else `/tasks`.
  - Palette: shadcn `Command`; Ctrl K and Cmd K from every app page; 250 ms debounce; scope "This client" (default inside a client) / "All my clients" (default elsewhere); client name shown in All mode; Esc restores focus to the element that had it.

- [ ] **Step 1: Write failing tests:**

```sql
select is(pg_temp.titles('312-555-0142', :A), array['Chi Contact'], 'dashes');  -- also '(312) 555-0142', '3125550142'
select is(pg_temp.titles('555', :A), '{}'::text[], 'fewer than 4 digits do not match phones');
select is(pg_temp.titles('50%', :A), array['50% off deal'], 'percent is literal');
select is(pg_temp.kinds_as(:SA, 'shared', null), array['contact:A'], 'staff on A never sees B');
select is(pg_temp.count_as(:S0, 'shared', null), 0, 'staff with no assignment finds nothing in All my clients');  -- Review Focus 1
select is(pg_temp.titles('Trashy', :A), '{}'::text[], 'trashed contacts and their tasks are not returned');
select is(pg_temp.count_kind('common', :A, 'contact'), 8, 'at most 8 results per kind');
```

```ts
test("one character makes no database call", ...)
test("the query never reaches console.error on failure", ...)
// integration
test("finds a contact by phone in under 1 second among 10,000", async () => { /* seed 10,000; warm up once; median of 3 calls < 1000 ms */ });
```

`tests/e2e/search.spec.ts` (own member): contact with `+13125550142` inserted with SQL (fictional 555-01xx, spec §10) → Ctrl K on the clients page opens the palette → type `312-555-0142` → ArrowDown, Enter opens the contact page → Cmd K on that page opens it again → Esc closes and focus returns → every request URL recorded with `page.on("request")` excludes `312` and `555-0142`.

- [ ] **Step 2:** Run all four suites for this task; expected FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run; PASS. `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat: Ctrl K global search across reachable clients`.

---

### Task 28: Deal filter functions, saved-view table and URL parameters

**Type:** DB (pgTAP) + logic (Vitest). **Spec:** §7.2 filter bar, server, paging, saved views; §6.1 `opportunity_views`; AC 1, 6.

**Files:**
- Create: migration `opportunity_filters`, `supabase/tests/opportunity_filters.test.sql`, `src/lib/opportunities/filter-params.ts`, `tests/unit/opportunities/filter-params.test.ts`
- Modify: `supabase/tests/access.test.sql` (opportunity_views fixtures)

**Interfaces:**
- Consumes: `private.like_escape` (25); `wallClockToIso` (`src/lib/time.ts`), `toCents` (`src/lib/money.ts`).
- Produces (TS):
  - `type DealCondition = { field: "pipeline_id" | "owner" | "status" | "stage_id" | "value_cents" | "created_at" | "closed_at" | "tags" | \`custom.${string}\`; op: "eq" | "in" | "gte" | "lte" | "lt" | "is_empty"; value?: string | number | boolean | (string | number)[] }`; `type DealFilter = { all: DealCondition[] }`; `dealFilterSchema` (zod).
  - `type DealSort` = each of `name | value | stage | created_at | closed_at`, optionally `-`; default `-created_at`.
  - `parseDealParams(query, ctx: { pipelineId: number; timeZone: string; now: Date; fields: { key: string; type: string; options: string[] | null }[] }): { filter: DealFilter; view: "board" | "list"; sort: DealSort; page: number; size: 25 | 50 | 100 }` — always adds `{ pipeline_id, eq }`; maps the §7.2 table: `owner` (`me`, `none` → `is_empty`, uuid), `status` (enum list → `in`), `stage` (ids → `in`), `min`/`max` dollars → cents, `created`/`closed` presets (`today`, `this_week`, `this_month`, `last_month`, `last_30_days`, `last_90_days`, `this_year`) or `YYYY-MM-DD..YYYY-MM-DD` → `gte` local midnight and `lt` the next local midnight, resolved at load; `tag` repeatable → `{ tags, in }`; `cf.<key>` only for dropdown, multi-select, boolean (`eq`/`in`) and `cf.<key>.min|max` for number, money, date. Invalid values and text-type fields are dropped.
  - `dealViewParams(query): URLSearchParams` — the params a saved view stores (everything except `page`).
- Produces (SQL, invoker, granted to `authenticated`):
  - `public.opportunities_matching(p_client_id bigint, p_filter jsonb, p_q text default null) returns setof public.opportunities` — whitelist + `format()`/`%L` like `contacts_in_segment`; `owner eq "me"` → `auth.uid()`; `tags in` = the live contact carries any; `p_q` matches deal name or live contact "first last" with `like_escape`; invalid → `22023`.
  - `public.opportunity_stage_totals(p_client_id bigint, p_pipeline_id bigint, p_filter jsonb, p_q text default null) returns table(stage_id bigint, deals bigint, value_cents bigint)` — every stage of the pipeline, zeros included.
  - `public.opportunity_board(p_client_id bigint, p_pipeline_id bigint, p_filter jsonb, p_q text default null, p_per_stage int default 20) returns setof public.opportunities` — `row_number() over (partition by stage_id order by id desc) <= p_per_stage`.
  - Table `opportunity_views` exactly as §6.1 with its policies.

- [ ] **Step 1: Write failing tests:**

```sql
select is(pg_temp.totals(:sales, <owner me, status open, value_cents gte 500000, created this month>), pg_temp.raw_sums(...), 'stage totals equal a direct SQL sum over the same filter');
select is((select count(*) from opportunity_stage_totals(:A, :sales, :none, null) where deals = 0), 2::bigint, 'empty stages return zero rows');
select is(pg_temp.board_counts(:A, :sales), '{20,20,3}', 'board returns at most 20 per stage, newest first');
select throws_ok(pg_temp.match($${"all":[{"field":"custom.notes","op":"eq","value":"x"}]}$$), '22023', null, 'a text custom field is not a filter');
select is(pg_temp.names_q('garcia'), array['Garcia install','Water heater (Ana Garcia)'], 'search matches deal name or contact name');
select is(pg_temp.names($${"all":[{"field":"custom.lost_reason","op":"eq","value":"Financing declined"}]}$$), array['Lost deal'], 'filter by lost reason');
select is((select count(*) from opportunities_matching(:A, <pipeline_id = :pipelineOfB>, null)), 0::bigint, 'another client''s pipeline returns nothing');
-- opportunity_views: staff updates own (1 row), not D's (0 rows); D updates any; duplicate name -> 23505
```

```ts
test("owner=me&status=open&min=5000&created=this_month in America/Chicago", () =>
  expect(parseDealParams({ owner: "me", status: "open", min: "5000", created: "this_month" }, ctx).filter.all).toEqual([
    { field: "pipeline_id", op: "eq", value: 7 }, { field: "owner", op: "eq", value: "me" }, { field: "status", op: "in", value: ["open"] },
    { field: "value_cents", op: "gte", value: 500000 },
    { field: "created_at", op: "gte", value: "2026-10-01T05:00:00.000Z" }, { field: "created_at", op: "lt", value: "2026-11-01T05:00:00.000Z" }]));
test("an explicit range ends at the next local midnight", ...)
test("cf on a text field is dropped, so no free text reaches the filter", ...)
test("status=bogus is dropped", ...)
test("dealViewParams drops page", ...)
```

- [ ] **Step 2:** Run `npm run test:db && npm test -- opportunities`; expected FAIL.
- [ ] **Step 3:** Implement. `npm run gen:types`.
- [ ] **Step 4:** Run the same; PASS.
- [ ] **Step 5:** Commit `feat(db): deal filters, stage totals, board paging and saved views`.

---

### Task 29: Deal board and list — filters, search, totals, paging and saved views

**Type:** UI (Playwright) + integration. **Spec:** §7.2; AC 1–5.

**Files:**
- Create: `src/lib/opportunities/board-query.ts`, `src/lib/actions/deals.ts`, `src/lib/actions/views.ts`, `src/components/{deal-filter-bar,deal-list,saved-views}.tsx`, `tests/integration/deal-paging.test.ts`, `tests/e2e/deal-filters.spec.ts`
- Modify: `src/app/(app)/clients/[clientId]/pipelines/page.tsx` (remove `DEAL_LIMIT`), `src/components/pipeline-board.tsx`, `src/lib/pipelines/board.ts`

**Interfaces:**
- Consumes: Task 28 functions and TS; `memberClient` (26).
- Produces:
  - `board-query.ts`: `boardQuery(db, input: { clientId; pipelineId; filter: DealFilter; q: string })`, `moreQuery(db, input & { stageId: number; beforeId: number })` (`opportunities_matching` + `.eq("stage_id")`, `.lt("id", beforeId)`, `order id desc`, limit 20), `listQuery(db, input & { sort: DealSort; page: number; size: number })` (`count: "exact"`; stage sort follows stage position, then id). Shared by actions and the integration test.
  - `type StageTotal = { stage_id: number; deals: number; value_cents: number }`.
  - `loadBoard(input: { clientId: number; pipelineId: number; filter: DealFilter; q: string }): Promise<ActionResult<{ cards: BoardCard[]; totals: StageTotal[] }>>`, `loadMoreDeals(input: { clientId; pipelineId; stageId; filter; q; beforeId }): Promise<ActionResult<{ cards: BoardCard[] }>>`, `listDeals(input: { clientId; pipelineId; filter; q; sort: DealSort; page: number; size: 25 | 50 | 100 }): Promise<ActionResult<{ rows: DealRow[]; total: number }>>`. Filters arrive parsed (`dealFilterSchema`); `q` only in the POST body.
  - `saveView(input: { clientId: number; pipelineId: number; name: string; params: string })`, `updateView(input: { clientId: number; id: number; name?: string; params?: string })`, `deleteView(clientId: number, id: number)`; `params` is re-validated with `dealViewParams`; `created_by` from the session; `23505` → "A view with this name already exists."
  - Column header: "<N> deals · <total>" under the active filter; "Load more (<N> more)" per column, N = total − loaded.

- [ ] **Step 1: Write failing tests:**

```ts
test("2,000 deals in one stage are all reachable by Load more and by list pages", async () => {
  // seed 2,000 deals in stage S of one pipeline; owner memberClient
  // boardQuery → 20 in S; moreQuery loop until empty → 2,000 unique ids
  // listQuery size 100 → count 2,000; 20 pages → 2,000 unique ids
});
```

`tests/e2e/deal-filters.spec.ts` (own member): filter owner me, status open, min 5000, created this month → only matching cards; each header shows the count and total computed in the test from the seeded rows → open the URL in a new page → same view → search "garcia" → Garcia deals shown; `page.url()` contains no "garcia" → Save view "My open" (list layout, sort `-value`) → go to another pipeline → open the view → URL params, layout and sort restored → "Load more (N more)" appears on a stage with 25 deals and shows all 25.

- [ ] **Step 2:** Run `npm run test:int -- deal-paging && npm run test:e2e -- deal-filters`; expected FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run; PASS. Re-run `npm run test:e2e -- pipelines-tasks` (Task 12 spec still passes). `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat(ui): deal filters, search, stage totals, paging and saved views`.

---

### Task 30: `private.move_deal` — lost reason and cross-pipeline moves

**Type:** DB (pgTAP). **Spec:** §7.6 design, §7.7 moving across pipelines, §12 decision 2; AC 7.6-2, 7.6-3, 7.6-5, 7.7-1, 7.7-2.

**Files:**
- Create: migration `move_deal`, `supabase/tests/move_deal.test.sql`
- Modify: `supabase/tests/move_opportunity.test.sql` (a stage of another pipeline of the same client now moves; `CR002` = stage of another client), `supabase/tests/apply_pack.test.sql`

**Interfaces:**
- Produces:
  - `pipelines.require_lost_reason boolean not null default false` (pipelines created in Settings). `apply_pack` (`create or replace`) inserts pack pipelines with `true`. The migration backfills `true` for every pipeline whose `key` is in its client's applied pack definition (`packs.definition -> 'pipelines'` for `clients.pack_key/pack_version`).
  - `private.move_deal(p_opportunity_id bigint, p_stage_id bigint, p_lost_reason text default null, p_lost_note text default null, p_enforce_required boolean default true) returns boolean` — invoker, granted to `authenticated`; true when the deal changed stage. Rules:
    - locks the deal `for update` (`CR001` when not visible); stage `where id = p_stage_id and client_id = <deal's client>` else `CR002`; same stage → false, nothing written;
    - reason list = options of the client's opportunity field `lost_reason` of type dropdown; when that field is missing or not a dropdown, reasons are ignored and nothing is required;
    - target lost: reason = trimmed `p_lost_reason`, or the stored reason when the deal is already lost; none, `p_enforce_required` and the target pipeline requires one → `CR004`; not in the list → `CR005`; note over 500 characters → `22023`; sets `custom.lost_reason`;
    - target not lost: removes `custom.lost_reason`;
    - updates `pipeline_id`, `stage_id`, `status = kind`; `closed_at` = now when the status changes to won or lost, null when it becomes open, unchanged otherwise;
    - activity `stage_change` body `{from_stage_id, to_stage_id, from_pipeline_id, to_pipeline_id}` plus `lost_reason`, `lost_note` when set.
  - `public.move_opportunity(p_opportunity_id bigint, p_stage_id bigint, p_lost_reason text default null, p_lost_note text default null) returns void` — invoker; drop the 2-arg version; calls `move_deal(..., true)`.

- [ ] **Step 1: Write failing pgTAP tests:**

```sql
select throws_ok($$select move_opportunity(:d, :lostStage)$$, 'CR004', null, 'a requiring pipeline needs a reason');
select throws_ok($$select move_opportunity(:d, :lostStage, 'Too cheap')$$, 'CR005', null, 'a reason outside the list is refused');
select lives_ok($$select move_opportunity(:d, :lostStage, 'Financing declined', 'Bank said no')$$, 'move to lost with a reason');
select is((select custom->>'lost_reason' from opportunities where id = :d), 'Financing declined', 'reason stored');
select is((select body->>'lost_note' from activities where opportunity_id = :d order by id desc limit 1), 'Bank said no', 'note in the activity');
select lives_ok($$select move_opportunity(:d, :lostStage2)$$, 'lost to lost keeps the stored reason');
select lives_ok($$select move_opportunity(:d, :openStage)$$, 'reopen');
select ok((select not (custom ? 'lost_reason') from opportunities where id = :d), 'reopening clears custom.lost_reason');  -- the earlier activity still holds the reason
select is(pg_temp.closed_at_after(:won1, :won2), :closed_before, 'won to won keeps closed_at');  -- and set on won, null on reopen
select is(pg_temp.after_move(:d2, :installStage), row(:contact, 750000::bigint, :custom, :install, 'open')::text, 'cross-pipeline move keeps contact, value and custom, sets pipeline and status');
select is((select body->>'to_pipeline_id' from activities where opportunity_id = :d2 order by id desc limit 1), :install::text, 'activity records both pipelines');
select throws_ok($$select move_opportunity(:d, :stageOfClientB)$$, 'CR002', null, 'a stage of another client is refused');
select throws_ok($$update opportunities set stage_id = :installStage where id = :d$$, '23503', null, 'foreign keys reject a pipeline/stage mismatch without the function');  -- superuser
select lives_ok(<delete field lost_reason; move to lost with no reason on a requiring pipeline>, 'without a lost_reason dropdown field nothing is required');
select is(pg_temp.activity_count_after_move(:d, <its current stage>), 0, 'already in the stage: no change, no activity');
select is((select bool_and(require_lost_reason) from pipelines where client_id = :packClient), true, 'pack pipelines require a reason');
select throws_ok($$select move_opportunity(:d, :openStage)$$, 'CR001', null, 'unassigned staff cannot move');  -- as S0
```

- [ ] **Step 2:** Run `npm run test:db`; expected FAIL.
- [ ] **Step 3:** Write the migration. `npm run gen:types`.
- [ ] **Step 4:** Run `npx supabase db reset && npm run test:db`; PASS.
- [ ] **Step 5:** Commit `feat(db): lost reasons and moves between pipelines`.

---

### Task 31: Lost-reason dialog, Move to pipeline and the Require switch

**Type:** UI (Playwright) + logic (Vitest). **Spec:** §7.6 (dialog, Settings switch, badge, timeline), §7.7 "Move to pipeline…"; AC 7.6-1, 7.6-4.

**Files:**
- Create: `src/lib/opportunities/lost-reason.ts`, `src/components/lost-reason-dialog.tsx`, `src/components/move-pipeline-dialog.tsx`, `tests/unit/opportunities/lost-reason.test.ts`, `tests/e2e/lost-reason.spec.ts`
- Modify: `src/lib/actions/opportunities.ts`, `src/lib/actions/settings.ts`, `src/components/{pipeline-board,board-card,move-stage-form,pipeline-editor}.tsx`, deal page, settings pipelines page, `src/lib/pipelines/board.ts`, `src/lib/format.ts`, `tests/unit/{format,actions/opportunities,actions/settings}.test.ts`

**Interfaces:**
- Consumes: `move_opportunity` 4-arg, `require_lost_reason` (30); `dbFailure` CR004/CR005 messages (20).
- Produces:
  - `moveOpportunity(id: number, stageId: number, lost?: { reason: string | null; note?: string }): Promise<ActionResult<{ id: number }>>` (note ≤500).
  - `setRequireLostReason(input: { clientId: number; pipelineId: number; on: boolean }): Promise<ActionResult<{ id: number }>>` — refuses `on: true` when there is no dropdown `lost_reason` deal field.
  - `lostReasonSetup(fields: { key: string; type: string; options: string[] | null; object: string }[], pipeline: { require_lost_reason: boolean }): { options: string[] | null; required: boolean; switchDisabledReason: string | null }` — `options` null and `required` false when the field is missing or not a dropdown; `switchDisabledReason = "Add a dropdown deal field with the key lost_reason to use lost reasons."`.
  - `canMarkLost(required: boolean, reason: string | null): boolean`.
  - `BoardCard.lostReason: string | null`; the Lost badge shows it. `stageChangeText` renders "Lost: <reason>" plus the note, and "Moved from <pipeline> to <pipeline>" for cross-pipeline moves.
  - Moving to a lost stage by drag, by the card's "Move" or on the deal page opens the dialog "Why was this deal lost?"; Cancel commits nothing (ruling 33).

- [ ] **Step 1: Write failing tests:**

```ts
test("Mark lost is disabled while a required reason is missing", () => expect(canMarkLost(true, null)).toBe(false));
test("no lost_reason dropdown: no prompt and the switch explains why", () => expect(lostReasonSetup([], { require_lost_reason: true })).toEqual({ options: null, required: false, switchDisabledReason: "Add a dropdown deal field with the key lost_reason to use lost reasons." }));
test("stageChangeText shows the reason and the note", ...)
test("moveOpportunity maps CR004 and CR005 to their §9 messages", ...)
```

`tests/e2e/lost-reason.spec.ts` (own member, HVAC pack client): drag a deal to Lost → dialog → Cancel → the deal is still in its old stage and the timeline has no new entry → keyboard: card "Move" to Lost → "Mark lost" disabled → choose "Financing declined", type a note → card shows the Lost badge "Financing declined", deal timeline shows "Lost: Financing declined" with the note → deal page "Move to pipeline…" → Install + its first stage → deal in Install → Settings → Pipelines: admin turns "Require a lost reason" off for Sales.

- [ ] **Step 2:** Run `npm test -- lost-reason format opportunities settings && npm run test:e2e -- lost-reason`; expected FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run; PASS. Re-run `npm run test:e2e -- pipelines-tasks`. `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat(ui): lost-reason dialog, move to pipeline and require switch`.

---

### Task 32: Bulk run engine for contacts

**Type:** DB (pgTAP). **Spec:** §5.4, §6.1 `bulk_runs`/`bulk_run_items`, §7.3 actions and runs; AC 3, 4, 6.

**Files:**
- Create: migration `bulk_runs`, `supabase/tests/bulk_runs.test.sql`, `supabase/tests/bulk_runs_scale.test.sql`
- Modify: `supabase/tests/access.test.sql` (fixtures for both tables), `src/app/(app)/agency/audit/page.tsx` (Audit log area Bulk → `bulk.%`, Task 24 A27)

**Interfaces:**
- Consumes: `contacts_in_segment` 3-arg (25); `private.trash_contact_ids` (21); `require_client_*` (19); `private.audit` (20).
- Produces:
  - Tables `bulk_runs`, `bulk_run_items` exactly as §6.1 (select-only, accessible clients).
  - `public.bulk_run_create(p_client_id bigint, p_object text, p_action text, p_args jsonb, p_selection jsonb, p_selection_label text) returns bigint` — definer. `p_selection_label` is added to the spec's signature because `bulk_runs.selection_label` needs a source (1–100 characters, written by `selectionLabel`, Task 33). Contact actions: `add_tag` (`args.tag` 1–50 chars), `remove_tag`, `set_owner` (`args.owner_user_id` must reach the client, else `22023`), `trash` (admin, `CR006`). `p_object = 'opportunity'` raises `22023` until Task 34. Selection `{"ids": [...]}` (live contacts of the client only) or `{"segment_id": n, "q": text}` / `{"filter": {...}, "q": text}` through `contacts_in_segment`; more than 100,000 targets → `CR012` with nothing written. Trash runs write `bulk.started`.
  - `public.bulk_run_step(p_run_id bigint) returns table(status text, total int, succeeded int, failed int)` — locks the run row `for update`; not visible → `42501`; not `running` → `CR014`; caller must be the creator or an admin (`CR006`); re-checks client access (and admin for trash); next 500 pending items by `record_id`, one transaction; per item: not live (trashed or merged) → failed "Contact not found (deleted or merged)"; add_tag with the tag → done; 50 tags → failed "Already has 50 tags"; trash through `private.trash_contact_ids`; finishes the run (`done`, `finished_at`, `bulk.finished` for trash) when nothing is pending.
  - `public.bulk_run_cancel(p_run_id bigint) returns void` — creator or admin; `CR014` when not running; leaves items pending.
  - `private.purge_trash_batch` (`create or replace`): also deletes `bulk_run_items` of runs finished more than 30 days ago.

- [ ] **Step 1: Write failing pgTAP tests:**

```sql
select is(pg_temp.items(bulk_run_create(:A, 'contact', 'add_tag', '{"tag":"vip"}', '{"ids":[c1,c2,cTrashed,cOfB]}', '4 selected')), array[:c1, :c2], 'ids resolve to live contacts of the client');
select is(pg_temp.items(bulk_run_create(:A, 'contact', 'add_tag', '{"tag":"vip"}', '{"segment_id": :seg, "q": "lop"}', 'Segment: S')), pg_temp.segment_ids(:seg, 'lop'), 'segment selection equals contacts_in_segment');
select throws_ok($$select bulk_run_create(:A, 'contact', 'trash', '{}', '{"ids":[1]}', '1 selected')$$, 'CR006', null, 'staff cannot start a bulk trash');
select throws_ok(<as S0>, '42501', null, 'unassigned staff cannot create a run');
select throws_ok(<set_owner to S0 on A>, '22023', null, 'owner must reach the client');
select is(pg_temp.step(:run1200), '(running,1200,500,0)', 'first step processes 500');  -- then 1000, then done 1200
select is(pg_temp.item_error(:run, :full50), 'Already has 50 tags', 'a full contact fails with its reason, others succeed');
select is(pg_temp.item_error(:run, :trashedAfterCreate), 'Contact not found (deleted or merged)', 'a target trashed after creation fails');
select throws_ok(<delete SA assignment; as SA step>, '42501', null, 'a staff member removed from the client cannot run another step');
select throws_ok(<as other staff on A: step SA's run>, 'CR006', null, 'only the creator or an admin steps or cancels');
select throws_ok(<step a done run>, 'CR014', null, 'finished runs cannot be stepped');
select is(pg_temp.after_cancel(:run), '(cancelled,700)', 'cancel leaves the rest pending');
select is(pg_temp.audit_actions(:trashRun), array['bulk.started','bulk.finished'], 'bulk trash is audited');
select is(pg_temp.items_after_purge(:oldRun), 0, 'items of runs finished 31 days ago are purged; the run row stays');
```

`bulk_runs_scale.test.sql` (Review Focus 2): insert 100,000 contacts of A tagged `bulk` (plus activities on a tenth), as SA with `set local statement_timeout = '8s'`:

```sql
select lives_ok($$select bulk_run_create(:A, 'contact', 'add_tag', '{"tag":"x"}', '{"filter":{"all":[{"field":"tags","op":"contains","value":"bulk"},{"field":"last_activity_at","op":"older_than_days","value":30}]},"q":null}', 'Filtered list (100,000)')$$, '100,000-target run is created under an 8 s statement timeout');
select lives_ok($$select bulk_run_step(<that run>)$$, 'a 500-item step finishes under an 8 s statement timeout');
select throws_ok(<after one more contact: same create>, 'CR012', null, '100,001 targets raise CR012');
```

- [ ] **Step 2:** Run `npm run test:db`; expected FAIL.
- [ ] **Step 3:** Write the migration. `npm run gen:types`.
- [ ] **Step 4:** Run; PASS. If the scale test times out, stop and report (the §5.4 batch size and the single-statement resolution are spec decisions).
- [ ] **Step 5:** Commit `feat(db): resumable bulk runs for contacts`.

---

### Task 33: Contact selection, bulk bar, run dialog and Bulk actions log

**Type:** UI (Playwright) + logic (Vitest) + integration. **Spec:** §7.3 selecting, actions, runs, log; AC 1, 2, 5.

**Files:**
- Create: `src/lib/actions/bulk.ts`, `src/lib/bulk/label.ts` (types and labels; not a "use server" file), `src/components/bulk-bar.tsx`, `src/components/bulk-run-dialog.tsx`, `src/app/(app)/clients/[clientId]/bulk/page.tsx`, `src/app/(app)/clients/[clientId]/bulk/[runId]/page.tsx`, `tests/unit/bulk/label.test.ts`, `tests/unit/actions/bulk.test.ts`, `tests/integration/bulk-runs.test.ts`, `tests/e2e/bulk-contacts.spec.ts`
- Modify: `src/components/contact-table.tsx` (row and page checkboxes), `src/components/contact-list.tsx` ("Select all N contacts that match" banner), `src/components/client-sections.tsx` ("Bulk actions" link)

**Interfaces:**
- Consumes: Task 32 RPCs; `getClientTeam` (20); `memberClient`, `seedContacts` (26).
- Produces:
  - In `src/lib/bulk/label.ts`: `type Selection = { ids: number[] } | { segmentId: number; q: string } | { filter: SegmentFilter | DealFilter; q: string }`.
  - `selectionLabel(s: { kind: "ids"; count: number } | { kind: "segment"; name: string } | { kind: "filter"; count: number }): string` → "12 selected", "Segment: Unsold estimates", "Filtered list (2,400)". Never a filter value.
  - `startBulkRun(input: { clientId: number; object: "contact" | "opportunity"; action: string; args: Record<string, unknown>; selection: Selection; label: string }): Promise<ActionResult<{ runId: number; total: number }>>`, `continueBulkRun(runId: number): Promise<ActionResult<{ status: "running" | "done" | "cancelled"; total: number; succeeded: number; failed: number }>>`, `cancelBulkRun(runId: number): Promise<ActionResult<{ runId: number }>>`.
  - Run dialog: calls `continueBulkRun` until not running; `<progress>` plus an `aria-live="polite"` line updated at 25% steps; trash confirmation input must equal the count. Log page: action, who, when, label, total, succeeded, failed, status; a `running` run shows "Stopped at <processed> of <total>" with Resume (the same loop) and Cancel for the creator or admins. Run page: failed items with record link and reason.

- [ ] **Step 1: Write failing tests:**

```ts
test("labels never carry filter values", () => expect(selectionLabel({ kind: "filter", count: 2400 })).toBe("Filtered list (2,400)"));
test("startBulkRun shows the CR012 message", ...)
test("continueBulkRun shows the CR014 message", ...)
// integration
test("select all 2,400 matching then set owner: 2,400 succeeded, 0 failed", async () => { /* seed; create with {filter,q}; loop step; SQL count of owner = 2,400 */ });
test("two tabs stepping one run never process an item twice", async () => { /* Promise.all of two step loops; succeeded = total = 2,400 */ });
test("a stopped run resumes and finishes", async () => { /* create, step once, later loop to done; succeeded + failed = total */ });
```

`tests/e2e/bulk-contacts.spec.ts` (own owner member, plus a staff member assigned to the client): check 3 rows → Add tag "vip" → dialog completes → Bulk actions log shows one run "3 selected", 3 succeeded, 0 failed → page checkbox → banner "Select all 60 contacts that match" → Set owner → done → staff signs in: bulk bar has no "Move to trash".

- [ ] **Step 2:** Run the three suites; expected FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run; PASS. `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat(ui): bulk contact actions with a resumable run log`.

---

### Task 34: Bulk deal actions

**Type:** DB (pgTAP) + UI (Playwright) + integration. **Spec:** §7.7 Bulk; AC 1, 3–5.

**Files:**
- Create: migration `bulk_deals`, `supabase/tests/bulk_deals.test.sql`, `src/components/deal-bulk-bar.tsx`, `tests/integration/bulk-deals.test.ts`, `tests/e2e/bulk-deals.spec.ts`
- Modify: `src/components/pipeline-board.tsx` ("Select" mode: card checkboxes, `draggable` off while selecting), `src/components/deal-list.tsx` (checkboxes, "Select all N matching")

**Interfaces:**
- Consumes: `bulk_run_*` (32); `private.move_deal` (30); `opportunities_matching`, `DealFilter` (28); bulk actions and dialog (33); lost-reason dialog (31).
- Produces: `bulk_run_create`/`bulk_run_step` (`create or replace`) accept `p_object = 'opportunity'` with actions `move` (`args {stage_id, lost_reason?, lost_note?}`; stage of the client else `CR002`; lost stage on a requiring pipeline without a reason → `CR004` at creation) and `set_owner`. Selection `{"ids": [...]}` or `{"filter": DealFilter, "q": text}` through `opportunities_matching`. Each item moves through `private.move_deal(..., true)`; a deal already in the target stage is done with no activity; a deal no longer visible fails "Deal not found".

- [ ] **Step 1: Write failing tests:**

```sql
select is(pg_temp.run_to_done(<move 20 Service deals to Install stage>), '(done,20,20,0)', 'bulk move to another pipeline');
select is(pg_temp.unchanged_fields(:twentyIds), true, 'contact, value and custom kept');
select is(pg_temp.stage_change_count(:twentyIds), 20, '20 stage_change activities');
select throws_ok(<move to a lost stage of a requiring pipeline, no reason>, 'CR004', null, 'bulk move to Lost needs a reason before it starts');
select lives_ok(<as SA on A>, 'assigned staff run bulk deal actions');
select throws_ok(<as S0>, '42501', null, 'unassigned staff cannot');
select is(pg_temp.activities_for(:alreadyThere), 0, 'a deal already in the stage succeeds with no activity');
```

```ts
test("120 matching deals with page size 50 give a run of 120", ...) // listQuery page 0 size 50 shows 50; create with {filter,q} → total 120
```

`tests/e2e/bulk-deals.spec.ts` (own member): list view → page checkbox → "Select all 120 matching" → Move to pipeline Install, first stage → run done 120 → board "Select" mode → check 2 cards (drag disabled while selecting) → Set owner → done.

- [ ] **Step 2:** Run the three suites; expected FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run; PASS. `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat: bulk deal moves and owner changes`.

---

### Task 35: CSV export engine and route

**Type:** logic (Vitest) + DB (pgTAP) + integration. **Spec:** §7.4 design, format, formula injection; §8.2 items 7–8; AC 1–5.

**Files:**
- Create: `src/lib/csv/write.ts`, `src/lib/export/columns.ts`, `src/lib/export/stream.ts`, `src/app/(app)/clients/[clientId]/export/route.ts`, migration `export_begin`, `supabase/tests/export_begin.test.sql`, `tests/unit/csv/write.test.ts`, `tests/unit/export/columns.test.ts`, `tests/integration/export.test.ts`
- Modify: `src/lib/contacts/prepare-import.ts` (apply `unescapeFormula` to every text value, tag and string custom value), `tests/unit/contacts/prepare-import.test.ts`, `src/app/(app)/agency/audit/page.tsx` (Audit log area Exports → `export.%`, Task 24 A27)

**Interfaces:**
- Consumes: `buildContactListQuery` (26); `opportunities_matching`, `DealFilter` (28); `Selection` (33, `src/lib/bulk/label.ts`); `emailsById` (20); `consentsInForce` (`src/lib/consents.ts`); `private.require_client_admin` (19).
- Produces:
  - `CSV_BOM = "﻿"`; `csvCell(value: string | number | boolean | null | undefined): string` (RFC 4180 quoting); `csvLine(cells: (string | number | boolean | null | undefined)[]): string` (ends `\r\n`); `unescapeFormula(value: string): string`. Formula rule: export prefixes `'` when the cell matches `/^'*[=+\-@\t\r]/`; import removes one leading `'` when the cell matches `/^'+[=+\-@\t\r]/`. This is the spec's rule extended so a stored value that already starts with `'` before one of those characters also survives the round trip.
  - Migration: `opportunities.external_id text` (1–200 chars, partial unique `(client_id, external_id) where external_id is not null`) — the export needs it before Task 39; `public.export_begin(p_client_id bigint, p_object text, p_rows int, p_columns text[], p_selection_label text) returns void` — definer; admin (`CR006`); `p_rows > 100000` → `CR013`; writes `export.contacts` / `export.opportunities` with `after = {"rows", "columns", "selection_label"}`.
  - `contactExportColumns(defs): ExportColumn[]` (keys `first_name, last_name, email, phone, source, owner, location, company, tags, created_at, updated_at, custom.<key>, consent.<channel>.<purpose>`; the list's `name` column preselects first and last name) and `dealExportColumns(defs)` (keys `name, pipeline, stage, status, value, owner, contact_first_name, contact_last_name, contact_email, contact_phone, created_at, closed_at, external_id, custom.<key>`); `ExportColumn = { key: string; header: string }`. Values: phones E.164, tags and multi-select joined with `, `, money in dollars (`1234.50`), dates ISO 8601, owner as member email, consent = latest status or `not_recorded`.
  - `streamExport(deps: { db: SupabaseClient<Database>; admin: SupabaseClient<Database> }, input: { clientId: number; object: "contacts" | "opportunities"; selection: Selection; pipelineId?: number; q: string; columns: string[] }): Promise<Response>` — counts rows, calls `export_begin` (CR006 → 403, CR013 → 422, nothing streamed), then streams keyset pages of 1,000 (`id > last`) through `db`; owner emails via `admin` only after `export_begin` succeeded; headers `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="<object>-<clientId>-<YYYY-MM-DD>.csv"`, `Cache-Control: no-store`. It takes both clients as arguments and imports nothing `server-only`, so Vitest integration tests call it directly (ruling 2 pattern; route handlers cannot run under Vitest).
  - Route `POST /clients/[clientId]/export` (form body: `object`, `selection` JSON, `pipelineId`, `q`, `columns` repeated): `Origin` must equal the site origin (else 403), session at aal2 via `getClaims` (else 401), then `streamExport`. Only `POST` is exported, so other methods get 405.

- [ ] **Step 1: Write failing tests** (Review Focus 5 is the first):

```ts
test.each(["=SUM(A1)", "+13125550142", "-5", "@x", "\t=1", "\r=1", "'=1+1", "''@x"])("formula cells are escaped and survive a round trip: %j", (v) => {
  const cell = csvCell(v);
  expect(Papa.parse(cell).data[0][0]).toMatch(/^'/);
  expect(unescapeFormula(Papa.parse(cell).data[0][0])).toBe(v);
});
test("plain apostrophes are untouched both ways", () => { expect(csvCell("'abc")).toBe("'abc"); expect(unescapeFormula("'abc")).toBe("'abc"); });
test("quotes, commas and line breaks are quoted", () => expect(csvCell('a "b",\nc')).toBe('"a ""b"",\nc"'));
test("prepareImportRows strips one escaping apostrophe", ...) // "'=SUM(A1)" → "=SUM(A1)"; "'+13125550142" phone → "+13125550142"; tag "'@vip" → "@vip"
test("consent column is not_recorded without rows; money 123450 is 1234.50", ...)
```

```sql
select throws_ok($$select export_begin(:A, 'contacts', 10, '{email}', 'All contacts')$$, 'CR006', null, 'staff cannot export');
select throws_ok($$select export_begin(:A, 'contacts', 100001, '{email}', 'All contacts')$$, 'CR013', null, 'over 100,000 rows refused');
select is((select after from audit_log where action = 'export.contacts'), '{"rows":10,"columns":["email"],"selection_label":"All contacts"}'::jsonb, 'export audited with rows, columns and label only');
```

```ts
test("a 10,000-contact segment exports 10,000 rows with custom values", ...) // owner memberClient; parse body; rows = SQL count; custom column filled
test("round trip through the contact import keeps every value", ...)   // commas, quotes, line breaks, accents, =,+,-,@ cells; tags with ";" excluded (spec AC 2)
test("staff get 403 and no body", ...)
```

- [ ] **Step 2:** Run `npm test -- csv export prepare-import && npm run test:db && npm run test:int -- export`; expected FAIL.
- [ ] **Step 3:** Implement. `npm run gen:types`.
- [ ] **Step 4:** Run; PASS. `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat: streamed CSV export with formula-safe cells and audit`.

---

### Task 36: Export dialog

**Type:** UI (Playwright). **Spec:** §7.4 design (dialog), AC 3–5.

**Files:**
- Create: `src/components/export-dialog.tsx`, `tests/e2e/export.spec.ts`
- Modify: contact list, deal list and `src/components/bulk-bar.tsx` (an "Export" button for owners and admins only)

**Interfaces:**
- Consumes: route and column lists (35); `Selection` (33); `getAgencyRole(agencyId?: number)` (20; pass the client's `agency_id`).
- Produces: dialog with column checkboxes (visible columns preselected; custom fields and consent columns listed); submits a native `<form method="post" action="/clients/<id>/export">` with hidden inputs, so the browser downloads the file and nothing goes in the URL.

- [ ] **Step 1: Write the failing e2e test** (own admin member and a staff member): admin → contact list → Export → visible columns preselected → Download → `download.suggestedFilename()` matches `contacts-<id>-\d{4}-\d{2}-\d{2}.csv`, file starts with the BOM → Audit log shows the export row; `page.request.get(exportUrl)` → 405; `page.request.post(exportUrl, { headers: { Origin: "https://evil.example" } })` → 403; staff: no Export button, and `page.request.post` with a valid origin → 403 with an empty body.
- [ ] **Step 2:** Run `npm run test:e2e -- export`; expected FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run; PASS. `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat(ui): export dialog for contacts and deals`.

---

### Task 37: Duplicates, merge and undo (database)

**Type:** DB (pgTAP). **Spec:** §2.1 item 2, §6.1 `contact_merges`, §7.8 finder, `merge_contacts`, undo; §7.10 erase step 3; §6.4; AC 7.8-1, 2, 4–6.

**Files:**
- Create: migration `merge_contacts`, `supabase/tests/merge_contacts.test.sql`
- Modify: `supabase/tests/access.test.sql` (contact_merges fixtures), `supabase/tests/trash.test.sql` (erase and purge with merges)

**Interfaces:**
- Consumes: trash columns and `private.erase_contact_ids`, `private.purge_trash_batch` (21); helpers (19); `private.audit` (20).
- Produces:
  - Table `contact_merges` exactly as §6.1 (select for `admin_client_ids()`).
  - `public.duplicate_groups(p_client_id bigint) returns table(kind text, match_value text, contact_ids bigint[], size int)` — invoker, live contacts; `email` groups on `lower(email)`; `phone` groups on phone + `lower(last_name)` with a non-empty last name; ordered by size desc.
  - `public.merge_contacts(p_client_id bigint, p_survivor_id bigint, p_merged_ids bigint[], p_choices jsonb) returns bigint` (merge id) — admin; steps 1–6 of §7.8. `p_choices` maps a field (`first_name`, `last_name`, `email`, `phone`, `source`, `owner_user_id`, `location_id`, `company_id`, `custom.<key>`) to the contact id whose value wins; values are read from the locked rows, never from input; an id outside the merge → `22023`. `CR007` (2–10 distinct live contacts of the client, survivor not merged), `CR008` (>50 tags). System activity body `{"event": "merged", "merged_ids": [...], "ghl_left": [...]}`; audit `contacts.merged` with ids, field→source ids and `ghl_left`.
  - `public.unmerge_contacts(p_merge_id bigint) returns void` — admin; `CR009` per §7.8; restores recorded children still on the survivor, the survivor's before values, removes still-present added tags, restores the merged contacts; activity `{"event": "unmerged"}` on each contact; audit `contacts.unmerged`.
  - `private.erase_contact_ids` (`create or replace`): deletes `contact_merges` rows involving the contact and clears `merged_into_id` of the other contacts in them. `private.purge_trash_batch`: deletes `contact_merges` older than 30 days.

- [ ] **Step 1: Write failing pgTAP tests:**

```sql
select is(pg_temp.groups(:A), array['email:2'], 'same email in any case is one group; same phone with different last names is not');
select is(pg_temp.groups_with(:trashedDup), '{}', 'trashed contacts are not duplicates');
select ok(pg_temp.all_children_on(:survivor, :before), 'tasks, activities, deals and consents move to the survivor');
select is(pg_temp.survivor_values(), row('Ana', '+12125551234', 'kept'), 'per-field choice is stored; a key only the merged contact had is added');
select throws_ok(<tags total 51>, 'CR008', null, 'more than 50 tags');
-- Review Focus 4: both contacts mapped
select is(pg_temp.map_rows(:survivor, :merged), '{survivor}', 'both contacts linked to GHL: survivor keeps its link, merged link goes to ghl_left');
select is((select ghl_left from contact_merges where id = :m), '[{"contact_id": <merged>, "ghl_id": "ghl-merged"}]'::jsonb, 'ghl_left recorded');
select is(pg_temp.child_map_rows_kept(:merged), true, 'map rows of moved deals, tasks and notes stay');
select ok(pg_temp.trashed_into(:merged, :survivor), 'merged contact is in the trash with merged_into_id');
select ok((select after::text from audit_log where action = 'contacts.merged') !~ 'Ana|@|\+1', 'audit holds ids and choices, no values');
select throws_ok(<1 contact | 11 | trashed | survivor in merged | contact of B>, 'CR007', ...);   -- five assertions
select throws_ok(<as SA>, 'CR006', null, 'staff cannot merge');
select ok(pg_temp.unmerged_matches_before(:m), 'undo restores fields, tags and recorded children; later records stay with the survivor');
select throws_ok(<undo again>, 'CR009', null, 'already undone'); -- also: after purge, survivor in trash
select ok(pg_temp.erase_clears_merge(:merged), 'deleting a merged contact permanently removes its merge rows and frees the others');
select is(pg_temp.merges_after_purge(), 0, 'merge rows older than 30 days are purged');
```

- [ ] **Step 2:** Run `npm run test:db`; expected FAIL.
- [ ] **Step 3:** Write the migration. `npm run gen:types`.
- [ ] **Step 4:** Run; PASS.
- [ ] **Step 5:** Commit `feat(db): duplicate finder, contact merge and 30-day undo`.

---

### Task 38: Duplicates and merge screens

**Type:** UI (Playwright) + logic (Vitest) + integration. **Spec:** §7.8 finder page, review screen, GHL after a merge, undo entry points; AC 7.8-2, 3, 5.

**Files:**
- Create: `src/lib/contacts/merge.ts`, `src/lib/actions/merge.ts`, `src/app/(app)/clients/[clientId]/contacts/duplicates/page.tsx`, `src/app/(app)/clients/[clientId]/contacts/merge/page.tsx`, `src/components/merge-review.tsx`, `src/components/undo-merge-button.tsx`, `tests/unit/contacts/merge.test.ts`, `tests/unit/actions/merge.test.ts`, `tests/integration/merge-export.test.ts`, `tests/e2e/merge.spec.ts`
- Modify: `src/components/contacts-tabs.tsx` (Duplicates), trash page ("Undo merge" on merged rows), contact timeline (merge activity text and "Undo merge" for admins), `src/lib/format.ts`

**Interfaces:**
- Consumes: Task 37 RPCs; `runExportBatch`, `createSyncStore`, `FakeGhl` (core); `getAgencyRole(agencyId?: number)` (20; pass the client's `agency_id`).
- Produces:
  - `type MergeContact = Pick<Tables<"contacts">, "id" | "first_name" | "last_name" | "email" | "phone" | "source" | "owner_user_id" | "location_id" | "company_id" | "tags" | "custom" | "created_at"> & { ghlId: string | null }`.
  - `mergeDefaults(contacts: MergeContact[], survivorId?: number): { survivorId: number; conflicts: { field: string; options: { contactId: number; value: string }[] }[]; choices: Record<string, number> }` — survivor = the only GHL-linked contact, else the oldest (`created_at`, then id); a conflict is two or more different non-empty values; default choice = the survivor's value when it has one.
  - `mergeSummary(input): string` — the §7.8 sentence (counts, tags combined, each `ghl_left` id "stays in GHL and will no longer be updated by Trifecta").
  - `listDuplicateGroups(clientId: number, page: number)` (50 per page), `mergeContacts(input: { clientId: number; survivorId: number; mergedIds: number[]; choices: Record<string, number> }): Promise<ActionResult<{ mergeId: number }>>`, `unmergeContacts(mergeId: number): Promise<ActionResult<{ mergeId: number }>>`.
  - Merge page URL `?ids=12,34` (ids only). Undo dialog names the survivor fields it will overwrite and says GHL links are not restored.

- [ ] **Step 1: Write failing tests:**

```ts
test("the only GHL-linked contact is the default survivor", ...)
test("with two linked contacts the oldest is the default survivor", ...)
test("equal values are not a conflict; the survivor's value is preselected", ...)
test("mergeSummary names the GHL contact left in GHL", ...)
// integration, Review Focus 4
test("after merging two GHL-linked contacts the export makes no create call and never writes the merged GHL id", async () => {
  // A (ghl-a) and B (ghl-b) same email, both mapped; merge with survivor A; runExportBatch full with FakeGhl
  expect(ghl.calls.filter((c) => c.startsWith("create"))).toEqual([]);
  expect(ghl.callsMentioning("ghl-b")).toEqual([]);
});
```

`tests/e2e/merge.spec.ts` (own admin member, plus staff): two contacts `Dup@Example.com` and `dup@example.com` → Duplicates tab shows the group → Merge → choose the second contact's phone → summary shown → Merge → survivor page shows the merge entry → Trash shows "Merged into <survivor>" → Undo merge → both contacts back in the list. Staff: Duplicates tab without "Merge".

- [ ] **Step 2:** Run the three suites; expected FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run; PASS. `npm run typecheck && npm run lint`.
- [ ] **Step 5:** Commit `feat(ui): duplicate finder, merge review and undo`.

---

### Task 39: Deal CSV import

**Type:** DB (pgTAP) + logic (Vitest) + integration + UI (Playwright). **Spec:** §7.11, §12 decision 3; AC 1–5.

**Files:**
- Create: migration `import_opportunities`, `supabase/tests/import_opportunities.test.sql`, `src/lib/opportunities/prepare-import.ts`, `tests/unit/opportunities/prepare-import.test.ts`, `tests/integration/deal-import.test.ts`, `tests/e2e/deal-import.spec.ts`
- Modify: `src/lib/actions/import.ts` (`importOpportunityChunk`), `src/app/(app)/clients/[clientId]/contacts/import/page.tsx` (Contacts | Deals choice, deal mapping targets, default pipeline, duplicate warning without external ID)

**Interfaces:**
- Consumes: `private.move_deal` (30); `external_id` column (35); `unescapeFormula` (35); `normalizePhone`, `validateCustom` (core 7); `getClientTeam` (20); `memberClient` (26).
- Produces:
  - `type OpportunityImportRow = { name?: string; pipeline?: string; stage?: string; value?: string; owner_email?: string; contact_email?: string; contact_phone?: string; contact_first_name?: string; contact_last_name?: string; external_id?: string; lost_reason?: string; custom?: Record<string, unknown> }`.
  - `prepareOpportunityRows(rows: OpportunityImportRow[], ctx: { defs: FieldDefinition[]; team: Map<string, string> /* lower email → user id, people who reach the client */; defaultPipeline: string | null }): { rows: PreparedOpportunityRow[]; warnings: ImportWarning[]; rowNumbers: number[] }`; `PreparedOpportunityRow = { name: string; pipeline: string; stage: string; value_cents: number; owner_user_id: string | null; contact: { email: string | null; phone: string | null; first_name: string | null; last_name: string | null }; external_id: string | null; lost_reason: string | null; custom: Record<string, Json> }`. Missing name → row skipped "Deal name is required"; owner not on the team → no owner, warning "Owner is not on this client's team; left empty"; invalid phone → null, warning; only provided custom keys validated (ruling 25); `unescapeFormula` on every text cell.
  - `public.import_opportunities(p_client_id bigint, p_rows jsonb) returns table(idx int, opportunity_id bigint, created boolean, warning text, error text)` — invoker; visible-client check (`42501`) then the `import_contacts` advisory lock (ruling 24); per row steps 1–5 of §7.11 (contact match on live contacts by email then phone, create unless the client has required contact fields; pipeline/stage by `lower(btrim(name))`, error `Row <n>: stage '<stage>' not found in pipeline '<pipeline>'`; `external_id` update + `move_deal(..., p_enforce_required => false)` on stage change; unknown lost reason → warning, blank; required switch never blocks, warning instead; one `import` activity per created deal; `closed_at` = now for won/lost stages).
  - `importOpportunityChunk(clientId: number, rows: OpportunityImportRow[], defaultPipeline: string | null): Promise<ActionResult<{ created: number; updated: number; failed: number; warnings: ImportWarning[] }>>` (≤500 rows).

- [ ] **Step 1: Write failing tests:**

```sql
select is(pg_temp.summary(import_opportunities(:A, <3 rows: email match, phone match, new contact>)), '(3,0,0)', 'deals linked to matched or created contacts');
select is(pg_temp.error_of(import_opportunities(:A, <row 14 with stage 'Proposal sent' in Install>), 14), 'Row 14: stage ''Proposal sent'' not found in pipeline ''Install''', 'unknown stage reported with its row; other rows import');
select is(pg_temp.summary(import_opportunities(:A, <same rows with external_id>)), '(0,3,0)', 'external IDs update, create nothing');
select is(pg_temp.stage_changes(<external id row moved to another stage>), 1, 'a stage change on update writes stage_change');
select is(pg_temp.error_of(<new contact, client has a required contact field "source_detail">), 'Contact not found and not created: missing required field source_detail', 'ruling 25');
select is(pg_temp.warning_of(<no email or phone>), 'No contact linked', 'deal without contact');
select is(pg_temp.warning_of(<lost stage, reason "Too cheap">), 'Lost reason "Too cheap" is not in the list; left blank', 'unknown lost reason');
select ok(pg_temp.closed_at_is_now(<won-stage row>), 'closed_at is the import time for won or lost stages');
select is(pg_temp.import_activities(<3 created>), 3, 'one import activity per created deal');
select is(pg_temp.contact_ids_matching('trashed@example.com'), <new id, not the trashed one>, 'a trashed contact is not matched');
select ok(pg_temp.takes_import_lock(), 'deal import takes the same advisory lock as import_contacts');  -- ruling 24 test pattern
select throws_ok(<as S0>, '42501', null, 'unassigned staff cannot import');
```

```ts
test("value '$1,234.50' becomes 123450 cents", ...)
test("owner email not on the client's team leaves no owner and warns", ...)
test("an escaping apostrophe is removed", ...) // "'=Deal" → "=Deal"
test("missing name skips the row", ...)
// integration
test("a 500-row file creates 500 deals; running it again with external IDs creates none and reports 500 updated", ...)
```

`tests/e2e/deal-import.spec.ts` (own member): Import → Deals → upload a 3-row CSV with name, pipeline, stage, value, contact email → mapping → preview → Import → "3 created" → the deals are on the board.

- [ ] **Step 2:** Run the four suites; expected FAIL.
- [ ] **Step 3:** Implement. `npm run gen:types`.
- [ ] **Step 4:** Run; PASS. Full gate: `npm run typecheck && npm run lint && npm test && npm run test:db && npm run test:int && npm run test:e2e`; all PASS.
- [ ] **Step 5:** Commit `feat: deal CSV import with external IDs and contact matching`.
