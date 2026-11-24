# FR-5: the funding strip on grant work, and the merge review's Minors (ruling FR-aw)

Read merge-gate-review.md in this folder first. It has I-1, I-2, M-1 to M-7 and "For the owner", each with file:line.

The merge brought in origin/main's AIO-1 and EN970. Customer grant documents (`grant_facts`) and strategy briefs (`grant_brief`) now pass `funding: true`, so the funding strip (`fundingSafe`, src/lib/ai/funding-input.ts) runs over them. That strip removes dates that grants depend on, and the "[removed]" marker it leaves can be saved.

Renan said "do whatever to finish the grant", so the controller ruled on I-1 (it can be overridden later).

## I-1, ruling FR-aw: a grant variant of the strip

Add a grant variant of the strip, used wherever grant work now passes `funding: true` (extract-document.ts:140 for `grant_facts`, and build-brief.ts:146 for `grant_brief`).

- **It KEEPS every removal that protects people and money:**
  - ID and account numbers after an account, routing, EIN, TIN, tax ID, SSN, checking or savings label;
  - card numbers, SSNs and ITINs;
  - labelled birth dates (born, birth or DOB, within 40 characters);
  - bank statement and transaction lines;
  - 8 or more number words.
  Reuse origin's own functions. Do not copy them.
- **It LEAVES these as written:**
  - unlabelled full dates in any format, ISO dates included (an organization's founding date, a registration's expiry, a project's start);
  - year and fiscal-year ranges ("2026–2027", "FY2025-2026", "2022-2024"), and year columns;
  - opportunity and award numbers;
  - amounts written without commas.
- **Where the code needs the choice:** the variant is chosen by the AI kind, so `grant_facts` and `grant_brief` get it. Other funding kinds keep origin's full strip, unchanged.
- **Tests:**
  - A shared case table, RED first: "Incorporated 2004-03-15", "FY2025-2026" and "Award NOAA-OAR-CPO-2012-2003041" reach the model as written.
  - "SSN 123-45-6789", "Account 123456789", "DOB 03/15/1990" and a bank statement line are still removed.
  - Origin's own funding-input tests still pass, unchanged.
- **Docs:** add a line to docs/grants/merge-notes.md and to the funding-input.test.ts reason rows saying why grant work uses the variant. Grant documents are business records whose dates decide eligibility (Phase 1 spec `founded_on`, `min_years`; Phase 3 §19, 3A); people's numbers and labelled birth dates are still removed.

## I-2: never save "[removed]"

- Add one sentence each to `FACTS_SYSTEM` and the brief's system prompt: text shown as [removed] was hidden on purpose, and must never be written, quoted around or guessed.
- In `checkQuotes`, drop any fact whose claim, quote or value holds "[removed]", and count it as withheld.
- In `checkBrief`, drop any model claim that holds it.
- Unit cases, RED first.
- Bump each changed prompt's version or hash rule, if it has one, so stale cached answers are not reused.

## Minors

- **M-1.** For `AI_OFF` and `AI_JOB_OFF_*`, a failed document read or brief says that AI, or the Grants AI job, is off for this client, and that an owner or admin can turn it on in Settings, AI. Use `JOB_OFF_WORDS`. If the SQL `grant_extraction_status` composes the words, re-create it whole in a new migration (below).
- **M-2.** Reword the allow-list rows the review names in supabase/tests/function_grants.test.sql, so each states its real check.
- **M-3.** Reword the `funding: false` reason in tests/unit/ai/funding-input.test.ts:270-271 as the review gives it.
- **M-4.** Rename `20261124900000_*` to `20261124000209_*` and `20261124900001_*` to `20261124000210_*` with `git mv`. Update every reference to them (merge notes, tests, report). Check that they still sort after `20261124000208` and after origin's newest, `20261123155836`.
- **M-5.**
  - Correct the two reasons in tests/unit/ai/run.test.ts:194,198.
  - In scripts/grants-eval-live.ts, send `funding: true` for `grant_brief`, so a live run sees what production sends. There is no `grant_facts` in the live eval.
  - Add one integration case that reads the request body the AI mock receives for a grant document holding "Incorporated 2004-03-15", and asserts that the date arrives.
- **M-6.** Fix docs/grants/merge-notes.md:33.
- **M-7.** Accepted, so no SQL change: screens show CODE_MESSAGES by code (ruling FR-as). Record that in the report.

## Rules

- **SQL**, only if M-1 needs it: a new migration `20261124000211_grants_ai_off_words.sql`, with each function re-created whole from its newest body, keeping its security setting, `search_path ''`, revokes and grants.
- **A paid L1 run may be running in this worktree.** Never touch tests/grants/evals/v1/recorded/. Never set GRANT_EVAL_LIVE. Make no live call.
- **Runs:**
  - the changed unit files, then the full `npm test` (only P5's 2 may fail; rerun timeouts alone);
  - typecheck with NODE_OPTIONS=--max-old-space-size=8192, and lint;
  - `npm run eval:grants`;
  - start the stack with `npx supabase start`, then `npx supabase db reset`, `npm run seed:packs`, `npm run demo:seed` and `npm run seed:grants`;
  - then the full `npm run test:db` and `npm run test:int -- --maxWorkers=1`;
  - then e2e at 1 worker on ANTHROPIC_MOCK_PORT=4792, OFFICIAL_DOCS_MOCK_PORT=4788 and RESEND_MOCK_PORT=4796, in one run: grants-documents, grants-strategy and grants-guided-journey;
  - stop the stack after.
- Never run the full e2e suite or touch the e2e lock. Never run `next upgrade`.
- Never push. Stage by name; never `git add -A`; never stash.
- Never read .env.local, .demo/login.md or client-audits/.
- Do not dispatch subagents.
- Commits:
  - `fix(grants): grant work uses a strip that keeps dates (merge review I-1)`;
  - `fix(grants): never save the strip's [removed] marker (merge review I-2)`;
  - `fix(merge): review Minors M-1 to M-6`.
  Each ends with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Report** to task-fr5-report.md:
  - each item, with file:line;
  - its RED and GREEN lines;
  - the run counts;
  - the new migration names;
  - concerns.
