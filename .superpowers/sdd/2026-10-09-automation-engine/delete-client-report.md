# Delete a client (EN100) — implementer report

Branch `feat/delete-client` in `/home/user/release-e1` (from main 30ab6cc). Written as the work goes.

## Progress log

- 2026-10-12 ~17:05 UTC: container had restarted (16:53); Docker daemon not running. Starting `dockerd` was refused by the
  permission classifier ("Containment Escape"), so the local stack (54321/54322) cannot start. Working on everything that needs no
  database; the DB gate (db reset, test:db, test:int, gen:types, e2e, demo:reset) waits for dockerd.
- Migration file created: `supabase/migrations/20261012170749_client_trash.sql` (empty so far).

### Second builder (resumed 2026-10-12)

- Read the ledger files, the brief and this report. The migration above was empty and uncommitted: kept as the file name, written from
  scratch. My own attempt to start dockerd was refused by the classifier too (not retried, no workaround); the controller then started
  dockerd and `npx supabase start` in /home/user/release-e1 brought the 543xx stack up (149 migrations applied, the empty one pending).
- Findings so far (before writing code):
  - **The brief's premise "the engine's matcher and claims already skip archived clients" does not hold.** `engine_match_events`
    (newest body 20261011201030), `engine_claim` (20261011050745), `engine_fire_schedules` (20261011050741) and `engine_claim_polls`
    (20261012050308) read no client status at all. Only `stale_deal_sweep` (`c.status = 'active'`), `agency_hq_summary` and the Funding
    HQ all-clients calls skip archived clients. So each engine entry point gets an explicit `deleted_at` check (EN100 allows "archived
    status or an explicit deleted_at check").
  - `private.admin_client_ids()` does NOT go through `client_ids_of` (it reads `public.clients` by agency directly), so it needs the
    `deleted_at is null` filter of its own; `accessible_client_ids`, `has_client_access`, `module_client_ids` and `require_client_access`
    derive from `client_ids_of`.
  - No "alerts" path exists in this branch (`workflows.alerted_on` is a column nothing writes).
  - Existing hard delete: the `clients_delete` policy still lets an owner or admin delete a client row straight through the API (no UI
    uses it; many pgTAP files rely on it). Left as is; listed under concerns.
