# Delete a client: re-review of fix round 1 (0fa0528..0af6e53)

### Finding Verdicts
- **C1: grant holders reach a client in Deleted through `money_client_ids` / `vault_client_ids`, including `vault_open` and money writes.** ADDRESSED.
  - **Fix:** `20261012194253_client_trash_grants.sql:16-37` re-creates both helpers from their only earlier body (`20261009094940_client_grants.sql:44-63`). The only change is `join public.clients c ... and c.deleted_at is null` on the grant branch. The admin branch was already covered through `admin_client_ids`. Grants are restated as in the original (`:39-42`).
  - **No bypass:** `client_grants` is read only by these helpers and the freeze trigger (grep of all migrations). `client_powers`, `vault_open`, the money RPCs and the 8 money policies all go through the helpers.
  - **Tests:** `client_trash.test.sql`, with staff G (money grant) and V (vault grant):
    - Before the delete: G reads A's money as `1 1 1 1 1` and V opens A's value (diff `:466-470`).
    - After the delete: G reads `0 0 0 0 0`. The `lender_commission_rules` insert, `fee_update` and `commission_record` each raise 42501, `client_powers` is `(f,f,f)` and `vault_open` returns NO_ACCESS (`:506-514`).
    - After the Restore: all of it is back (`:587-595`).
    - On the old helper bodies, the report shows 5 fail / 116 pass.
  - **Report note:** it says the rule insert and the commissions reads were already refused by the restrictive `*_module` policy. That is consistent with the test (the old-body "have" value is `1 0 0 1 0`).
- **I1: a stale-deal workflow messages customers late after a Restore (EN102).** ADDRESSED.
  - **Base body:** `client_restore` is re-created from its newest body (`20261012191004_client_trash_runs.sql:72-108`). The added insert is at `20261012194253:250-274`; everything else is identical, and the grants are restated (`:279-280`).
  - **Same events as the sweep:** the insert reproduces the sweep's triggers CTE and its deal join (`20261011201030_stale_deals_catch_up.sql:37-80`), with the same shared `stale:<deal>:<epoch>:<days>` id and payload. It sets each event aside (`processed_at = now()`, `CLIENT_DELETED`, `on conflict do nothing`), so the sweep's `not exists` check skips it.
  - **Catch-up:** a catch-up runs only when the shared event is older than the workflow's `enabled_at`. That holds only for a workflow switched on after the restore, which is EN83's own case.
  - **Maintenance:** it keeps stale events for the whole stage visit whatever their `error_code` (`20261011191726_stale_deals.sql:144-149`), so the set-aside event is not deleted and re-made later.
  - **Concurrency:** a sweep running during the restore sees either the archived client or the committed set-aside events.
  - **Tests:** pgTAP `:601-611` checks that the sweep adds 0 for Ana's deal, that its event is set aside, and that Bea's deal, aged after the restore, gives 1 event, 1 matched run, and runs for Bea's deal only. On the old body, the report shows 4 fail.
- **M1: non-members get CR007, not 42501.** ADDRESSED.
  - **Fix:** `20261012194253:147-164` is re-created from `20261012170749_client_trash.sql:114-127`.
    - A caller who is not a member of the client's agency, or a client id that does not exist, gets 42501.
    - Admins and staff still get CR007, then the MFA check.
    - The revoke is restated, including `service_role`.
  - **App:** `trashFailure` (`src/lib/actions/clients.ts:111-115`) maps only CR007 to the owners-only words; 42501 goes through `dbFailure`.
  - **Tests:** the pgTAP asserts are updated (diff `:482-483`, `:564`).
- **M2: an owner can toggle a legal hold on a client in Deleted.** ADDRESSED.
  - **Fix:** `20261012194253:169-206` is re-created from its only body (`20261009144235_vault.sql`). The one change is `and c.deleted_at is null` on the client read, so the call raises 42501.
  - **Grants:** they match the original's grant block (revoke from public and anon, grant to authenticated).
  - **Tests:** the refusal while A is in Deleted (`:517`), then set and lift after the Restore (`:597-598`).
- **M4: the Restore message omits bulk adds.** ADDRESSED.
  - **Words:** the sentence now ends "Bulk adds that were waiting do not continue." in `src/components/client-list.tsx:53`, in both asserts of `tests/e2e/client-trash.spec.ts` (`:637`, `:660`), and in go-live §10. Go-live §10 also says that deals that went stale meanwhile start no "deal has not moved" workflow.

### New Breakage in the Fix Diff
- **Minor: after every Restore, HQ lists the stale workflows as having set-aside problems for 24 hours.**
  - **Cause:** `20261012194253:250-274` inserts the set-aside events with `processed_at = now()`.
  - **Effect:** `hq_engine_problems` and `workflow_set_aside_events` (`20261011204017_stale_set_aside_targeting.sql:24-33`, `:59-68`) count error-coded events from the last 24 hours. Each "deal has not moved" workflow of a restored client therefore shows one "set aside" problem per deal that was already stale, labelled "the client was deleted" (`src/lib/automation/describe.ts:78`).
  - **Why it is minor:** this is accurate and in words, and the events set aside at the delete already behave this way when a Restore comes within 24 hours. It is noise rather than a fault.
  - **Fix, if wanted:** accept it, or have both readers skip `CLIENT_DELETED` events of kind `opportunity.stale`.

Otherwise none. Each of the five re-created functions starts from its newest body with only the intended change, and each restates its grants. The migration is `create or replace` only, with no DDL on tables, no backfill and no locks beyond the catalog, so it is safe on the hosted database. Commit 0af6e53 changes only `supabase/tests/client_trash.test.sql`, and its `plan(121)` matches the 22 new asserts.

### Out-of-Scope Observations
- **Paused messaging at the Restore:** the I1 insert copies the sweep's `messaging_settings.paused_reason is null` and `status = 'active'` filters.
  - **Effect:** for a client whose sending is paused at the Restore, or which comes back archived, nothing is set aside. Deals that went stale while it was in Deleted would then fire when sending is unpaused or the client is made active again.
  - **Not new:** deals that go stale during a pause or an archive already fire this way today. Worth a line if Renan wants EN102 to be strict here.
- **Test evidence:** the report lists only counts.
  - **On a33501e (controller gate file):** pgTAP 3614, test:int 198/198, and the whole e2e suite with one flaky failure that passed when re-run.
  - **On 0af6e53, which changes only the test file:** `client_trash.test.sql` 121/121, test:db 3620, unit 4171, and the client-trash integration (5/5) and e2e (3) files.
  - **What I ran:** I re-ran nothing. The diff gave me no reason to doubt the claims.

### Verdict
**Fix round:** All findings addressed, no new Critical/Important breakage. One new Minor issue: the HQ set-aside noise after a Restore.
