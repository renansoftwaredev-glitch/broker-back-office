# Merge main (f292978, Delete client) into feat/automation-engine — report

Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine. Not pushed.
`git fetch origin main`; origin/main = f292978 (contains f292978: yes). Merge base 3de20da. Pre-merge head (ORIG_HEAD) 8f4b937.

Commits:
- 73f25a3 Merge origin/main (f292978, Delete client) into feat/automation-engine (parents 8f4b937, f292978)
- 7ba64ad feat(engine): Task 21's alerts and links skip a client in Deleted (merge of main 4)
- 62f1634 test(clients): the links case types its answer text (typecheck) — my own slip: 7ba64ad was committed after a typecheck whose
  failure a `| tail` hid; this fixes the one type error in the new integration case.

## Conflicts and resolutions (both sides' behaviour kept)

- `.superpowers/HANDOFF.md`, `.superpowers/memory/MEMORY.md`, `.superpowers/memory/handoff.md`, `final-e1/release-report.md`,
  `progress.md` (modify/delete: main dropped the ledger): kept from ORIG_HEAD by the EN98 restore below.
- `src/lib/data/load.ts` (content): `getClients` keeps main's new `agency_id` column and the engine's named embed
  `agencies!clients_agency_id_fkey(is_demo)` (the PGRST201 carry); main's `getDeletedClients` kept.
- `tests/unit/automation/describe.test.ts` (auto-merged, but into a duplicate `CR007` key in `NOT_REASONS`, TS1117): one CR007 entry
  naming both agency_set_alert_client (Task 21) and client_delete/client_restore (EN100); main's CR036, CR032, PURGED and its
  CLIENT_DELETED test kept.
- `src/lib/database.types.ts`: not hand-merged. `npx supabase db reset`, then `npm run gen:types`: identical to git's auto-merge
  (main's clients.deleted_at / deleted_from_status / kept_reason, client_delete, client_restore, deleted_clients beside the engine's
  alert_client_id and Task 21 functions). Second gen:types after the gate: no diff (line endings only).
