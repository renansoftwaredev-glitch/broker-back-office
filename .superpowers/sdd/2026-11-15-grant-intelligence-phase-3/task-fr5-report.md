# FR-5 report: the funding strip on grant work, and the merge review's Minors

Brief: `task-fr5-brief.md` (ruling FR-aw). Review: `merge-gate-review.md`. Branch `claude/grant-intelligence-8d6ac1`. Nothing pushed.

## Commits

| sha | message |
| --- | --- |
| `7e5abe887` | fix(grants): grant work uses a strip that keeps dates (merge review I-1) |
| `064427a84` | fix(grants): never save the strip's [removed] marker (merge review I-2) |
| `5316a2338` | fix(merge): review Minors M-1 to M-6 |

New migration: `supabase/migrations/20261124000211_grants_ai_off_words.sql`. Renamed: `20261124900000_grants_merge_shared_functions.sql` to
`20261124000209_grants_merge_shared_functions.sql`, and `20261124900001_grants_license_words.sql` to `20261124000210_grants_license_words.sql`.

## I-1, ruling FR-aw: `grantSafe`

What changed:
- `src/lib/calls/transcript-text.ts:30`: `maskKeeping(line, keep)` is origin's `mask` with a hook on its last step (the run of 8 or more
  digits); `mask` (`:34`) is now `maskKeeping(line, () => false)`, so it behaves exactly as before. No copy of origin's patterns.
- `src/lib/ai/funding-input.ts:81` `strip(text, grant)` is origin's `fundingSafe` body. `fundingSafe` (`:95`) is `strip(text, false)`,
  unchanged. `grantSafe` (`:98`) is `strip(text, true)`, which differs in two places only:
  - the long-digit-run rule keeps a run that `KEPT_RUN` (`:78`) or `keptRun` (`:79`) accepts: years alone (a range, a fiscal year, a
    year column), a full date with dashes or dots (ISO, or month first), an amount with cents or after "$", and a number right after
    capitals ("CPO-2012-2003041", "FY2025-2026"). Every other long run is still removed.
  - origin's "any full date in a birth year" rule (`ANY_DATE`) is skipped.
  Everything else runs as in origin: the fold, `stripSensitive` (cards, SSNs, ITINs), number words, labelled numbers, labelled birth
  dates, dated-amount lines, statement and transaction lines.
- `fundingSafeJson` (`:102`) takes the strip as a second argument (default `fundingSafe`). Its `.map` now passes a lambda, so the index
  never becomes the strip.
- `src/lib/ai/step.ts:315` `GRANT_STRIP_KINDS` = `grant_facts`, `grant_brief`. `runAiStructured` (`:420`) picks `grantSafe` for those kinds
  and `fundingSafe` for every other kind; `safeJson` (`:304`) takes the strip.
- Docs: `docs/grants/merge-notes.md:39` (the new "Grant work uses its own funding strip" rule), and the reason rows in
  `tests/unit/ai/funding-input.test.ts:301` (the comment) and `:307` (`GRANT_STRIP`, one reason a kind).

Why the digit-run hook, not just dropping the rule: `foldNumbers` joins an SSN written "123 45 6789" into "123456789" before `stripSensitive`
reads it, so only the digit-run rule removes it. Dropping that rule would have sent such an SSN, an unlabelled EIN and an unlabelled account
number to the model. The hook keeps those removals and leaves only the shapes the ruling names.

Tests:
- Shared case table `tests/fixtures/grants/strip-cases.json` (kept: 9 texts incl. "Incorporated 2004-03-15", "FY2025-2026", "Award
  NOAA-OAR-CPO-2012-2003041"; removed: 8 incl. "SSN 123-45-6789", "Account 123456789", "DOB 03/15/1990", a statement line, a spaced SSN,
  an unlabelled EIN after "(EIN):", an unlabelled account number). Read by the unit test and the M-5 integration case.
