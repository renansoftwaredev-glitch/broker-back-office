# GHL Parity Pack — Design (addendum to the core CRM spec)

Date: 2026-10-08
Status: draft, awaiting owner review
Builds on: `docs/superpowers/specs/2026-10-07-core-crm-design.md` (called "core spec" below). Its conventions apply unless this file says otherwise.
Scope: gaps 1–11 of `docs/product/GHL-PARITY.md`, section "Core-CRM parity gaps" (called "GHL-PARITY" below), approved by Renan on 2026-10-08.
Rulings: "ruling N" means controller ruling N in `.superpowers/sdd/2026-10-07-core-crm/progress.md`. Rulings 1–40 stay binding.

## 1. Purpose and context

Trifecta is the AI CRM and automation platform the agency runs for its clients. The core CRM (plan Tasks 1–18) delivers contacts, deals, tasks, industry packs and the GHL sync. A business that switches off GoHighLevel (GHL) still expects some contact and deal tools on day one that the core CRM does not have. This pack adds them. It is built right after Task 18.

The 11 features, numbered as in GHL-PARITY:

| Gap | Feature | Spec section |
|---|---|---|
| 1 | Smart-list builder (AND/OR groups, save as segment), sortable contact list with a column chooser | 7.1 |
| 2 | Deal filters, search, saved views, stage counts and totals, paging (removes the 500-deal cap) | 7.2 |
| 3 | Bulk contact actions: tag, untag, set owner, move to trash, export; select all matching; logged runs | 7.3 |
| 4 | CSV export of contacts and deals: owners and admins only, logged, safe from formula injection | 7.4 |
| 5 | Global search (Ctrl K) across contacts, deals and tasks of the clients the user can reach | 7.5 |
| 6 | Required lost reason when a deal moves to a lost stage | 7.6 |
| 7 | Bulk deal actions and moving deals between pipelines | 7.7 |
| 8 | Duplicate finder and merge | 7.8 |
| 9 | Team roles, per-client assignment, audit log | 7.9 |
| 10 | Trash with 30-day restore | 7.10 |
| 11 | CSV import of deals | 7.11 |

Every rule of the core CRM still holds: server actions validate input with zod, every query filters by `client_id`, row-level security (RLS) does the access checks, no contact data goes in URLs or logs (ruling 30), and every migration grants table and function access explicitly (rulings 6, 7, 11, 12).

## 2. Owner decisions and changes to the core spec

### 2.1 Decisions approved by Renan (binding)

1. **Trash.** Contacts are soft-deleted into a trash for 30 days and can be restored. Trashed rows are hidden from every normal query, segment, search and GHL export. A daily purge hard-deletes them after 30 days. "Delete permanently" (owner or admin only, with confirmation, logged) handles privacy requests immediately. **This replaces the core spec's hard-delete-only rule (core spec §5).**
2. **Merge rule.** The surviving contact keeps its GHL link (`sync_map`). The merged contact's `sync_map` row is removed and its GHL record is left in GHL; this is recorded in the audit log and shown to the user. Activities, tasks, deals, consents and tags move to the survivor. Custom fields follow ruling 22 merge semantics, and the user chooses the value for each conflicting field.

**Deals are not trashed.** Nothing in the app deletes a deal today (only deleting a whole client does), and none of gaps 1–11 adds deal deletion. A trash for deals would add a delete feature nobody asked for. A trashed contact's deals stay in their pipeline and show "Contact in trash". The one way to delete deals is "Delete permanently" on their contact, with the "Also delete linked deals" option (§7.10), for privacy requests.

### 2.2 Changes to the core spec

| Core spec | Was | Now |
|---|---|---|
| §4 Tenancy and access | Every team member reaches every client of the agency. | Owners and admins reach every client of the agency. Staff reach only the clients assigned to them (§7.9). |
| §4 MFA | MFA because every login sees every client. | Unchanged: MFA (aal2) stays required for every member. |
| §5 Rules | "Hard deletes are used so privacy deletion requests can be honored." | Trash, daily purge and "Delete permanently" (§7.10). The existing cascade (tasks, activities and consents deleted, deals unlinked) now happens at purge or permanent delete. |
| §8 Screens | Contacts, pipelines, tasks, settings, packs. | Adds the filter builder, column chooser, bulk bars, Bulk actions log, Trash, Duplicates, Ctrl K, deal filters and views, deal import, Team and Audit log. |

Rulings extended (not replaced):
- Ruling 10 (only owners and admins delete a client) now also covers: creating a client, writing settings, CSV export, bulk trash, "Delete permanently", merge and undo merge, and team management.
- Ruling 30 (no search text in URLs) now also covers the contact filter builder and deal search.
- Ruling 9 (system tables are read-only for users; the server writes them) is reused for every new log table.

## 3. Success criteria

1. A staff member assigned to client A cannot read or write any row of client B, in every client table. A database test proves it. Owners and admins reach all clients of their agency.
2. A contact moved to the trash disappears from lists, segments, search, duplicates, CSV exports and the GHL export. It can be restored within 30 days with its tasks, activities and consents intact. After 30 days it is deleted permanently.
3. Exporting a 10,000-contact segment gives a CSV with 10,000 rows and their custom-field values. Only owners and admins can export, and each export is logged.
4. Ctrl K finds a contact stored as `+13125550142` when the user types `312-555-0142`, in under 1 second for a client with 10,000 contacts.
5. A pipeline with 2,000 deals is fully reachable on the board and in the list, and every stage shows the count and total value of the deals that match the current filter.
6. "Select all 2,400 matching" then "Set owner" finishes, and the Bulk actions log shows 2,400 succeeded and 0 failed.
7. Merging two contacts moves all their records to the survivor, keeps the survivor's GHL link, and the next GHL export creates no new GHL contact. The merge can be undone within 30 days.
8. Every export, trash, restore, permanent delete, purge, merge, undo merge, bulk run, role or assignment change and settings change appears in the audit log with who did it and when.

## 4. Out of scope

