# Grant intelligence: merge notes

For whoever merges branch `claude/grant-intelligence-8d6ac1` into the shared line. The grant work touches some files and database objects that other lanes also change. Check each item below when the merge brings in another lane's version.

## Rules to keep

- **AI step errors: log the code only.** `src/lib/ai/step.ts` now keeps the provider's own error as `cause` on every failed call (`AiError.cause`). The grant extraction job reads it to tell a call that never connected from a billed timeout. Nothing logs `cause` today. Never log a whole `AiError` or its `cause` (for example `console.error(error)`): the provider error can carry request headers. Log `error.code` and ids only, as the rest of the code does.
- **No dynamic SQL in a definer function.** The settings `app.grants_seed` and `app.grant_disposing` are safe only because no API role can run raw SQL. Never add a security definer function that builds and runs SQL from its input.
- **One detector for sensitive numbers.** `findSensitive` (`src/lib/funding/sensitive.ts`) and `private.sensitive_kind` are twins. The grant quote check uses the first, and the `grant_facts` triggers use the second through `private.grant_sensitive_kind`, which adds the worker's EIN pattern (`quote-check.ts` `ID_NUMBER`, two digits, a space or dash, seven digits) for grant facts only. Change both together, with the shared case table in `supabase/tests/sensitive_guard.test.sql`; never add EINs to `private.sensitive_kind`, as the funding module stores them.
- **One reading of the eligibility text.** `private.grant_text_key` and `sourceText` plus `eligibilitySentences` are twins: SQL breaks the text at exactly the `BLOCK` tags of `search.ts` and at blank lines, drops the `SKIP` elements, comments and every other tag without a trace, and strips the same list markers. Change both together, with the shared cases in `tests/unit/grants/sentences.test.ts` and `supabase/tests/grants_residual.test.sql`. A difference leaves a review unable to complete (it fails closed).
- **Refusals by code.** The grant actions read a database refusal by its code (SQLSTATE or `GR0xx`), never by its message text. A new refusal that needs its own words gets its own code and its words in `CODE_MESSAGES`. The codes run from `GR001` to `GR028`, then `GR047` (`GR029` to `GR046` are held for Phase 3); the list is in the spec, §11.

- **Phase 4 drafting merges only after Phase 3 Tasks 32 and 43a** (Gate 3A review, ruling G3A-c). Today the AI drafting gate (`grant_ai_drafting_scope`) has two known gaps, and neither matters until something drafts. First, a grant whose funder cannot be found from its agency code (every staff-entered grant, for example) skips the funder's own rule, so an approved grant-level "allowed" rule alone gives full drafting; Task 43a adds the fallback funder. Second, an approved "allowed" rule keeps counting after its cited document is revoked, replaced or fetched again; Task 32 closes that. Any writer that drafts sections must not reach a shared database before both tasks are in.
- **Hosted database text rules (ruling T15-g).** Quote checks rely on how the database's collation treats `lower()`, `\s` and `[:alnum:]`. Before trusting them on a hosted database, run `select datcollate, datctype, datlocprovider from pg_database where datname = current_database()` there, and run the pgTAP fold, whitespace and word-boundary cases of `grants_p3_ai_rules.test.sql` and `grants_p3_knowledge.test.sql`. Do this on a branch or test copy, never by pushing to staging from this branch.

- **`grant_ai_use_rules.quote` can be null** (Task 18a). An attested rule from a link-only document stores no quote. Code that reads AI rules, including Phase 4's, treats `quote` as `string | null`.

- **`access.test.sql` and `grant_research_runs`.** Phase 3 added the fixture row and the owners-and-admins list entry itself in 83276a23. Phase 4 added the same two lines in its own branch at sync S1, in a block commented "Phase 3 Task 21 table, added by Phase 4 at sync S1". When the branches meet, keep one copy of each, not two: a second entry in `pg_temp.admin_only` makes the table appear twice in the expected list.

