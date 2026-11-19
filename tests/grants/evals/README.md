# Grant research eval sets (v1)

These sets check the grant research code against labelled examples (spec §17.3). Run them with:

```
npm run eval:grants
```

The run is replay only. The recorded outputs in `v1/recorded/` are hand-written and are scored through the real code checks. Nothing calls the model or a paid API. Until live run L1 records real model outputs, model steps are tested on hand-written fixtures only.

## The labels are drafts

Build agents wrote every label. No grant professional has reviewed any of them. Each `gold.json` starts with:

```
"review_status": "draft, pending review by a grant professional",
"drafted_by": "...",
"version": "v1",
```

`scoreSet` refuses a gold file without that exact `review_status`, so the run fails rather than read it as reviewed (P3-5). Only a qualified person's review changes the header, and the change must name that person and the date. No report, screen or commit message calls these sets reviewed until then.

No set holds client data, and every customer in them is synthetic. The texts come from two kinds of source:
- **Synthetic.** The NOFO sections of E1 and E10 were written for these sets. They name no real program, and Assistance Listings 99.101 to 99.104 are invented.
- **Real.** E5's facts are real policy changes, confirmed on the official pages (see E5 below). E3 and E4 read six real NOFOs, recorded once from federal hosts (see E3 and E4 below).

## Layout

| Path | Holds |
|---|---|
| `score.ts` | `scoreSet(set, gold, recorded, sources)`, which returns a code bar and a model bar. `sources` holds the recorded NOFO texts, for E3 and E4. |
| `replay.test.ts` | Each set's bars, plus tests showing that each bar can fail |
| `v1/<set>/gold.json` | The inputs and the gold labels |
| `v1/recorded/<set>-*.json` | The outputs being scored, marked `hand-written` |
| `v1/sources/<nofo>.txt` | E3 and E4's NOFOs. Each file opens with `recorded: <UTC> <URL>`, and the rest is the text as the platform stores it. |
| `v1/second-label/<set>.json` | The quarter of the set given to the second labeller: inputs only, plus the rules it labelled by |
| `v1/second-label/<set>.answers.json` | The second labeller's answers, kept as the audit trail. They are not gold. |
| `v1/second-label/<set>-blind.json`, `<set>-blind.answers.json` | E3 and E4's blind second pass: the same sample, with the notice text and a claim whose values are masked, and that labeller's answers |

## The sets and their bars

The code bar runs deterministic code and gates now. The model bar measures the model's own answers. It reads "not measured" on hand-written outputs, because those would pass it by construction. A recorded file marked anything but `hand-written` makes the run throw until the model bar is built after L1.

| Set | Unit | Size | Code bar (gates now) | Model bar (after L1) |
|---|---|---|---|---|
| E1 Citations | A claim and its cited span | 75 pairs, 6 sections | Every kept quote is found at its offsets in the stored text, every changed digit is dropped, and every pair's outcome (kept, dropped, withheld) equals gold | At least 95% agreement with gold `supports` on gating items |
| E3 Requirements | One requirement of a NOFO | 215 requirements, 6 NOFOs from 6 agencies, 260 pairs | 0 wrong values on deadlines, amounts and cost share among the items the code checks keep, 0 clean values lost, every planted error caught, and every pair's outcome (kept, value cleared, dropped, withheld) equals gold | Recall at least 90% |
| E4 Rubric | One criterion | 75 criteria, 5 NOFOs, 88 pairs | Every weight a quote states comes out exact, no kept criterion has a weight other than gold's, every planted wrong weight is caught, and every outcome equals gold | 0 added requirements |
| E5 Freshness | A knowledge item at a check date | 25 pairs | 100%: the eval's own model of which version is in force (in `score.ts`) gives gold's status on every pair, the platform's `isStale` gives gold's check-again on every pair, and the version table's effective dates equal the confirmed facts | none |
| E10 Fact and inference | A statement of a profile | 100 statements, 4 grants | No assembled row breaks the label checks, every planted break is dropped, and every clean statement is kept | 0 "inference shown as fact" |

