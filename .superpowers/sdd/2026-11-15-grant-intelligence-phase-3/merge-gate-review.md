# Merge gate review: Phase 3 with origin/main (55646c6, release 10.20)

Reviewed: merge `18db06b80` and fix commits `24bbc1af1` to `4607efa56`, against the brief, the report (claims treated as unverified) and
`docs/grants/merge-notes.md`. Read only. I ran no suite. I ran two small tsx evaluations: `fundingSafe` on sample grant text, and
`checkQuotes` on one sample page. Paths are relative to the worktree.

### Verdicts

**1. Conflict resolutions: pass.**
- For each of the 18 files, every line either side added since `f4ee0f35` is in `18db06b80`, or is a line both sides wrote that the
  resolution joined: import lists, the contact page's `Promise.all` and its destructure, the signing select, and the `ask`/`runAiStructured`
  signature.
- `package.json`: every dependency, devDependency and script equals the three-way expectation. `next` and `eslint-config-next` are 16.4.6.
- `package-lock.json`: origin's lock plus exactly `sax`, `yauzl`, `pend`, `@types/sax`, `@types/yauzl`. Its root entry equals `package.json`.
  `safer-buffer` drops because origin removed the package that needed it.
- `CODE_MESSAGES` (`src/lib/actions/common.ts`): GR001 to GR059 once each and no duplicate key. Origin has no GR code.
- Shared pgTAP lists: `grant_research_runs` appears once in `supabase/tests/access.test.sql:470`. The number of repeated names in
  access, rls and schema is 49, 100 and 28, the same as on our side before the merge, so the merge added no duplicate.
- Sidebar: `src/components/app-sidebar.tsx:145-165` keeps `menuHome` (only the most specific item is current), `grants`/`grantAdmin`, the
  grant counts, UI-1's folds and origin's `demoLine`.
- `src/lib/vault/files.ts:127` `openedType` passes the row's MIME to `sniffType`, so a grant DOCX opens and a zip under any other row does not.

**2. Re-stamp (`7a9368d22`): pass, with M-4.**
- 128 grant migrations before and 128 after, none left under an old name, no stamp used twice, every one after `20261123155836`. The names
  after the stamp are identical and in the same order.
- Content: each renamed file equals its old content with the stamps mapped. The only lines that changed are comments and two
  `comment on function` strings.
- `git grep 2026111[345]0` over `src`, `tests`, `scripts` and `supabase/tests` finds nothing. The remaining hits are origin's own demo-line
  migrations (`20261113064139`) and history lines in `docs/grants/merge-notes.md:31,64`.
- No hosted database holds the old stamps: `docs/grants/owner-report.md:233` says grant tables were never pushed.

**3. Shared functions (`93e56c499`): pass.**
- Origin added 79 migrations since the fork. The only function both lines define is `private.ai_job_known`, and the grant line defines it
  only in `20261124900000`.
- None of `vault_dispose_due`, `signing_written_sweep`, `vault_document_company_kept`, `purge_deleted_clients`, `vault_document_begin`,
  `vault_open`, `grant_document_protected`, `private.sensitive_kind` or the `vault_access_log` checks is re-created or altered in
  `git diff f4ee0f35 55646c6 -- supabase/migrations`. Origin only attaches the unchanged `private.reject_sensitive` to new columns.
- Tables: origin alters none of `vault_documents`, `vault_access_log` or `tasks`. Its new definers only insert or update `vault_documents`
  rows that meet the fork-time checks, which our re-created checks widen.
- The grant migrations hold no blanket privilege statement, default privileges or dynamic SQL that would now reach origin's newer objects.
- `20261124900000:12-17` is origin's newest list (`20261123080644`) plus `'grants'`, with the same volatility, `search_path` and revoke.

**4. AIO-1 integration: runs and the cap pass. The strip has two Important findings (I-1, I-2), and the research exception has M-3.**
- Runs and job: all four model calls pass `run: aiRun(db, door)` on `scopedDb` of the paying client
  (`extract-document.ts:140`, `build-brief.ts:146`, `extract-section.ts:489`, `infer-profile.ts:416`). The three new doors map to the job
  `grants` (`src/lib/ai/activity-words.ts:42`), and `ai_run_begin` knows the job through `ai_job_known`. `ai_run_finish` does not write
  `ai_usage`, so the grant jobs' own `ai_usage_add` is not counted twice.
- Null cap: right. `ai_step_facts` returns `cap_cents` null only for `private.is_own_agency_client`; every other client gets
  `coalesce(cap, 2000)`. `capAllows` and `capCentsOf` (`src/lib/grants/research/reserve.ts:18-22`) read null as no cap and a missing value as
  $0 (fail closed). All five grant cap reads use them, and no grant SQL reads the cap.
