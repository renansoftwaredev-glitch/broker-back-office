# Grant intelligence: merge notes

For whoever merges branch `claude/grant-intelligence-8d6ac1` into the shared line. The grant work touches some files and database objects that other lanes also change. Check each item below when the merge brings in another lane's version.

## Rules to keep

- **AI step errors: log the code only.** `src/lib/ai/step.ts` now keeps the provider's own error as `cause` on every failed call (`AiError.cause`). The grant extraction job reads it to tell a call that never connected from a billed timeout. Nothing logs `cause` today. Never log a whole `AiError` or its `cause` (for example `console.error(error)`): the provider error can carry request headers. Log `error.code` and ids only, as the rest of the code does.
- **No dynamic SQL in a definer function.** The settings `app.grants_seed` and `app.grant_disposing` are safe only because no API role can run raw SQL. Never add a security definer function that builds and runs SQL from its input.
- **One detector for sensitive numbers.** `findSensitive` (`src/lib/funding/sensitive.ts`) and `private.sensitive_kind` are twins. The grant quote check uses the first, and the `grant_facts` triggers use the second through `private.grant_sensitive_kind`, which adds the worker's EIN pattern (`quote-check.ts` `ID_NUMBER`, two digits, a space or dash, seven digits) for grant facts only. Change both together, with the shared case table in `supabase/tests/sensitive_guard.test.sql`; never add EINs to `private.sensitive_kind`, as the funding module stores them.
- **One reading of the eligibility text.** `private.grant_text_key` and `sourceText` plus `eligibilitySentences` are twins: SQL breaks the text at exactly the `BLOCK` tags of `search.ts` and at blank lines, drops the `SKIP` elements, comments and every other tag without a trace, and strips the same list markers. Change both together, with the shared cases in `tests/unit/grants/sentences.test.ts` and `supabase/tests/grants_residual.test.sql`. A difference leaves a review unable to complete (it fails closed).
- **Refusals by code.** The grant actions read a database refusal by its code (SQLSTATE or `GR0xx`), never by its message text. A new refusal that needs its own words gets its own code and its words in `CODE_MESSAGES`. The codes run from `GR001` to `GR059` (Phase 3's are listed below); the list is in the spec, §11, and the Phase 3 plan's error table.

- **Phase 4 drafting merges only after Phase 3 Tasks 32 and 43a** (Gate 3A review, ruling G3A-c). Today the AI drafting gate (`grant_ai_drafting_scope`) has two known gaps, and neither matters until something drafts. First, a grant whose funder cannot be found from its agency code (every staff-entered grant, for example) skips the funder's own rule, so an approved grant-level "allowed" rule alone gives full drafting; Task 43a adds the fallback funder. Second, an approved "allowed" rule keeps counting after its cited document is revoked, replaced or fetched again; Task 32 closes that. Any writer that drafts sections must not reach a shared database before both tasks are in.
- **Hosted database text rules (ruling T15-g).** Quote checks rely on how the database's collation treats `lower()`, `\s` and `[:alnum:]`. Before trusting them on a hosted database, run `select datcollate, datctype, datlocprovider from pg_database where datname = current_database()` there, and run the pgTAP fold, whitespace and word-boundary cases of `grants_p3_ai_rules.test.sql` and `grants_p3_knowledge.test.sql`. Do this on a branch or test copy, never by pushing to staging from this branch.

- **`grant_ai_use_rules.quote` can be null** (Task 18a). An attested rule from a link-only document stores no quote. Code that reads AI rules, including Phase 4's, treats `quote` as `string | null`.

- **`access.test.sql` and `grant_research_runs`.** Phase 3 added the fixture row and the owners-and-admins list entry itself in 83276a23. Phase 4 added the same two lines in its own branch at sync S1, in a block commented "Phase 3 Task 21 table, added by Phase 4 at sync S1". When the branches meet, keep one copy of each, not two: a second entry in `pg_temp.admin_only` makes the table appear twice in the expected list.

- **Nine grant keys refuse at commit, not at the statement** (Task 23b, `20261124100102_grants_delete_cascade_fix.sql`). Deleting a client or agency with grant data used to fail on some databases, depending on cascade trigger order. Nine foreign keys are now `deferrable initially deferred`, and `grant_applications_opportunity_id_fkey` is now deferred NO ACTION instead of RESTRICT. A grant with applications still cannot be deleted on its own. Rules for any lane that touches these:
  - `private.signing_written_sweep`, shared with the vault and funding lanes, is last re-created in that migration. A lane that re-creates it must keep its two `set constraints ... immediate` lines. Without them, a disposed contract file that a fact quotes fails the whole nightly sweep (`grants_p3_delete_paths.test.sql` tests 2-3 catch the loss).
  - A new NO ACTION key that cites grant rows and lies on a client or agency delete path needs the same deferral (Phase 4 and 5 tables included).
  - A key reachable from a vault document delete must join the sweep's `set constraints` list.
  - plpgsql that catches `foreign_key_violation` from these keys no longer catches it, because the refusal now comes at commit. Callers through PostgREST still receive 23503.
  - The comments at `20261124100015_grants_applications.sql:57` and `:711-713` describe the old RESTRICT key.
  - Task 28c added a tenth, `grant_documents_client_id_company_id_vault_document_id_fkey` (`20261124100117`). SQL that ALTERs `vault_documents` or `grant_documents` after writing document links (or changing a linked document's company) in the same transaction needs `set constraints ... immediate` first, or it fails with "pending trigger events".

- **The shared quote matcher (Task 28b).** `private.grant_quote_at` uses `regexp_instr`, which needs Postgres 15 or later; check the hosted version. Its `[[:alnum:]]` word edges depend on the collation and join the hosted-DB text-rule check above. Extract answers cached before 28b keep the old "publishes no" wording until their section is read again; only local test data holds such a cache.

- **Re-stamped after origin/main (merge gate, 2026-11-23).** The branch took in origin/main (55646c6, release 10.20), whose newest migration is
  `20261123155836`. Every grant migration (`20261114000100` to `20261115005310`, 128 files) now runs after it as `20261124100001` to
  `20261124100208`, in the same order and with the same names after the stamp; the map is in the Phase 3 ledger's `task-merge-report.md`.
  `20261124100209_grants_merge_shared_functions.sql` re-creates `private.ai_job_known` to add the `grants` job (no function was changed by
  both lines), `20261124100210_grants_license_words.sql` the grant functions' "license" words, and `20261124100211_grants_ai_off_words.sql`
  the words for a document read or brief stopped while AI is off (FR-5). The first two were stamped `20261124900000` and `20261124900001`
  until FR-5 (merge review M-4), a time later than any real one. A branch that still holds the old names (Phases 4 and 5) must take the new
  names and move its own migrations after `20261124100212`.
  Re-stamped again at the second merge (ruling EN1031, 2026-11-24): the branch took in origin/main 880d6335c (releases 10.21 and 10.22), whose
  newest migration, `20261124004650`, sorts after `20261124000NNN`. Each of the 132 grant migrations moved from `20261124000NNN` to
  `20261124100NNN` (000001 to 000212 are now 100001 to 100212), same order and same names. Main's six new migrations define no function,
  trigger, policy, table or constraint that a grant migration also defines.

- **Grant work uses its own funding strip (ruling FR-aw, merge review I-1).** A funding client's grant documents (`grant_facts`) and strategy briefs (`grant_brief`) pass `funding: true`, and `runAiStructured` strips them with `grantSafe` (`src/lib/ai/funding-input.ts`; the kinds are `GRANT_STRIP_KINDS` in `step.ts`), not origin's `fundingSafe`. Grant documents are business records whose dates decide eligibility (Phase 1 spec `founded_on` and `min_years`; Phase 3 spec §19, 3A), so unlabelled dates (and ranges or columns of them), year and fiscal-year ranges, year columns, award numbers of the shape year-dash-digits after capitals and a dash or after an award label, and amounts (with cents, or one whole amount after "$") reach the model as written. Still removed: every other long number (an unlabelled SSN, EIN, account or routing number, and any number within 24 characters after an ID, tax, account, loan or card word, so `SSN-123-45-6789` and `ACCT-0001234567` go), SSNs, ITINs, cards, labelled IDs and accounts, birth dates after a birth label (also across a line break, a dotted leader or an age in brackets), a full date in an adult's year of birth after a person's role with no business event between (`Owner: Jane Doe, 07/04/1969`), statement and transaction lines, and number words (FR-5 fix round 1, ruling FR-az). Phase 4 (ruling M-e, R-I1, R-I2): "NSF" makes a bank line only beside a fee's words or an amount under $1,000, and a number after an amount (`$500 123456789`) goes with it. An award number of another shape (`FAIN 12345678`), a day-first date and a plain amount are removed too; staff type them. Every other funding kind keeps `fundingSafe` unchanged. The shared cases are `tests/fixtures/grants/strip-cases.json`.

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
- the funding vault screens show "Not scanned for malware" on grant documents: `VaultPanel`, `ApplicationPack`, `PackageDialog`, `SignedCopyButton`, the template editor, the one-off send's placed fields (release 10.21) and the two contract download routes, through `src/components/funding/scan-chip.tsx`

Shared tests:
- `supabase/tests/access.test.sql`: `grant_ai_runs` is on the owners' and admins' only list (fix wave C, L1)
- `tests/unit/admin-client-guard.test.ts`: the guard reads every file under `src/lib/grants/`

## Phase 3 (research, briefs, guided mode, watched pages)

- **Refusal codes now run to GR059.** GR029 to GR046 and GR048 to GR059 are Phase 3's. GR058 is "Being recalculated. Try again in a minute." (a brief asked for while a re-check is queued). GR059 is the customer-name check on agency-wide notes. Each code has its words in `CODE_MESSAGES` and a row in the plan's error table. The next lane takes GR060 onward.
- **Migration order.** The final wave adds `20261124100205_grants_final_fixes.sql`, `100206_grants_final_fixes_2.sql`, `100207_grants_security_fixes.sql` and `100208_grants_security_fixes_2.sql`. Many grant functions have their newest body there, not where they were first made. A lane that re-creates one must start from its body in the latest of these files.
- **Phase 4 needs FR-1 before any paid writer run on a real brief.** Phase 4's branch holds Phase 3 only through Task 51 (merge `d2e9d0e0`). Before a paid run, take `c40ad98d` and `8a441671` (migrations 20261115005200 and 005210 on that branch, now 20261124100205 and 100206). On the older code, the re-check that approving the research queues can fail a brief build and throw away its paid calls. `37614a4c` and `39e0fafc` (the security fixes) are recommended too.
- **The per-host gap lives in the database** (`grant_host_turn`, service role only, on the admin-client-guard allowlist). The fetcher and the watch job book each turn there, so several workers keep one gap per site. The robots.txt cache is still per process: a robots.txt that does not answer is held 24 hours, or for its Retry-After, in each worker (final review M-5; ruling FR-x).
- **`grant_claim_valid` accepts any award id and any finding of the workspace** (final review M-4). Nothing cites those today: `checkBrief` limits model claims to their inputs, and the staff form cites neither. When a form or a writer starts citing award ids or findings, hold an award to the grant's linked set and a finding to the brief's own check.
- **A brief build keeps a copy of its inputs** in a service-role-only table, deleted at the save, on failure and when the job dies. Disposing of a document blanks its quote in that copy. Phase 4 never reads it.
- **Shared test ports.** The default mock ports (4688, 4692, 4696) are the same in every worktree, so lanes that run at once collide. This branch runs e2e on `ANTHROPIC_MOCK_PORT=4792`, `OFFICIAL_DOCS_MOCK_PORT=4788` and `RESEND_MOCK_PORT=4796`.
- **Demo data after a reset.** Demo specs need `npm run demo:seed` after any `supabase db reset`. When the data is present, it answers "already exists".
- **The e2e lock** (`AI CRM Platform Worktrees\e2e.lock`) serializes full e2e runs only. A run of a few specs on a lane's own stack and ports does not take it (ruling FR-s).
- **Shared files Phase 3 touched:** `src/lib/ai/step.ts`, `src/lib/connectors/test-override.ts`, `src/lib/actions/common.ts`, `src/lib/audit/labels.ts`, `src/lib/nav.ts`, the `vault_access_log` reason check, `src/lib/grants/extract/text.ts`, `src/lib/shell-reads.ts`, `supabase/tests/rls.test.sql` and `schema.test.sql` (the new service-role-only tables), and the seven Phase 2 test files of Task 43b.
- **Known baseline failures.** P5's 2 demo-safety unit tests fail on this stack (ruling P5-b). Three e2e tests fail on the Next.js warning overlay, `design:375`, `loading:100` and `navigation:47`, until the Next.js security upgrade, which is the owner's call. `funding_f1_hq` #47 can fail near a day boundary (ruling T51-a).

## Recorded for later

- **Malware block outside the vault open (L3).** Only `vault_open` checks a grant document's scan status today. The statement worker, lender packets and document requests do not. Nothing can be infected yet, because no scanner is connected. When one is, add one shared check, `private.document_blocked(id)`, and call it in every reader.
