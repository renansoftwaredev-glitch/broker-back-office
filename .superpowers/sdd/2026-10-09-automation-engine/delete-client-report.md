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
- **Commit 6343813** `feat(db)`: migration `20261012170749_client_trash.sql` (the stopped builder's empty file, written from scratch),
  `supabase/tests/client_trash.test.sql` (86 tests), `src/lib/database.types.ts` (gen:types).
  - RED: the new file failed at its fixtures (`column "deleted_at" ... does not exist`), 0/86 run. GREEN: 86/86. Mutation check: the
    same file run with the pre-migration bodies of the ten re-created functions swapped back in fails 27/86, every hidden-for-members
    and every service-path assertion among them (temporary file, removed).
  - Whole `npm run test:db` on the migrated database (before any db reset): 61 files, 3585 tests, all pass. Typecheck clean.
  - The engine bodies were taken verbatim from the live definitions (`pg_get_functiondef`, i.e. the newest body applied) and each got its
    one inserted condition by an exact-line edit that had to match once.
- **Commit 0e65ec5** `test(clients)`: `tests/integration/client-trash.test.ts` (2 tests): the real webhook route answers a client in
  Deleted with exactly the unknown-address 404 (no contact, no event, no last_status, no kick) and delivers after Restore; a real
  `runEngine` tick starts nothing from a lead queued just before the delete, and completes the run after Restore. RED: with the old
  bodies of `engine_match_events`, `engine_claim` and `webhook_endpoint_resolve` put back on the local database, both fail (200 instead
  of 404; a completed run instead of none); new bodies re-applied, GREEN 2/2.
- **Commit 446ac90** `feat(clients)`: the app. RED first: `tests/unit/actions/client-trash.test.ts` (could not import
  `@/lib/clients/trash`) and the new `clients.deleted_at` filter expectation in `tests/unit/vault/link.test.ts` (failed). GREEN after:
  - `src/lib/clients/trash.ts`: CLIENT_PURGE_DAYS (30), the confirmation sentence (EN100's words), "Deleted on <date> · removed for good
    on <date>" (or the kept reason).
  - `src/lib/actions/clients.ts`: `deleteClient` / `restoreClient` (begin/attempt, zod, one RPC each, `revalidatePath("/", "layout")`
    for the sidebar); CR007 here says "Only an owner can delete or restore a client."; CR036 is a field error on the name.
  - `src/lib/actions/common.ts`: CR036 in CODE_MESSAGES. `src/lib/data/load.ts`: getClients also reads agency_id; getDeletedClients.
  - `src/lib/vault/link.ts`: resolveDocumentLink drops a link of a client in Deleted (`clients!inner` + `is clients.deleted_at null`),
    which covers the /d/ page and its four routes (all go through linkRoute/resolveDocumentLink).
  - `src/app/(app)/clients/page.tsx` + new `src/components/client-list.tsx`: "Client views" All · Deleted (owners only), a "Delete
    client" button on each row of an agency the user owns, a modal dialog (form method=post, the warning, "Client name" field, Cancel /
    Delete client), the Deleted table with Restore; one live sentence takes focus once the row has gone (mirrors workflow-list.tsx).
  - `tests/unit/automation/describe.test.ts`: the engine's "every code has words" scan reads every migration after 20261011050731, so
    this one too (it re-creates engine functions); CR007, CR036, CR032 and PURGED are listed as not run reasons, with why.
  - Unit suite: 156 files, 4170 tests pass. Typecheck and eslint on the changed files clean.
- **Commit e9c6044** `test(clients)`: `tests/e2e/client-trash.spec.ts` (3 tests: the owner's delete with a wrong name refused on its
  field, Cancel back to the row's button, the client gone from the switcher and the list and its pages 404, the Deleted row's words,
  Restore in one click and the client back everywhere; staff see no Delete and no Deleted view, even by address; 375 px with no
  sideways scroll and axe on the list, the dialog and the Deleted view). Written after the UI, so no RED run; 3/3 on its first full run
  (the very first attempt timed out waiting for the cold dev server). `docs/go-live.md` §10: the client-purge job comes with the next
  database push; its check query, its next-day run query, the kept-clients query, and a re-run of §4.
- **Commit cc94c28** `test(clients)`: one more integration case: a /d/ document link of a client in Deleted resolves to nothing and
  works again after Restore (PostgREST's embedded `clients.deleted_at` filter with `!inner` really drops the row). RED with the filter
  line removed (the link still resolved), GREEN with it.
- **Commit 38f4723** `test(db)`: after the gate's db reset, two client_trash assertions failed in the full run: they compared fixture
  ids in insertion order, which an INSERT ... SELECT from a joined VALUES list does not guarantee. Now compared by name / sorted.
- **Gate** (in /home/user/release-e1, after the commits above): `npx supabase db reset` (all migrations, ours last) → `npm run
  seed:packs` (13 new) → `npm run demo:seed` (Trifecta Demo, 6 clients) → `npm run test:db` 61 files / 3585 tests PASS → `npm test` 156
  files / 4170 tests PASS → `npm run test:int` 24 files / 196 tests PASS → `npm run gen:types` (no diff) → typecheck clean → `npm run
  lint` clean → `npm run build` OK. Whole e2e running next.

- **Whole e2e, first run**: 236 passed, 1 failed, 20 did not run (the rest of design.spec.ts' serial block): `design pass › tables:
  40 px header, 52 px rows` got 56 px. Measured inside that spec: emptying the Pack cell brought the row back to 52, i.e. the Delete
  column narrowed the table and "hvac v2" wrapped to two lines.
- **Commit c224e77** `fix(clients)`: the pack label stays on one line (`whitespace-nowrap`), and the row buttons sit in a flex box as
  the workflow list's do. design.spec.ts + client-trash.spec.ts: 44/44 pass.
- **Final gate on c224e77**: typecheck clean, lint clean, `npm run build` OK, **whole e2e `npx playwright test`: 257 passed (27.6 min)**,
  then `npm run demo:reset` done. Earlier in the same gate (after `db reset`, seed:packs, demo:seed): test:db 61 files / 3585 tests,
  npm test 156 files / 4170 tests, test:int 24 files / 196 tests, gen:types no diff (the changes after it were UI-only).
- Commits on feat/delete-client (not pushed): 6343813, 0e65ec5, 446ac90, e9c6044, cc94c28, 38f4723, c224e77. None carries the brief's
  exact subject "feat(clients): delete a client — owners only, 30 days in Deleted with Restore, then removed for good": the work was
  committed part by part as it went green; squash under that subject if one commit is wanted.

## Status: DONE_WITH_CONCERNS (concerns 1–3 above need Renan's word; nothing blocks the release of what was built)

### Service-role paths (EN100) and how each skips a client in Deleted

| Path | Entry point | Covered by |
| --- | --- | --- |
| Engine: event matching (tick and kick) | `engine_match_round` → `engine_match_events` | explicit `deleted_at` check in the event selection; its events wait unread and are matched after a restore (pgTAP; integration tick) |
| Engine: schedules | `engine_fire_schedules` | explicit check; a schedule that came due meanwhile fires once after the restore (pgTAP) |
| Engine: run claims | `engine_claim` | explicit check; due runs wait (pgTAP; integration tick) |
| Engine: polls | `engine_claim_polls` | explicit `cl.deleted_at is null` (pgTAP) |
| Engine: alerts | none | no alerts path exists in this branch (`workflows.alerted_on` is never written) |
| Engine: stale-deal sweep (cron `stale-deal-sweep`) | `private.stale_deal_sweep` | archived status: it keeps `c.status = 'active'`, and a delete archives the client |
| Engine: step functions (`engine_begin`, `engine_finish`, `engine_apply`, `engine_hold`, `engine_stop`, `engine_next_fire`, `engine_pick_owner`, `engine_closed_until`, `engine_contact_matches`, `engine_event_add`, `engine_poll_done`, outbound webhooks) | reached only for a claimed run or a leased poll | the claim and poll checks above |
| GHL sync worker (cron `sync-worker`, `/api/worker`) | `claim_sync_job` | explicit check; jobs wait (pgTAP). A batch already running at the moment of the delete finishes that batch (about 41 s at most) |
| GHL batch functions (`sync_import_*`, `sync_update_contact`, `find_shared_contact`, `ghl_token_read`, `ghl_requests_add`) | only inside a claimed job | `claim_sync_job` |
| Webhooks in (`/api/hooks/in/[publicId]`) | `webhook_endpoint_resolve` | explicit check: no row, so the route's own 404 `{"error":"Not found"}`, identical to an unknown address; nothing saved, no kick (integration) |
| OAuth callback (`/api/oauth/google/callback`) | `oauth_state_consume` (`is_client_admin`) | `admin_client_ids` leaves the client out, so `?error=state` and nothing stored |
| Document links (`/d/[token]` page and its 4 routes; `link_*` functions) | `resolveDocumentLink` (app) | `clients.deleted_at is null` on the `clients!inner` embed: 404 (unit; integration) |
| Proposal links (`/p/[token]`, anon) | `proposal_view` | explicit check in its join: null, so 404 (pgTAP) |
| GHL actions (service role in `src/lib/actions/ghl.ts`) | `requireClientAdmin` through RLS first | the client is not visible, so refused |
| Team actions (`src/lib/actions/team.ts`, `src/lib/data/team.ts`) | not per client (users and invites) | n/a; `replace_assignments` keeps a deleted client's assignments for the restore |
| Cron `vault-dispose` (`/api/vault/dispose`) | `vault_dispose_due` / `vault_dispose_claim` | **not skipped, on purpose**: it disposes items past their retention date, a duty whatever the client's state; skipping would keep data past retention (concern 4) |
| Cron `engine-maintenance` | `private.engine_maintenance` | not skipped: retention deletes only (13-month history and messages, processed events) |
| Cron `workflow-purge` | `private.purge_deleted_workflows` | not skipped: removes that client's own trashed workflows after 90 days; harmless |
| Cron `client-purge` | `private.purge_deleted_clients` | the new job itself |

Member side: `client_ids_of` (root of `accessible_client_ids`, `has_client_access`, `require_client_access`, `module_client_ids` and
every policy on them) and `admin_client_ids` (which reads `public.clients` itself) leave the client out. The other definers that read
`public.clients` directly were listed from the live database (definer, body reads `public.clients`, calls no access helper): triggers
and guards (fire on rows only service paths or definers can write), `proposal_view` (fixed), `ghl_connection_save`, `link_offer_choice`,
`link_disclosure_key` (service role, behind the app checks above), `client_setup`, `usage_month` (private helpers), `engine_next_fire`,
`engine_claim_polls` (fixed) and `stale_deal_sweep` (archived). HQ (`agency_hq_summary`, `hq_workflow_problems`) and Funding HQ's
all-clients calls keep `status = 'active'`; Funding HQ's one-client calls are security invoker, so RLS hides the client.

### Concerns

1. **EN100's premise that "the engine's matcher and claims already skip archived clients" is not so**: `engine_match_events`,
   `engine_claim`, `engine_fire_schedules` and `engine_claim_polls` read no client status. Each now has an explicit `deleted_at` check
   (EN100's alternative). An archived client that is not deleted still runs its workflows, as before; whether "archived" should stop the
   engine is a separate decision.
2. **Direct hard delete stays open**: the `clients_delete` policy (rls_hardening) still lets an owner *or admin* delete a client row
   straight through the API, skipping the 30 days and the owners-only rule. No screen uses it, but seven pgTAP files rely on it
   (rls, vault, tradelines, authorizations, audit_team, funding_money, schema). Recommend dropping the policy so only the purge removes
   a client; needs Renan's word and those tests reworked.
3. **Restore resumes what waited**: runs due during the delete, a lead queued just before it, a sync job and a daily schedule all go on
   after a restore (late). Chosen so an accidental delete undone a minute later loses nothing; the alternative is to set those aside
   at delete time.
4. **`vault-dispose` keeps disposing** a deleted client's items whose retention date has passed (see the table). Say if it should skip.
5. Delete and restore also write the general `client.updated` audit row (the client row less address, phone and email, as every
   client update does) next to the ids-only `client.delete` / `client.restore`.
6. A webhook delivery that resolved its endpoint a moment before the delete committed can still save its lead (milliseconds); the lead
   then waits with the client.
7. The Deleted view gives UTC days ("Deleted on Oct 12, 2026 · removed for good on Nov 12, 2026"), matching the 03:41 UTC purge; an
   evening delete in a US zone reads as the next day.
8. The brief says "30 days [A], matching workflows (Task 78)", but workflows keep 90 days; 30 was built, as the brief states twice.
9. The authorizations guard spares only a whole demo agency's delete, so a demo client holding authorizations is kept by the purge
   with its reason ("Demo agencies follow the same rules").
10. The e2e spec was written after the UI, so it has no RED run; the other layers have theirs.

## Pre-review fix (EN101, EN102)

Commits on feat/delete-client (not pushed): **7fed5d9** (database, tests, run-log words), **0fa0528** (the Restore sentence, its e2e, go-live).
New migration `supabase/migrations/20261012191004_client_trash_runs.sql` (made with `npx supabase migration new`; 20261012170749 untouched).

- **EN101**: `drop policy clients_delete`, `revoke delete on public.clients from authenticated, anon`. A client now leaves only through
  `client_delete` (into Deleted) and the client-purge job (database owner). The service role keeps DELETE (the e2e and integration
  helpers clean up with it; no app code deletes a client). pgTAP files that deleted clients as members now delete as the database owner,
  as the purge does, each keeping its point: rls.test.sql (owner, staff and admin deletes are now 42501 refusals; `clients` moves to the
  INSERT,SELECT,UPDATE policy-verb group), vault (a held document still stops the delete, now the purge's), tradelines, authorizations
  (CR032 still refuses), audit_team (one client.deleted row), funding_money. schema.test.sql's grant matrix puts `clients` with
  client_billing/agency_offer/proposals/offers (authenticated INSERT, SELECT, UPDATE). client_trash.test.sql adds: an owner and an admin
  get 42501 on `delete from clients`, no DELETE policy on clients, and DELETE held by neither anon nor authenticated.
- **EN102**, mirroring EN78 and the workflow switch-off:
  - `client_delete` (re-created from 20261012170749): after the delete it sets aside the client's unprocessed automation events
    (`processed_at`, `error_code = 'CLIENT_DELETED'`), takes its workflows FOR KEY SHARE (id order, as enrollments_act), and pauses its
    active non-test runs exactly as `workflow_set_enabled` pauses on switch-off (status paused, `CLIENT_DELETED`, a `paused` history line
    with the owner as actor). Events before runs: a matcher batch holding the client's events is waited for, and the runs it started are
    paused by the next statement. The row lock is now FOR NO KEY UPDATE, so writes that only reference the client (FK KEY SHARE: a run or
    event the matcher inserts) are not held up and cannot deadlock with it.
  - `client_restore` (re-created): paused runs and set-aside events stay as they are; each enabled schedule of the client whose
    `next_fire_at` passed while it was in Deleted moves to `workflow_next_fire(definition, client, now())`, its next occurrence (a
    definition that no longer reads stops, as engine_fire_schedules stops it). Same FOR NO KEY UPDATE lock.
  - `engine_match_events` (re-created from 20261012170749): the EN100 "wait unread" filter is replaced by setting aside an event of a
    client in Deleted (`CLIENT_DELETED`), so one that slips in at the moment of the delete never starts a run after a restore.
  - `engine_claim` (re-created from 20261012170749): a loop after the EN46 pause_pending loop pauses an active, unleased run of a client
    in Deleted (`CLIENT_DELETED`, history line), for a run that slipped in; the claim filter stays.
  - GHL sync jobs keep waiting and run after a restore (data only), as the ruling allows.
  - Run-log words: `REASON_TEXT.CLIENT_DELETED = "the client was deleted"`, so the status and history read "Paused: the client was
    deleted". Owners resume from the run log: Retry/Skip already take any paused run but a 500-step loop (`enrollments_act`).
  - The Restore sentence now says "Restored <name>. Workflow runs it had under way stay paused: resume them from each workflow's runs.";
    go-live §10 says the same.
- **TDD**: client_trash.test.sql was rewritten to EN101/EN102 first and failed 24/99 (incl. the owner's hard delete of B succeeding and
  every pause/set-aside/schedule assertion); after the migration 98/99, the last one my own fixture count (A has two contacts now),
  then 99/99. describe.test.ts' new case and the code-words scan failed on CLIENT_DELETED until REASON_TEXT had it. Integration
  (`tests/integration/client-trash.test.ts`, now 5 cases): "a lead queued just before the delete starts nothing, not even after the
  restore", "a run waiting at the delete does not send after the restore; the owner resumes it from the run log" (a real send_email
  step with the fake sender: nothing sent after Restore, the run paused CLIENT_DELETED, sent once the owner Skips), "a schedule that came
  due while the client was in Deleted does not fire on the restore". RED: with the EN100 bodies of client_delete, client_restore,
  engine_match_events and engine_claim put back on the local database, all three failed (a completed run, a sent email, a fired
  schedule); the EN102 bodies re-applied, 5/5.
- **Checks**: `npm run test:db` 61 files / 3598 tests PASS; `npm run gen:types` no diff; `npm test` 156 files / 4171 PASS;
  client-trash integration 5/5; typecheck and `npm run lint` clean; `npm run build` OK; `npx playwright test tests/e2e/client-trash.spec.ts
  tests/e2e/design.spec.ts` 44/44; `npm run demo:reset` done. The whole e2e and the whole test:int were not re-run for this fix (as
  instructed: the touched files only).
- Concerns: none new. A restore now needs the owner to resume runs by hand (the ruling's stated cost); the sentence and go-live say so.

## Fix round 1 (review C1, I1, M1, M2, M4)

Commits on feat/delete-client (not pushed): **a33501e** (previous fixer: migration, pgTAP, UI words, audit labels), **0af6e53** (this
round: pgTAP coverage completed). New migration from a33501e: `supabase/migrations/20261012194253_client_trash_grants.sql`; no migration
was added or edited in this round (the bodies in it were right; only test coverage was missing).

Bodies and grants checked: `money_client_ids` / `vault_client_ids` have one earlier body only (20261009094940) and are re-created from it
with only the `join public.clients c ... and c.deleted_at is null` added; `require_client_owner` from 20261012170749; `vault_legal_hold_set`
from its only body (20261009144235_vault.sql); `client_restore` from the newest (20261012191004). Grants restated as in the originals.
Live ACLs: money/vault helpers {postgres, authenticated}, `require_client_owner` {postgres}, `vault_legal_hold_set` and `client_restore`
{postgres, authenticated}.

How RED was proved: a copy of `client_trash.test.sql` with the old body of each function put back at the top of the file's own
transaction (so it rolls back with the file), run with psql against the local DB (54322). The live DB keeps the new bodies.

- **C1 (grant holders reach a client in Deleted).** a33501e: the grant branch of both helpers leaves out a client in Deleted; pgTAP had
  staff G (money grant on A) and V (vault grant on A): G's deal_fees read, `fee_update` 42501, `client_powers(A)` (f,f,f), V's `vault_open`
  NO_ACCESS, and all back after the Restore. Gaps against the review's Fix line: only `deal_fees` was checked, no insert into
  `lender_commission_rules`, no `commission_record`. Added (0af6e53): A gets the lender hub in its plan, a lender, an agreement, a
  commission rule, a commission on Ana's deal with one clawback line, and a fee default; `pg_temp.money(A)` counts the caller's rows in
  `deal_fees`, `commissions`, `commission_events`, `client_fee_defaults`, `lender_commission_rules`. G before the delete: `1 1 1 1 1`;
  after: `0 0 0 0 0`, insert into `lender_commission_rules` 42501, `fee_update` 42501, `commission_record` 42501, `client_powers` (f,f,f);
  V: `vault_open` NO_ACCESS. After the Restore: `1 1 1 1 1`, the rule insert, `fee_update` and `commission_record` all succeed, G (f,t,f),
  V opens the value. Old helper bodies: **5 fail / 116 pass** (have `1 0 0 1 0`, fee_update, commission_record, client_powers, vault_open).
  Note: the `lender_commission_rules` insert (and commissions / commission_events reads) are also refused on the old body, because the
  restrictive `*_module` policy (`module_client_ids('lender_hub')`, derived from `client_ids_of`) already hides A; the review's "these
  helpers alone gate" holds for `deal_fees`, `client_fee_defaults`, the money RPCs, `vault_open` and `client_powers`.
- **I1 (stale deals fire late after a Restore).** a33501e: `client_restore` inserts, set aside (`CLIENT_DELETED`), the shared
  `stale:<deal>:<stage_entered_at>:<days>` event of each deal already stale for an enabled "deal has not moved" trigger, read as
  `stale_deal_sweep` reads them. pgTAP: Ana's deal aged 10 days while A is in Deleted; after the Restore the sweep adds 0 and Ana's event is
  set aside; Bea's deal aged after the Restore, the sweep adds 1. Added (0af6e53): the matcher then starts exactly 1 run, and the Stale
  workflow's runs are for Bea's deal only. Old `client_restore` body (20261012191004): **4 fail / 117 pass** (sweep adds 1, no set-aside
  event, matcher starts 2 runs, runs for {Ana's deal, Bea's deal}). A catch-up for a workflow switched on after the Restore still works
  (the set-aside event is older than that switch-on), as EN83 intends.
- **M1 (non-members get CR007).** a33501e: `require_client_owner` raises 42501 when the caller is no member of the client's agency or the
  client does not exist, CR007 for its admins and staff, then MFA. pgTAP asserts adjusted. App: `deleteClient`/`restoreClient` map CR007 to
  the owners-only words and anything else through `dbFailure` (unit test covers 42501). Old body: **3 fail / 118 pass** (tests 14, 15, 77).
  Nothing added.
- **M2 (legal hold on a client in Deleted).** a33501e: `vault_legal_hold_set` reads the client only when `deleted_at is null`, so 42501;
  pgTAP: the owner is refused while A is in Deleted, sets and lifts the hold after the Restore. Old body: **1 fail / 120 pass** (test 48).
  Nothing added.
- **M4 (Restore words omit bulk adds).** a33501e: the Restore sentence ends "Bulk adds that were waiting do not continue." in
  `client-list.tsx`, both asserts of `tests/e2e/client-trash.spec.ts`, and go-live §10. Nothing added; e2e green below.
- Also in a33501e (not a review item): audit labels `client.delete` "Moved a client to Deleted", `client.restore` "Restored a client from
  Deleted", `client.deleted` "Removed a client for good" (unit-tested in `tests/unit/audit/labels.test.ts`).

**GREEN** (in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\delete-client`, on 0af6e53):
- `client_trash.test.sql` alone (psql): 121/121.
- `npm run test:db`: Files=61, Tests=3620, Result: PASS.
- `npm test`: 156 files, 4171 tests passed.
- `npm run typecheck`: rc 0. `npm run lint`: rc 0, no output.
- `npm run gen:types`: no diff (file restored with `git checkout` anyway).
- `npx vitest run --config vitest.integration.config.ts tests/integration/client-trash.test.ts`: 5/5.
- `npx playwright test tests/e2e/client-trash.spec.ts`: 3 passed.
- Whole `npm run test:int` not run: this round changed no SQL function (tests only).
- `npm run demo:reset`: done (rc 0).

Concerns: none new. M3 deferred, M5 run by the controller (delete-client-gate-a33501e.md), M6 a carry.
