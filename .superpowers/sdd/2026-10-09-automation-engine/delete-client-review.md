**Spec compliance:** ❌. Two gaps against the requirements: grant holders still reach a client in Deleted (EN100 "hidden everywhere for members", Critical C1), and stale-deal workflows fire late after a Restore (EN102, Important I1). Everything else in EN100, EN101 and EN102 is met.

⚠️ Not verified by me:
- **Suites not re-run.** Counts are the report's. After the EN101/EN102 fix (7fed5d9, 0fa0528) only the client-trash integration file (5/5) and two e2e specs (44/44) ran. The whole test:int and the whole e2e suite did not run again, although `engine_claim` and `engine_match_events` changed (M5).
- **UI checked by reading only.** I did not run axe, 375 px or the dialog.
- **Run paused mid-step.** `engine_lease` answers STALE, exactly as when a workflow is switched off. I did not trace an owner's Retry of an interrupted send any further.
- **Hosted DB.** Nothing was run there. The migrations were read for locks, backfills and policy changes only.
- **Audit history.** Owners and admins still read a deleted client's audit rows through the agency-level `audit_log_select` policy. That is history by design, so I did not count it as an issue.
- **Branch pushed.** `origin/feat/delete-client` already points at 0fa0528.

## Strengths
- **Re-created bodies are clean.** I diffed each body against its newest earlier body: 10 functions in 20261012170749 and 4 in 20261012191004. Each carries exactly its intended change. Grants are restated, and the live ACLs match the originals: `client_ids_of` {postgres}, `admin_client_ids` +authenticated, `replace_assignments` {postgres}, the engine and sync claims +service_role, `proposal_view` +anon.
- **EN101 is fully closed.** Live, `authenticated` holds only INSERT, SELECT and UPDATE on `clients`. There is no DELETE policy, no agency delete for members, and the only function that deletes from `clients` or `agencies` is `purge_deleted_clients`.
- **EN102 is carefully done.**
  - The delete sets aside every queued event, including future bulk-add batches.
  - It pauses active runs with a history line naming the owner.
  - The matcher sets aside stragglers, and `engine_claim` pauses unleased ones.
  - Restore moves due schedules on and catches 22023, the only code `next_fire` raises.
  - The integration RED/GREEN runs on a real send.
- **Locking is sound.** Delete and restore take FOR NO KEY UPDATE, the purge takes FOR UPDATE SKIP LOCKED, and the order is events, then workflows, then runs.
- **The purge is solid.** Each client gets its own subtransaction. Kept reasons are in plain words, transient failures and refusals are told apart, and the `kept_reason` write is skipped when nothing changed.
- **The service-role table is accurate.** I checked every row against the code (below). The webhook's 404 is tested end to end and is identical to an unknown address's.
- **The UI follows EN100.** The words are verbatim, and focus moves to the sentence after a delete or restore and back to the row's button after Cancel. The dialog is labelled and described, the form uses `method="post"`, and only owners see the Delete and Deleted controls. The e2e covers axe and 375 px.

## Issues

### Critical

**C1. Staff with a money or vault grant still reach a client in Deleted, including decrypted vault values**
- **Where:** `private.money_client_ids()` and `private.vault_client_ids()` in `supabase/migrations/20261009094940_client_grants.sql:44–68`. This branch never re-creates them. `20261012170749_client_trash.sql:9–14` and `:61–86` re-create only `client_ids_of` and `admin_client_ids`.
- **What:** each helper is `admin_client_ids()` unioned with the caller's own `client_grants` rows, with no `deleted_at` check. A staff member's grant survives the delete: `client_grants` has a foreign key to `client_assignments`, and `replace_assignments` now keeps the assignment on purpose. Live, these helpers alone gate:
  - **Money tables:** the select policies on `deal_fees`, `commissions`, `commission_events` and `client_fee_defaults`, and SELECT, INSERT, UPDATE and DELETE on `lender_commission_rules`. These are readable straight through PostgREST.
  - **`vault_open`:** `openVaultItem` (`src/lib/actions/vault.ts:160–182`) returns a value such as an SSN or account number, decrypted, for a value id of a client in Deleted. Value ids are sequential, and any id seen before the delete works. Documents fail later, at the app's RLS re-read.
  - **Money RPCs that write:** `fee_update`, `commission_record`, `commission_clawback` and `commission_returned`.
  - **`client_powers`:** it says money and vault are true for that client.