- `tests/unit/ai/funding-input.test.ts:218` `grantSafe, the grant strip`: each kept text equals its input under `grantSafe` and differs under
  `fundingSafe`; each removed text gives the same output under both; a range's en dash is folded to "-" (as every strip does); `fundingSafeJson`
  takes `grantSafe`; `runAiStructured` sends the date and award number for `grant_facts` and `grant_brief` and the full strip for `fact_check`.
  `:639`: `GRANT_STRIP_KINDS` equals the reason rows.
- Origin's own cases in that file are unchanged and pass.
- RED: `Tests  21 failed | 138 passed (159)` (funding-input.test.ts, before the code).
- GREEN: `Tests  176 passed (176)` (funding-input.test.ts and tests/unit/calls/transcript.test.ts).

## I-2: never save "[removed]"

- `src/lib/grants/extract/facts-prompt.ts:84` and `src/lib/grants/research/prompts/brief.ts:58`: "Text shown as [removed] was hidden on purpose:
  never write it, never quote around it and never guess what it hid."
- `src/lib/grants/extract/quote-check.ts:150`: a fact whose claim, quote or value holds "[removed]" is withheld (counted with the ID numbers).
- `src/lib/grants/research/check-brief.ts:185`: a model claim whose text or `needed_other` holds it is dropped, reason `removed_marker`.
- Versions: `PROMPT_VERSION` `brief-2` to `brief-3` (`prompts/brief.ts:13`; it is in the brief's cache key, so no brief built from the old prompt
  is reused). `FACTS_SYSTEM` has no version or hash rule.
- Tests: `tests/unit/grants/quote-check.test.ts:125` (the claim, quote, value and free-claim cases of the review's scenario, and the same fact
  without the marker kept), `tests/unit/grants/check-brief.test.ts:396`, `tests/unit/grants/facts-prompt.test.ts:14`,
  `tests/unit/grants/brief-assembly.test.ts:562,576`.
- RED: `Tests  8 failed | 172 passed (180)`. GREEN: `Tests  207 passed (207)` (with research-prompts.test.ts).

## Minors