- Auto-merged, both sides changed, checked: `src/lib/actions/common.ts` (main's CR036 beside the engine codes),
  `src/lib/automation/describe.ts` (main's CLIENT_DELETED in REASON_TEXT beside Task 21's). Everything else main changed is new or
  untouched by feat since 3de20da.

## EN98 restore

`git checkout ORIG_HEAD -- .superpowers .claude/skills/subagent-driven-development supabase/config.toml tests/unit/scripts/demo-safety.test.ts`
(dca4a38's two files: supabase/config.toml, tests/unit/scripts/demo-safety.test.ts) before committing. Checks:
- `git diff 8f4b937 73f25a3 -- .superpowers .claude supabase/config.toml | wc -l` → 0
- `git diff 8f4b937 73f25a3 -- supabase/config.toml tests/unit/scripts/demo-safety.test.ts | wc -l` → 0
- `git diff dca4a38 HEAD -- supabase/config.toml tests/unit/scripts/demo-safety.test.ts | wc -l` → 0 (553xx / 3100 / 4699 lines kept)
No `.superpowers/` change staged beyond this restore; this report is not committed.

## Function-body table

Functions re-created in main's three migrations (20261012170749 / 20261012191004 / 20261012194253) against functions re-created on
feat since the merge base 3de20da (only Task 21's 20261012201958_email_and_alerts.sql and 20261012214944_email_alerts_fixes.sql are
new on feat; no feat migration that sorts before main's was added or changed since 3de20da, and main's bodies were copied from feat's
newest at 3de20da).

| Function | Main's newest | Feat's newest (after 194253) | Live after merge | Action |
|---|---|---|---|---|
| private.client_ids_of, admin_client_ids | 170749 | none | main 170749 | none |
| private.money_client_ids, vault_client_ids | 194253 | none | main 194253 | none |
| private.require_client_owner | 194253 | none | main 194253 | none |
| private.replace_assignments, clients_trash_guard, purge_deleted_clients | 170749 | none | main 170749 | none |
| public.client_delete | 191004 | none | main 191004 | none |
| public.client_restore | 194253 | none | main 194253 | none |
| public.deleted_clients | 170749 | none | main 170749 | none |
| public.engine_match_events, engine_claim | 191004 | none | main 191004 | none |
| public.engine_fire_schedules, engine_claim_polls, claim_sync_job, webhook_endpoint_resolve, proposal_view | 170749 | none | main 170749 | none |
| public.vault_legal_hold_set | 194253 | none | main 194253 | none |
| public.hq_engine_problems | none | 201958 | feat 201958 (reads accessible_client_ids → client_ids_of, so a client in Deleted is left out) | none |
| private.engine_problems, redact_text, consents_unsubscribe_guard | none | 201958 / 214944 | feat | none |
| public.agency_set_alert_client | none | 201958 | feat 201958 (require_client_access refuses a client in Deleted, 42501) | none (pgTAP) |
| public.engine_due_alerts | none | 214944 | **20261012220525** | deleted_at checks added (below) |
| public.engine_alert_sent | none | 214944 | **20261012220525** | deleted_at check added |
| public.engine_owners_and_admins | none | 201958 | **20261012220525** | deleted_at check added |

No function was re-created on both sides, so no Delete client `deleted_at` check was lost by sort order. Live check after the reset
(`pg_get_functiondef ~ 'deleted_at'`): true for every Delete client function above (incl. engine_match_events, engine_claim,
engine_fire_schedules, engine_claim_polls, claim_sync_job, webhook_endpoint_resolve, proposal_view) and for the three re-created here.
hq/stale functions: main re-created none (stale_deal_sweep, agency_hq_summary, hq_workflow_problems keep `status = 'active'`; neither
side changed them since 3de20da).

## New migration

`supabase/migrations/20261012220525_merge_main_4_bodies.sql` (made with `npx supabase migration new merge_main_4_bodies`), each from
its newest body, only the condition added, grants restated (service_role only):
- `engine_due_alerts` (214944): `targets` keeps only clients with `deleted_at is null`, and joins the alert client with
  `deleted_at is null` — no alert about a deleted client's workflows, and an alert client in Deleted sends nothing (its agency's alerts
  wait; the choice stays, so a Restore brings them back).
- `engine_alert_sent` (214944): `c.deleted_at is null` in the claim — a client moved to Deleted between the read and the claim gets
  nothing.
- `engine_owners_and_admins` (201958): `c.deleted_at is null` — nobody for a client in Deleted (covers the alert and the "Notify the
  team" email; that step is also unreachable since engine_claim skips the client).

## Task 21 vs Delete client: checks and tests

- `supabase/tests/merge_main_4_alerts.test.sql` (20 tests; `begin;`, `plan(20)`, the rls.test.sql guard block): control (all three
  failing workflows due); owner deletes B through client_delete → agency_set_alert_client(B) 42501, the choice stays A, B's workflow not
  due, engine_alert_sent(B) false and alerted_on untouched, engine_owners_and_admins(B) empty; Restore → due again; owner deletes the
  alert client A → agency 1 gets nothing (B's alert neither), agency 2 still does, owners_and_admins(A) empty, A cannot be chosen again,
  B can; with B as alert client agency 1's alerts go again (never about A); Restore A, choose A again → all due, owners/admins answered.
  RED before the migration: 9/20 failed (tests 5–8, 10, 12–13, 16, 19; 2 and 3 passed: agency_set_alert_client already refused).
  GREEN: 20/20; with email_and_alerts and client_trash: 190/190.
- `/u/` and `/r/` (TypeScript lookups): both client reads add `.is("deleted_at", null)`, so a Deleted client's token answers the same
  404 "This link is no longer active." as an unknown link and records nothing (no consent, no link.clicked). Integration case in
  `tests/integration/client-trash.test.ts`: GET /u/, POST /u/, GET /r/ all 404 with those words while in Deleted, nothing recorded;
  after Restore 200 / 200 "You are unsubscribed." / 302 to the review page. RED with the old routes (200, 200, 302); GREEN 6/6.
- Internal notice / Gmail paths: reached only for a claimed run (engine_claim skips a Deleted client) or through
  engine_owners_and_admins (fixed). Google OAuth callback: oauth_state_consume (is_client_admin → admin_client_ids) already refuses.

## PostgREST embeds (PGRST201 carry)

Grepped src, tests, scripts for unnamed `agencies(` / `clients(` embeds between those two tables: only main's `getClients`
(`agencies(is_demo)`) — named `agencies!clients_agency_id_fkey(is_demo)` in the merge resolution. The other clients embeds are from
other tables (tasks, opportunities, workflows, vault_documents, authorizations, document_links, offers) and are unambiguous. Main's
client-list, clients page, actions and tests have no clients<->agencies embed.

## Gate (after the merge, on 62f1634)

- `npx supabase db reset` (553xx stack): every migration applied in timestamp order, 20261012220525 last; clean.
- `npm run seed:packs`: 13 seeded (as earlier gates; demo:seed relies on the packs). `npm run demo:seed`: clean.
- `npm run test:db`: Files=63, Tests=3689, Result: PASS.
- `npm test`: 158 files, 4199/4199 passed. (Run twice: the first run's output was cut by a `tail` before the counts; both green.)
- `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096): 25 files, 211/211 passed; then `npm run demo:reset` clean.
- `npm run gen:types`: no diff (line endings only); nothing to commit.
- `npm run typecheck`: clean (tsc --noEmit rc 0). `npm run lint`: clean (rc 0, no output).
- `npm run build`: OK (compiled, 24/24 static pages).
- Whole e2e (`npx playwright test`, NODE_OPTIONS=--max-old-space-size=4096, app on :3100): 258 passed (14.4 min), no failure, so no
  re-run. Then `npm run demo:reset` clean; nothing listening on 3100/4699 afterwards.
- Benign as before: the dev server logs `client_internal_set failed PL003` (an expected refusal in a plans test).

## Concerns

1. The brief expected functions re-created on both sides; there were none (Task 21's migrations and Delete client's re-create disjoint
   sets), so 20261012220525 holds only Task 21's own alert paths with the deleted_at checks, no merged bodies.
2. `/u/` for a client in Deleted answers 404 as the brief says, so a contact of a deleted client cannot unsubscribe by link during the
   30 days (no email can reach them meanwhile: the engine sends nothing for that client; a link from an older email then 404s). If an
   unsubscribe should still be recorded for a client in Deleted, that is a one-line change of the /u/ lookup; needs Renan's word.
3. An alert client in Deleted silences its agency's alerts until it is restored or another client is chosen (the HQ flag still shows).
   Delete client does not clear agencies.alert_client_id (only the purge's hard delete sets it null), so a Restore brings the alerts back.
4. A client moved to Deleted between `engine_due_alerts` and `engine_owners_and_admins` for the alert client gives an empty address list,
   and the workflow is still claimed (marked alerted that day), as Task 21's "skipped" rule does; a milliseconds window, no email sent.
5. 62f1634 is a separate fix commit for a type error in 7ba64ad's new integration case (my typecheck before that commit was masked by a
   pipe); not amended, per the no-rewrite rule.

## Fix (EN109)

Commit 66dc0e2 `fix(email): the unsubscribe link works for a client in Deleted (EN109)`. Ruling EN109 overrides the brief's step 5 for
`/u/` (and resolves concern 2 above): an opt-out is always honoured.
- `src/app/(public)/u/[token]/route.ts`: the `.is("deleted_at", null)` filter on the client lookup removed; GET shows the page and POST
  records the revoked email marketing consent (source `unsubscribe_link`) for a client in Deleted exactly as for any client. Header
  comment says so. `/r/` unchanged: a client in Deleted still gets "This link is no longer active." and no click.
- No SQL change: the /u/ path reads `clients`/`contacts`/`consents` and inserts the consent through the service role; it calls none of
  the functions in 20261012220525 (that migration is untouched).
- `tests/integration/client-trash.test.ts`: the case now asserts, with the client in Deleted, /r/ 404 with the words and no click
  recorded; /u/ GET 200 with "Stop marketing email from Trash mail?" and no consent; /u/ POST 200 "You are unsubscribed." and exactly one
  revoked email marketing consent from `unsubscribe_link`; after the Restore /r/ 302 to the review page and the opt-out stays.
- RED with the 7ba64ad route: 1 failed / 5 passed (`[404, false]` instead of `[200, true]` on the /u/ page). GREEN after: 6/6.
- Checks: `merge_main_4_alerts.test.sql` 20/20 PASS; `npx playwright test tests/e2e/public-links.spec.ts` 1 passed;
  `npm run test:db` Files=63, Tests=3689, PASS; typecheck (next typegen + tsc --noEmit) rc 0; `npm run lint` rc 0; `npm run demo:reset` done.