- **Nine grant keys refuse at commit, not at the statement** (Task 23b, `20261115002330_grants_delete_cascade_fix.sql`). Deleting a client or agency with grant data used to fail on some databases, depending on cascade trigger order. Nine foreign keys are now `deferrable initially deferred`, and `grant_applications_opportunity_id_fkey` is now deferred NO ACTION instead of RESTRICT. A grant with applications still cannot be deleted on its own. Rules for any lane that touches these:
  - `private.signing_written_sweep`, shared with the vault and funding lanes, is last re-created in that migration. A lane that re-creates it must keep its two `set constraints ... immediate` lines. Without them, a disposed contract file that a fact quotes fails the whole nightly sweep (`grants_p3_delete_paths.test.sql` tests 2-3 catch the loss).
  - A new NO ACTION key that cites grant rows and lies on a client or agency delete path needs the same deferral (Phase 4 and 5 tables included).
  - A key reachable from a vault document delete must join the sweep's `set constraints` list.
  - plpgsql that catches `foreign_key_violation` from these keys no longer catches it, because the refusal now comes at commit. Callers through PostgREST still receive 23503.
  - The comments at `20261114002000_grants_applications.sql:57` and `:711-713` describe the old RESTRICT key.
  - Task 28c added a tenth, `grant_documents_client_id_company_id_vault_document_id_fkey` (`20261115002870`). SQL that ALTERs `vault_documents` or `grant_documents` after writing document links (or changing a linked document's company) in the same transaction needs `set constraints ... immediate` first, or it fails with "pending trigger events".

- **The shared quote matcher (Task 28b).** `private.grant_quote_at` uses `regexp_instr`, which needs Postgres 15 or later; check the hosted version. Its `[[:alnum:]]` word edges depend on the collation and join the hosted-DB text-rule check above. Extract answers cached before 28b keep the old "publishes no" wording until their section is read again; only local test data holds such a cache.

## Merge watch: shared files and objects the grant work changed

Database functions and tables shared with the funding and vault lanes (each was re-created with its full body; a later lane's version must keep the grant lines):
- `vault_dispose_due`, `signing_written_sweep`, `vault_document_company_kept`, `purge_deleted_clients`, `vault_document_begin`, `vault_open`, `grant_document_protected`
- the `vault_access_log` reason list (adds `grant_extraction`) and its machine-read check
- `grant_facts` (`claim`, `quote`, `value`, `confirm_note`, `reject_note`) is guarded by `private.grant_reject_sensitive`, a copy of `private.reject_sensitive` that runs `private.grant_sensitive_kind`; the shared function and `private.sensitive_kind` are unchanged
- the shared `tasks.description` column (Task 20), guarded by `reject_sensitive`

Code shared with other lanes:
- `src/lib/ai/step.ts`: the `cause` on every failed call (see the rule above)
- `src/lib/ai/statement.ts`: `neverOpened` is exported
- `src/lib/actions/common.ts`: `CODE_MESSAGES` gains `GR001` to `GR028`
- `src/lib/nav.ts` and the app sidebar: only the most specific menu item is marked current (Task 21)
- the shared `FilterForm`: "Clear filters" also unticks checkboxes
- `src/lib/proposals/modules.ts`: `grant_desk` is live, a sellable add-on like the lender hub
- `tsconfig.json`: `allowImportingTsExtensions`
- `playwright.config.ts`: the test budgets for a loaded machine (lane 2 makes the same change) and the fake Simpler key in its test environment (T24-a)
- the funding vault screens show "Not scanned for malware" on grant documents: `VaultPanel`, `ApplicationPack`, `PackageDialog`, `SignedCopyButton`, the template editor and the two contract download routes, through `src/components/funding/scan-chip.tsx`

Shared tests:
- `supabase/tests/access.test.sql`: `grant_ai_runs` is on the owners' and admins' only list (fix wave C, L1)
- `tests/unit/admin-client-guard.test.ts`: the guard reads every file under `src/lib/grants/`

## Recorded for later

- **Malware block outside the vault open (L3).** Only `vault_open` checks a grant document's scan status today. The statement worker, lender packets and document requests do not. Nothing can be infected yet, because no scanner is connected. When one is, add one shared check, `private.document_blocked(id)`, and call it in every reader.
