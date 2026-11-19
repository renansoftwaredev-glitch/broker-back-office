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

All text and customers are synthetic. The NOFO sections were written for these sets. They name no real program, and Assistance Listings 99.101 to 99.104 are invented. Nothing comes from client data. The one exception is E5's facts, which are real policy changes, confirmed on the official pages (see E5 below).

## Layout

| Path | Holds |
|---|---|
| `score.ts` | `scoreSet(set, gold, recorded)`, which returns a code bar and a model bar |
| `replay.test.ts` | Each set's bars, plus a test per set showing that the bar can fail |
| `v1/<set>/gold.json` | The inputs and the gold labels |
| `v1/recorded/<set>-*.json` | The outputs being scored, marked `hand-written` |
| `v1/second-label/<set>.json` | The quarter of the set given to the second labeller: inputs only, plus the rules it labelled by |
| `v1/second-label/<set>.answers.json` | The second labeller's answers, kept as the audit trail. They are not gold. |

## The sets and their bars

The code bar runs deterministic code and gates now. The model bar measures the model's own answers. It reads "not measured" on hand-written outputs, because those would pass it by construction. A recorded file marked anything but `hand-written` makes the run throw until the model bar is built after L1.

| Set | Unit | Size | Code bar (gates now) | Model bar (after L1) |
|---|---|---|---|---|
| E1 Citations | A claim and its cited span | 75 pairs, 6 sections | Every kept quote is found at its offsets in the stored text, every changed digit is dropped, and every pair's outcome (kept, dropped, withheld) equals gold | At least 95% agreement with gold `supports` on gating items |
| E5 Freshness | A knowledge item at a check date | 25 pairs | 100%: the eval's own model of which version is in force (in `score.ts`) gives gold's status on every pair, the platform's `freshnessDays` windows give gold's check-again on every pair, and the version table's effective dates equal the confirmed facts | none |
| E10 Fact and inference | A statement of a profile | 100 statements, 4 grants | No assembled row breaks the label checks, every planted break is dropped, and every clean statement is kept | 0 "inference shown as fact" |

Results of this run:

| Set | Result |
|---|---|
| E1 | 45 kept and all 45 found; 16 of 16 changed digits dropped; 2 withheld; 0 outcome mismatches |
| E5 | The `score.ts` model gives gold's status on 25 of 25; `freshnessDays` gives gold's check-again on 25 of 25. This tests the eval's model and one platform function, not the app's screens: the app does not work out which version is in force (see E5 below). |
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

### E5 Freshness

Each pair is a stored version of a rule, retrieved on `retrieved_at` and consulted on `check_date`. The check date is also the due date (NSF, NIH) or the award date (2 CFR) the rule must hold for.

What E5 tests, and what it does not:
- Only one piece of platform code runs here: `freshnessDays`.
- Which version is in force on a date is the eval's own model, in `score.ts`. No app code picks a version by its effective date.
- The Knowledge page shows a guide as superseded only once the seed or staff have set `superseded_by`. Until then it can show a replaced guide as current.
- `score.ts` restates the profile page's window test (strictly more days than the window), counted from retrieval only. The page also counts from a later successful re-check (`confirmedAt`), which E5 does not model.
- A green E5 therefore says the version table and the freshness windows are right. It does not say the app never shows an outdated rule as current.

The two labels:
- `status`: `not_yet_effective`, `superseded` or `current`, from the eval's model over the version table (`recorded/e5-store.json`).
- `check_again`: true when the time since retrieval is past the window of `freshnessDays`. The window is 90 days for policy guides, notices and reviewer guidance, and 180 for regulations, and it must be exceeded, so a pair at exactly 90 or 180 days is not past it.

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

| Set | Items labelled twice | Label | Agreement | Cohen's kappa |
|---|---|---|---|---|
| E1 | 19 of 75 | `expected` | 19/19 (100%) | 1.00 |
| E1 | | `supports` | 19/19 (100%) | 1.00 |
| E5 | 7 of 25 | `status` | 7/7 (100%) | 1.00 |
| E5 | | `check_again` | 7/7 (100%) | 1.00 |
| E10 | 25 of 100 | `label` | 25/25 (100%) | 1.00 |
| E10 | | `breaks` | 25/25 (100%) | 1.00 |

How to read this:
- The samples are small: 19, 7 and 25 items.
- Most of these labels apply written rules, so full agreement mostly shows that the rules are written clearly enough for two agents to apply them the same way.
- It says nothing about whether a grant professional would label the items the same way.

### Disagreements settled into gold

There were no disagreements. The second labeller flagged three judgement calls. Each was settled against what the code checks do, and gold did not change:
- **E1-013** ("may submit at most two applications", quoted as "no more than two applications"): **dropped**. `verifyQuotes` reads "most" as a number word that the quote does not hold, so the code drops the pair even though the meaning matches.
- **E10-017 and E10-041** (analysis citing a pattern, with no number of its own): **no break**. `checkAnalysis` looks for digits and number words only in the statement's own text, never in the pattern it cites.

The labeller's other notes (E1-045, E5-09, E5-21, E10-049, E10-073, E10-085) explain answers that already matched gold.

## Known limits

- **"at most" is read as a number word** (E1-013). A claim that the quote supports is dropped. This is conservative, but it loses a correct item.
- **"favor", without the s, is not a preference word.** "Reviewers favor X" passes the preference rule.
- **A failed extraction can become a false "publishes no" row.** When the only extract item of a part is dropped, `assembleProfile` writes "This funder publishes no <part> in the documents read" even though the text publishes it. E10's profile P2 does this for scoring criteria.

## Adding a set

1. Add its scorer to `SCORERS` in `score.ts`.
2. Give its `gold.json` the three header fields.
3. Mark its recorded file `hand-written`.
4. Have a quarter of it labelled a second time by an independent agent, with agreement added here.

From Task 52, `baseline.json` freezes each gold file's hash, so changing a set means a new version.