- **M-1.** `20261124000211_grants_ai_off_words.sql`:
  - `grant_extraction_status` re-created whole from its newest body (`20261124000006`): codes `AI_OFF` and `AI_JOB_OFF_GRANTS` end the
    notice with "<document> was not read. " plus `CODE_MESSAGES.AI001` or `JOB_OFF_WORDS.AI_JOB_OFF_GRANTS`. Audience unchanged (the
    workspace's staff, else owners and admins).
  - `grant_strategy_briefs.fail_code` takes `ai_off` and `ai_job_off`; `grant_brief_fail` re-created whole from `20261124000207` with them.
  - Both keep security definer, `search_path ''`, revokes and grants.
  - `src/lib/grants/jobs/build-brief.ts:166` fails the brief `ai_off` or `ai_job_off` for those codes; the strategy page shows the same words
    (`src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/strategy/page.tsx:53-54`).
  - Pin: `tests/unit/grants/ai-limit-words.test.ts:69` holds the migration's sentences to `CODE_MESSAGES.AI001` and `JOB_OFF_WORDS`.
  - Integration: `tests/integration/grants/extract.test.ts:234` and `tests/integration/grants/brief-build.test.ts:478` (both switches each).
    RED, with the migration held out and the job code unchanged: `Tests  2 failed | 32 passed (34)`. GREEN: `Tests  34 passed (34)`.
- **M-2.** `supabase/tests/function_grants.test.sql`: 12 rows reworded: the five `grant_workspace_*`, `grant_job_status` and `grant_failed_jobs`
  (owners and admins only, `is_client_admin`), `grant_brief_approve` (same), `grant_signoff_add` (owners and admins only to waive the
  professional review), `grant_fact_confirm` and `grant_fact_reject` (owners and admins only for a judgement), `grant_review_counts` (its
  agency's owners and admins, shared items counted for the platform owner only). Each checked against its newest body.
- **M-3.** `tests/unit/ai/funding-input.test.ts:303`: the review's wording for `extract-section.ts`. The `infer-profile.ts` row is kept (it reads
  shared profile items, which the review calls public).
- **M-4.** `git mv` to `20261124000209` and `20261124000210`. They sort right after `20261124000208` and after origin's newest
  `20261123155836` (sorted list positions 663, 664, 665; 535 for origin's). References updated: `docs/grants/merge-notes.md:33-37`,
  `tests/unit/grants/ai-rule-checking.test.ts:33`, `task-merge-report.md:66,87-88,238,243,333-334,350` (Phase 4 now re-stamps after
  `20261124000211`, for example from `20261124000300`). `task-merge-brief.md` and `merge-gate-review.md` keep the old names as history.
- **M-5.**
  - `tests/unit/ai/run.test.ts:194-199`: the two reasons now say the grant strip keeps the dates.
  - `scripts/grants-eval-live.ts:41-43`: `funding: kind === "grant_brief"`. A running L1 process loaded the script at its start; this edit
    reaches only later runs.
  - Integration `tests/integration/grants/extract.test.ts:222`: a document holding every kept case of the shared table plus "Owner SSN
    123-45-6789"; the body the mock receives holds each kept text as written and "Owner SSN [removed]", and no "6789". It was written after
    I-1 landed and passed on its first run; the unit table carries the RED for the strip.
- **M-6.** `docs/grants/merge-notes.md:33`: `000209` re-creates `private.ai_job_known` to add the `grants` job; no function was changed by both lines.
- **M-7.** Accepted, no SQL change (ruling FR-as): screens show `CODE_MESSAGES` by code, so no person reads the database's GR044 text.

## Runs

- Changed unit files (10): `Tests  413 passed (413)`.
- `npm test`: 614 files, 613 passed and 1 failed; 13,813 tests passed, 2 failed: the two `tests/unit/scripts/demo-safety.test.ts` tests
  (ruling P5-b, this worktree's API port is not 54321). No timeout to rerun.
- `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` (next typegen and tsc): exit 0. `npm run lint`: exit 0, no findings.
- `npm run eval:grants`: 1 file passed, 5 skipped; 92 tests passed, 5 skipped (the same as FR-4).
- `npx supabase start`, `npx supabase db reset`, `npm run seed:packs` (14 packs), `npm run demo:seed`, `npm run seed:grants` (7 records).
  For M-1's RED the first reset ran with `000211` held out of the folder; it was put back and applied with `npx supabase migration up`
  (local) for the GREEN run. The full runs below came after a second, clean reset and the three seeds.
- `npm run test:db`: `Files=363, Tests=17640`, `Result: PASS`.
- `npm run test:int -- --maxWorkers=1`: 155 files, 1,705 tests passed (1,702 at the merge gate, plus FR-5's 3).
- e2e at 1 worker, `ANTHROPIC_MOCK_PORT=4792 OFFICIAL_DOCS_MOCK_PORT=4788 RESEND_MOCK_PORT=4796`, one run of `grants-documents`, `grants-strategy`
  and `grants-guided-journey`: 27 passed (6.0 min). The web server printed ECONNRESET lines only as the run closed. The full suite was not
  run and the e2e lock was not touched.
- Stack stopped (`npx supabase stop`). Nothing under `tests/grants/evals/v1/recorded/` was touched; no live call was made.

## Concerns

1. **What the grant strip still decides by shape** (`funding-input.ts:73-79`, a shortcut comment there): a number right after capitals and a
   dash is kept, so an "ACCT-0001234567" written that way reaches the model; an award number after a space ("FAIN 12345678") and an amount
   with neither "$" nor cents are still removed. `checkQuotes` still withholds any fact holding a long number, so none is saved.
2. **Unlabelled dates go to the model for grant work, a person's too.** "Owner: Jane Doe, 07/04/1969" now reaches it; only a date after a
   birth label (born, birth, DOB) is removed. This is the ruling's choice (LEAVES unlabelled full dates); it can be overridden later.
3. **Origin's line rules still drop public text in the brief.** A requirement or award line holding an amount and a transaction word ("a
   deposit of $5,000", "wire") is removed whole with its id, as `fundingSafe` did. The ruling keeps those removals.
4. **"As written" means folded.** Every strip reads an en dash as "-", so "2026–2027" reaches the model as "2026-2027". Dates and ranges keep
   their digits and order.
5. **The Documents panel still says "Could not read. Try again"** for a document stopped by AI off (`src/lib/grants/documents.ts:176`); the
   row loads no run code. The notice names the switch, and the strategy page does for a brief. Follow-up: load each document's last
   `grant_ai_runs.error_code` in `loadDocuments` and word the row with `aiOffCode`.
6. **M-5's integration case had no RED**: it was written after I-1 landed and passed on its first run. The strip's RED is the unit table.
7. `scripts/grants-eval-live.ts` now sends `grant_brief` with `funding: true`. An L1 process already running loaded the old file and is
   unaffected; a later live run's brief inputs go through `grantSafe`.
8. `brief-3` keeps briefs built under `brief-2` from being reused for a new request; stored briefs keep their own `prompt_version`.
9. This report sits in the ignored ledger folder and is not committed (like `progress.md`, which was not touched).

## Fix round 1 (fr5-review.md F-1 to F-6, ruling FR-az)

Commit `bc8c130b3` fix(grants): the grant strip closes labelled-ID and split birth-date leaks (FR-5 review). No migration. I did not touch
`step.ts`, `scripts/grants-eval-live.ts`, `grants_judgements.test.sql` or the database stack.

- **F-1 (Important).** `src/lib/ai/funding-input.ts:81-90`: the capital-prefix keep is gone. `keptRun` keeps a long digit run only when it is
  `KEPT_RUN` (`:82`), after "$", or `AWARD_RUN` (`:83`, a year, a dash and more digits) after capitals and a dash or after an award label
  (`AWARD_LABEL`, `:84`). It keeps none when `SENSITIVE` (`:85`) finds an ID, tax, account, loan or card word in the 24 characters before
  the run. The reviewer's snippet checked only the word right before the dash; I check the whole window, so "Loan LN-2023-1234567" goes too.
  The shortcut comment (`:72-78`) and `docs/grants/merge-notes.md:39` now say what is kept and what is removed. All 12 leak rows of the
  review, plus `SSN-2012-1234567` (an award shape after an SSN label), are in `removed` in `tests/fixtures/grants/strip-cases.json`.
- **F-2 (Important).** `GRANT_LABELLED_DATE` (`:93-97`), grant mode only: the reviewer's pattern (a gap of up to 80 characters that may cross a
  line break that does not start a blank line, and an age in brackets). `fundingSafe` keeps origin's `LABELLED_DATE` and its `ANY_DATE`
  backstop. The three strings are in `removed`.
- **F-3.** `personDates` (`:99-106`), grant mode only: a full date from 1900 to 18 years ago, within 60 characters after a role word on the same
  line, is removed unless an event word stem sits between them. These are the reviewer's lists with "applicant" and "member" left out. The
  role word itself is not read as an event, so "Signer: Jane Doe, 07/04/1969" goes. The event stems match only at a word's start, so
  "information" never reads as "form". `birthYear` (`:69`) takes the age (15 by default, as before). The 3 removed rows are in `removed`. The
  6 fully kept rows, plus the two "applicant"/"member" rows, are in `kept`. The mixed row
  (`Owner: Jane Doe, 07/04/1969; incorporated 03/15/2004`) is a unit case (`tests/unit/ai/funding-input.test.ts:233`).
- **F-4.** A range or column of full dates is kept (`KEPT_RUN`), and `AWARD_RUN` after an award label. `Start 2024-03-15 2025-03-14`,
  `Award 2019-67017-29112` and `Grant No. 2012-2003041` are in `kept`. The two folded ranges are unit cases (`funding-input.test.ts:229`).
- **F-5.** `REMOVED_MARKER = /\[\s*removed\s*\]/i` (`src/lib/grants/extract/quote-check.ts:31`) is used at `quote-check.ts:152` and
  `src/lib/grants/research/check-brief.ts:185`. Unit cases: `tests/unit/grants/quote-check.test.ts:135` and `check-brief.test.ts:398`.
- **F-6.** `loadDocuments` (`src/lib/grants/data.ts:200-221`) reads each document's runs. `last_code` is the newest run's `error_code`, but only
  for a run since the document's last Try again (`retried_at`). Without that check, a retry that then failed before any call would still show
  the old AI-off words, with no Try again. `documentView` (`src/lib/grants/documents.ts:177-184`) shows `AI_OFF_WORDS` or
  `JOB_OFF_WORDS[code]` and no retry for `AI_OFF` and `AI_JOB_OFF_*`. `AI_OFF_WORDS` (`src/lib/ai/activity-words.ts:77`) is now the one copy of
  AI001's sentence: `CODE_MESSAGES.AI001` uses it (`src/lib/actions/common.ts:499`), and `documents.ts` (loaded by client components) cannot
  import `common.ts`. Unit case: `tests/unit/grants/documents.test.ts:135`.

RED: `Tests  26 failed | 293 passed (319)` (funding-input, quote-check, check-brief, documents). GREEN: `Tests  319 passed (319)`.

Runs: the 14 unit files that load the changed modules, `Tests  912 passed (912)`; `npm run typecheck` (8 GB): exit 0; `npm run lint`: exit 0.
The full suites and the integration case that reads the request body (`extract.test.ts:222`, which now sends 20 kept rows) are left for the
final gate, as asked.

Concerns:
1. The `SENSITIVE` window drops a date or award number within 24 characters after "account", "card", "loan", "tin" and the like ("Account
   opened 2004-03-15", "Card issued 2019-05-01"). This fails closed: staff type the value.
2. Award numbers of other shapes are now removed where they were kept before: an NIH number after letters (`5R01CA123456-03`), anything after
   a single capital, and anything without a year and dash. They fail closed. Widen `AWARD_RUN` if a real one is missed.
3. The `\d+\.\d\d` keep for amounts with cents is unchanged (review table, low risk): `Owner X 123456789.00` still reaches the model.
4. F-3's lists are English words. Two gaps follow from them:
   - An unworded founding date right after a role ("Owner Jane Doe, 2004-03-15") is removed.
   - An unlabelled birth date still reaches the model when an event word sits between the role and the date ("Owner since 2010: Jane Doe,
     07/04/1969"), or when it follows an unlisted role ("Manager: Jane Doe, 07/04/1969").
5. F-6 is not yet run against a database: `loadDocuments`'s new query is covered only by typecheck. The extract integration and e2e
   documents specs at the final gate exercise it.

## Fix round 2 (fr5-fix1-re-review.md, ruling FR-bb)

Commit `0acf069bc` fix(grants): Try again stays after AI is back on; a blank line no longer splits a birth label from its date.

- **N-1 (Important).** `src/lib/grants/documents.ts:177-184`: a read stopped by AI off, or its Grants job off, keeps its words (`AI_OFF_WORDS`
  or `JOB_OFF_WORDS`) and always offers Try again. The row cannot tell that the switch is back on; a retry while it is still off fails with
  the same words. Unit case: `tests/unit/grants/documents.test.ts:135` (now `actions: ["retry"]` for both codes).
- **Minor (split birth label).** `GRANT_LABELLED_DATE` (`src/lib/ai/funding-input.ts:94`): the gap is now up to 80 characters a line across up to
  two line breaks, so a blank line between the label and the date splits nothing. After an age in brackets, the gap may also cross a line
  break. New `removed` rows in `tests/fixtures/grants/strip-cases.json`: `Date of birth:\n\n07/04/1969` and its `\r\n\r\n` form (as asked), and
  `Birth\n(age 55)\n07/04/1969` (the re-review's other split case, from the same gap rule).
- Accepted with no change (ruling FR-bb): N-2, where only owners and admins see the AI-off words (RLS on `grant_ai_runs`; staff see the
  generic words and Try again), and N-3, where "est. 03/15/2004" after a person word is removed (fails closed).

RED: `Tests  4 failed | 219 passed (223)` (funding-input, documents). GREEN: `Tests  223 passed (223)`.
Runs: the 14 unit files that load the changed modules, `Tests  915 passed (915)`; `npm run typecheck` (8 GB): exit 0; `npm run lint`: exit 0.