- **The owner cannot cut this access either:** `grant_set` needs access to the client, which is now hidden from them.
- **Coverage:** `client_trash.test.sql` has no grant holder, so the gap is untested. The migration header and the report's "member side" paragraph claim every member path is covered.
- **Why it matters:** EN100 requires the client hidden everywhere for members, and EN10 covers money and vault grants. A deleted client's data reachable by a member makes this unsafe to release.
- **Fix:**
  - Add a new migration that re-creates both helpers from 20261009094940, keeping the grant branch to clients not in Deleted. Either join `public.clients c on c.id = g.client_id and c.deleted_at is null`, or add `and g.client_id in (select private.client_ids_of((select auth.uid())))`.
  - Restate `revoke … from public, anon, authenticated` and `grant … to authenticated`.
  - Add pgTAP for staff S holding money and vault grants on A:
    - After the delete: A's money rows are invisible, an insert into `lender_commission_rules` is refused, `vault_open` on A's value answers NO_ACCESS, `fee_update` and `commission_record` raise 42501, and `client_powers(A)` is all false.
    - After the Restore: all of it is back.

### Important

**I1. A stale-deal workflow messages customers late after a Restore (EN102)**
- **Where:**
  - `private.stale_deal_sweep` (`20261011201030_stale_deals_catch_up.sql:55`). Its only client filter is `c.status = 'active'`.
  - `client_restore` (`20261012191004_client_trash_runs.sql:72–108`). It handles schedules, not stale-deal triggers.
- **What happens:**
  1. While the client is in Deleted it is archived, so the hourly sweep makes nothing for it.
  2. Restore puts its status back to active.
  3. Within the hour, the sweep inserts a fresh `stale:<deal>:<stage_entered_at>:<days>` event, dated now, for every open deal that crossed its N-day threshold while the client was in Deleted.
  4. The matcher starts the enabled "deal is stale" workflows. Their send steps message the deal's contact days or weeks after the trigger came due.
- **What is already fine:** deals already stale and queued at the delete are set aside and dedupe correctly. Sync imports run with `engine.bulk` on, so they start nothing.
- **Why it matters:** EN102 says nothing customer-facing fires late after a Restore. Schedules that came due while the client was in Deleted were moved to their next occurrence, but this other time-based trigger was not handled, and no test covers it.
- **Fix, one of:**
  - In `client_restore`, for each enabled workflow with an `opportunity.stale` trigger, insert the shared external ids of deals already stale at the restore as set-aside events (`processed_at = now()`, `error_code 'CLIENT_DELETED'`, `on conflict do nothing`). The sweep's not-exists check then skips them, and only deals that go stale after the restore fire. Add a pgTAP or integration case.
  - Or have Renan rule that a deal still stale at the Restore is current and may fire.

### Minor

**M1. Non-members get CR007, not 42501**
- **Where:** `private.require_client_owner` (`20261012170749_client_trash.sql:114–126`).
- **What:** an owner of another agency and a missing id both get CR007. That matches EN100's letter ("CR007 for anyone else") and leaks nothing, since a missing id answers the same.
- **Why:** it departs from the house rule in `require_client_admin` (42501 when out of reach, then CR007) and from this review's named risk.
- **Fix:** raise 42501 when the caller is not a member of the client's agency (or the client does not exist) and CR007 for its admins and staff, then adjust the two pgTAP asserts. Or keep it and record a ruling.

