# Review: merge of origin/main 20282ad into feat/automation-engine (72bafa4) + follow-ups 997bb6c, b63d251

**Spec compliance:** ✅ (against merge-main-3-brief.md and the controller's two rulings)

⚠️ Could not verify / not re-run:
- Gate counts not re-run (rule): db reset, pgTAP 3442/59, unit 4102, int 176/176, whole e2e 219 / 1 failed / 32 not run, then workflows.spec 35/35, follow-up workflows.spec 30/1/4, then 35/35. My own focused checks instead: `tsc --noEmit --incremental false` clean on HEAD; eslint on the 10 files the merge touched by hand clean; vitest `tests/unit/time.test.ts` 39/39 (incl. the EN80 gap cases); `tests/unit/sync` + `tests/unit/actions/workflows.test.ts` 212/212; `supabase gen types --local` to the scratchpad is byte-identical to the committed `src/lib/database.types.ts`.
- `supabase/tests/import_contacts_bulk.test.sql` not run by me. I read it and checked the live body, ACL and indexes with selects. The claimed RED 6/16 fits my reading: the body check, GHL events, matcher, GHL runs, CSV events, and the CSV run count, which counts the GHL section's 50 runs.
- The restored menu is not checked in a browser. workflow-list.tsx is byte-identical to the engine side and the three wrappers are byte-identical to 0fc26c3, so it renders as it did before the merge.
- The two e2e timing failures are accepted by the controller's ruling; not re-examined.

## Strengths
- Each of the six files resolved by hand is an exact union of both sides. For each one, `git diff 20282ad HEAD -- <file>` is exactly the engine's own change since 70762bc, and `git diff 0fc26c3 HEAD -- <file>` is exactly main's change. That covers the contact page, time.ts, document-link.spec.ts, proposals.spec.ts, fake-supabase.ts and fake-store.ts.
- database.types.ts was regenerated, not hand-merged. It equals a fresh `gen types` against the live schema, and against the engine side it adds only main's two `email_key` hunks.
- The merged `import_contacts` is main's 050729 body plus one line, with nothing else changed. The live `prosrc` md5 (cdfcac3b…) equals the body in 20261012012223 byte for byte. It is still security invoker with `search_path=""`, and the ACL is postgres/authenticated/service_role (no PUBLIC, no anon), the same as both sides.
- The pgTAP file has a positive control (a contact made by hand with a tag emits `contact.created` and `contact.tag_added`), a 5,000-row import that really exercises engine.bulk, a CSV import as the owner under RLS, and the same EXPLAIN check as main's query_speed.test.sql.
- Commit hygiene: the merge message lists every resolution, trailers follow cloud-context.md, the follow-ups touch only their files, and no committed migration was edited.

## Issues

### Critical
None.

### Important
None.

### Minor
1. **supabase/tests/import_contacts_bulk.test.sql:137 ("and started no run").** This assertion cannot fail. No matcher runs after the CSV import, and the CSV rows add tag `csv`, which no fixture workflow watches. Without the migration it fails only because it also counts the GHL section's runs. So the CSV half proves no events (:136) but not no runs. Fix: call `public.engine_match_events(1000)` before :137, and make `wt` (or a third workflow) watch tag `csv`. Alternatively, drop :137 and keep :136 as the CSV proof.
2. **supabase/tests/import_contacts_bulk.test.sql:129-132 (index check).** The test EXPLAINs a copy of the lookup, not the statement `import_contacts` itself runs. It meets the brief, which allowed an EXPLAIN check consistent with query_speed.test.sql, and the body check at :69-73 pins the text. Optional strengthening: assert that `pg_stat_get_xact_numscans('public.contacts_email_key_idx'::regclass)` grows across the CSV import as the owner. That proves the real call reads the index under RLS.
3. **Ledger, progress.md:259 and the EN13 re-stamp.** Line 259 still tells the re-stamper to switch every engine body of `import_contacts` to `email_key` at the re-stamp. That would mean editing committed 20261010194535, and 20261012012223 now settles it. What remains is an ordering constraint: the 22 re-stamped migrations must sort before 20261012012223, which a correct re-stamp does anyway, because they must also stay before 20261011052718. Fix: add one checklist line saying "import_contacts settled by 20261012012223; re-stamped files must sort before it; import_contacts_bulk test 1 and query_speed F4 guard it".

Note (not a finding): the engine keeps local `DAY_MS` constants (src/lib/automation/calc.ts:69, describe.ts:343) now that main exports `DAY_MS` from src/lib/time.ts. This is engine-task code and optional.

## Named-risk checks run
1. **Every conflict keeps both sides' behaviour.** Check: diffed both sides since the merge base 70762bc against the final tree, file by file.
   - Contact page: main's `contactRead` / `vaultRead` / `isFundingPack` / the `contacts/phone` import, plus the engine's `loadContactRuns`, `TimezoneForm`, `CONTACT_ZONES` and Automations section. Position 13 of the Promise.all is `automations` ↔ `loadContactRuns`, and position 14 is `vaultPart` ↔ `vaultRead`.
   - time.ts: main's exported `DAY_MS` at all six uses, plus the engine's EN80 bisection, its comment and `CONTACT_ZONES` / `NO_CONTACT_ZONE`.
   - fake-supabase.ts: `failOnce`, plus main's `allModulesOn`, `failure` and `textOf`.
   - fake-store.ts: main's `email_key` derivation, plus the engine's `timezone`, `stage_entered_at` and `engine_key`.
   - Both e2e specs: main's shared `axe` / `PDF` / `signedUp`, plus the engine's `APP_URL` / `APP_ORIGIN`. No literal `localhost:3000` is left.

   The other 11 files that both sides changed auto-merged with symmetric line counts. In tests/integration/db.ts the overlapping import lines are identical on both sides. `git diff --name-only 0fc26c3 72bafa4` is main's 154 files plus the three call-site files. There are no conflict markers.

   Removals: main deleted no files (name-status shows only A and M).
   - time.ts: `DAY` was never exported, so nothing outside the file used it. The dropped comment line described the pre-EN80 rule.
   - The e2e specs: `createMember`, `enrollTotp`, `AxeBuilder`, the local `PDF` and the local `axe` now live in helpers.ts and users.ts, and the engine lines in those specs use none of them. proposals.spec still uses `enrollTotp`, which still exists.

   Exports main removed from src:
   - `contactName`, `formatPhone` and `formatCustomValue` moved to `@/lib/contacts/phone`. There are zero stale imports.
   - `formatMoney`, `dayWords`, `ReadinessInputs`, `PLAN_KEYS`, `PlanKey` and `usdExact` are re-exported.
   - `formatDay`, `readinessInputsSchema` and `CatalogFit` have no engine caller.
   - Of the ui wrappers main dropped, only Group, Label and Separator are used, and they are restored.

   `getClientTeam` now reaches `notFound` through `getClient`. Its engine callers (automation/load.ts:188 and :342) already call `getClient` in the same Promise.all, so the result is unchanged.
2. **The live function bodies hold both sides.** Check: listed the `create function` statements in main's three migrations and grepped all 48 engine migrations since 70762bc.
   - Main's three migrations create exactly 5 functions: `private.module_client_ids`, `public.find_shared_contact`, `public.import_contacts`, `public.funding_files` and `public.funding_lender_stats`.
   - Only 20261010194535 re-creates any of them (`import_contacts`), and no engine migration references the other four.
   - Live `md5(prosrc)` equals the newest file body for all five: main's for four, 20261012012223 for `import_contacts`.
   - Diffing 050729 against 012223 shows only `perform set_config('engine.bulk', 'on', true);`. Diffing 194535 against 012223 shows only the `email_key` match line.
   - `schema_migrations` is 147/147, with the last at 20261012012223.
   - Live triggers on contacts are intact: `engine_contact_created`, `engine_contact_tags` and `contacts_timezone_check`. `email_key` is generated, stored, as `lower(email)`.

   The merger's function table is correct.
3. **lower(email) lookups after the index drop.** Check: grepped every engine migration, plus src, scripts and tests.
   - The only contact lookup by email is 20261010194535:549, which 012223 supersedes.
   - `webhook_delivery` (newest body 20261011122555) finds its contact through `import_contacts`. Its `lower(v_email)` at :102 compares the contact already fetched by id; it is not a lookup.
   - Every other engine read of an email is by id.
   - There is no `.eq` / `.ilike("email")` or `lower(email)` in src or scripts.
   - `contacts_email_idx` is named only in query_speed's absence check.
   - Live: `contacts_email_key_idx` is present and `contacts_email_idx` is gone. Engine contact writes name their columns (one insert column list; the only TS write updates `timezone`).
4. **pgTAP file shape and real behaviour.** Check: read the file and diffed its lines 9–14 against rls.test.sql.
   - It opens with `begin;`, then `create extension` (as rls.test.sql does), then `plan(16)`. I counted 16 assertions.
   - Lines 9–14 are identical to rls.test.sql.
   - The GHL import runs as service_role. Its 2,500 email matches across case and padding add tag `vip`, which emits `tag_added` without engine.bulk; the 2,500 creates carry `imported_at`, so they never emit.
   - Events = 0 is asserted, the matcher is called, and runs = 0 is asserted. The CSV import as owner (aal2, under RLS) asserts events = 0. The index EXPLAIN runs as authenticated.
   - Weak spots are Minor 1 and 2.
5. **dca4a38 untouched.** Check: `git diff dca4a38~1 dca4a38 --stat` is unchanged (22 and 6 lines), and `git diff dca4a38 HEAD` on both files is empty. config.toml keeps project `AI_CRM_Platform_Engine` and ports 55321, 55322, 55320, 55329, 55323, 55324 and 55327.
6. **Nothing from never-stage paths.** Check: `git show --stat` on 72bafa4, 997bb6c and b63d251.
   - 997bb6c has 2 files (the migration and the test). b63d251 has 2 files (dropdown-menu.tsx and workflow-list.tsx).
   - 72bafa4 against its engine parent has no `.superpowers/`, `.claude/`, `.env*`, slogan, screenshots or walkthrough path, and no `docs/superpowers/plans`. The `.superpowers` files that show against main's parent come from the engine branch's own ledger commits ("drop before merge"), not from the merge.

   Also confirmed: origin/main = 20282ad; the EN13 count is 22, and the two new entries are 033731 and 041628.

## Assessment
**Merge quality:** Approved

**Reasoning:** Every conflict and every auto-merged file holds both sides' changes exactly. The only function both sides re-created (`import_contacts`) is live as main's `email_key` body plus `engine.bulk`, with its grants and security settings unchanged. No engine path still looks a contact up by `lower(email)`. The three Minor items are test-strength and ledger notes; none of them loses behaviour.