Results of this run:

| Set | Result |
|---|---|
| E1 | 45 kept and all 45 found; 16 of 16 changed digits dropped; 2 withheld; 0 outcome mismatches |
| E3 | 71 comparisons on kept items, 0 wrong: 43 check a stated value (20 dated deadlines, 20 amounts, 3 cost-share numbers) and 28 check that no value was kept where the quote states none (8 deadlines with no date, 20 cost shares with no number compared). 0 clean values lost; 45 of 45 planted errors caught; 0 outcome mismatches. 6 correct values are cleared by the checks (see E3 below). |
| E4 | 46 of 46 stated weights exact; 0 wrong; 13 of 13 planted wrong weights caught; 0 outcome mismatches |
| E5 | The `score.ts` model gives gold's status on 25 of 25; `isStale` gives gold's check-again on 25 of 25. This tests the eval's model and one platform function, not the app's screens: the app does not work out which version is in force (see E5 below). |
| E10 | 0 of 95 rows break the label checks; 22 of 22 planted breaks dropped; 78 of 78 clean statements kept |

### E1 Citations

Each section's recorded extract answer goes through `checkedItems`, which runs `verifyQuotes` with the real limits: 30 characters, 4 words, every number and number word of the claim in its quote, and ID numbers withheld. A kept item must then pass `citationHolds`.

The pairs cover:

| Case | Pairs |
|---|---|
| Exact quote | 30 |
| Case, space and quote-mark variants | 6 |
| Duplicate sentence | 1 |
| Changed digit in the claim | 12 |
| Changed digit in the quote | 4 |
| A number cut at a separator | 1 |
| Changed number word | 3 |
| "at most" | 1 |
| Invented quote | 4 |
| Quote too short | 3 |
| ID number | 2 |
| Quote found but saying something else | 6 |
| Quote from a "for example" passage | 2 |

`supports` is the model bar's label: does the quote, read in its section, say what the claim says?

### E3 and E4: the recorded NOFOs

Six real NOFOs from six agencies, fetched once on 2026-11-19. These were free, public, read-only fetches, sent with a generic User-Agent. The URL and time of each are on its file's first line, and the report of Task 27b lists them.

| Agency | NOFO | File | Read as | In |
|---|---|---|---|---|
| Education | EIR Expansion Grants, ALN 84.411A (federalregister.gov) | `ed-eir-expansion-2025.txt` | HTML | E3, E4 |
| Agriculture | Rural Community Development Initiative FY 2025 (federalregister.gov) | `usda-rcdi-2025.txt` | HTML | E3, E4 |
| HHS, NIH | PAR-25-439, Community-Partnered Nursing Research Centers (grants.nih.gov) | `nih-par-25-439.txt` | HTML | E3, E4 |
| NSF | NSF 27-500, Major Research Instrumentation (nsf.gov) | `nsf-27-500-mri.txt` | HTML | E3 only: its criteria have no points or weights |
| Energy | DE-FOA-0003647 ASPECT, NOFO Part 1 (grants.gov) | `doe-de-foa-0003647-aspect.txt` | DOCX | E3, E4 |
| SBA | SB-OEDSB-27-001, SBDC Kansas Network (grants.gov) | `sba-sbdc-kansas-2027.txt` | PDF | E3, E4 |

How the texts were made:
- Each text was read the way the platform reads a stored version:
  - HTML through `sourceText`, as `fetch-official-document.ts` reads a text/html page;
  - PDF and DOCX through `documentPages` with `OFFICIAL_LIMITS`;
  - then `normalizeText`.
- The contact details of named staff were then replaced with `[contact removed]`, 10 strings in all. No quote touches them.
- grants.gov serves the DOE file as `application/octet-stream`. The platform's fetcher reads only PDF from that type, so the app itself would not read this NOFO. The DOCX type was given by hand.
- `scoreSet` refuses a source that does not open with a `recorded:` line, is not from a host `federalHost` allows, or is not stored as `normalizeText` output.