- Bulk SMS and email, and adding contacts to a workflow in bulk (sub-projects #4 and #5). The bulk-run design leaves room for them.
- Pipeline permissions (GHL-PARITY B9), client logins and their roles (Q2), and exporting the audit log (Q3).
- A "complete export" with full notes, consent evidence and activities (A7 "better than GHL"). This pack exports contact and deal rows.
- A default view per pipeline (B4), customizable card fields (B2), forecasting (B8), and the "abandoned" deal status (B6).
- Deleting or trashing deals on their own (§2.1), and bulk "set location" (in GHL-PARITY gap 3 but not in the approved list).
- Renaming a tag on every contact that carries it (A3). This is still unverified and is not in gaps 1–11.
- Purging the audit log. Rows are kept; that satisfies "at least a year".
- Visual polish. The design pass (`docs/design/DESIGN-DIRECTION.md`) styles these screens (§5.7).

Marked **(optional)** in this file: features that can be left out without breaking anything else. The build plan may drop them.

## 5. Architecture changes

No new services. Everything runs on the core stack: Postgres functions and RLS, server actions, one new route handler (CSV export) and one new pg_cron job (pg_cron is enabled by Task 17).

### 5.1 Access: roles and client assignment

- Roles stay `owner`, `admin` and `staff` (`agency_members.role`). GHL instead has two sub-account roles plus 25+ module switches ([sub-account roles](https://help.gohighlevel.com/support/solutions/articles/155000002544-sub-account-user-roles-permissions-and-assigned-data)). GHL-PARITY "Where copying GHL would be a mistake" item 5 rejects that model, so this pack adds no switches.
- New table `client_assignments` (agency, client, user). Staff reach a client only through an assignment. Owners and admins need none.
- The change lives in one place: `private.accessible_client_ids()` (ruling 8). Every existing RLS policy already calls it, so every client table follows. `private.has_client_access(id)` is redefined as "`id` is in `accessible_client_ids()`", so the two can never disagree.
- A new helper, `private.admin_client_ids()`, lists the clients where the caller is an owner or admin. It guards settings writes and admin-only reads.
- The migration assigns every existing staff member to every existing client of their agency. Without that step, existing staff would lose all access the moment the migration runs.

### 5.2 Soft delete (trash)

- `contacts.deleted_at` marks a trashed contact. `tasks.deleted_at` is stamped with the same timestamp on the contact's tasks, so "My tasks" and search hide them too.
- RLS hides trashed rows: the select and update policies on `contacts` and `tasks` add `deleted_at is null`. A query written later that forgets the filter still cannot show a trashed contact to a user.
- Users cannot set `deleted_at` themselves. The `update` grant on `contacts` and `tasks` becomes column-level and leaves out `deleted_at`, `deleted_by`, `merged_into_id` and `client_id`. Trash, restore, permanent delete and merge run in security definer functions (§6.3).
- Activities and consents are not stamped. They are only reachable through the hidden contact. Exception: a deal's timeline keeps showing that deal's stage changes.

### 5.3 Database function conventions

- New RPCs that users call and that must write rows users cannot write directly (trash, merge, bulk runs, team, export logging) are `security definer`, in `public` (so PostgREST exposes them), with `set search_path = ''`. Their first statement checks the caller through the `private` helpers: client access, role and aal2. They revoke execute from `public` and `anon` (ruling 12) and grant it to `authenticated`.
- Readers that only filter (`contacts_in_segment`, `opportunities_matching`, `search_records`, `duplicate_groups`) stay `security invoker`, so RLS applies as the caller. They also filter `deleted_at is null` and `client_id` themselves, because a definer function or the service role may call them (defense in depth, as `contacts_in_segment` already filters `client_id`).
- Errors are told apart by SQLSTATE, never by message text (Task 7 pattern). New codes start at `CR004` (§9).

### 5.4 Bulk runs (no server worker)

- A bulk action creates a `bulk_runs` row and one `bulk_run_items` row per target record. The target list is fixed at creation, so counts are exact even if contacts change meanwhile.
- The browser drives the run. The dialog calls `continueBulkRun(runId)` repeatedly. Each call runs `bulk_run_step`, which processes the next 500 pending items in one transaction and returns progress. Supabase's 8-second statement timeout for API roles sets this batch size.
- Closing the page pauses the run. The Bulk actions log shows "Stopped at 1,200 of 2,400" with a Resume button. The step locks the run row, so two open tabs never process the same items twice.
- Why not the cron worker: the worker runs as the service role, which bypasses RLS, and it starts up to a minute late. Browser-driven steps run with the user's own JWT, so the database re-checks access on every step.
- `ponytail:` a run pauses when the tab closes. If users need fire-and-forget runs, let the minute worker call `bulk_run_step` for runs idle more than 5 minutes, re-checking the creator's access each time.

### 5.5 Audit log

- One append-only table, `audit_log`. Only owners and admins can read it, and only definer functions and triggers write it.
- Settings tables (`field_definitions`, `pipelines`, `pipeline_stages`, `locations`, `clients`) get an `after insert or update or delete` trigger. It writes the old and new row and records the actor as `auth.uid()`. A null actor means the system, for example the GHL import worker. The trigger skips three kinds of rows:
  - rows inserted in the same transaction that created their client (applying the pack: the client's `created_at` equals `now()`, the transaction start), so the single "client created" row covers them;
  - rows deleted by the cascade of a client delete (their client row no longer exists), so the single "client deleted" row covers them;
  - updates that change nothing except `updated_at`.
- Every other audited event (§3, item 8) is written by the function that does it, in the same transaction.
- **Rows about contacts hold ids and counts, never contact field values.** "Delete permanently" therefore never has to rewrite audit history, and the log is still kept for at least a year (GHL keeps 60 days: [audit logs](https://help.gohighlevel.com/support/solutions/articles/155000006667-audit-logs)).

### 5.6 Service-role code must filter the trash itself

The GHL worker (Tasks 15–17) and `import_contacts` called by the worker run as the service role, which ignores RLS. They must filter explicitly:
- GHL export: skip trashed contacts, and skip without error any deal, task or note whose contact is in the trash. `findSharedContact` (ruling 38) ignores trashed contacts.
- GHL import: a GHL contact mapped to a trashed local contact is skipped and logged: "In the Trifecta trash; restore it to import changes". `import_contacts` matches only contacts with `deleted_at is null`, the same for every caller.
- An integration test exports a client with a trashed contact and asserts that nothing about it reaches the mock GHL.

### 5.7 Screens and the design direction

New or changed screens (agency team only):
- Contacts: filter builder, column chooser, sorting, page size, row checkboxes with a bulk bar, and the tabs Trash and Duplicates.
- Pipelines: filter bar, search, saved views, stage counts and totals, "Load more" per column, list paging, selection with a bulk bar, the lost-reason dialog and the "Move to pipeline" dialog.
- Top bar: the Ctrl K command palette.
- Client workspace: a Bulk actions log page. Import gains a "Deals" choice.
- Settings → Pipelines: a "Require a lost reason" switch.
- Agency: Team and Audit log (owners and admins).

UI dependencies on `docs/design/DESIGN-DIRECTION.md` (approved, brass accent): the Ctrl K trigger and `Command` palette (§6 top bar, §9 step 3), the contacts table (sticky header with `aria-sort`, 52 px rows, bulk checkboxes, "Showing 1–25 of 1,284"), the stage rail and column headers with count and total (§6 pipeline board), the Lost badge with its reason, the destructive button, empty states and full-strength focus rings.

Suggested order: run the design pass's token and base-component step (§9 steps 1–3) before or alongside this pack's database work, so the new screens are built in the new style instead of being restyled later. Each feature works with today's shadcn components if the design pass slips. The won and lost column qualifiers ("won in October") are a design-pass decision. This pack shows totals for the active filter.

## 6. Data model changes

Same conventions as core spec §5: `bigint generated always as identity` keys, `created_at` and `updated_at` with the trigger, every foreign key column indexed, an index starting with `client_id` on every client table, composite foreign keys on `(client_id, id)`, RLS on, and no grants until the migration gives them (ruling 7).

### 6.1 New tables

| Table | Columns and constraints | Grants and policies |
|---|---|---|
| `client_assignments` | `agency_id`, `client_id`, `user_id`. Unique `(client_id, user_id)`. Foreign key `(agency_id, client_id)` → `clients (agency_id, id)` on delete cascade (needs a new unique `(agency_id, id)` on `clients`). Foreign key `(agency_id, user_id)` → `agency_members (agency_id, user_id)` on delete cascade. The database therefore rejects assigning a member to another agency's client, and removing a member removes their assignments. Indexes `(user_id, client_id)` (the helper's lookup), `(agency_id, client_id)`, `(agency_id, user_id)`. | Select only: `client_id = any (array(select private.accessible_client_ids()))`. Written by the team functions. |
| `audit_log` | `agency_id` (FK agencies, cascade), `client_id` (no FK: rows outlive a deleted client), `actor_user_id uuid` (no FK: rows outlive a removed user; null = system), `action text` (for example `contact.trashed`, `export.contacts`, `member.role_changed`, `settings.pipeline_stages.update`), `object_type`, `object_id text`, `before jsonb`, `after jsonb`. Indexes `(agency_id, created_at desc)`, `(client_id, created_at desc)`, `(actor_user_id)`, `(object_type, object_id)`. | Select only, for owners and admins: `agency_id = any (array(select private.admin_agency_ids()))`. No insert, update or delete grant. |
| `bulk_runs` | `client_id`, `object` (`contact`, `opportunity`), `action` (`add_tag`, `remove_tag`, `set_owner`, `trash`, `move`), `args jsonb` (tag, owner id, stage id, lost reason and note; never contact data), `selection_label text` (for example "Segment: Unsold estimates" or "12 selected"; never filter values), `status` (`running`, `done`, `cancelled`), `total`, `succeeded`, `failed`, `created_by` (FK auth.users, set null), `finished_at`. Unique `(client_id, id)`. Indexes `(client_id, created_at desc)`, `(created_by)`. | Select only for accessible clients. Written by the bulk functions. |
| `bulk_run_items` | `client_id`, `run_id`, `record_id bigint` (a contact or deal id; no FK because a target may be deleted), `state` (`pending`, `done`, `failed`), `error text` (a plain reason, never contact data). Unique `(run_id, record_id)`. FK `(client_id, run_id)` → `bulk_runs (client_id, id)` on delete cascade. Indexes `(client_id, run_id)`, `(run_id, state, record_id)`. | Select only for accessible clients. Rows are deleted 30 days after their run finishes; the run row with its counts stays. |
| `contact_merges` | `client_id`, `survivor_id` (FK `(client_id, survivor_id)` → contacts, cascade), `merged_ids bigint[]`, `fields jsonb` (for each field the merge changed: before value, after value, source contact), `tags_added text[]`, `moved jsonb` (the ids of the tasks, activities, deals and consents moved, per merged contact), `ghl_left jsonb` (`[{contact_id, ghl_id}]`), `created_by`, `undone_at`, `undone_by`. Index `(client_id, survivor_id)`. | Select only for `admin_client_ids()`, because it holds contact values for the undo. Rows are deleted after 30 days, when the undo window closes. |
| `opportunity_views` | `client_id`, `pipeline_id` (FK `(client_id, pipeline_id)` → pipelines, cascade), `name`, `params jsonb` (the URL parameters of §7.2, without page), `created_by` (FK auth.users, set null). Unique `(client_id, name)`. Indexes `(client_id, pipeline_id)`, `(created_by)`. | Select: accessible clients. Insert: accessible and `created_by = auth.uid()`. Update and delete: accessible and (`created_by = auth.uid()` or an admin client). |

### 6.2 Changed tables

| Table | Change |
|---|---|
| `clients` | Unique `(agency_id, id)`, for the assignment foreign key. Insert policy: `private.is_agency_admin(agency_id)`. Update policy: using `admin_client_ids()`, with check `is_agency_admin(agency_id)`. Delete is unchanged (ruling 10). |
| `contacts` | `deleted_at timestamptz`, `deleted_by uuid` (FK auth.users, set null), `merged_into_id bigint` with FK `(client_id, merged_into_id)` → `contacts (client_id, id)` on delete set null (`merged_into_id`). Check: `merged_into_id is null or deleted_at is not null` (a merged contact is always in the trash). Partial indexes: `(client_id, deleted_at) where deleted_at is not null`, `(client_id, merged_into_id) where merged_into_id is not null`, `(deleted_by) where deleted_by is not null`. Grants: revoke `update` and `delete` from `authenticated`, then grant `update (location_id, company_id, first_name, last_name, email, phone, source, owner_user_id, tags, custom)`. Policies: select and update add `deleted_at is null`; insert checks `deleted_at is null and deleted_by is null and merged_into_id is null`; the delete policy is dropped. |
| `tasks` | `deleted_at timestamptz`, set only together with the contact's trash. Partial index `(client_id, deleted_at) where deleted_at is not null`. Column-level `update` grant without `deleted_at` and `client_id`. Select and update policies add `deleted_at is null`. The insert check adds `deleted_at is null`. |
| `opportunities` | `external_id text` (1–200 characters) with a partial unique index `(client_id, external_id) where external_id is not null` (deal import, §7.11). Revoke `delete` from `authenticated`: no app path deletes a deal, and "Delete permanently" uses a definer function. |
| `pipelines` | `require_lost_reason boolean not null default false` (§7.6). |
| `segments` | `created_by uuid` (FK auth.users, set null, indexed). Null means a pack segment. `view jsonb not null default '{}'` holds the saved columns and sort. Insert check: accessible, and either `created_by = auth.uid()` or (`created_by is null` and an admin client, which is how `apply_pack` inserts). Update and delete: accessible, and `created_by = auth.uid()` or an admin client. Actions set `created_by` explicitly; there is no default, so pack segments stay null. |
| `field_definitions`, `pipelines`, `pipeline_stages`, `locations` | Insert, update and delete policies use `client_id = any (array(select private.admin_client_ids()))`. Select is unchanged. The audit trigger is added (§5.5). Staff see Settings read-only. |
| `agency_members` | No schema change. Users still cannot write it directly (ruling 11); the team functions write it. |

### 6.3 Helpers and functions

All functions use `set search_path = ''` and schema-qualified names, and revoke execute from `public` and `anon` (ruling 12).

Private helpers (granted to `authenticated` so policies can run them; not exposed by the API):

| Function | Behavior |
|---|---|
| `private.accessible_client_ids()` (changed) | The clients of the caller's agencies where the caller is owner or admin, or has a `client_assignments` row. Requires aal2. `create or replace` keeps its grants. |
| `private.has_client_access(id)` (changed) | `id in (select private.accessible_client_ids())`. |
| `private.admin_client_ids()` (new) | Clients where the caller is owner or admin, aal2. Used as `client_id = any (array(select ...))`. |
| `private.admin_agency_ids()`, `private.is_agency_admin(agency_id)` (new) | The same check at agency level. |
| `private.move_deal(...)` (new) | The one implementation of a deal move (§7.6, §7.7). `move_opportunity`, bulk runs and deal import all call it. |
| `private.audit_settings()` (new) | The trigger function of §5.5. |
| `private.purge_trash()` (new, a procedure) | The daily purge (§6.4). |

Public RPCs:

| Function | Kind | Who | Section |
|---|---|---|---|
| `contacts_in_segment(p_client_id, p_filter, p_q text default null)` | invoker; replaces the 2-argument version | members | 7.1 |
| `opportunities_matching(p_client_id, p_filter, p_q)`, `opportunity_stage_totals(p_client_id, p_pipeline_id, p_filter, p_q)`, `opportunity_board(p_client_id, p_pipeline_id, p_filter, p_q, p_per_stage)` | invoker | members | 7.2 |
| `search_records(p_q, p_client_id default null)` | invoker | members | 7.5 |
| `move_opportunity(p_opportunity_id, p_stage_id, p_lost_reason default null, p_lost_note default null)` | invoker; replaces the 2-argument version | members | 7.6, 7.7 |
| `bulk_run_create`, `bulk_run_step`, `bulk_run_cancel` | definer | members; trash runs need an admin | 7.3, 7.7 |
| `export_begin(p_client_id, p_object, p_rows, p_columns, p_selection_label)` | definer | admins | 7.4 |
| `duplicate_groups(p_client_id)` | invoker | members | 7.8 |
| `merge_contacts(p_client_id, p_survivor_id, p_merged_ids, p_choices)`, `unmerge_contacts(p_merge_id)` | definer | admins | 7.8 |
| `set_member_role`, `set_client_assignments`, `remove_member` | definer | admins (owner rules in §7.9) | 7.9 |
| `add_agency_member(p_agency_id, p_user_id, p_role, p_client_ids, p_actor)` | definer | `service_role` only | 7.9 |
| `ghl_connection_save(..., p_actor uuid)` (changed) | definer | `service_role` only | 7.9 (writes its own audit row; never the token) |
| `trash_contacts(p_client_id, p_ids)`, `restore_contacts(p_client_id, p_ids)`, `list_trash(p_client_id, p_offset, p_limit)` | definer | members; trashing more than one id needs an admin | 7.10 |
| `erase_contacts(p_client_id, p_ids, p_with_deals boolean)` | definer | admins | 7.10 |
| `import_opportunities(p_client_id, p_rows)` | invoker | members | 7.11 |
| `import_contacts` (changed) | invoker | members, worker | 5.6: adds `deleted_at is null` to its matching |

### 6.4 Scheduled jobs

- `purge-trash`, daily at 08:00 UTC: `call private.purge_trash()`. It runs in batches of 1,000 with a commit between batches. It:
  - permanently deletes contacts with `deleted_at < now() - interval '30 days'` (including merged contacts), using the same steps as `erase_contacts` without deals;
  - deletes `contact_merges` rows older than 30 days and the `bulk_run_items` of runs finished more than 30 days ago;
  - writes one `contacts.purged` audit row per client with the count and the ids.

## 7. Features

Each feature lists the GHL behavior it matches (with its source), the design, and acceptance criteria. The criteria copy and sharpen GHL-PARITY.

### 7.1 Smart lists and a usable contact list (gap 1)

**GHL.** Smart Lists are saved contact filters with AND/OR filters, operators that depend on the field type, filters on deal pipeline, stage and status, chosen columns, and 20/50/100 rows per page ([smart lists](https://help.gohighlevel.com/support/solutions/articles/48001062094-how-to-create-manage-smart-lists), [advanced filters](https://help.gohighlevel.com/support/solutions/articles/155000007530-advanced-filters-in-smart-lists)).

**Filter format, version 2** (`segmentFilterSchema` in zod and `contacts_in_segment` in SQL, kept in step):
- `{ "all": [conditions] }` stays valid. Every pack segment uses it.
- `{ "any": [ { "all": [conditions] }, ... ] }`: groups are joined with OR, conditions inside a group with AND. Limits: 10 groups, 20 conditions per group. Both zod and SQL enforce them (closes a Task 9 deferred minor).
- Existing semantics stay (core migration `segments_fn` header): a missing value never matches `eq`, `neq`, `gte`, `lte` or the day ops; only `is_empty` matches it. Ruling 26 is applied now: an empty string counts as missing for every field. The day count is capped at 100,000 in zod as well as in SQL.

New fields:

| Field | Ops and values | Meaning |
|---|---|---|
| `owner` | `eq`/`neq` a member id or `"me"`; `is_empty`, `not_empty` | `"me"` resolves to `auth.uid()` when the list runs, so a saved "My contacts" works for everyone. |
| `location_id`, `company_id` | `eq`/`neq` an id; `is_empty`, `not_empty` | Ids of the same client (an unknown id is an invalid filter). |
| `consent.<channel>.<purpose>` (for example `consent.sms.marketing`) | `eq`/`neq` `"granted"`, `"revoked"` or `"not_recorded"` | Uses the latest consent row by `captured_at desc, id desc`, as in core spec §5. |
| `opportunity` | `has` or `has_none`, with value `{ "pipeline_id"?, "stage_id"?, "status"? }` (at least one key) | True when one deal of the contact matches every given key. "Has an open deal in Install" is `has {pipeline_id, status: "open"}`. A stage must belong to the given pipeline. |
| `last_activity_at` | `older_than_days`, `newer_than_days`, `gte`, `lte` (dates) | The newest activity of type note, call, sms, email or stage_change, or the contact's `created_at` if it has none. "No activity in 300 days" therefore also catches contacts nobody ever touched. Imports and system events do not count. `ponytail:` computed with a correlated subquery on `activities_contact_idx`; add a `contacts.last_activity_at` column kept by a trigger if lists over 50,000 contacts get slow. |

**List, search, sort and paging.**
- One server action, `listContacts`, serves the contact list. It takes the segment id or the unsaved filter, the search text, the sort, the page and the page size, and calls `contacts_in_segment(p_client_id, p_filter, p_q)`.
- `p_q` moves the current search (name, "first last", email or phone) from `contactSearchFilter` into SQL, so bulk runs and exports select exactly what the list shows.
- Sort options: name (last name, first name, id), email, phone, source, date created and date updated. Ties break on id. `.order()` runs on the function result.
- Page sizes are 25, 50 and 100, with an exact count ("Showing 1–25 of 1,284"). `ponytail:` offset paging; switch to keyset paging if one client passes about 100,000 contacts.
- Sorting by a custom field is **(optional)**.

**Column chooser.** Available columns: name, email, phone, owner, source, location, company, tags, date created, date updated, and each contact custom field. The chooser is a popover with checkboxes and Move up / Move down buttons, so no dragging is needed (WCAG 2.5.7).

**URL.** Segment id, columns, sort, page size and page are ids and words, so they live in the URL. An unsaved filter can hold contact data (an email, a custom text value), so it stays in page state and reaches the server in a POST body (ruling 30). To keep a filter, save it as a segment.

**Builder.**
- Groups of condition rows: field, then operator (by field type), then value (by type: text, number, date input, dropdown options, member picker, location picker, company search, or pipeline + stage + status for `opportunity`).
- "Add condition" adds to a group; "Add OR group" adds a group.
- A live count, debounced 400 ms (`count: exact, head: true`).
- Plain-language errors on the row they belong to.
- **(optional)** The filter is also shown as a plain-English sentence (A4 "better than GHL").

**Saving.**
- "Save as segment" stores `filter`, `view` (columns and sort) and `created_by`.
- Before inserting, the action runs the filter once with a limit of 0. A filter the client's fields cannot run is refused with a plain message (closes a Task 9 deferred minor).
- Staff rename, edit and delete their own segments. Owners and admins can change any segment. Pack segments (`created_by` null) are read-only for staff and are marked "From the HVAC pack".

**Acceptance criteria**
1. In the builder, build "tag is Maintenance member AND last activity older than 300 days" and see the count. Save it. Reopening it shows the same contacts, columns and sort.
2. A segment with two OR groups returns the union of the two groups, with no duplicate rows.
3. The list sorts by name and by date created, in both directions, across pages.
4. "SMS marketing consent is revoked" returns exactly the contacts whose latest SMS marketing consent row is `revoked`.
5. "Has an open deal in pipeline Install" ignores contacts whose only Install deal is won.
6. An invalid filter (a deleted custom field, a stage from another pipeline) shows a plain-language error and is not saved.
7. A staff member cannot rename a pack segment or another user's segment (database test).
8. A database test proves a segment for client A never returns a contact of client B, nor a trashed contact.

### 7.2 Deal filters, search, saved views, totals and paging (gap 2)

**GHL.** Deals can be filtered by owner (with "me"), status, value, dates and custom fields, combined with AND/OR, and searched by name ([filters](https://help.gohighlevel.com/support/solutions/articles/155000001241-how-to-filter-opportunities), [search](https://help.gohighlevel.com/support/solutions/articles/155000002043-searching-for-opportunities)). Saved views keep filters, sorting and columns ([opportunity smart lists](https://help.gohighlevel.com/support/solutions/articles/155000007734-smart-lists-in-opportunities)). Whether GHL shows a total per stage column is unverified (GHL-PARITY "Unverified or open").

**Filter bar, on the board and the list.** Each control is a URL parameter:

| Parameter | Example | Condition |
|---|---|---|
| `owner` | `me`, `none`, a member id | owner is me / empty / that member |
| `status` | `open,won` | status in the list |
| `stage` | `12,13` | stage in the list |
| `min`, `max` | `5000` (dollars) | value at least or at most, converted to cents |
| `created`, `closed` | `this_month`, `last_30_days`, `2026-10-01..2026-10-31` | date range in the client's time zone; presets are resolved when the page loads, so a bookmark stays "this month" |
| `tag` (repeatable) | `Maintenance member` | the deal's contact carries any of these tags |
| `cf.<key>`, `cf.<key>.min`, `cf.<key>.max` | `cf.lost_reason=Financing declined` | deal custom field; offered only for dropdown, multi-select, boolean, number, money and date fields |
| `view`, `sort`, `page`, `size` | `list`, `-value` | layout and list paging |

Every value is an id, an enum, a number, a date, a tag or a dropdown option, never free text. Search by deal name or contact name goes through a server action and stays out of the URL (ruling 30). Text custom fields are not offered as filters, so no free text reaches the URL.

**Server.**
- zod parses the parameters into a condition list `{ all: [...] }` with the same shape as contact conditions (field, op, value).
- `opportunities_matching` applies the conditions, using the same whitelist-and-`format()` approach as `contacts_in_segment`.
- `opportunity_stage_totals` returns `(stage_id, deals, value_cents)` for every stage of the pipeline, zero rows included, under the same filter.

**Paging.** The 500-deal cap goes away (Task 12 deferred minor).
- Board: `opportunity_board` returns the first 20 deals of each stage in one call (`row_number() over (partition by stage_id order by id desc)`). Each column then has "Load more (N more)", which loads the next 20 by keyset (`id < last id`).
- List: pages of 25/50/100 with an exact count. It sorts by name, value, stage, date created or date closed.

**Column header.** Each column shows its count and total value under the active filter (Design §6 column header and stage rail).

**Saved views.** "Save view" stores the current parameters (without page) in `opportunity_views`, with a name and the pipeline. Opening a view rebuilds the URL from them. Editing and deleting follow the segment rules: members change their own views, owners and admins change any view.

**Acceptance criteria**
1. Filtering the board to "owner me, status open, value at least $5,000, created this month" shows only matching deals, and each column's count and total equal a direct SQL sum over the same filter.
2. Copying the URL into a new tab reproduces the same view. The URL holds no contact name, email or phone, and no search text.
3. In a pipeline with 2,000 deals in one stage, "Load more" reaches all 2,000, and the list's pages add up to 2,000. Nothing is cut off silently.
4. A saved view reopens with the same filters, layout and sort.
5. Searching "garcia" finds deals whose name or contact name contains it, and the search text never appears in the URL.
6. Filtering by lost reason works (`cf.lost_reason`).

### 7.3 Bulk contact actions (gap 3)

**GHL.** Bulk actions add or remove tags, delete (restorable for about 60 days) and more, and there is a bulk-action log ([bulk actions](https://help.gohighlevel.com/support/solutions/articles/48001167703-bulk-actions-for-contacts-smartlists)). GHL's deal "select all" covers only the current page ([opportunity bulk actions](https://help.gohighlevel.com/support/solutions/articles/155000005536-bulk-actions-for-opportunity-cards)). Trifecta selects everything that matches.

**Selecting.**
- Each row has a checkbox, and the header checkbox selects the page.
- After selecting the page, a banner offers "Select all 2,400 contacts that match". The selection is then the current segment or filter plus the search text, and `bulk_run_create` resolves it on the server.
- Trashed contacts can never be selected, because RLS and the explicit filter both exclude them.

**Actions.**

| Action | Who | Per-record result |
|---|---|---|
| Add tag | members | Succeeds if the contact already has the tag. Fails with "Already has 50 tags" when it is full (the zod tag limit). |
| Remove tag | members | Always succeeds. |
| Set owner | members | The owner must be a member who can reach the client; this is checked once, at creation. |
| Move to trash | owners and admins | The confirmation requires typing the number of contacts (for example `2400`). Same effect as §7.10 for each contact. |
| Export | owners and admins | Not a run: goes straight to §7.4 with the selection. |

**Runs.**
- `bulk_run_create(p_client_id, p_object, p_action, p_args, p_selection)` takes the selection as `{ "ids": [...] }` (checked rows) or `{ "segment_id" | "filter", "q" }` (all matching). It resolves the selection to `bulk_run_items` in one statement and returns the run id.
- §5.4 describes the mechanism: a run is created, then stepped 500 items at a time from the dialog, with a progress bar announced through `aria-live="polite"` at 25% steps.
- A target that was deleted or merged in the meantime fails with "Contact not found (deleted or merged)". The other targets still complete.
- Limit: 100,000 targets per run (`CR012`).
- Only the creator or an admin can resume or cancel a run. Cancelling leaves the remaining items pending, and the run ends `cancelled`.
- Every step re-checks client access (and the admin role for trash) with the caller's JWT. Someone removed mid-run cannot continue.

**Bulk actions log.** This client page lists the runs with action, who, when, selection label, total, succeeded, failed, status and Resume or Cancel. Opening a run lists the failed items with a link to the record and the reason. The `bulk_runs` row is the log; no extra activity is written per run. Bulk trash also writes the audit rows `bulk.started` and `bulk.finished`.

**Acceptance criteria**
1. Tag 3 selected rows: all 3 get the tag, and the log shows one run with 3 succeeded and 0 failed.
2. "Select all 2,400 matching", then "Set owner": the log shows 2,400 succeeded and 0 failed, and a SQL count confirms 2,400 contacts with that owner.
3. A staff member cannot start a bulk trash. The UI hides it, and `bulk_run_create` raises `CR006` (database test).
4. A contact that already has 50 tags fails with its reason, and the other rows still complete.
5. Closing the page halfway leaves the run resumable. Resume finishes it without processing any item twice.
6. A staff member removed from the client cannot run another step (database test).

### 7.4 CSV export of contacts and deals (gap 4)

**GHL.** Exports cover the visible columns of a filter or selection. They run in the background and can be downloaded for 30 days. Only agency and location admins can download. Notes are cut to 255 characters ([export](https://help.gohighlevel.com/support/solutions/articles/48001238482-contacts-export-as-csv-upgrade)).

**Design.**
- An "Export" button on the contact list, the deal list and the contact bulk bar opens a dialog. The dialog chooses the columns: the visible columns are preselected, each custom field is its own column, tags go in one column, and contacts get one column per consent channel and purpose with the latest status.
- Download is a `POST` to the route handler `/clients/[clientId]/export` with a form body: object, selection (segment id, unsaved filter, or ids), search text and columns. Nothing goes in the URL.
- The handler:
  1. requires a session at aal2 and checks that the `Origin` header is the site's own origin (route handlers do not get the CSRF check that server actions have);
  2. counts the rows;
  3. calls `export_begin`, which refuses anyone who is not an owner or admin (`CR006`), refuses more than 100,000 rows (`CR013`), and writes the `export.contacts` or `export.opportunities` audit row: who, when, row count, column keys and selection label, never filter values;
  4. streams the CSV in keyset pages of 1,000 rows through the user's RLS-scoped client, with `Content-Disposition: attachment`, `Cache-Control: no-store` and a file name with no contact data (`contacts-<client id>-2026-10-08.csv`).
- Format: RFC 4180 quoting, UTF-8 with a byte order mark (so Excel reads accents), and dates in ISO 8601.
  - Contacts: phones in E.164, tags joined with `, `.
  - Deals: value in dollars; owner as the member's email (looked up with the service role after the admin check, so the deal import can map it back); pipeline and stage by name; contact name, email and phone; created and closed dates; `external_id`; custom fields. The lost reason is a custom field, so it gets its own column.
- **Formula injection.** A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so spreadsheets do not run it. The contact and deal CSV imports remove one leading `'` that comes before one of those characters, so a round trip loses nothing. An E.164 phone therefore exports as `'+13125550142`, which also stops Excel from turning it into a number.
- **No stored file.** The file is built when requested and never kept, so there is no link that could leak or need to expire.
- `ponytail:` streaming within one request, capped at 100,000 rows. If a client needs more, add a background export that writes to a private Storage bucket with a 15-minute signed link.

**Acceptance criteria**
1. Exporting a 10,000-contact segment returns 10,000 data rows with their custom-field values, matching a SQL count.
2. Commas, quotes, line breaks, accented letters and cells starting with `=`, `+`, `-` or `@` survive a round trip through the contact CSV import unchanged. Tags that contain `;` are the one exception, because the import splits tags on `,` and `;`.
3. A staff member is refused, both from the UI and with a direct `POST` (403, nothing streamed).
4. Each export appears in the audit log with who, when, the row count and the columns.
5. A `POST` from another origin is refused. Opening the export URL with `GET` returns 405, and no file can be fetched again later.

### 7.5 Global search, Ctrl K (gap 5)

**GHL.** Cmd/Ctrl+K searches contacts, deals and other objects, respects permissions, and is a Labs (beta) toggle ([Global Search V2](https://help.gohighlevel.com/support/solutions/articles/155000008323-global-search-v2)). In Trifecta it is a fully released feature for everyone (GHL-PARITY "Where copying GHL would be a mistake", item 3).

**Design.**
- The palette is shadcn `Command`, opened by the top-bar trigger, Ctrl K or Cmd K, from every app page.
- Search starts at 2 characters and waits 250 ms after typing stops. The text goes to the server action `globalSearch`, never into a URL.
- Scope switch: "This client" (default inside a client workspace) or "All my clients" (default on agency pages). Results in "All" mode show the client's name.
- `search_records(p_q, p_client_id)` (invoker, so RLS limits it to reachable clients and live rows) returns up to 8 results per kind:
  - contacts by "first last", email, or phone digits: the query's digits, when there are at least 4, are matched inside the stored E.164 number, so `312-555-0142`, `(312) 555-0142` and `3125550142` all find `+13125550142`;
  - deals by name;
  - tasks by title, open tasks first.
- Text is matched with `ilike`, with `%`, `_` and `\` escaped as in `likeLiteral`.
- Choosing a result opens the contact or deal page (ids only in the URL). A task opens its contact or deal page, or "My tasks" when it has neither.
- `ponytail:` `ilike` scans each client's rows. Add `pg_trgm` GIN indexes if the 1-second test fails, or once "All my clients" covers more than about 500,000 contacts.

**Acceptance criteria**
1. Ctrl K and Cmd K open search on every app page. Esc closes it and returns focus to where it was.
2. Searching `312-555-0142` finds a contact stored as `+13125550142`.
3. With 10,000 contacts in one client, results appear within 1 second of the debounce (integration test on local Supabase).
4. Arrow keys move through results and Enter opens one, with no mouse.
5. No result comes from a client the user cannot reach, or from the trash (database test with a staff member assigned to one client).
6. The search text never appears in a URL, in server logs or in the audit log.

### 7.6 Asking for a lost reason (gap 6)

**GHL.** A managed lost-reason dropdown is chosen when a deal is marked lost, and it is used in exports, automations and dashboards ([changelog, Dec 22, 2023](https://ideas.gohighlevel.com/changelog/the-lost-reason-field-is-now-available-in-opportunity-custom-fields-settings)). Whether GHL can make it required is unverified. GHL has four fixed statuses ([statuses](https://help.gohighlevel.com/support/solutions/articles/48000982199-editing-opportunities-status)); Trifecta keeps status tied to the stage's kind.

**Design.**
- The reason list is the client's deal field with key `lost_reason` (type dropdown), which every base pack defines. If the client removed that field, or changed its type, no prompt appears, the "require" switch is disabled, and Settings says why.
- Settings → Pipelines gets a "Require a lost reason" switch per pipeline (`pipelines.require_lost_reason`), owners and admins only. It is off by default (open question 2).
- Moving a deal to a lost stage, whether by drag, by "Move to stage" or in bulk, opens a dialog: "Why was this deal lost?" with the reason dropdown and an optional note (up to 500 characters).
  - Cancel leaves the deal in its old stage. Ruling 33 already commits a board move only on an explicit action.
  - When the reason is required, "Mark lost" stays disabled until a reason is chosen.
- `move_opportunity(p_opportunity_id, p_stage_id, p_lost_reason, p_lost_note)` calls `private.move_deal`. When the target stage is lost:
  - no reason when the target stage's pipeline requires one raises `CR004` (for a move between pipelines, the pipeline the deal moves into decides);
  - a reason that is not one of the field's options raises `CR005`;
  - otherwise `custom.lost_reason` is set, and the reason and note go into the `stage_change` activity body.
- Leaving a lost stage removes `custom.lost_reason`. The activity keeps the history, and a lost-reason filter then only matches deals that are lost now.
- `closed_at` changes only when the status changes: set to now when the deal becomes won or lost, cleared when it reopens, kept when a won deal moves to another won stage (sharpens ruling 20's function).
- The Lost badge on the card shows the reason (Design §6 card). The timeline shows "Lost: Financing declined", with the note.
- GHL export: the reason already travels as the `lost_reason` custom field (export sends deal custom values, ruling 39). Mapping it to GHL's native lost-reason list is **(optional)**, after the manual GHL check confirms how that API takes reason ids.

**Acceptance criteria**
1. Dragging a deal to Lost opens the dialog. Cancel leaves it in its old stage, with no activity written.
2. On a pipeline that requires a reason, the move cannot complete without one: the UI blocks it, and `move_opportunity` raises `CR004` (database test).
3. A reason not in the list is refused (`CR005`).
4. The reason appears on the card and in the timeline. The deal list can be filtered by it (§7.2).
5. Reopening a lost deal clears `custom.lost_reason` and keeps the old reason in the timeline.

### 7.7 Bulk deal actions and moving between pipelines (gap 7)

**GHL.** Bulk deal actions assign an owner and change pipeline, stage and status. "Select all" covers only the current page, and dragging is disabled while selecting ([bulk actions](https://help.gohighlevel.com/support/solutions/articles/155000005536-bulk-actions-for-opportunity-cards), [bulk edit](https://help.gohighlevel.com/support/solutions/articles/155000003097-bulk-edit-opportunities)).

**Moving across pipelines.**
- `private.move_deal` accepts any stage of the same client: `select ... from pipeline_stages where id = p_stage_id and client_id = <the deal's client>`. It updates `pipeline_id` and `stage_id` together and sets status and `closed_at` as in §7.6.
- The `stage_change` activity body gains `from_pipeline_id` and `to_pipeline_id`.
- `CR002` now means "stage not found for this client". The existing composite foreign keys (`(client_id, pipeline_id)` and `(pipeline_id, stage_id)`) still reject any mismatch, even if the function had a bug.
- The deal page and the card menu get "Move to pipeline…", a dialog with a pipeline picker and a stage picker.

**Bulk.**
- Selection works in the list (checkboxes plus "Select all N matching" across pages) and on the board (a "Select" mode with checkboxes on cards; dragging is off while selecting, as in GHL).
- Actions: move to a stage of this pipeline, move to another pipeline and stage, and set owner. They run as bulk runs with `object = 'opportunity'` (§5.4). Each deal moves through `private.move_deal`, so each gets its own `stage_change` activity.
- Moving to a lost stage asks for one reason, applied to every selected deal. A deal already in the target stage succeeds with no change and no activity.

**Acceptance criteria**
1. Moving 20 deals from "Service" to a stage of "Install" keeps their contact, value and custom fields, sets status from the new stage, and writes 20 `stage_change` activities.
2. A stage of another client is rejected, by the function (`CR002`) and by the foreign keys (database test that bypasses the function).
3. "Select all matching" works across pages: 120 matching deals with page size 50 give a run of 120.
4. A bulk move to Lost on a pipeline that requires a reason cannot start without one.
5. A staff member assigned to the client can run bulk deal actions. One not assigned cannot (database test).

### 7.8 Finding and merging duplicate contacts (gap 8)

**GHL.** Duplicates are found by email, phone or name. The user picks a master record, related records move to it, up to 10 contacts can be merged at once, only admins can merge, and merges cannot be undone ([merge](https://help.gohighlevel.com/support/solutions/articles/48001202210-how-to-manage-and-merge-duplicate-contacts)). Trifecta's improvements: a choice per field and an undo window (GHL-PARITY "Where copying GHL would be a mistake", item 6).

**Finder.**
- Contacts → Duplicates calls `duplicate_groups(p_client_id)` (invoker; live contacts only). Groups:
  - same `lower(email)`;
  - same E.164 phone and same `lower(last_name)`, with the last name not empty. This leaves out households that share a phone under different last names (core spec §5).
- A contact can appear in an email group and in a phone group. Groups are ordered by size, 50 per page.
- Every member can view the page. Only owners and admins see "Merge".
- **(optional)** "Not duplicates" to hide a false group. Until that exists, a false group simply stays listed.
- **(optional)** "Merge" in the contact bulk bar for 2–10 selected contacts the finder missed (for example a typo in the email).

**Merge review screen.**
- The chosen contacts (2 to 10) are shown side by side. One radio button picks the survivor. It is preselected to the contact linked to GHL when exactly one is linked, otherwise the oldest.
- Each field where two contacts hold different non-empty values gets a radio button per value. The survivor's value is preselected.
- Core fields: first and last name, email, phone, source, owner, location and company.
- Custom fields follow ruling 22. The survivor's stored `custom` is the base. Keys that only merged contacts have are added. For a conflicting key, the chosen value is written. Values are copied as stored and never converted (ruling 23). A merge never removes a key or empties a field, so no required-field check can block it.
- Tags are combined, survivor's tags first. If the result would pass 50 tags, the merge is refused (`CR008`).
- The summary states what will happen, for example: "Moves 3 deals, 4 tasks, 22 timeline events and 6 consent records to Ana Lopez. Tags combined: 7. Jose Lopez's GHL contact (id abc123) stays in GHL and will no longer be updated by Trifecta."

**`merge_contacts`** (definer, owners and admins, one transaction):
1. Checks: 2–10 distinct contacts of the client, all live, survivor not among the merged (`CR007`). Locks the contact rows `for update` in id order, so two merges cannot deadlock or interleave.
2. Writes the survivor's chosen fields and the combined tags and custom values.
3. Moves `tasks`, `activities`, `opportunities` and `consents` from the merged contacts to the survivor. All consent rows are kept; the newest row per channel and purpose decides, as always.
4. Deletes the merged contacts' `sync_map` rows of type `contact`. Their GHL ids go into `ghl_left`. GHL is never touched. Map rows for moved deals, tasks and notes stay. The next export updates them under the survivor's GHL contact. If GHL answers 404 for a task or note now filed under another contact, ruling 39 removes the map row and the next run re-creates it.
5. Moves the merged contacts to the trash: `deleted_at = now()`, `merged_into_id = survivor`. They are hidden everywhere, listed in the Trash as "Merged into Ana Lopez", and purged after 30 days.
6. Writes a `contact_merges` row (before and after values, tags added, moved ids, `ghl_left`), a `system` activity on the survivor ("Merged #812, #977; GHL contact abc123 stays in GHL"), and a `contacts.merged` audit row with ids, the field-to-source choices and `ghl_left` (no values, §5.5).

**GHL after a merge.**
- If the survivor is linked, the next export updates it by id (ruling 39).
- If the survivor is not linked, the next export upserts it by email or phone. GHL usually matches the merged contact's old GHL record, and because that record's map row is gone, the survivor takes it over.
- Ruling 38's "Shares email or phone with contact #id; merge them in Trifecta first" stops appearing once the duplicates are merged, because trashed contacts are ignored.

**Undo merge** (`unmerge_contacts`, owners and admins).
- Offered from the Trash on any merged contact, and on the survivor's merge activity, for 30 days.
- Allowed while the merge is not undone, every merged contact is still in the trash and still points to the survivor, and the survivor is not in the trash. Otherwise `CR009`.
- What it does:
  - moves the recorded child records that still belong to the survivor back to their original contacts (records created after the merge stay with the survivor);
  - restores the survivor's before values for the fields the merge changed, overwriting later edits to those fields (the dialog names them);
  - removes the tags the merge added, if they are still there;
  - takes the merged contacts out of the trash;
  - writes the `contacts.unmerged` audit row and a `system` activity on each contact.
- GHL links are not restored, and the dialog says so. The next export matches the restored contacts by email or phone. If they still share one with the survivor, ruling 38 holds them back until they are merged again or edited.

**Acceptance criteria**
1. Two contacts with the same email, in any letter case, appear in one group. Two contacts with the same phone and different last names do not.
2. After a merge, every task, activity, deal and consent of the merged contact points to the survivor. The timeline shows the merge. The merged contact is in the Trash as "Merged into …".
3. With the survivor linked to GHL: the next export (mock GHL) makes no create call for either contact, and the merged contact's GHL id appears in the audit row and on the merge activity.
4. The user's per-field choice is what the survivor stores. A custom key only the merged contact had is added.
5. Undo within 30 days restores both contacts and puts each moved record back where it was. After the purge, undo is refused with `CR009`.
6. A staff member is refused (`CR006`). Merging contacts of two different clients is refused (`CR007`).

### 7.9 Team roles, client assignment and audit log (gap 9)

**GHL.** Agency users have roles and permissions ([agency roles](https://help.gohighlevel.com/support/solutions/articles/155000002543-how-to-manage-agency-user-roles-and-permissions-in-highlevel)). Sub-account users can be limited to "Only Assigned Data" ([sub-account roles](https://help.gohighlevel.com/support/solutions/articles/155000002544-sub-account-user-roles-permissions-and-assigned-data)). Audit logs record who, what and when, with before and after values, and are deleted after 60 days ([audit logs](https://help.gohighlevel.com/support/solutions/articles/155000006667-audit-logs)).

**Roles** (§8.1 has the full matrix):
- Owners and admins reach every client of the agency and do everything. Only owners give, change or remove the owner role (`CR011`). The last owner cannot be demoted or removed (`CR010`).
- Staff reach only their assigned clients, where they work with contacts, deals, tasks, notes, consents, imports, single-contact trash and restore, non-destructive bulk actions, their own segments and views, and GHL sync jobs. They see Settings read-only.
- Creating a client becomes owner/admin-only (`clients_insert` uses `is_agency_admin`). The client is created by `create_client_with_pack`, a security invoker function, and a staff member without an assignment could not even see the new client to apply its pack (open question 1). The current create message for code 42501 becomes "Only owners and admins can create clients" (closes a Task 6 deferred minor).

**Team screen** (Agency → Team, owners and admins).
- Lists members with email, role and assigned clients ("All clients" for owners and admins). Emails are read with the service role after the admin check. **(optional)** A "Two-factor set up" column, read the same way.
- **Invite:** email, role and, for staff, a client checklist. The server action:
  1. checks the caller is an owner or admin (an RLS read of their own membership);
  2. calls `auth.admin.inviteUserByEmail` with `redirectTo = <SITE_URL>/auth/confirm` (ruling 27);
  3. calls `add_agency_member`, which inserts the membership, the assignments and the audit row in one transaction.
  If the email already has an account (for example a member removed earlier), it adds the membership without sending an email and tells the inviter.
- **Change role:** `set_member_role`. Moving an admin to staff asks which clients to assign. With none, they see nothing.
- **Assign clients:** `set_client_assignments(p_member_id, p_client_ids)` replaces the member's set. The composite foreign keys reject clients of another agency.
- **Remove:** `remove_member`. Their assignments go with the membership. The auth account stays (it can be re-invited). Its sessions remain valid until they expire but reach nothing, because every helper checks membership. Records they own keep `owner_user_id`.
- New members must enroll TOTP on first sign-in. The existing `/mfa/enroll` flow and the aal2 check in every helper already enforce this.

**Who can be an owner or assignee of a record.** `checkTeam` (Task 7) now requires a member who can reach the client: an owner, an admin, or staff assigned to it. Owner and assignee pickers list only those people. A staff member who loses an assignment keeps their old records' `owner_user_id`; the UI shows their name with "(no access)".

**Audit log** (Agency → Audit log, owners and admins).
- Rows newest first, 50 per page, filtered by member, client, area (Team, Settings, Contacts, Exports, Bulk) and date range.
- Each row shows the action and its object. A Settings row expands to "field: old → new".
- Rows are kept indefinitely, which satisfies "at least a year".

Audited events (§3, item 8):

| Event | Written by |
|---|---|
| member invited, role changed, assignments changed, removed | team functions |
| settings rows inserted, updated or deleted; client created, updated or deleted | `private.audit_settings` trigger |
| GHL connection saved (never the token) | `ghl_connection_save` |
| contact trashed, restored, deleted permanently, purged | trash functions, purge |
| contacts merged, merge undone | merge functions |
| contact or deal export | `export_begin` |
| bulk trash run started and finished | bulk functions |

**Acceptance criteria**
1. A staff member assigned to client A reads and writes A, and reads nothing of client B in any client table, including `bulk_runs`, `bulk_run_items` and the sync tables. Staff read no `audit_log` or `contact_merges` rows at all (database test looping over every table, like the existing RLS test).
2. Owners and admins read both clients without any assignment.
3. Removing an assignment cuts access on the next query (database test).
4. A staff member's export, bulk trash, merge, "Delete permanently" and settings write are each refused (database tests).
5. Every export, trash, permanent delete, merge and settings change appears in the audit log with actor and time.
6. An invited member at aal1 (no TOTP yet) reaches no client (database test).
7. An admin cannot make someone an owner, and the last owner cannot be demoted or removed.
8. After the migration, every existing staff member still reaches every client they reached before (the backfill).

### 7.10 Trash and restore (gap 10)

**GHL.** Deleted contacts can be restored for about 60 days ([bulk actions](https://help.gohighlevel.com/support/solutions/articles/48001167703-bulk-actions-for-contacts-smartlists), [deleting contacts](https://help.gohighlevel.com/support/solutions/articles/155000000583-how-to-delete-contacts-and-their-data)). Trifecta keeps 30 days (owner decision, §2.1) and adds a logged permanent delete for privacy requests.

**Move to trash.**
- "Move to trash" is on the contact page and in bulk (§7.3). The confirmation names the contact.
- `trash_contacts` stamps `deleted_at` and `deleted_by` on the contacts, and the same `deleted_at` on their tasks. Activities, consents and deals stay as they are.
- Any member who reaches the client can trash one contact. More than one id at once needs an owner or admin (`CR006`), which enforces "bulk delete is admin-only" in the database.
- The existing `deleteContact` action now moves to the trash; it no longer hard-deletes.

**Hidden everywhere** (§5.2, §5.6): lists, segments, search, duplicates, bulk selection, CSV export and the GHL export.
- A trashed contact's deals stay on the board. Their contact shows as "Contact in trash": the deal has a `contact_id`, but RLS returns no contact.
- Importing a CSV row whose email matches a trashed contact creates a new contact. The trashed one does not exist for normal queries. If it is restored later, the duplicate finder shows the pair.

**Trash tab** (Contacts → Trash).
- `list_trash` returns, for any member who reaches the client: name, email, phone, deleted by, deleted on, "Deleted permanently after <date>" (deleted on + 30 days), and "Merged into …" for merged contacts.
- Actions:
  - **Restore** (members): `restore_contacts` clears `deleted_at` and `deleted_by` on the contact and on the tasks with the same stamp. Its GHL link was never removed, so the next export updates it again. Merged contacts cannot be restored: `restore_contacts` skips them and reports how many it skipped, and the Trash offers "Undo merge" for them instead (§7.8).
  - **Delete permanently** (owners and admins).

**Delete permanently** (privacy requests), from the Trash or the contact page.
- The dialog names the contact, lists its deals, and offers "Also delete these N deals" (off by default; the hint says deal names often contain the person's name).
- It also states "Trifecta never deletes in GHL. If this person asked to be deleted there too, delete GHL contact abc123 in GHL."
- `erase_contacts` (owners and admins), in one transaction, works on live or trashed contacts:
  1. deletes the contact (tasks, activities and consents cascade; deals are unlinked as in core spec §5, or deleted when chosen);
  2. deletes the `sync_map` rows of the contact, of its tasks and notes, and of any deleted deals;
  3. deletes `contact_merges` rows that involve it, and clears `merged_into_id` on any other contact of those merges, so they can be restored normally;
  4. writes a `contacts.erased` audit row with ids, counts and the GHL ids left in GHL.
- Audit rows never held contact values (§5.5), so nothing else needs redacting.

**Purge.** The daily job in §6.4 runs the same deletion for contacts trashed more than 30 days ago, without deals.

**Acceptance criteria**
1. A trashed contact can be restored within 30 days with its tasks, activities and consents intact, and its tasks reappear in "My tasks".
2. A contact trashed 31 days ago is gone after the purge, with its tasks, activities, consents and `sync_map` rows, and one `contacts.purged` audit row exists for the client.
3. "Delete permanently" removes the contact immediately. The audit log records who and when, and holds no name, email or phone of the contact.
4. A trashed contact, and its deals, tasks and notes, are never sent to GHL (integration test with mock GHL).
5. A user cannot set `deleted_at` with a direct API update, cannot hard-delete a contact with a direct API delete, and cannot read a trashed contact with a direct select (database tests).
6. A staff member cannot delete permanently or trash two contacts in one call (database test).

### 7.11 CSV import of deals (gap 11)

**GHL.** CSV import covers contacts and opportunities, maps columns, matches contacts by email first and then phone, and is admin-only ([CSV import](https://help.gohighlevel.com/support/solutions/articles/155000003905-importing-contacts-and-opportunities-via-csv)). Trifecta keeps imports open to members who reach the client (open question 3).

**Design.**
- The import page gets a choice: Contacts or Deals. Deals reuse the upload, mapping and 20-row preview, and chunks of 500 rows (the server-action body limit, Task 8 note).
- Mapping targets:
  - deal name (required); pipeline (by name); stage (by name); value in dollars; owner (member email);
  - contact email, phone, first name and last name; external ID; lost reason; deal custom fields.
  - Without a pipeline column, the mapping screen asks for a default pipeline.
- `prepareOpportunityRows` (a pure function, as in ruling 2) parses value, phone (`normalizePhone` with `isValid()`, ruling 21), owner email to member id (the member must reach the client; otherwise a warning and no owner) and custom values (only provided keys are validated, ruling 25). Pipeline and stage names are matched without regard to case or surrounding spaces.
- `import_opportunities(p_client_id, p_rows)` (invoker) first checks the client is visible (42501), then takes the same advisory lock as `import_contacts`, because it may create contacts (ruling 24). Per row:
  1. **Contact:** match a live contact by email, then by phone. If none matches and the row has an email or phone, create the contact. Ruling 25 applies: when the client has required contact fields the row lacks, the contact is not created and the row fails with "Contact not found and not created: missing required field <key>". A row with neither email nor phone imports the deal without a contact, with the warning "No contact linked".
  2. **Stage:** an unknown pipeline, or a stage that is not in that pipeline, fails the row with its number: "Row 14: stage 'Proposal sent' not found in pipeline 'Install'".
  3. **External ID:** a row with an `external_id` that already exists updates that deal: name, value, owner, contact link, and custom values merged per ruling 22. A different stage moves it through `private.move_deal`, so a `stage_change` activity is written. Without an external ID the row always creates a deal; the page warns that importing the same file twice then creates duplicates.
  4. **Lost reason:** for a deal created or moved into a lost stage, the reason is checked against the `lost_reason` options; an unknown reason gives a warning and is left blank. A pipeline's "require" switch does not block imports, because historical data often has no reason; such rows get a warning.
  5. **Activity:** each created deal gets one `import` activity.
- `closed_at` is the import time for deals created in a won or lost stage. A "closed date" column is **(optional)**.

**Acceptance criteria**
1. Importing a 500-row file creates 500 deals linked to their matched or created contacts.
2. A row with an unknown stage name is reported with its row number, and the other rows still import.
3. Running the same file again with an external-ID column creates no deals and reports 500 updated.
4. Two imports for the same client at the same time (one of contacts, one of deals) create no duplicate contacts (database test, following ruling 24's test).
5. A row whose owner email is not a member who can reach the client imports with no owner and a warning.

## 8. Security

### 8.1 Role matrix (enforced in the database; the UI only hides what the database refuses)

| Capability | Owner | Admin | Staff |
|---|---|---|---|
| Reach clients | All of the agency | All of the agency | Assigned only |
| Contacts, deals, tasks, notes, consents: view, create, edit | Yes | Yes | Assigned clients |
| Trash one contact; restore | Yes | Yes | Assigned clients |
| Bulk tag, untag, set owner; bulk deal move and owner | Yes | Yes | Assigned clients |
| Bulk trash; delete permanently | Yes | Yes | No |
| View duplicates | Yes | Yes | Assigned clients |
| Merge; undo merge | Yes | Yes | No |
| CSV export | Yes | Yes | No |
| CSV import (contacts, deals) | Yes | Yes | Assigned clients (open question 3) |
| Settings: fields, pipelines, stages, tags, locations, GHL connection, client details | Yes | Yes | Read-only |
| Start or cancel GHL sync jobs | Yes | Yes | Assigned clients |
| Create a client | Yes | Yes | No (open question 1) |
| Delete a client | Yes | Yes | No (ruling 10) |
| Team: invite, roles, assignments, remove | Yes, including owners | Yes, except anything about owners | No |
| Audit log | Yes | Yes | No |
| Segments and deal views | All | All | Own; read all |

### 8.2 Where the risk is, and how it is contained

1. **Changing `accessible_client_ids()`** narrows access for every table at once.
   - The migration backfills assignments (§5.1).
   - `has_client_access` is redefined from it.
   - `clients_insert` and `clients_update` stop using `is_agency_member`, which ignores assignments.
   - A pgTAP test loops over every table with a `client_id` (the list comes from the catalog, not a hand-written array, so a new table cannot be missed) and asserts: staff on A see A and not B; owner sees both; aal1 sees nothing.
2. **Definer functions bypass RLS.** Each one starts with its access check and filters every statement by the client id it checked. pgTAP calls each one as an outsider, as staff without an assignment, as staff with one, and as an admin.
3. **Service-role code bypasses RLS:** the worker, the purge, the team invite and the export's owner-email lookup. Each filters `client_id` (`scopedDb`) and `deleted_at` itself (§5.6) and runs only after an access check made with the user's JWT.
4. **Column privileges** stop users from writing trash and merge columns, and from moving rows to another client. A guard test lists the exact updatable columns of `contacts` and `tasks`. A new column fails that test until it is added on purpose.
5. **No contact data at rest outside the CRM tables.**
   - No stored export files.
   - Audit rows hold ids and counts only.
   - `bulk_runs` stores a label, not filter values.
   - `contact_merges` holds values for 30 days, readable by admins only, and is removed by "Delete permanently".
6. **No contact data in URLs or logs.** Search and unsaved contact filters travel in POST bodies (ruling 30). Deal filter parameters are ids and enums. Export file names hold ids. Database errors are logged by code only (existing `dbFailure`).
7. **CSV injection** is neutralised on export (§7.4).
8. **CSRF on the export route**: `Origin` check, `POST` only, and session at aal2. All other writes are server actions, which have their own origin check.
9. **MFA** stays mandatory: every helper checks `aal2`.

## 9. Error handling

All messages are plain language. Server actions map SQLSTATEs, never message text. Codes already in use: `CR001` (deal not found), `CR002` (stage not found for this client; was "stage not in this pipeline"), `CR003` (GHL: client not found), `42501` (no access), `22023` (invalid input or filter).

| Code | Raised by | Message shown |
|---|---|---|
| `CR004` | `move_opportunity`, bulk move | "Choose a lost reason. This pipeline requires one." |
| `CR005` | `move_opportunity` | "That lost reason is not in this client's list." |
| `CR006` | every owner/admin-only function | "Only owners and admins can do this." |
| `CR007` | `merge_contacts` | "Choose 2 to 10 contacts of this client that are not in the trash." |
| `CR008` | `merge_contacts` | "The merged contact would have more than 50 tags. Remove some tags first." |
| `CR009` | `unmerge_contacts` | "This merge can no longer be undone. It was already undone, a contact was deleted permanently, or the kept contact is in the trash." |
| `CR010` | team functions | "The agency needs at least one owner." |
| `CR011` | team functions | "Only an owner can give, change or remove the owner role." |
| `CR012` | `bulk_run_create` | "Select 100,000 records or fewer." |
| `CR013` | `export_begin` | "Exports are limited to 100,000 rows. Narrow the filter or export in parts." |
| `CR014` | `bulk_run_step`, `bulk_run_cancel` | "This bulk action has already finished or was cancelled." |
| `22023` | filter functions | "This filter is not valid: <the condition>." zod catches most problems first and names the condition row. |
| `23505` | segment and view names | "A segment (or view) with this name already exists." |

Other rules:
- Bulk runs never stop on one bad record. Each failure is stored on its item with a reason, and the run continues.
- Every merge, unmerge, trash, restore, permanent delete and import chunk is one transaction, so a failure leaves nothing half done.
- If an export breaks while streaming, the browser reports the download as failed (an unfinished chunked response), and the audit row still shows the expected row count.
- Concurrency:
  - merges lock contacts in id order;
  - bulk steps lock their run row;
  - deal imports share the contact-import lock (ruling 24);
  - `move_deal` keeps the deal's `for update` lock (Task 7).

## 10. Testing

Same tools as core spec §10: pgTAP (`supabase test db`), Vitest unit tests (`tests/unit`), DB-backed integration tests (`tests/integration`, ruling 3), and one Playwright spec per UI feature, each with its own member and TOTP factor (rulings 29 and 32). Fixtures use phone numbers that pass `isValid()` (ruling 21). Where a test needs a fictional 555-01xx number that `isValid()` rejects, it is inserted with SQL.

| Feature | pgTAP | Unit | Integration | E2E |
|---|---|---|---|---|
| 7.1 Smart lists | OR groups return the union; each new field's semantics (consent latest row, `opportunity has`, `last_activity_at` fallback, `"me"`); limits; ruling 26; trashed and other-client contacts never returned; segment ownership policies | v2 schema, including v1 compatibility and the pack schema still passing | 10,000-contact list sorted by name returns pages in order | build, count, save, reopen; sort; column chooser |
| 7.2 Deal filters | `opportunities_matching` whitelist and invalid filters; stage totals equal raw SQL sums; board returns 20 per stage | URL parameters to conditions (presets in client time zone, dollars to cents, no free-text parameter) | 2,000 deals fully reachable by "Load more" and by pages | filter, bookmark reload, save and reopen a view |
| 7.3 Bulk contacts | create resolves the selection; staff trash refused; step idempotent under two concurrent calls; access re-checked per step; 50-tag failure | selection label holds no filter values | 2,400-contact set-owner run | tag 3 rows; log entry |
| 7.4 Export | `export_begin` refuses staff and over-cap counts; writes audit | CSV writer: quoting, BOM, formula escaping; import strips one leading `'` | 10,000-row export equals SQL count; round trip through `prepareImportRows`; staff `POST` gets 403; wrong `Origin` refused | admin export downloads; staff sees no Export button |
| 7.5 Search | `search_records` respects assignment and trash | digit extraction, escaping | under 1 second with 10,000 contacts | Ctrl K, type, arrows, Enter |
| 7.6 Lost reason | `CR004`, `CR005`; reason set and cleared; `closed_at` rules | dialog logic (required disables submit) | — | drag to Lost, cancel, then choose a reason |
| 7.7 Bulk deals | cross-pipeline move keeps fields and writes activity; other-client stage refused by function and by foreign keys | — | 120-deal "select all matching" run | bulk move to another pipeline |
| 7.8 Merge | children moved; `sync_map` rule; `ghl_left` recorded; `CR007`/`CR008`; undo restores; undo refused after purge; staff refused | conflict detection and defaults (survivor preselection) | merge then export to mock GHL: no create call | merge from Duplicates, then undo from Trash |
| 7.9 Roles and audit | catalog-driven RLS loop per role; settings writes admin-only; team function rules (`CR010`, `CR011`); composite foreign keys; aal1; audit trigger skips no-op updates and pack-apply rows; nobody can write `audit_log` | `checkTeam` requires client access | — | admin assigns staff to one client; staff sees only that client |
| 7.10 Trash | hidden by RLS; column privileges; restore restores tasks; purge after 30 days removes `sync_map` rows; erase options; staff limits | — | worker skips trashed contacts and their deals, tasks and notes (mock GHL) | trash, restore, delete permanently |
| 7.11 Deal import | create, update by external ID, unknown stage, ruling 25 contact rule, shared lock with contact import | `prepareOpportunityRows` | 500-row import, run twice | import a small file and see the deals |

Existing tests that change:
- pgTAP tests that delete contacts as `authenticated` move to `erase_contacts`.
- The e2e flows that create a client (Tasks 11 and 18) use an owner or admin member.
- `listSegmentContacts` and `searchContacts` tests move to `listContacts`.

## 11. Build order and dependencies

| Step | Builds | Needs | Why here |
|---|---|---|---|
| 0 | Design pass: tokens and base components (DESIGN-DIRECTION §9 steps 1–3) | Task 18 | New screens are then built once, in the final style. It can run in parallel with steps 1–3 (mostly database work). The ledger asks that Renan be told when design work starts. |
| 1 | Roles, assignments, admin-only settings, `audit_log` and the settings trigger (7.9, database part) | Task 18 | Every later admin check and audit row depends on it. |
| 2 | Trash: columns, RLS, column grants, functions, purge job, worker filters (7.10) | 1 | Every later list, search, export and bulk feature must exclude the trash from its first line of code. |
| 3 | Team screen and Audit log screen (7.9, UI) | 1 | Without it, assignments can only be set by SQL. |
| 4 | Filter format v2, `listContacts`, builder, columns, sorting (7.1) | 2 | The selection for bulk and export comes from it. |
| 5 | Global search (7.5) | 2 | Small and independent. |
| 6 | Deal filters, totals, paging, saved views (7.2) | 2 | The selection for bulk deals and deal export comes from it. |
| 7 | `private.move_deal`: lost reason and cross-pipeline moves (7.6, 7.7 single moves) | 6 | Both change the same function; build them together. |
| 8 | Bulk runs and bulk contact actions (7.3) | 1, 2, 4 | Needs roles, trash and select-all-matching. |
| 9 | Bulk deal actions (7.7) | 6, 7, 8 | |
| 10 | CSV export (7.4) | 1, 4, 6 | Needs admin checks, audit, and both selections. |
| 11 | Duplicates, merge, undo (7.8) | 1, 2 | Merged contacts live in the trash; merges are audited. |
| 12 | Deal CSV import (7.11) | 7 | Uses `move_deal` and the lost-reason rules. |

Steps 4–6 can run in parallel once step 2 is in; so can steps 10 and 11.

## 12. Open questions and build-time checks

### For the owner

1. **Can staff create clients?** Default in this spec: no, only owners and admins (§7.9). The alternative is to let staff create clients and assign them to each new client automatically.
2. **Lost reason required by default?** Default: the switch is off on every pipeline, and owners turn it on. The alternative is on by default for pack pipelines, so lost-reason reporting (#6) has data from day one.
3. **Who can import CSV files?** Default: any member who reaches the client, as today. GHL limits imports to admins. Imports only add or update records and are serialised per client.

### To confirm during the build

- Whether a Vercel streamed response is free of the 4.5 MB body limit on the chosen plan, and how many rows stream within the function time limit. Size the 100,000-row cap from that measurement (§7.4).
- Whether GHL's opportunity update accepts a new `pipelineId` (cross-pipeline moves, §7.7), and whether updating a task or note under another contact's id answers 404 (merge, §7.8). Add both to the Task 17 manual GHL check list.
- How GHL's native lost-reason field takes values, before building the optional mapping (§7.6).
- Supabase's `statement_timeout` for `authenticated` on the chosen plan (8 s by default). It sizes the 500-item bulk step and the 1,000-row export page.

## Appendix A. Where this design departs from GHL-PARITY's scope text

| Gap | GHL-PARITY says | This spec | Reason |
|---|---|---|---|
| 3 | Over 500 rows run as a background job like `sync_jobs`; each run writes one summary activity; set location | Every run is stepped from the browser and can be resumed; `bulk_runs` is the log; no location action | The user's JWT keeps RLS on every step and no worker is needed (§5.4). A summary activity would repeat the log. Location is not in the approved list. |
| 4 | Large exports run in the background; short-lived signed link | Streamed on request, never stored, capped at 100,000 rows | Nothing at rest means nothing to expire or leak. Background export is the upgrade path. |
| 6 | Export maps the reason to GHL's lost-reason field | Sent as the `lost_reason` custom field; native mapping optional | The API's reason-id handling is unverified. |
| 8 | `sync_map` rule needed an owner decision; undo through a snapshot | Owner rule applied (§2.1); undo uses the trash plus `contact_merges` | Merged contacts are trashed contacts, so the purge closes the undo window with no extra job. |
| 9 | `has_client_access` limits staff | `accessible_client_ids()` limits staff, and `has_client_access` derives from it | Ruling 8 moved every policy to `accessible_client_ids()`. |
| 10 | "Erase now" | "Delete permanently", with an option to delete linked deals | Owner's wording. Deal names often hold the person's name. |
