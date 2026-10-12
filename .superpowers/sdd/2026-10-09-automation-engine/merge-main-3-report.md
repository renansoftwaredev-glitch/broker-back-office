# Merge main (20282ad, refactor & optimize pass) into feat/automation-engine

Merge commit: 72bafa4 (parents 0fc26c3 engine, 20282ad main). SQL commit after it: 997bb6c. Checkout /home/user/trifecta-crm. Not pushed.
`git merge-base --is-ancestor 20282ad HEAD`: yes. Merge base 70762bc (the last merge's main side).

## Conflicts and resolutions (both sides' behaviour kept)

- src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx: main's early `contactRead` promise and the parallel `vaultRead`
  (vault part read beside the other queries, `isFundingPack`), plus the engine's `loadContactRuns(clientId, contactId)`. The
  Promise.all destructures `..., vaultValues, automations, vaultPart`. Main's import move (`contactName`, `formatPhone` from
  `@/lib/contacts/phone`) and the engine's `loadContactRuns` and `CONTACT_ZONES`/`NO_CONTACT_ZONE` imports auto-merged. The data fetching
  guide (node_modules/next/dist/docs/01-app/01-getting-started/06-fetching-data.md, parallel data fetching) was read first; nothing
  in it changes this shape.
- src/lib/time.ts: main's `export const DAY_MS` (renamed from `DAY`, used across the file) with the engine's EN80 comment and
  skipped-time bisection (`wallClockToIso` returns the moment the clocks change). Main's old comment line ("a skipped time lands ahead by
  the gap") dropped: it described the behaviour EN80 replaced.
- tests/e2e/document-link.spec.ts: main's imports (shared `axe`, `PDF`, `signedUp`; `createMember`/`enrollTotp` gone) plus the
  engine's `APP_URL` import (APP_ORIGIN, no literal localhost:3000).
- tests/e2e/proposals.spec.ts: main's shared `axe` import plus the engine's `APP_URL` import.
- tests/unit/actions/fake-supabase.ts: the engine's `failOnce` and main's `allModulesOn`, both kept.
- tests/unit/sync/fake-store.ts: main's `contact()` fixture (adds `email_key` as the database generates it) with the engine's
  `timezone: null`.
- src/lib/database.types.ts: not hand-merged. `npx supabase db reset`, then `npm run gen:types`. Against the engine side it adds only
  main's `contacts.email_key` (Row `string | null`, Insert/Update `never`, and the row type of `contacts_in_segment`). A second
  gen:types after the gate: no change.
- Auto-merged files changed on both sides, checked: docs/go-live.md (main's email_key db-push note and JWT-keys row beside the engine
  lines), src/components/app-sidebar.tsx (main's logo `sizes`), src/lib/actions/common.ts (main's blankText/anyDay/optionalDollars/isDay
  type guard; engine codes kept), src/lib/sync/store.ts (main's comment), tests/e2e/agency-os.spec.ts, design.spec.ts, settings.spec.ts,
  users.ts, tests/integration/db.ts, tests/unit/scripts/demo-data.test.ts. dca4a38 files untouched (below).

## Call sites moved to main's new shape (in the merge commit; typecheck found them)

- `contactName` moved from `@/lib/format` to `@/lib/contacts/phone` (main 6fa6716/17c26ec): src/lib/actions/workflows.ts and
  src/lib/automation/load.ts import it from there. No re-export added to format.ts.
- Refactor 1735a67 dropped `DropdownMenuGroup`, `DropdownMenuLabel` and `DropdownMenuSeparator` (unused on main) from
  src/components/ui/dropdown-menu.tsx; the engine's workflow list "Actions" menu uses all three. Per the brief (never re-add a removed
  helper), src/components/workflow-list.tsx now uses Base UI's `Menu.Group`, `Menu.GroupLabel` and `Menu.Separator` directly with the
  classes the wrappers had; ui/dropdown-menu.tsx stays exactly main's. Same DOM roles and look (only the `data-slot` attributes are gone;
  nothing reads them). See concern 1.

## Function-body check

Main re-created 5 functions since 70762bc (its 3 new migrations); the engine has bodies of 101 functions in its 48 migrations
(including 20261012012223). Overlap: `public.import_contacts` only.