**M2. An owner can toggle a legal hold on a client in Deleted**
- **Where:** `public.vault_legal_hold_set`. It reads `public.clients` itself and checks only agency ownership.
- **What:** an owner can set or lift a hold on a vault item of a client in Deleted, by item id. They could restore the client anyway; the only effect is on what the purge keeps.
- **Fix:** refuse with 42501 while the client is in Deleted, or accept it as is.

**M3. The purge leaves a purged client's vault files in Storage**
- **What:** no client-delete trigger removes storage objects (`storage.objects` has `protect_objects_delete`). Once the rows are gone, `vault-dispose` never sees those files again.
- **Why:** the files are unreadable, because their keys cascade away with `vault_secrets`. But they now pile up as a routine matter.
- **Fix:** a carry to remove them through the Storage API before or after the purge, or a line in go-live §10.

**M4. The Restore message omits bulk adds**
- **What:** a delete sets aside a bulk add's waiting batches (Task 77), and they do not continue after the Restore. The Restore sentence and go-live §10 mention only paused runs.
- **Fix:** add "and bulk adds that were waiting do not continue", or accept.

**M5. Release gate and commit subject**
- **Gate:** after 7fed5d9 changed `engine_claim` and `engine_match_events`, neither the whole test:int nor the whole e2e suite was re-run. Run both at the release gate.
- **Commit:** the brief's single commit subject was not used; there are 9 commits. Squash under "feat(clients): delete a client — owners only, 30 days in Deleted with Restore, then removed for good" if one commit is wanted.

**M6. Carries for later engine work**
- **(a) Re-created functions:** once main merges into `feat/automation-engine`, any later migration that re-creates one of these must copy the body from 20261012170749 or 20261012191004, or the `deleted_at` checks vanish: `engine_match_events`, `engine_claim`, `engine_fire_schedules`, `engine_claim_polls`, `claim_sync_job`, `webhook_endpoint_resolve`, `proposal_view`, `client_ids_of`, `admin_client_ids`.
- **(b) Polls (Tasks 22 and 31):** `POLLS` is empty today. A poll spec added later resumes from its cursor after a Restore. It must not turn changes made while the client was in Deleted into customer messages, either by resetting the cursor on restore or by setting those events aside.

## Named-risk checks
1. **`client_ids_of` and RLS.**
   - **Check:** I diffed the body against 20261009064258 and compared the live ACLs. I also scanned all 154 policies on client tables for any that do not derive from `client_ids_of` or `admin_client_ids`.
   - **Result:** only the `deleted_at` filter was added, and the grants are kept. For live clients, nothing changed meaning except the EN101 drop of `clients_delete`.
   - **Gap:** of the 10 policies that do not use those helpers, `audit_log` is agency-level, `authorization_texts_insert` reads `clients` under RLS, and 8 use `money_client_ids` (C1).
2. **Every service path skips deleted clients.**
   - **Check:** I compared each row of the report's table with the code.
   - **Result:** the table is accurate.
     - **Engine:** the tick calls `engine_match_round` → `engine_match_events`, then `engine_fire_schedules`, `engine_claim_polls` (no poll specs registered) and `engine_claim`. All four are diffed.
     - **Stale sweep:** skips the client through `status = 'active'`.
     - **Sync:** `claim_sync_job`.
     - **Webhooks:** `webhook_endpoint_resolve`.
     - **OAuth:** `oauth_state_consume` uses `is_client_admin`.
     - **`/d/`:** the page and all 4 routes go through `linkRoute` → `resolveDocumentLink` with the `clients!inner` + `deleted_at` filter.
     - **`/p/`:** both the page and `recordProposalView` go through `proposal_view`.
     - **GHL actions:** `ghl.ts` runs `requireClientAdmin` first.
     - **Crons:** the 7 cron jobs match the table.
     - **"Alerts":** `alerted_on` is never written.
   - **Gaps:** the member-side gaps are in C1 and M2. The late path after a Restore is I1.