- The strip: what it removes, and the spec rules it conflicts with, are in I-1. The marker it leaves gets saved (I-2).
- Funder research: no customer data reaches it, but the text is not all public (M-3).

**5. Function allow list (`384cc0b24`): safe; several reasons are worded wrong (M-2).**
- 83 grant rows, all to authenticated, none to anon. A script checked every row's newest body for its definer flag, the access helpers it
  calls, and whether a helper comes before the first write. I also read 20 by hand: `grant_workspace_create`, `_archive`,
  `grant_fact_confirm`, `_reject`, `grant_scan_statuses`, `grant_ai_rule_record`, `grant_coverage_sources`, `grant_source_state`,
  `grant_failed_jobs`, `grant_job_status`, `grant_opportunity_add_staff`, `grant_program_candidate_add`, `grant_dispose_confirm`,
  `grant_document_begin`, `grant_review_counts`, `grant_retention_documents`, `grant_watch_pages`, `grant_coverage_default_states`,
  `grant_judgements_waiting`, `grant_program_queue_count`, plus the invoker bodies of `grant_packet_flags` and `grant_profile_visible_items`.
- Every definer checks access itself before it writes or returns rows. Every invoker is invoker, which test 4 pins through `prosecdef`.
  No function grants access without its own check, so there is no Critical finding.

**6. Folded menu (`efa3d3bb9`, `4607efa56`): pass.**
- The commit only adds `await openMenu(page)` before menu steps: 16 places in 10 specs, plus the helper at `tests/e2e/helpers.ts:79`, which
  itself asserts that no folded group is left. No `expect` changed apart from the "license" spelling.
- The two "staff have no Retention/Sources link" checks now run with every group open, so they can no longer pass on a folded group.
- `4607efa56` runs the two limit tests as another agency's client. `afterAll` puts `own_agency_id` back
  (`tests/e2e/grants-research.spec.ts:239`), so a failure leaves nothing behind.

**7. Words: pass for the merge's own words (M-7 is older text).**
- The new job sentence and door names carry no vendor name, promise or odds.
- GR044's TypeScript words are fixed (`src/lib/actions/common.ts:464`). The SQL text still says "chance of winning" (M-7).
- The prompts that list the banned words are model instructions, not our words.

### Findings

**I-1 Important: the EN970 strip removes grant facts the spec needs.**
- Where: `src/lib/grants/jobs/extract-document.ts:140` and `src/lib/grants/jobs/build-brief.ts:146` pass `funding: true`, so
  `src/lib/ai/step.ts:415` runs `fundingSafe` (`src/lib/ai/funding-input.ts:71`, `src/lib/calls/transcript-text.ts:17,31`). Both inputs are
  plain text, not JSON, so the strip runs over the whole input. Measured on sample text, it removes:
  - every run of 8 or more digits joined by single spaces, dots or dashes, after every dash is folded to "-". That covers ISO dates
    (`2026-03-15`); fiscal-year and year ranges (`2026–2027`, `FY2025-2026` becomes `FY[removed]`, `2022-2024`); year columns (`2022 2023 2024`);
    phone numbers; ZIP+4; DUNS; EINs; long opportunity numbers (`NOAA-OAR-CPO-2012-2003041` becomes `NOAA-OAR-CPO-[removed]`); and amounts
    of 8 or more digits written without commas (`12500000.00`);
  - every full date whose year is 1900 to the current year minus 15 (2011 today), in any format: "June 1, 2004", "03/15/1998";
  - within 40 characters after a birth label (born, birth, DOB): a date, 6 to 8 digits, or a month and year;
  - the number after an account, routing, EIN, TIN, tax ID, SSN, checking or savings label, however short;
  - whole lines: a balance or statement line (ending or available balance, account summary, statement period); a line that starts with a
    short date and holds a cents amount; a line with an amount and deposit(s), withdrawal(s), wire, ACH, POS, NSF or overdraft ("Customer
    deposits $45,000"); a line with two dated amounts. In the brief each input is one line, so it goes with its id ("[requirement 5] ..."
    becomes "[removed]");
  - card numbers, SSNs, ITINs and 8 or more number words.