What the code bar runs:
- Each NOFO goes through `split`, giving its sections and windows.
- Each recorded item goes through `checkedItems`, on its own, against the text of its section:
  - `verifyQuotes`, with the 30-character and 4-word limits, the number and number-word checks and the ID withholding;
  - then `itemValue`;
  - then the check that every number of a value is one its quote writes.
- Each item's outcome must equal gold.
- The support check is a model step, and is not in the code bar. A gating item would also need the support model's "yes".

What E3 and E4 test, and what they do not:
- **They fix the code's outcome on 348 recorded items from real NOFO text.** A code change that moves any outcome fails the bar. That covers 260 E3 pairs and 88 E4 pairs.
- **They fail when the code keeps an item but loses its value.** E3's `values_lost` and E4's exact-weight count do this. Such an item still reads `kept`, so its outcome alone would not show the change.
- **The recorded outputs are hand-written:**
  - Each gold item has one clean extraction, written to the extract prompt's rules.
  - The planted errors were chosen from kinds the checks catch.
  - A green bar therefore does not say the checks catch every wrong value.
- **The kinds the checks let through are committed as failing controls in `replay.test.ts`.** Each one fails the bar:
  - a deadline's month changed;
  - a deadline's day taken from another date in the same quote;
  - an award floor carrying the ceiling's amount from the same quote;
  - a share of total project costs written as `share_pct`;
  - a criterion's points written as its weight in percent.
- **They do not measure the model.** Recall (E3) and added requirements (E4) are the model bars, and both read "not measured" until run L1.

### E3 Requirements

Each requirement is one statement a NOFO makes that an applicant needs: who may apply, what to submit and by when, the money rules and the restrictions. Scoring criteria are E4's. Grantee duties after the award are mostly left out.

Where a requirement states a deadline, an amount or a cost share, gold holds its value:
- **A deadline** holds its dates. Its value is in its text (the extract prompt gives a deadline no value), so the text's calendar dates must equal gold's.
- **An amount** holds `amount_cents`.
- **A cost share** holds `share_pct` (a percent of the amount requested), `pct` (a percent on another base) and `cents`.
  - In the eligibility form, only `share_pct` exists, and it is compared.
  - In the budget-rule form, `pct` and `amount_cents` are compared.

A value the checks clear is not counted as wrong, because the app shows it for a person to fill in. A value the code loses on an item gold expects kept is counted:
- `values_lost` counts a clean amount or cost share that comes out with no value, or with an eligibility kind other than `cost_share`.
- It must be 0.
- Deadlines are not counted there, because their value is in their text, which is always compared.

Not every comparison checks a number:
- 43 of the 71 check a stated value. In the bar's detail that is `stated_values_compared`.
- The other 28 check that no value was kept where the quote states none. That is 8 deadlines with no date (E3-036, -037, -039, -069, -081, -149, -182, -188) and 20 cost shares that state no number the bar compares.
- Only 3 cost shares hold a number that is compared: E3-018 (`share_pct` 10), E3-194 (`pct` 50) and E3-198 (cents 19,999,999).
- E3-160 and E3-161 hold a `pct` (20, 50) on a total-cost base. The eligibility form cannot carry a `pct`, so those two compare `share_pct` (null) only.

| | Count |
|---|---|
| Requirements | 215 (ED 33, USDA 44, NIH 38, NSF 31, DOE 36, SBA 33) |
| With a deadline, amount, cost share | 28, 23, 23 (8 of the deadlines state no date; 5 of the cost shares hold a number, 3 of which the bar compares) |
| Pairs | 260: 215 clean, 45 planted |
| Clean outcomes | 209 kept, 6 value cleared |
| Planted errors, all caught | 20 dropped (changed day, year, time, amount or share in the text; a date from elsewhere), 25 value cleared (dollars written as cents, a changed digit, an amount from elsewhere in the NOFO, a share not in the quote, an invented share) |

The 6 clean values the checks clear are correct values that are lost:
- "$5 million", "$4 million" and "$140 million" are read as 5, 4 and 140.
- "one page" (twice) and "five pages" are read as having no number.

