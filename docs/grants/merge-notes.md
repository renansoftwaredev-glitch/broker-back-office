# Grant intelligence: merge notes

For whoever merges branch `claude/grant-intelligence-8d6ac1` into the shared line. The grant work touches some files and database objects that other lanes also change. Check each item below when the merge brings in another lane's version.

## Rules to keep

- **AI step errors: log the code only.** `src/lib/ai/step.ts` now keeps the provider's own error as `cause` on every failed call (`AiError.cause`). The grant extraction job reads it to tell a call that never connected from a billed timeout. Nothing logs `cause` today. Never log a whole `AiError` or its `cause` (for example `console.error(error)`): the provider error can carry request headers. Log `error.code` and ids only, as the rest of the code does.
- **No dynamic SQL in a definer function.** The settings `app.grants_seed` and `app.grant_disposing` are safe only because no API role can run raw SQL. Never add a security definer function that builds and runs SQL from its input.
- **One detector for sensitive numbers.** `findSensitive` (`src/lib/funding/sensitive.ts`) and `private.sensitive_kind` are twins. The grant quote check uses the first, and the `grant_facts` triggers use the second. Change both together, with the shared case table in `supabase/tests/sensitive_guard.test.sql`.
- **Refusals by code.** The grant actions read a database refusal by its code (SQLSTATE or `GR0xx`), never by its message text. A new refusal that needs its own words gets its own code and its words in `CODE_MESSAGES`. The codes run from `GR001` to `GR028`; the list is in the spec, §11.

## Merge watch: shared files and objects the grant work changed

Database functions and tables shared with the funding and vault lanes (each was re-created with its full body; a later lane's version must keep the grant lines):
- `vault_dispose_due`, `signing_written_sweep`, `vault_document_company_kept`, `purge_deleted_clients`, `vault_document_begin`, `vault_open`, `grant_document_protected`
- the `vault_access_log` reason list (adds `grant_extraction`) and its machine-read check
- `private.reject_sensitive` now also guards `grant_facts` (`claim`, `quote`, `value`, `confirm_note`, `reject_note`); the function itself is unchanged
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
