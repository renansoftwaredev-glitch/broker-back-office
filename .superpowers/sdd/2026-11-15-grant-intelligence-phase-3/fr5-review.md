# FR-5 review: grant strip (I-1), the [removed] marker (I-2), Minors M-1 to M-7

Range `9608e671a..5316a2338` (commits `7e5abe887`, `064427a84`, `5316a2338`). Read only. I checked `grantSafe` with throwaway `npx tsx`
probes in the scratchpad (deleted afterwards) and ran no suites. While I worked, `git status` also showed
`tests/unit/scripts/grants-eval-live.test.ts` modified. I did not make that change, and it is not in this range.

### Verdicts

| # | Item | Verdict |
| --- | --- | --- |
| 1 | I-1 `grantSafe` keeps origin's person and money removals | **Fail.** The capital-prefix keep (`funding-input.ts:79`) lets labelled IDs through when the label is joined to the number by a dash or by letters, including an SSN in standard form (F-1). Labelled birth dates are missed when the label and the date are split by a line break, a digit or more than 40 characters, because the `ANY_DATE` backstop is off for grant work (F-2). SSN/ITIN/EIN written with a space or colon label, unlabelled account and routing numbers, cards, statement and transaction lines, and number words are all still removed. |
| 1b | Only dates, years, ranges, award numbers and amounts get through | Mostly holds. The exceptions are F-1, and any long number with cents (low risk, see the table). |
| 2 | Kind gating | **Pass.** `step.ts:422` picks `grantSafe` only for `GRANT_STRIP_KINDS` (`step.ts:315`: `grant_facts`, `grant_brief`). `runAiStep`, the receptionist (`step.ts:544,547,595,596`) and Suggest reply (`conversations/suggest.ts:39`) still call `fundingSafe`. `mask` is `maskKeeping(line, () => false)` (`transcript-text.ts:34`), so it behaves exactly as before. Origin's funding-input cases are unchanged: the diff adds only imports, the grant block and the M-3 reason row that the brief asked for. Unit test `funding-input.test.ts` proves that `fact_check` gets the full strip. |
| 3 | Unlabelled personal dates (ruling) | A cheap guard exists and works on samples. Without care it would drop some unworded founding dates, so I recommend it only in the narrowed form in F-3, and as an owner choice. |
| 4 | I-2 "[removed]" never saved | **Pass, one nit.** `quote-check.ts:150` withholds on claim, quote, raw value and typed value. `check-brief.ts:185` drops on text and `needed_other`. Section-ref quotes are verified against the stored section text (`check-brief.ts` `cite`, case "section"), which never holds the marker. The marker check is case-sensitive (F-5). Both prompt sentences are present (`facts-prompt.ts:84`, `prompts/brief.ts:58`) and pinned by `facts-prompt.test.ts` and `brief-assembly.test.ts`. |
| 5 | M-1 | **Pass, one gap.** The notice and the brief words are right. The Documents panel row still says "Could not read. Try again" (F-6). |
| 5 | M-2 | Pass. I spot-checked the newest bodies: `grant_job_status` (`20261124000013:149-150`), `grant_workspace_create` (`20261124000007:19-20`), `grant_signoff_add` waive (`20261124000139:809`) and `grant_review_counts` (`20261124000144:194,198,237`). Each matches its new reason. |
| 5 | M-3 | Pass. `tests/unit/ai/funding-input.test.ts` has the extract-section row in the review's wording. |
| 5 | M-4 | Pass. In the sorted list, `20261123155836` (origin's newest) is at position 535, then `…000208` 663, `…000209` 664, `…000210` 665 and `…000211` 666. No `2026112490*` file is left. Both renames are 100% similarity. `ai-rule-checking.test.ts:33` and `docs/grants/merge-notes.md:33-43` use the new names. |
| 5 | M-5 | Pass. `run.test.ts:194-199` reasons are fixed. `scripts/grants-eval-live.ts:45-47` sends `funding: kind === "grant_brief"`. The integration case `tests/integration/grants/extract.test.ts:222` reads `claude.bodies[0]`. It had no RED, as the report admits; the unit table carries the RED. |
| 5 | M-6 | Pass. `docs/grants/merge-notes.md:39-40`. |
| 5 | M-7 | Accepted under ruling FR-as, and recorded in the report. |
| 5 | `000211` body | Pass. I diffed both functions against their newest bodies. `grant_extraction_status` is `20261124000006:144-208` plus the two `when` arms. `grant_brief_fail` is `20261124000207:260-286` plus the two codes. Both are `security definer`, `set search_path = ''`, revoked from public, anon and authenticated, and granted to service_role. Dropping the `grant_strategy_briefs_fail_code_check` constraint matches the default name of the inline check from `20261124000120:18`. No later migration re-creates either function. |
| 6 | `brief-3` | Pass. `PROMPT_VERSION` is in `briefKeyOf` (`research/brief.ts:375`), so `briefInputsHash` changes and old briefs are not reused. No unit test, eval fixture or seed pins `brief-2`. Seven pgTAP files insert `'prompt_version', 'brief-2'` as stored row data (`grants_p3_final_fixes.test.sql:186`, `…final_fixes_2:122`, `…gate_3d_fixes:223`, `…gate_fix_five:234`, `…gate_fix_seven:61`, `…program_review:336`, `…programs:280,309`). None of them compares against the current version, so none needs to change. |

### Leak and over-removal cases (exact strings)

Each row is the result of `grantSafe(input)` from the probe, with `fundingSafe` for comparison.

**Leaks: an identifier reaches the model under `grantSafe` but not under `fundingSafe`**

| Input | grantSafe | fundingSafe | Cause |
| --- | --- | --- | --- |
| `SSN-123-45-6789` | unchanged | `SSN-[removed]` | `SSN_PATTERN` lookbehind `(?<![\d-])` fails after "-". `LABELLED_NUMBER` allows no dash after the label. The run follows `N-`, so the capital-prefix rule keeps it. |
| `TIN-123456789` | unchanged | `TIN-[removed]` | capital prefix |
| `EIN-12-3456789` | unchanged | `EIN-[removed]` | capital prefix |
| `Tax ID-12-3456789` | unchanged | `Tax ID-[removed]` | capital prefix |
| `Routing ABA-021000021` | unchanged | `Routing ABA-[removed]` | capital prefix |
| `ACCT-0001234567` | unchanged | `ACCT-[removed]` | capital prefix (named in the report) |
| `Acct #: CHK-00012345678` | unchanged | `Acct #: CHK-[removed]` | capital prefix |
| `Loan LN-20231234567` | unchanged | `Loan LN-[removed]` | capital prefix |
| `Account No. A12345678` | unchanged | `Account No. A[removed]` | capital prefix, no dash needed |
| `Wells Fargo WF123456789` | unchanged | `Wells Fargo WF[removed]` | capital prefix |
| `IBAN GB29NWBK60161331926819` | unchanged | `IBAN GB29NWBK[removed]` | capital prefix |
| `Date of birth:\n07/04/1969` | unchanged | `Date of birth:\n[removed]` | `LABELLED_DATE` gap is `[^\d\n]{0,40}`, so a line break stops it. The `ANY_DATE` backstop is off for grant work. Form PDFs often extract this way. |
| `Birth (age 55): 07/04/1969` | unchanged | `Birth (age 55): [removed]` | a digit inside the gap |
| `Date of Birth .......................................... 07/04/1969` | unchanged | `… [removed]` | leader longer than 40 characters |
| `Owner: Jane Doe, 07/04/1969`, `Owner Jane Doe, 1969-07-04` | unchanged | `[removed]` | ruling FR-aw (accepted gap; F-3) |
| `Owner X 123456789.00` | unchanged | `Owner X [removed]` | `\d+\.\d\d` keeps any long number with cents. Low risk: IDs are not written with cents. Accept, or require a `$` or "amount/total/budget" word for runs over 9 digits. |

**Still removed under both, as required:** `SSN-123456789`, `SSN\n123-45-6789`, `123-45-6789`, `912-70-1234`, `SSN 123 45 6789`,
`EIN#12-3456789`, `E.I.N. 12-3456789`, `Account 1990-12-25`, `Checking: 2004-03-15`, `acct ending 1234`, `Jane Doe DOB 1969-07-04`,
`born on the 4th of July 1969`, `one two three four five six seven eight nine`, and every row of `tests/fixtures/grants/strip-cases.json`.

**Over-removal: grant data `grantSafe` still removes (fails closed; staff type the value)**

| Input | grantSafe |
| --- | --- |
| `Award 2019-67017-29112` (USDA shape) | `Award [removed]` |
| `Grant No. 2012-2003041` (the NOAA number after a space) | `Grant No. [removed]` |
| `FAIN 12345678`, `Award number: 12-345678-90` | `[removed]` after the label |
| `Project period 2024-01-01 - 2024-12-31` | `Project period [removed]` (the fold joins " - ", making one run that `KEPT_RUN` rejects) |
| `Fiscal year 07-01-2024 - 06-30-2025` | `Fiscal year [removed]` |
| `Start 2024-03-15 2025-03-14` (two dates in a column) | `Start [removed]` |
| `Incorporated 15.03.2004`, `Incorporated 15-03-2004` (day first) | `Incorporated [removed]` |
| `Signed 2004-03-15 10:30` | `Signed [removed]:30` |
| `Austin TX 78701 2004-03-15` | `Austin TX [removed]` (the ZIP joins the date) |
| `Total 12500000` | `Total [removed]` |
| `Customer deposits of $45,000 in 2024`, `Received a $50,000 wire from USDA` | the whole line `[removed]` (origin's transaction rule, which the ruling keeps) |

**Kept as intended:** `FY 2025 - 2026` becomes `FY 2025-2026`. Also kept: `2022 2023 2024 2025`, `Opportunity HHS-2025-ACF-OCS-EE-0001`,
`Fiscal year 07/01/2024-06/30/2025`, and `Founded 1998. Revenue 2023: 1250000` (short runs).

### Findings (severity, file:line, fix)

**F-1 Important: the capital-prefix keep lets labelled IDs through, an SSN among them.**
- Where: `src/lib/ai/funding-input.ts:79` (`/(?:\$\s?|[A-Z]-?)$/` on the two characters before a run), and `:73-77`, which documents it as a shortcut.
- How bad: an SSN in standard form (`SSN-123-45-6789`) and the EIN, TIN, ABA, account, loan and IBAN rows above reach the model for a funding
  client's documents and briefs. The ruling says these removals are kept. `checkQuotes` still withholds any fact holding such a number, so
  none is saved, but the input leaves the system. `docs/grants/merge-notes.md:45` ("any other long number … still removed") is false for
  these shapes. "ACCT-0001234567" is one case of the class, not an edge case.
- Fix: keep a run after capitals only when it has an award shape (a year, a dash and more digits) and the text before it is not a
  sensitive label. I checked this on `maskKeeping` with every leak row above: all were removed, and every `kept` fixture row stayed as
  written.
  ```ts
  const D = `(?:${YEAR}[.-]${MD}|${MD}[.-]${YEAR})`;
  const KEPT_RUN = new RegExp(`^(?:${YEAR}(?:[ .-]${YEAR})+|${D}(?:[ -]${D})*|\\d+\\.\\d\\d)$`); // also a date range or column (F-4)
  const AWARD_RUN = new RegExp(`^${YEAR}-\\d{3,}(?:-\\d+)*$`);
  const SENSITIVE = /(?:ssn|ss#|itin|tin|ein|tax ?id|acct|account|a\/c|aba|routing|iban|checking|savings|loan|card)\W*$/i;
  const keptRun = (run: string, at: number, text: string) => {
    const before = text.slice(Math.max(0, at - 24), at);
    return KEPT_RUN.test(run) || /\$\s?$/.test(before) || (AWARD_RUN.test(run) && /[A-Z]{2,}-$/.test(before) && !SENSITIVE.test(before.slice(0, -1)));
  };
  ```
  Add the leak rows (at least `SSN-123-45-6789`, `EIN-12-3456789`, `TIN-123456789`, `ACCT-0001234567`, `Routing ABA-021000021`,
  `IBAN GB29NWBK60161331926819`) to `removed` in `tests/fixtures/grants/strip-cases.json`. The unit test then pins them under both strips.
  Then correct the shortcut comment at `:76-77`.

**F-2 Important: labelled birth dates are missed when the label and the date are split.**
- Where: `funding-input.ts:34-37` (`LABELLED_DATE`, gap `[^\d\n]{0,40}?`) and `:89`, which skips `ANY_DATE` for grant work. For
  `fundingSafe`, `ANY_DATE` covered these shapes. For `grantSafe`, nothing does.
- Strings: `Date of birth:\n07/04/1969`, `Birth (age 55): 07/04/1969`, and a dotted leader over 40 characters. A label on one line and its
  value on the next is the usual text of a form PDF (owner forms, ID copies, guaranty pages).
- Fix (grant mode only, or both): let the gap cross one line break and a leader, and skip an age in brackets. For example:
  `\b(${BIRTH_LABEL}\b(?:[^\d\n]|\n(?!\s*\n)){0,80}?(?:\(\s*age\s*\d{1,3}\s*\)[^\d\n]{0,10})?)(?:${DATE}|…)`. Add the three strings to
  `removed`.

**F-3 Minor (owner choice): a guard for unlabelled personal dates.**
- I prototyped this guard: a full date with a year from 1900 to now minus 18, within 60 characters on the same line after a person-role
  word, with no business-event word stem in between. Role words: owner, co-owner, president, ceo, cfo, partner, principal, officer, director,
  guarantor, spouse, signer, signatory, shareholder. Event stems: found, incorporat, establish, form, organi[sz], regist, charter, since,
  effective, expir, issu, appoint, elect, hire, join, start, open, began, begin, file, dated, sign, award, renew, certif, licen, operat.
- Removed: `Owner: Jane Doe, 07/04/1969`, `Owner Jane Doe, 1969-07-04`, `Jane Doe, President, July 4, 1969`.
- Kept: `Owner Jane Doe founded the bakery on 03/15/2004`, `Applicant: Bakery LLC, incorporated 03/15/2004`, `President since 01/01/1999`,
  `Applicant registration date: 03/15/2004`, `Director appointed 2001-05-01`, `Owner-operated since June 1, 2004`, and
  `Owner: Jane Doe, 07/04/1969; incorporated 03/15/2004` (only the first date is removed).
- With "applicant" and "member" in the role list, it dropped `Applicant Bakery LLC 03/15/2004` and
  `Member of the chamber of commerce, 2004-03-15`. Those two words name the business as often as a person, so leave them out.
- Recommend: add the guard in grant mode only, with the narrowed role list, and put the kept rows in `kept` and the removed rows in
  `removed`. The remaining loss is an unworded founding date next to a person role. It fails closed (staff type it). Not a blocker: the
  ruling accepted the gap.

**F-4 Minor: over-removal of grant dates and award numbers** (the table above).
- Where: `funding-input.ts:78`, and the fold at `:13-17` that joins " - ".
- Cheap fixes:
  - Accept a range or column of kept dates in `KEPT_RUN` (in the F-1 snippet). This was checked on `2024-01-01-2024-12-31`,
    `2024-03-15 2025-03-14` and `07-01-2024-06-30-2025`.
  - Keep `AWARD_RUN` after an award label (`award|grant|fain|agreement` with an optional `no.|number|#`) as well as after capitals.
- Day-first dates, date plus time, and plain amounts can stay removed; they fail closed.

**F-5 Minor: the marker check is case- and space-sensitive.**
- Where: `src/lib/grants/extract/quote-check.ts:150` and `src/lib/grants/research/check-brief.ts:185` use `includes("[removed]")`.
- A model that writes `[Removed]` or `[ removed ]` gets through.
- Fix: `/\[\s*removed\s*\]/i` in both places, with one unit case each.

**F-6 Minor: M-1 is incomplete in the Documents panel.**
- Where: `src/lib/grants/documents.ts:175-179`. A `failed` row says "Could not read" / "Try again, or enter its facts by hand." for a read
  stopped by AI off. Retrying fails again while the switch is off. The report admits this as concern 5.
- Fix: load each document's last `grant_ai_runs.error_code` in `loadDocuments`. For `AI_OFF` or `AI_JOB_OFF_*`, show
  `CODE_MESSAGES.AI001` or `JOB_OFF_WORDS` and no retry action.

**Notes, no change needed:**
- The M-5 integration case had no RED (report concern 6). It still pins what production sends.
- `extract-document.ts:140` and `build-brief.ts:146` pass `funding: true` for every client, not only funding clients. That predates
  FR-5 and is not in this range.

### Verdict

**Changes needed.** Kind gating, I-2, M-1 to M-7, the `000211` bodies, the migration order and `brief-3` are sound. `grantSafe` breaks
the ruling's first rule: an SSN in standard form and other dash-labelled IDs reach the model (F-1), and split birth-date labels get
through (F-2). Both have small, tested fixes.

Open: 0 Critical, 2 Important (F-1, F-2), 4 Minor (F-3, F-4, F-5, F-6).