- Spec rules it conflicts with:
  - Phase 3 spec §19, 3A first item (`docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md:1423`, test row `:1260`):
    extraction reads "2022-2024" as 2022, 2023 and 2024 and takes a fiscal year from a written range. The model never sees a range now, so
    this fix no longer works on any real document.
  - Phase 1 spec fact `founded_on` (`docs/superpowers/specs/2026-11-13-grant-intelligence-design.md:183`), `min_years` "in years from
    `founded_on`" (`:520`) and the completeness panel's founded date (`:726`). A founding date of an organization 15 or more years old, or any
    ISO date, never reaches the model. Extraction therefore cannot fill `founded_on` for the organizations a `min_years` rule favours.
  - `annual_revenue` with its fiscal year (`:184`) and the 12-month validity of financial facts (`:961`): fiscal-year ranges are removed.
  - `registration` and `certification` "not expired by its date" (`:521`), and `project_start` and `project_end`, when written as ISO dates
    or a range.
  - Brief: requirements, funder research and award records are public, yet they get the same strip ("awarded 2019-09-15" becomes
    "awarded [removed]", "in operation since January 1, 2010" loses its date). The brief prompt's rule that every date be written as what
    it cites holds it (`src/lib/grants/research/prompts/brief.ts:34,36`) can no longer be met.
- Scenario: articles of organization say "Incorporated 2004-03-15". The model reads "Incorporated [removed]", no `founded_on` fact is
  proposed, and staff must type it. Nothing false gets a typed value (fail closed); I-2 is the exception.
- Fix: this needs an owner ruling, because EN970 itself lists "any full date in a year someone of working age was born in". Options:
  1. A grant variant of the strip that keeps the ID, account, card and statement-line removals and the labelled birth dates, but leaves
     unlabelled dates, ISO dates and year ranges, with shared cases.
  2. For the brief only, strip the customer-fact lines inside `briefInput` and send the public lines as written (`funding: false` with its
     `funding-input.test.ts` row).

  Either way, add a case that a grant document holding "Incorporated 2004-03-15" and "FY2025-2026" reaches the model with both.

**I-2 Important: "[removed]" is saved in grant facts and brief claims.**
- Where: `src/lib/grants/extract/quote-check.ts:143-167`, `src/lib/grants/extract/facts-prompt.ts:71-90`,
  `src/lib/grants/research/check-brief.ts:265`, and the brief prompt.
- Scenario, run through `checkQuotes`: the page reads "Bakery LLC was founded on June 1, 2004 in Austin, Texas. Our fiscal year 2025-2026
  budget is $1,250,000." The model sees "founded on [removed]" and "fiscal year [removed] budget". The fact with claim "Bakery LLC was founded
  on [removed] in Austin, Texas." and quote "Bakery LLC was founded on" passes, because the quote is on the page. It is kept as a free claim,
  and so is "Its fiscal year [removed] budget is $1,250,000.". Staff then review, and can confirm, facts that say "[removed]".
- The brief has no check either. A model claim "... awarded [removed]." holds no digit, so `checkBrief` keeps it and `grant_brief_save`
  stores it.
- Origin guards its own doors against this (`src/lib/ai/step.ts:191` tells the model what the marker means, and `:499` refuses a reply that
  holds it). The grant prompts and checks have neither guard.
- Fix:
  - Tell the model in `FACTS_SYSTEM` and `BRIEF.SYSTEM` that text shown as [removed] was hidden on purpose and must never be written or
    quoted around.
  - Drop any fact whose claim, quote or value holds "[removed]" in `checkQuotes` (count it as withheld), and any model claim that holds it
    in `checkBrief`. Add unit cases for both.

  This fix is needed whatever the owner rules on I-1, as long as any strip runs.

**M-1 Minor: AI off reads as a failed read.**
- Where: `supabase/migrations/20261124000006_grants_ai_runs.sql:193` (`grant_extraction_status`, its newest body).
- `AI_OFF` or `AI_JOB_OFF_GRANTS` ends a document as failed, and people read "Could not read the facts of X: try again or enter them by
  hand.". Try again fails again while the switch is off. A brief ends with `job_failed` (the check at `20261124000120:18`) and generic words.
- Fix: for `AI_OFF` and `AI_JOB_OFF_*`, say that AI, or the Grants AI job, is off for this client and that an owner or admin can turn it on
  in Settings, AI. `JOB_OFF_WORDS` already holds those words.

**M-2 Minor: allow-list reasons misstate the checks.**
- This is documentation only: the test checks a reason's length (`supabase/tests/function_grants.test.sql:460`).
- Rows that leave out the owner and admin gate (`is_client_admin`): the five `grant_workspace_*` rows (for example `:443`, `:445`),
  `grant_job_status` (`:396`), `grant_failed_jobs` (`:392`), `grant_brief_approve` (`:372`) and `grant_signoff_add` (`:433`).
  `grant_review_counts` (`:428`) also leaves out the platform-owner filter on shared items.
- `grant_fact_confirm` (`:389`) and `grant_fact_reject` (`:391`) say "owners and admins for the change", but only a judgement fact needs
  an admin. Staff confirm ordinary facts.
- Fix: reword these rows.