| Function | Main's newest | Engine's newest | Live after the merge (last by timestamp) | Action |
|---|---|---|---|---|
| public.import_contacts | 20261011050729_perf_contacts_email_key.sql (email_key match, no engine.bulk) | 20261010194535_engine_events.sql (engine.bulk, lower(c.email)) | without action: main's 050729 (engine.bulk lost); now 20261012012223_merge_main_3_bodies.sql | re-created: main's 050729 body + `perform set_config('engine.bulk', 'on', true);` as the first statement; security invoker, `search_path=''`, revoke public/anon, grant authenticated/service_role restated. Diff vs main's body: that one line; vs the engine's: only the email_key match. |
| private.module_client_ids | 20261011050128_perf_module_client_ids.sql | none | main 050128 | none |
| public.find_shared_contact | 20261011050729_perf_contacts_email_key.sql | none | main 050729 | none |
| public.funding_files | 20261011050730_perf_funding_query_shapes.sql | none | main 050730 | none |
| public.funding_lender_stats | 20261011050730_perf_funding_query_shapes.sql | none | main 050730 | none |

All other engine functions have no main body since 70762bc, so each live body is the engine's newest. Non-function objects: main adds
`contacts.email_key` (generated, stored) and `contacts_email_key_idx`, and drops `contacts_email_idx`. No engine migration, test or TS
references `contacts_email_idx`; no engine SQL inserts into contacts without a column list or writes a whole contact row; every TS
contact write names its columns (the typed Insert/Update now forbid email_key). Live check after the reset: import_contacts holds
engine.bulk and `c.email_key = lower(v_email)`, no `lower(c.email)`; contacts has `contacts_email_key_idx` and no `contacts_email_idx`.

## lower(email) sites in engine migrations

- 20261010194535_engine_events.sql:549, import_contacts' email lookup: superseded by 20261012012223 (email_key). The only engine
  contact lookup by lower(email).
- webhook_delivery (bodies 20261011011955, 052947, 062525, newest 20261011122555_engine_tags_on_create.sql): finds or makes its contact
  through `import_contacts(..., true)`, so it now reads contacts_email_key_idx with no change of its own. Its
  `lower(v_email) is distinct from lower(btrim(p_row ->> 'email'))` is the EN48 consent check on the one contact already fetched by
  id, not a lookup: left as is.
- No other intake path looks a contact up by email (sync_update_contact, engine_event_add, the GHL sync's find_shared_contact is main's
  and already on email_key). Nothing else switched.

## New migration and test

- supabase/migrations/20261012012223_merge_main_3_bodies.sql (made with `npx supabase migration new merge_main_3_bodies`).
- supabase/tests/import_contacts_bulk.test.sql (16 tests; `begin;`, `plan(16)`, rls.test.sql guard block): the live body holds
  engine.bulk and the email_key match and no lower(c.email); security invoker, empty search_path, grants (authenticated, service_role,
  not anon), one overload; a control (a contact made by hand with a tag emits contact.created and contact.tag_added, so the two enabled
  workflows would start); a GHL-style import of 5,000 rows as service_role, fill-only (2,500 match stored contacts by email across case
  and padding and add the tag vip, 2,500 create tagged contacts): every row answered, no event queued, the matcher starts nothing, no
  enrollment; a 500-row CSV import as the owner (aal2, under RLS): matches, no event, no run; under RLS the email lookup's plan reads
  contacts_email_key_idx (the same EXPLAIN query_speed.test.sql uses). Main's query_speed.test.sql pg_get_functiondef check still
  passes on the merged body.
- TDD: run after a reset of the merged migrations without 20261012012223: 6 of 16 failed (body check; 2,500 events queued; 50 runs
  started; CSV import 500 more events). After the migration: 16/16, with query_speed, engine_events, import_contacts and
  engine_tags_on_create (232/232 on those 5 files).

## Gate (each once, after the merge, on the final tree = 997bb6c)

- `npx supabase db reset` (553xx stack): every migration applied in timestamp order, clean.
- `npm run seed:packs`: 13 seeded. `npm run demo:seed`: clean (6 clients, 158 contacts, 159 deals, funding demo incl. 1 funded deal;
  plans starter/starter/growth/growth, two own accounts).
