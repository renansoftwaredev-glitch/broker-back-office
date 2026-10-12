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