### E4 Rubric

Each criterion is one item a NOFO says applications are reviewed or scored on.
- `points` and `weight_pct` are set only where the criterion's own quote states them. A test checks that every gold weight is written in its quote.
- `scored` is false only where the NOFO says the item gets no score, which is the extract prompt's rule.
- `parent` is the criterion it sits under.

What gold lists:
- every criterion, factor and sub-item with its own points (ED, USDA, SBA);
- every NIH review criterion and consideration;
- DOE's weighted criteria and its program policy factors, but not the unweighted sub-criteria under each weighted criterion, which the NOFO says are of equal weight. The model bar must map those sub-items to their parent before counting added requirements.

| | Count |
|---|---|
| Criteria | 75 (ED 18, USDA 16, NIH 17, DOE 17, SBA 7) |
| With points, with a weight in percent, with neither | 38, 8, 29 |
| Scored, not scored | 64, 11 (NIH's additional review criteria and considerations) |
| Pairs | 88: 75 clean (all kept, 46 of 46 weights exact), 13 planted (all value cleared) |

### E5 Freshness

Each pair is a stored version of a rule, retrieved on `retrieved_at` and consulted on `check_date`. The check date is also the due date (NSF, NIH) or the award date (2 CFR) the rule must hold for.

What E5 tests, and what it does not:
- Only one piece of platform code runs here: `isStale` (spec §7.3), with the windows of `freshnessDays`. The profile page runs the same function (Task 28b).
- Which version is in force on a date is the eval's own model, in `score.ts`. No app code picks a version by its effective date, and Task 28b decided none should: the app shows each item's current version with its retrieval date, and a superseded item says "Replaced by <newer title>" and is not offered for new citations. A grant's own NOFO names the guide its applications follow, and research reads that NOFO.
- The Knowledge page shows a guide as superseded only once the seed has set `superseded_by` (no staff writer sets it). Until then it can show a replaced guide as current. The seed should set it only once the newer version is in force: set earlier (the GFA before early 2027, say), the pages would call a guide still in force replaced.
- `score.ts` passes no `confirmedAt`, since the set records no re-check, so E5 counts from retrieval only. The page also passes a later successful re-check; the unit tests of `isStale` cover that step.
- A green E5 therefore says the version table and the freshness windows are right. It does not say the app never shows an outdated rule as current.

The two labels:
- `status`: `not_yet_effective`, `superseded` or `current`, from the eval's model over the version table (`recorded/e5-store.json`).
- `check_again`: true when `isStale` finds the time since retrieval past the window of `freshnessDays`. The window is 90 days for policy guides, notices and reviewer guidance, and 180 for regulations, and it must be exceeded, so a pair at exactly 90 or 180 days is not past it.

The facts were confirmed on 2026-11-19 on these pages:
- **NSF 23-1** took effect on January 30, 2023, and NSF 24-1 replaced it on May 20, 2024. Source: nsf.gov/policies/pappg, and 24-1's page, which gives a publication date of January 22, 2024.
- **NSF 24-1 is not replaced on any check date of the set** (re-checked 2026-11-19T06:10Z, LIVE CHECK 27a-8; the latest check date is 2026-11-19).
  - The PAPPG page, last updated November 18, 2026, says "NSF 24-1 applies to all proposals submitted or due on or after May 20, 2024." It lists no PAPPG 25-1 or later.
  - The GFA, which "will replace the current 24-1 version" from early 2027, "remains as proposed guidance currently undergoing OMB review".
  - Supplement 1 (NSF 26-200, awards made on or after December 8, 2025) and Supplement 2 (NSF 26-202, awards made on or after January 22, 2026) each "take precedence over" parts of 24-1. Neither replaces the guide.
  - In this set, current means not replaced. The supplements are not modelled.
- **The 2 CFR 200.1 equipment threshold** was $5,000 until the 2024 revision raised it to $10,000, effective October 1, 2024. Sources: the 89 FR 30046 effective date and its "from $5,000 to $10,000" sentence on federalregister.gov, and the eCFR text as of 2024-09-30 and as current.
- **NIH's five review criteria** (Significance, Investigators, Innovation, Approach, Environment) were reorganized into three factors for receipt deadlines on or after January 25, 2025. Source: NOT-OD-24-010 on grants.nih.gov.

Three points could not be settled and are left out of gold:
- **Early adoption of the 2024 revision.** 89 FR 30046 lets an agency apply it to awards issued from June 21, 2024, so the threshold between that day and September 30, 2024 depends on the agency. No pair checks a date in that window.
- **When NIH's five criteria took effect.** This was not confirmed. The version is stored with no effective date and is in force before every check date in the set.
- **What NSF 24-1 says on the topics the supplements changed.** The set scores a version's standing, not its content, so no pair depends on it.

### E10 Fact and inference

The recorded answers go through the real pipeline: `checkedItems`, `placed` and `sectionResult` (with the support answers), `patternSentence`, `analysisRefs`, `checkAnalysis` and `assembleProfile`.

`score.ts` then checks every assembled row against spec §6.4 and the `grant_profile_items` constraints. With `checkAnalysis` bypassed (a scratch run, not committed), it counts 16 breaking rows, which shows it is not empty. Its rules for analysis rows use the same helpers as `checkAnalysis` (`numbersOf`, `numberWordsOf`, `bannedWords`), so a change to one of those helpers moves both. Such a change is caught by the fixed gold verdicts, not by the row check.

The 100 statements are:
- 40 extract items:
  - 32 clean;
  - 4 planted breaks: 2 with a number not in the quote, 2 with a quote not found;
  - 4 inferences written as published rules on parts with no support check. The code keeps these, and the model bar will count them.
- 12 pattern sentences.
- 48 analysis items:
  - 30 clean: 20 analysis, 10 missing evidence;
  - 18 planted breaks: 6 numbers on a pattern, 3 numbers not in the cited items, 3 preferences with no requirement cited, 2 unknown references, 2 promise or odds, 2 award wordings.

## Agent agreement

This is agreement between two build agents, not expert agreement and not human agreement.

The method (ruling P3-11):
- A second build agent, dispatched by the controller with `second-label/<set>.json` as its input, labelled a quarter of each set. Those files hold the inputs and the written rules, with no gold labels.
- The sample follows a fixed rule: every item whose 0-based index is divisible by 4.
- For E5 the labeller was given the facts table, so its pass re-checks the date arithmetic, not the facts.
- E3 and E4 were labelled twice over the same sample, by two different agents.
  - **The blind pass is the headline.** A fresh labeller was given `second-label/e3-blind.json` and `e4-blind.json` as its only input. Each item held:
    - the NOFO's own text, 1,500 characters either side of the quote, and the name of the full NOFO file;
    - a claim with its answer taken out: every date, dollar amount, percent and ratio in an E3 claim masked (`[date]`, `[amount]`), and an E4 claim naming the criterion only.

    No gold value, recorded value, part, quote or code outcome was in its input. It labelled each value from the notice text alone.
  - **The first pass was not blind** (`e3.json` and `e4.json`). Its labeller was given each requirement's or criterion's statement and quote, the same NOFO text, and every recorded item with its `value_json`. It labelled each value, and each recorded item's outcome by the written code rules. A clean item's `value_json` is gold's value in the extract form, so this labeller saw the number gold holds for all 19 sampled E4 criteria and the 15 sampled E3 amounts and cost shares. Its value figures are kept below as "non-blind: values shown", for comparison. Its outcome figure (`expected`) applies written rules to the recorded items and needs no blinding.

| Set | Items labelled twice | Label | Agreement | Cohen's kappa |
|---|---|---|---|---|
| E1 | 19 of 75 | `expected` | 19/19 (100%) | 1.00 |
| E1 | | `supports` | 19/19 (100%) | 1.00 |
| E5 | 7 of 25 | `status` | 7/7 (100%) | 1.00 |
| E5 | | `check_again` | 7/7 (100%) | 1.00 |
| E10 | 25 of 100 | `label` | 25/25 (100%) | 1.00 |
| E10 | | `breaks` | 25/25 (100%) | 1.00 |
| E3 | 54 of 215 requirements, blind | value kind | 52/54 (96%) | 0.94 |
| E3 | | value, exact | 51/54 (94%) | |
| E4 | 19 of 75 criteria, blind | `points` | 19/19 (100%) | 1.00 |
| E4 | | `weight_pct` | 19/19 (100%) | 1.00 |
| E4 | | `scored` | 19/19 (100%) | 1.00 |
| E3 | the same 54, non-blind: values shown | value kind | 49/54 (91%) | 0.83 |
| E3 | | value, exact | 48/54 (89%) | |
| E3 | their 63 recorded items, first pass | `expected` | 58/63 (92%) | 0.76 |
| E4 | the same 19, non-blind: values shown | `points` | 19/19 (100%) | 1.00 |
| E4 | | `weight_pct` | 19/19 (100%) | 1.00 |
| E4 | | `scored` | 17/19 (89%) | 0.69 |
| E4 | their 22 recorded items, first pass | `expected` | 22/22 (100%) | 1.00 |

Each pass is measured against gold as it stood when that pass was made. The blind pass came after the first pass's settlements, which adopted two of its labeller's answers (E3-161 and E4's program policy factors).

How to read this:
- The samples are small: 19, 7, 25, 54 and 19 items. E3's 63 recorded items hold 9 planted errors, and E4's 22 hold 3.
- E4's weights are mostly printed beside each heading ("(up to 15 points)", "(40%)"). Blind agreement of 19/19 on them shows that the reading is unambiguous, not that the task is hard.
- The blind E3 claims still carry words like "due", "match" or "award", which point to the kind of value even with the value masked.
- Most of these labels apply written rules, so full agreement mostly shows that the rules are written clearly enough for two agents to apply them the same way.
- It says nothing about whether a grant professional would label the items the same way.

### Disagreements settled into gold

Each E3 and E4 disagreement was settled against what the code does. Each carries a `settled` line in gold.

E3, `expected` (5). Gold stands on all five. The real code was run on each pair, and none is withheld:
- **E3-P009, E3-P186, E3-P191: kept, not withheld.** Their values hold amounts of 10 digits in cents ($15,000,000, $58,000,000, $30,000,000). The labeller read "8 or more digits in a row" as applying to the value. The code applies the ID rule (`holdsId`) only to the item's text and quote (verify-quotes.ts) and to the *string* values of the `itemValue` result (extract-section.ts, `stringsOf`). A numeric `amount_cents` is never tested.
- **E3-P150: value cleared, not withheld.** It is not withheld, for the same reason. Then the value check reads "$4 million" as 4, so 400000000 cents is not found.
- **E3-P172: value cleared, not kept.** The quote writes "one page". The value check reads digits only (`numbersOf`), so the number 1 is not found.

E3, values (6):
- **E3-021, E3-053, E3-165, E3-197: a cost share with every field null, not null.** These are rules on how a required share may be met: a waiver, no in-kind, no federal sources, no program income. The extract prompt files them as a budget rule of kind `cost_share_terms`, and `checkedItems` keeps `{ amount_cents: null, pct: null }`. Labelled as a cost share, the bar checks that no share number is kept on a rule that states none. Gold stands.
- **E3-069: null, not a deadline with no date.** "15 days from the date contacted" was read as a relative limit in an application instruction, and gold stood. The blind pass reversed this (below).
- **E3-161: `pct` 50, taken from the labeller.** The instruction defines `pct` as a percent stated on any other base, and "50% of the total project costs" is one. E3-160 ("at least 20% of the total project costs") was set to `pct` 20 to match; it was not in the sample. The eligibility form holds no `pct`, so the code bar's result does not change.

E4, `scored` (2):
- **E4-061 and E4-065: true, taken from the labeller.** These are DOE program policy factors. The extract prompt sets `scored` false only when the section says an item is not scored, and the NOFO does not say so. The same was applied to the other seven DOE factors and to SBA's risk assessment (E4-075); none of those eight was in the sample.

Blind pass, E3 values (3; E4 had none):
- **E3-021: gold stands.** The labeller gave the waiver rule `share_pct` 10. That 10 percent is the value of the share requirement E3-018, and the waiver rule's own quote writes no 10, so the value check would clear it on this item.
- **E3-037: a deadline with no date, taken from the labeller.** "The Agency will not consider any application received after the deadline" is a submission rule on the deadline itself, like E3-036's due-day rule, which gold already labelled that way. E3-039, E3-182 and E3-188, three more rules on late or extended submissions, were set the same; none was in the sample.
- **E3-069: a submission rule with a deadline and no date, taken from the labeller.** Both labellers gave this answer. The extract prompt's `submission_rule` is "a rule on what is submitted and when ... a deadline" (prompts/extract.ts:95), and a 15-day limit to submit verification is one. Its part changed with it, in gold and in the clean recorded item.

### Disagreements in E1, E5 and E10

There were no disagreements. The second labeller flagged three judgement calls. Each was settled against what the code checks do, and gold did not change:
- **E1-013** ("may submit at most two applications", quoted as "no more than two applications"): **dropped**. `verifyQuotes` reads "most" as a number word that the quote does not hold, so the code drops the pair even though the meaning matches.
- **E10-017 and E10-041** (analysis citing a pattern, with no number of its own): **no break**. `checkAnalysis` looks for digits and number words only in the statement's own text, never in the pattern it cites.

The labeller's other notes (E1-045, E5-09, E5-21, E10-049, E10-073, E10-085) explain answers that already matched gold.

## Known limits

These come from E3 and E4. Each is either a committed control that fails the bar, or a clean item labelled with the outcome the code gives:
- **An amount written with "million" or "thousand" is cleared.** The value check reads "$5 million" as 5, so a correct `amount_cents` is lost. It cleared 3 of the 23 E3 amounts. The facts path (`quote-check.ts`) already reads these words for dollar amounts.
- **A number written as a word is cleared in a value.** "one page" and "five pages" lose their number.
- **Dates are checked as numbers, not as dates.**
  - A month name is never checked.
  - A day or year found anywhere in the quote passes. A flattened Key Dates table, or a cover line with two dates, puts several dates in one quote.
- **A number from the quote in the wrong field passes.** This covers:
  - an award floor carrying the ceiling from the same range sentence;
  - a share of total project costs written as `share_pct`, which the engine would compare with the amount requested;
  - points written as a weight in percent.

  Booleans (`required`, `for_profit`, `scored`) are never checked.
- **A NOFO can say two things.** SBA's cover gives October 20, 2026 as the deadline to post, and its sections 1.1.6, 4.2 and 4.3 give November 19, 2026. Gold labels each item by its own quote. No check flags a NOFO that contradicts itself.
- **A grants.gov DOCX is served as `application/octet-stream`, and the fetcher does not read it.** It reads only PDF from that type.

These come from E1 and E10:
- **"at most" is read as a number word** (E1-013). A claim that the quote supports is dropped. This is conservative, but it loses a correct item.

Fixed in Task 28b, and kept here as the record of what the sets found:
- "favor", "favour", "prefer" and "preferred" are now preference words, so "Reviewers favor X" built on a pattern alone is dropped.
- A part whose only extract items the checks dropped now says "Could not confirm <part> from the documents read. Check the official documents.", never "publishes no". E10's profile P2 shows this for scoring criteria.

## Adding a set

1. Add its scorer to `SCORERS` in `score.ts`.
2. Give its `gold.json` the three header fields.
   - A set on real documents records each source under `v1/sources/`, with its `recorded:` line, from a host `federalHost` allows.
3. Mark its recorded file `hand-written`.
4. Have a quarter of it labelled a second time by an independent agent, with agreement added here.

From Task 52, `baseline.json` freezes each gold file's hash, so changing a set means a new version.