- `npm run test:db`: 59 files, 3442 tests, PASS.
- `npm test`: 153 files, 4102/4102 passed.
- `npm run test:int`: 21 files, 176/176 passed; then `npm run demo:reset` clean.
- `npm run gen:types`: only contacts.email_key (committed in the merge); no change on a second run.
- `npm run typecheck`: clean. `npm run lint`: clean.
- Whole e2e suite (PLAYWRIGHT_BROWSERS_PATH per cloud-context.md, app on :3100): 252 tests, 219 passed, 1 failed, 32 did not run
  (22.5 min). The failure: workflows.spec.ts:97 "an owner creates a workflow…", `toHaveURL(/workflows/\d+$/)` timed out at 5 s with
  the "Create workflow" button still disabled (the action in flight: first compile of the builder route in dev); the 32 not run are
  the rest of that serial describe. Re-run of tests/e2e/workflows.spec.ts alone, once: 35/35 passed (4.3 min). So every one of the 252
  passed in one of the two runs (217 others in the full run + 35 workflows alone). Then `npm run demo:reset` clean; 3100/4699 free.
- The only source change after the e2e run is a comment reword in workflow-list.tsx; typecheck and lint re-run clean after it.

## dca4a38

`git diff dca4a38~1 dca4a38 --stat` unchanged (supabase/config.toml 22 lines, tests/unit/scripts/demo-safety.test.ts 6 lines);
`git diff dca4a38 HEAD` on both files is empty; config.toml keeps project AI_CRM_Platform_Engine and ports 55321/55322/55320/55329/
55323/55324/55327. Main did not touch either file.

## EN13 re-stamp list

Main's newest migration is now 20261011050730 (was 20261011025921). Engine migrations sorting before it: 22 (was 20). The 20 already
listed (20261010165720 … 20261011023310) plus two NEW ones: 20261011033731_workflows_updated_at_scope.sql and
20261011041628_workflow_test_log.sql (the brief expected none new; these two fall between main's old newest and 050128). Neither
touches contacts, import_contacts or any function main re-created, so the local reset order is clean.

## Concerns

1. workflow-list.tsx now imports `@base-ui/react/menu` directly, the only non-ui component that does. The alternative is to restore
   just the three wrappers it uses (Group, Label, Separator) in ui/dropdown-menu.tsx, which main dropped only because nothing on main
   used them. I followed the brief's "never re-add a removed helper"; a ruling either way is a two-line change.
2. One e2e timing failure (workflows.spec.ts:97, 5 s toHaveURL while the create action was still running on a cold dev route); passed
   on the spec re-run. Not MFA-related; same class as the dev-compile flakes before. If it recurs, that assertion may want a longer
   timeout.
3. EN13 re-stamp grows by two (above), contrary to the brief's expectation.
4. Benign, as in earlier merges: the e2e dev server logs "The destination stream errored while writing data" and React hydration
   diffs on inputs (`caret-color`, injected by Playwright); main's plans test logs `client_internal_set failed PL003` (an expected
   refusal). No test failed from them.
5. The reason-code scan in tests/unit/automation/describe.test.ts (merge-2 concern 2) needed no deny-list change: main's three perf
   migrations sort in the engine's range but hold no quoted upper-case code literal (their errcodes are numeric), and the new
   20261012012223 holds none either.

## Follow-up (ruling on concern 1): b63d251

- src/components/ui/dropdown-menu.tsx: `DropdownMenuGroup`, `DropdownMenuLabel` and `DropdownMenuSeparator` restored with their
  bodies from 0fc26c3 (Group and Label after Content, Separator after LinkItem, all three exported); the rest of the file is main's.
- src/components/workflow-list.tsx imports them from "@/components/ui/dropdown-menu" again; the file is now byte-identical to the
  engine side (`git diff 0fc26c3 -- src/components/workflow-list.tsx` is empty). No component outside src/components/ui/ imports
  `@base-ui/react`.
- typecheck clean, lint clean. No unit file covers the workflow list or the dropdown menu.
- tests/e2e/workflows.spec.ts (browser path per cloud-context.md), run 1: 30 passed, 1 failed, 4 did not run. The failure is
  workflows.spec.ts:1118 "an owner deletes an off workflow and restores it from Deleted" at its axe check (:1157): `document-title`,
  right after the client-side move to `?status=deleted`. Every menu step before it passed (the "Actions" menu items, Escape back to
  the button, Delete from the menu). The same test passed in the post-merge run before this change. Run 2, once: 35/35 passed (4.3 min).
  A timing failure (the title not set yet when axe reads the page), like concern 2; not caused by the wrappers.
- `npm run demo:reset` afterwards. Nothing of mine left running: ports 3100/4699 free, no Playwright, vitest, dev-server or tsx process.
  The only next-server process (pid 1308, cwd /app/apps/studio) is Supabase Studio inside the local stack's Docker container, not mine.