3. **Owners only.**
   - **Who:** CR007 for admins, staff and non-members (M1), then aal2. Membership is read from `agency_members`, not from the access helpers.
   - **Typed name:** checked on the server with `btrim`, case-sensitive (CR036), mapped to a field error.
   - **Audit:** `client.delete` and `client.restore` hold ids only. The generic `client.updated` row is written too, as for any client update.
   - **Restore:** puts back `deleted_from_status`; the pgTAP shows archived B staying archived.
   - **Deleted view:** `deleted_clients()` uses `agency_ids_with_role(['owner'])`, which checks aal2, so it lists only the owner's agencies.
4. **EN101.**
   - **Live check:** grants show authenticated with INSERT, SELECT and UPDATE only (no DELETE or TRUNCATE). `clients` has no DELETE policy. Members have no write grant on `agencies`. `purge_deleted_clients` is the only function that deletes clients.
   - **The pgTAP edits keep their points:**
     - `rls`: refusals are now 42501.
     - `vault`: a legal hold still stops the delete, now the purge's.
     - `authorizations`: CR032 still holds.
     - `audit_team`: one `client.deleted` row.
     - `funding_money`: money guards spare the cascade.
     - `tradelines`: the cascade writes no audit row.
     - `schema`: `clients` moves to the INSERT, SELECT, UPDATE row of the grant matrix.
   - Each now deletes as the purge's role.
5. **EN102.**
   - **At delete:** runs are paused (non-test runs only; test runs are only ever inserted as `completed`), and events are set aside, future bulk-add batches included.
   - **Stragglers:** the matcher sets aside new events, and `engine_claim` pauses runs once unleased.
   - **Restore:** due schedules move on, and paused runs stay paused even when a workflow is switched off and on again (`workflow_set_enabled` resumes only WORKFLOW_OFF).
   - **Sync:** GHL imports run with `engine.bulk` on, so they are data only.
   - **Gap:** stale-deal triggers (I1).
6. **The purge.**
   - **Locking:** `array(select … for update skip locked)` holds the locks for the whole run.
   - **Isolation:** a subtransaction per client, `when others`.
   - **Kept reasons:** the words are verbatim from EN100.
   - **Cron:** `cron.job` has exactly one `client-purge` row: `41 3 * * *`, user postgres, active.
   - **Role:** the function is owned by postgres, with ACL {postgres}.
   - **Vault:** P1's token leaves Vault in the pgTAP.
   - **Note:** Storage files are left behind (M3).
7. **Hosted release safety.**
   - **Migration 1:** three nullable columns with no default (no rewrite, no backfill). A check constraint every existing row passes (all null). A small partial index. A trigger that, for existing writes, passes all-null values. `cron.schedule` by name. No not-null adds.
   - **Migration 2:** `drop policy clients_delete` has no `if exists`, which is safe: `rls_hardening:69` created it under that name. Then `revoke delete`.
   - **Engine branch:** the engine branch has the same migration set as main 30ab6cc, so there is no divergence today (M6a).
   - **Go-live:** §10 states the next-push dependency, the job check, the next-day check and the kept-clients query.
8. **Words and WCAG.**
   - **Words:** the button, the confirmation, "Deleted on … · removed for good on …" and Restore are EN100 verbatim. The Restore sentence follows EN102.
   - **Dialog:** labelled and described, with a "Client name" label, errors in `role=alert` with focus on the field, and Cancel returning focus to the row's button.
   - **Status:** the notice is `aria-live` and takes focus after the row goes.
   - **Layout:** targets are `h-8` (32 px), there is one h1, and the view links set `aria-current`.
   - **Who sees it:** staff and admins get neither the "Client views" nav nor the Delete column, and `?status=deleted` shows them the plain list (e2e). Dates are UTC days (report concern 7), which is acceptable.

## Assessment
**Quality:** Needs fixes

**Reasoning:** Staff holding a money or vault grant can still read and write a deleted client's money and open its vault values decrypted (C1). Stale-deal workflows message customers late after a Restore (I1). Both block the release. The rest of the build matches EN100, EN101 and EN102, and is safe for a hosted database that already holds clients.