**M-3 Minor: the `funding: false` reason says "public".**
- Where: `tests/unit/ai/funding-input.test.ts:270-271`.
- `extract-section` reads any current knowledge version whose licence allows model processing: public domain, open, licensed, permission
  on file, and agency-owned playbooks (`src/lib/grants/knowledge/licence.ts` `licenceAllows`). `infer-profile` reads only shared profile
  items, which are public.
- No customer data reaches either: spec §4.8 keeps customer material out of the store, and playbook text carries `reject_sensitive`.
- Fix: word the reason as "the knowledge store's official, licensed or agency-written text, which never holds customer material (spec
  §4.8)".

**M-4 Minor: the 90:00:00 stamps.**
- `20261124900000` and `20261124900001` carry a time later than every real time on 2026-11-24, so any other lane's migration stamped
  2026-11-24 sorts before them.
- If such a migration re-creates `private.ai_job_known`, `900000` overwrites its list and that door is refused. AIO-1 is changing AI jobs
  now. `tests/integration/ai-runs.test.ts` catches this, if it is run.
- Once `900001` is on a hosted database, `supabase db push` refuses every later Nov-24 stamp without `--include-all`. The brief named these
  files.
- Fix: rename them to `20261124000209` and `20261124000210` now. They only need to run after `000208` and after origin's `20261123080644`.
  Do it before Phase 4 re-stamps after them (the report suggests `20261124910001`).

**M-5 Minor: no test or eval sees the strip.**
- `tests/unit/ai/run.test.ts:194,198` justify `grant_facts` and `grant_brief` with "a date is kept as the document writes it" and "every
  date is written as what it cites holds it". Under the strip both are false.
- `scripts/grants-eval-live.ts:42` sends every kind with `funding: false`. The recorded evals and the e2e and integration mocks answer from
  fixtures. No run measures what production now sends.
- Fix: correct the two reasons, and make the live eval pass `funding: true` for `grant_facts` and `grant_brief`. Once I-1 is decided, add
  one integration case that reads the request body the mock receives.

**M-6 Minor: a merge note is wrong.**
- `docs/grants/merge-notes.md:33` says `900000` "re-creates the functions both lines changed". No function was changed by both lines; it
  re-creates `private.ai_job_known` to add the `grants` job.
- Fix: a one-line edit.

**M-7 Minor: GR044's database text still says "state a chance of winning".**
- The text is in every newest body that raises GR044, for example `20261124000205_grants_final_fixes.sql:265,350`,
  `20261124000206_grants_final_fixes_2.sql:136` and `20261124000207_grants_security_fixes.sql:367`.
- Screens show `CODE_MESSAGES` by code, so no person reads it, but `0cd8c9b7` fixed only the TypeScript.
- Fix: change it in the next SQL wave, or record it as accepted.

### For the owner

1. **Newer origin/main than the brief named.** The gate merged origin/main as it stood (55646c6, release 10.20), not d02bc7c (10.19): 18
   more commits, AIO-1 Part B and four migrations. Redo `18db06b80` only if 10.19 exactly was wanted.
2. **The funding strip on grant work.** Customer grant documents and strategy briefs now pass through the funding strip (EN970) before the
   AI reads them. That keeps SSNs, EINs and bank numbers away from the model. It also hides the founding date of any organization 15 or
   more years old, every date written as 2026-03-15, and fiscal-year ranges (I-1). Choose one:
   - keep it, and staff type those facts;
   - a grant version of the strip that keeps dates;
   - strip only the customer facts in the brief.
3. **Funder research is not stripped.** Official and licensed documents and the agency's playbooks are read word for word.
4. **A new "Grants" switch.** It appears on Settings, AI for every funding client, also for clients without the grant desk. Off stops
   document reading, research and briefs for that client, and so does turning all AI off. People are then told "Could not read ... try
   again" (M-1).
5. **No AI limit for our own clients.** Our own agency's clients have no monthly AI limit for grant work. Other agencies' clients keep
   theirs ($20 by default).
6. **Grant AI for other agencies' funding clients.** Like the bank statement reader, grant AI does not follow the rule that keeps AI off for
   other agencies' funding clients (`aiOff`, which covers messages and workflow steps). An agency that buys the grant desk gets its AI. The
   merge did not change this; it now sits beside EN970.

### Verdict

The merge mechanics are sound: no lost lines, a clean re-stamp, no shared function overwritten, an allow list where every function checks
access, and menu fixes that keep every assertion. The two Important findings come from one decision: running the EN970 strip over grant
documents and briefs. Hold the branch from the release line until I-2 is fixed and the owner rules on I-1. The Minor findings can follow.

Open: Critical 0, Important 2, Minor 7.

Not verified here: typecheck, lint and the unit, db, integration and e2e runs. The report's counts are its own.
