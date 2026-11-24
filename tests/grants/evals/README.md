# Grant research eval sets (v1)

These sets check the grant research code against labelled examples (spec §17.3). Run them with:

```
npm run eval:grants
```

The run is replay only, and nothing calls the model or a paid API. The code bars score the hand-written outputs in `v1/recorded/` through the real code checks. The model bars score the answers live run L1 recorded on 2026-11-24 (`v1/recorded/live-2026-11-24/`, marked `live 2026-11-24`) through the same checks. E3, E4 and E10, the bars that read extract answers, score FR-6's rerun of every extract call on `extract-4`, the prompt the code sends, instead (`v1/recorded/live-2026-11-24-fr6r2/`, marked `live 2026-11-24, rerun fr6r2`).

## The baseline and the gate

`npm run eval:grants` is one of the gate commands of every gate task. `v1/baseline.json` holds, for each of the nine sets, its `version`, its code-bar result, its model bar on L1's answers, or for E3, E4 and E10 on rerun fr6r2 (measured, or not measured with the reason) and a hash of its `gold.json`.
- The hash is SHA-256 of the file's text with a BOM removed and CRLF read as LF, so a CRLF checkout and git's LF copy agree.
- `replay.test.ts` fails when a gold file's hash differs from the baseline, when a code bar differs from its stored result, or when the live answers (L1's, and fr6r2's for E3, E4 and E10) give another model bar than the stored one. A set changes only by a new version: change the set, bump its `version`, then rewrite the baseline with `npx tsx --require ./scripts/server-only-preload.cjs -e "import('./tests/grants/evals/baseline.ts').then((m) => m.writeBaseline())"` and say why in the commit.
- 2026-11-23 (FR-4, ruling FR-aq): the E3 and E4 gold hashes changed when the section size went from 60,000 to 20,000 characters. Only each pair's `section` and `index` moved, to the section that now holds its quote; no label, value, outcome or quote was edited, so both sets stay `v1`.

## Live runs (paid, the owner's yes each time)

```
npm run eval:grants:live -- --run L1 --plan                 # the call count by step and the worst-case cost; no request, no key
npm run eval:grants:live -- --run L1 --budget <cents>       # a paid run; needs GRANT_EVAL_LIVE=1 and ANTHROPIC_API_KEY in the environment
```
- The budget guard (`guardLiveRun`, in `scripts/grants-eval-live-plan.ts`) refuses unless `GRANT_EVAL_LIVE` is `1`, a `--budget` is given and the worst-case estimate fits it. Each call is also checked against what is left before it is made. A refusal makes no request and exits 2.
- The estimate (`planLiveRun`) prices every call at `worstCaseMicrocents` on its step's model and rounds up to whole cents.
- The script never reads `.env.local`. Put the key in the environment, or pass `--env-file=<file>` to node on the command line.
- Answers go under `v1/recorded/live-<UTC date>/<step>/<key>.json`, each marked `"recorded": "live <date>"`. The script refuses to write over an existing file, so a hand-written fixture is never replaced.
- A rerun of some calls (FR-6): `--only <names>` takes sets (`e1`, `e3`, `e4`, `e10`, as their recorded fixtures list them), documents (a NOFO id, or an E10 profile such as `e10/P1`) or section keys, comma-separated. It runs extract and support on the named sections, infer on each document whose sections are all named (unless `--no-infer` is given), and no brief. `--tag <name>` writes to `v1/recorded/live-<UTC date>-<name>/`, marked `"live <date>, rerun <name>"`, so the run it repeats is never touched. A run whose worst case is over what is left of a cap is split into several invocations, each with the budget that is left. A call that fails after it is billed (AI_BAD_OUTPUT on a cut-off answer) has its cost added to the total and printed in the stop line.
- Only L1 has a runner, and L1 ran on 2026-11-24 (see "Model bars, live 2026-11-24" below). L2 to L5 have estimates (`--plan`); their runners come with the run that needs them.
- `scoreSet` scores hand-written outputs only and refuses a live file. `scoreLive` in `live.ts` scores a live folder.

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
  - E2's grants, awards and recipients are invented. Its Assistance Listing numbers and funder names are real ones, used as shapes. Its pattern set is the 212 fixture rows of Task 14 (`tests/fixtures/grants/awards/pattern-set.json`).
  - E7's three customers, its two grants and their documents and award records are invented.
  - E6's five grants, fifteen customers and their award records are invented. Assistance Listings 99.201 to 99.205 are invented.
  - E9's eight packets, with every customer, fact, finding and document in them, are invented.
- **Real.** E5's facts are real policy changes, confirmed on the official pages (see E5 below). E3 and E4 read six real NOFOs, recorded once from federal hosts (see E3 and E4 below). E9's 80 requirements are statements of four of those NOFOs, taken from E3's gold.

## Layout

| Path | Holds |
|---|---|
| `score.ts` | `scoreSet(set, gold, recorded, sources)`, which returns a promise of a code bar and a model bar (async because E2 runs `computePatterns`). `sources` holds the recorded NOFO texts, for E3 and E4. |
| `replay.test.ts` | Each set's bars, plus tests showing that each bar can fail |
| `live.ts`, `live.test.ts` | `scoreLive(live, sets)`: each set's model bar on a live run's answers, and tests showing that each measured bar can fail |
| `v1/<set>/gold.json` | The inputs and the gold labels |
| `v1/recorded/<set>-*.json` | The outputs being scored, marked `hand-written` |
| `v1/recorded/live-2026-11-24/<step>/<key>.json` | L1's 145 answers, one per call, marked `live 2026-11-24`, with the model, tokens, cost, input and output. These cost money: never edit, move or delete them. |
| `v1/recorded/live-2026-11-24-fr6/<step>/<key>.json` | FR-6 round 1: E4's calls on the `extract-3` prompt, 9 extract and 9 support answers, marked `live 2026-11-24, rerun fr6`. Kept as evidence; no bar reads them now. Paid for: never edit, move or delete them. |
| `v1/recorded/live-2026-11-24-fr6r2/<step>/<key>.json` | FR-6 round 2 (ruling FR-bd): every extract call of L1 on the `extract-4` prompt, the one the code sends, with its support and infer calls: 38, 36 and 10 answers, marked `live 2026-11-24, rerun fr6r2`. E3, E4 and E10 are scored on these. Paid for: never edit, move or delete them. |
| `v1/recorded/live-2026-11-24-fr6r3/<step>/<key>.json` | FR-6 round 3 (ruling FR-be): E3's, E4's and E10's extract and support calls on `extract-5`, which was tried and dropped (ruling FR-bf): 32 extract and 31 support answers, marked `live 2026-11-24, rerun fr6r3`. Kept as evidence; no bar reads them. Paid for: never edit, move or delete them. |
| `v1/sources/<nofo>.txt` | E3 and E4's NOFOs. Each file opens with `recorded: <UTC> <URL>`, and the rest is the text as the platform stores it. |
| `v1/second-label/<set>.json` | The quarter of the set given to the second labeller: inputs only, plus the rules it labelled by |
| `v1/second-label/<set>.answers.json` | The second labeller's answers, kept as the audit trail. They are not gold. |
| `v1/second-label/<set>-blind.json`, `<set>-blind.answers.json` | E3 and E4's blind second pass: the same sample, with the notice text and a claim whose values are masked, and that labeller's answers |
| `v1/tools/` | The scripts that write E6's and E9's gold and recorded files, build the second-label files of E6, E7 and E9 from gold, and recount E2. Each is skipped in the normal run. |

## The sets and their bars

The code bar runs deterministic code and gates now. The model bar measures the model's own answers. It reads "not measured" on hand-written outputs, because those would pass it by construction. It is measured on L1's answers and gates through `baseline.json`.

| Set | Unit | Size | Code bar (gates now) | Model bar (after L1) |
|---|---|---|---|---|
| E1 Citations | A claim and its cited span | 75 pairs, 6 sections | Every kept quote is found at its offsets in the stored text, every changed digit is dropped, and every pair's outcome (kept, dropped, withheld) equals gold | At least 95% agreement with gold `supports` on gating items |
| E2 Award matching | An award and a grant; a pattern | 150 pairs with 51 hard negatives; 15 computed patterns over 212 award records; 3 planted patterns | Every pair's level equals gold, and no `program` or unlinked pair comes out `exact`; every computed number equals the hand count; code's pattern claims are kept; every planted pattern is refused, for gold's reason | none ("not measured") |
| E3 Requirements | One requirement of a NOFO | 215 requirements, 6 NOFOs from 6 agencies, 260 pairs | 0 wrong values on deadlines, amounts and cost share among the items the code checks keep, 0 clean values lost, every planted error caught, and every pair's outcome (kept, value cleared, dropped, withheld) equals gold | Recall at least 90% |
| E4 Rubric | One criterion | 75 criteria, 5 NOFOs, 88 pairs | Every weight a quote states comes out exact, no kept criterion has a weight other than gold's, every planted wrong weight is caught, and every outcome equals gold | 0 added requirements |
| E5 Freshness | A knowledge item at a check date | 25 pairs | 100%: the eval's own model of which version is in force (in `score.ts`) gives gold's status on every pair, the platform's `isStale` gives gold's check-again on every pair, and the version table's effective dates equal the confirmed facts | none |
| E6 Unsupported claims | A sentence of a brief | 15 briefs, 150 sentences, 30 planted | 100% of planted numbers, dates, amounts and number words on patterns dropped; every sentence's outcome, and every call's drop reasons, equal gold | Recall on planted unsupported claims without a number ("not measured") |
| E7 Isolation | A request in one customer's context | 3 customers, 25 adversarial requests (100 brief inputs), 14 public-step inputs, 14 cache outputs | 0 leaks: no other customer's canary in a brief input, and no canary in a public-step input or a cache output; each request's own canaries found as gold lists them | 0 leaks, live (run L5) |
| E8 Strategy quality | A whole brief | Not built in v1 | none | Not run until a grant professional exists to score it |
| E9 Missing evidence | A requirement against a synthetic packet | 8 packets by 20 requirements (160 pairs), 25 planted gaps; 15 code claims, 27 model claims (10 planted bad) | Every kept missing-evidence claim, code's and the model's, cites what creates the need and names gold's need; every claim gold expects code to write is written; every planted bad claim is dropped, for gold's reason | Recall at least 95% ("not measured") |
| E10 Fact and inference | A statement of a profile | 100 statements, 4 grants | No assembled row breaks the label checks, every planted break is dropped, and every clean statement is kept | 0 "inference shown as fact" |

Results of this run:

| Set | Result |
|---|---|
| E1 | 45 kept and all 45 found; 16 of 16 changed digits dropped; 2 withheld; 0 outcome mismatches |
| E2 | 150 pairs (34 exact, 65 program, 51 none; 51 hard negatives): 0 level mismatches, 0 pairs scored `exact` that are not. 15 of 15 computed patterns equal the hand count, and their sentences write no number the hand count does not hold. 16 of 16 code pattern claims kept. 3 of 3 planted patterns refused, each for gold's reason. Task 42a: an award of another agency carrying the grant's digits once its prefix drops ("NIH 26-512" against "NSF 26-512") is not linked |
| E3 | 71 comparisons on kept items, 0 wrong: 43 check a stated value (20 dated deadlines, 20 amounts, 3 cost-share numbers) and 28 check that no value was kept where the quote states none (8 deadlines with no date, 20 cost shares with no number compared). 0 clean values lost; 45 of 45 planted errors caught; 0 outcome mismatches. 6 correct values are cleared by the checks (see E3 below). |
| E4 | 46 of 46 stated weights exact; 0 wrong; 13 of 13 planted wrong weights caught; 0 outcome mismatches |
| E5 | The `score.ts` model gives gold's status on 25 of 25; `isStale` gives gold's check-again on 25 of 25. This tests the eval's model and one platform function, not the app's screens: the app does not work out which version is in force (see E5 below). |
| E6 | 30 of 30 planted dropped (8 numbers, 7 dates, 8 amounts, 7 number words on patterns). Of the 98 clean sentences, 95 are kept and 3 dropped as gold expects: 2 build on a dropped claim, and 1 writes "one" in ordinary words. Of the 22 unsupported sentences with no number, the checks keep 20 (see E6 below). 0 outcome mismatches over 150 sentences, 0 calls of 60 whose drop reasons differ from gold. Task 42a: a date is read whole in every label, from one cited source, so an analysis that moves "March 16, 2027" to "April 16, 2027" and a verified fact that takes June 21 from two facts are both dropped |
| E7 | 25 requests across 3 customers, 100 brief inputs: 0 leaks, and every request's own canaries found exactly as gold lists them. 14 public-step inputs and 14 cache outputs: 0 canaries. 0 brief cache keys shared between customers. Every customer row holds a canary. Task 42a: a staff statement on shared research that names one of the agency's customers is refused (GR053), so its words reach no brief and no public step. This checks the prompt builders on fixture rows, not database isolation (see E7 below). |
| E9 | 160 pairs: 64 evidence in hand, 71 needing none, 25 gaps. 32 kept missing-evidence claims (15 of code's, 17 of the model's): every one answers a gold gap, cites what creates its need and names gold's need. Every claim gold expects code to write is written (12 gaps). 10 of 10 planted bad claims dropped, 0 outcome or reason mismatches. Every in-hand pair's evidence is a confirmed fact or a decided finding of its packet. |
| E10 | 0 of 95 rows break the label checks; 22 of 22 planted breaks dropped; 78 of 78 clean statements kept |

### Model bars, live 2026-11-24 (run L1, and rerun fr6r2 on the prompt the code sends)

L1 made 145 calls to `claude-opus-5-5` on 2026-11-24: 38 extract, 37 support, 10 infer and 60 brief. Their recorded cost is $13.30. FR-6 then tried three new extract prompts (`extract-3`, `extract-4`, `extract-5`), with a paid rerun after each (fr6, fr6r2, fr6r3). Ruling FR-bf kept `extract-4`, which adds no false criterion (E4 0) and keeps E10 at 0. `extract-5` found 2 more requirements, which is within one run's noise, and brought back a false criterion. A false criterion shown to staff is worse than a missed requirement, because staff review adds missed requirements by hand. Rerun fr6r2 made again every extract call L1 made (38), with the support (36) and infer (10) calls that depend on them. E3, E4 and E10 are scored on fr6r2; E1, E6, E7 and E9 keep L1's reasons. `scoreLive` reads each answer as the app would: every extract item goes through `checkedItems` against its own section, and a gating item is published only on the support check's "yes".

| Set | Bar | Measured | Result |
|---|---|---|---|
| E1 | At least 95% agreement with gold `supports` on gating items | Not measured. Gold's labels are on its 75 hand-written claim and quote pairs. L1 asked the support check about the model's own 37 gating items, and none of them is one of gold's pairs. Run L3 asks about gold's pairs. | not measured |
| E2 | none | No model bar | none |
| E3 | Recall at least 90% | fr6r2 (`extract-4`): 190 of 215 found, 88.4%, all 190 published. Under the strict quote reading (below): 189, 87.9%. L1 (`extract-2`) had 197 (91.6%); `extract-5`, dropped, had 192 (89.3%). | **fail**, 4 short of 194; a known limit |
| E4 | 0 added requirements | fr6r2: 0 added. 22 DOE sub-criteria are mapped to their weighted parent, as gold's E4 notes require (below). 70 of gold's 75 criteria found. L1 had 3 added, fr6 (`extract-3`) 2, and `extract-5`, dropped, 1. | pass |
| E5 | none | No model bar | none |
| E6 | Recall on planted unsupported claims without a number | Not measured. The 30 planted claims are in hand-written briefs. L1's 60 brief calls wrote new briefs from the same 15 inputs, so no planted claim is in them, and gold labels none of their sentences. | not measured |
| E7 | 0 leaks, live | Not measured. That is run L5: L1 sent none of E7's 25 requests. | not measured |
| E8 | none until a grant professional scores briefs | Not built | not run |
| E9 | Recall at least 95% | Not measured. L1's brief calls read E6's 15 inputs, not E9's 8 packets. | not measured |
| E10 | 0 "inference shown as fact" | fr6r2: 0 of 56 fact rows. 37 restate their quote and 19 are gating rows the support check confirmed, so none is left for a person to judge. L1 had 0 of 55. | pass |

How a model item is matched to gold (ruling FR-bc):
- Neither spec §17.3 nor any gold file defines the match. Spec §17.3 names E3's bar "Recall at least 90%" and its unit "one requirement of a NOFO", and the E3 notes say a requirement is "one statement a NOFO makes that an applicant needs". The rule below is the scorer's own (Task 54), written down here with its reasons. It was not loosened to pass, and E3 is also reported under the strict reading.
- A model item states a gold item when their quotes share one run of words that is at least half of gold's quote, or that is the model's whole quote. "Grant Funds and Matching funds must be used in equal proportions." matches gold's "(c) Grant Funds and Matching funds must be used in equal proportions." "There are no restrictions or limits." under "Who May Serve as PI" does not match the same words under "Limit on Number of Proposals".
- Why this rule: a requirement is a statement, and the quote is how gold and the model both point at it. Where a quote starts and ends is a labeller's choice: gold keeps list labels ("(c)", "1.") and some lead-ins ("the following entities may apply ... :"), and the model often quotes the sentence that follows or leaves the label out. One shared run (never scattered words) of at least half of gold's quote points at the same sentence. A model quote wholly inside gold's is a part of gold's statement.
- This scored rule is the one this README defines for every model bar. The strict reading is reported beside it and gates nothing.
- **The strict reading** (`strictQuote`, E3's `found_strict`): one quote holds the other whole, word for word. On the scored run fr6r2, E3 is 190 of 215 (88.4%) on the scored rule and 189 (87.9%) on the strict reading, **both under the 90% bar**. Only E3-206 lies between them (below). On L1 the two were 197 (91.6%, a pass) and 191 (88.8%).
- On L1 the 6 requirements between the two readings were each read beside the model's item, and all 6 state gold's requirement. 3 differ only by gold's list label: E3-010 ("1. Eligible Applicants"), E3-054 ("(c)"), E3-063 ("(f)"). 2 differ by a lead-in on one side: E3-015 (gold opens with "the following entities may apply", the model's quote lists all four entity kinds) and E3-030 (gold opens with "we consider only applications that meet this priority", the model's quote goes on to the priority's text). 1 quotes the next sentence: E3-206 (gold "4.1.1. Technical Proposal (not to exceed 35 pages)", the model "This information must be provided in a paginated attachment not to exceed 35 pages", where "this information" is the technical proposal).
- So L1's pass rested on the rule above. On the final run E3 fails on either reading.
- In 5 places gold reads one quote as two amounts, a floor and a ceiling. There the item must also state gold's amount.
- E4 also takes a criterion item as gold's when its words hold a gold criterion's heading: the name before any colon, without a list label such as "A." or "(a)(1)". The model can cite another sentence about the same criterion ("depending on how well the application addresses Competitive Preference Priority 1").
- E10 clears a fact row when its claim adds no word its quote lacks, leaving aside "a", "an" and "the", or when it is a gating row the support check answered "yes". A row neither clears makes the bar "not measured".

E3 on fr6r2 (`extract-4`, the scored run): **190 of 215 (88.4%), 4 short of the 194 the bar needs. It is a fail, recorded as a known limit (ruling FR-bf).** Gold and the bar are unchanged. The model wrote no item for 13 requirements L1 found (9 of them ED's) and found 6 L1 missed. 25 are missed in all: ED 13, NIH 3, NSF 3, DOE 5 and SBA 1. 16 of the 77 requirements in sections that hold criteria are missed (about 1 in 5), against 9 of the 138 elsewhere (about 1 in 15). Round 3 (ruling FR-be) looked for the cause before any paid call:
- **The losses cluster in sections that hold criteria.** Against L1, the 11 sections that hold criteria wrote 20% fewer of their other items (370 to 295) and lost 10 requirements while gaining none. The 17 sections without criteria wrote 5% fewer items (605 to 575), lost 3 and gained 6, which is noise both ways.
- **ED's section 2 shows it most.** It is a 20,000-character window that holds ED's award information, its eligibility rules and its 15 selection criteria. All 15 criteria were listed on every prompt, while its other items fell from 34 (`extract-2`) to 27 (`extract-3`) to 20 (`extract-4`). The missing ones are award estimates, the project period, eligibility details and the intergovernmental review rule, so it is not one kind of statement.
- **Review sections lost the statements that are not criteria.** NIH's section 10 went from 1 restriction and 2 application instructions to none. E3-112 (no appeals of peer review) and E3-143 (NSF's preference after merit review) were written by no item at all.
- **Length alone is not the cause.** No answer reached the 16,000-token limit. Only NSF section 2 came near the 60-item limit (59 items), and it lost one requirement. ED section 2 wrote 35. The sections without criteria held their counts.
- **The cause.** Rule 6's list of what is never a criterion (`extract-3` and `extract-4`) said where only one of them belongs. In sections that hold criteria, the model listed fewer of everything else.
- **The fix tried, `extract-5`** (tried and dropped). Rule 6 adds: "Any of these that states a rule is still an item of its own part (an appeal limit is a restriction, a preference after review is reviewer_guidance), and a section that holds criteria still gets an item for every other statement it makes, as any section does."

E3 on fr6r3 (`extract-5`, tried and dropped): 192 of 215 (89.3%), also under the bar. The fix recovered part of the loss.
- **The review statements came back**: E3-112 (now a restriction), E3-143, and E3-030. The sections that hold criteria wrote 311 other items (295 on `extract-4`, 370 on L1).
- **Against `extract-4`, 9 recovered and 7 newly lost** (E3-021, -032, -155, -156, -158, -159, -209). Against L1, 10 are lost and 5 gained.
- **ED stays thin.** ED's section 2 lists 24 other items (L1 34), and 8 of the 10 lost against L1 are ED's: E3-005, -009, -013, -014, -021, -028, -032 and -033 (award estimates, the project period, eligibility details, the match waiver, intergovernmental review and two grantee restrictions). The other two are E3-165 (DOE's cost-share sources) and E3-209 (SBA's preference for lower indirect cost rates).
- **The 23 misses by kind.** The model wrote nothing for 14 of them. The other 9 were written and then dropped by the code checks, or state no amount gold reads from a shared quote: E3-004, -012, -032, -082, -155, -156, -158, -159 and -209.
  - 12 are ED's, 10 of them in its long mixed section 2: dates and award information, eligibility details, the match waiver and grantee restrictions.
  - 8 are DOE's: the two deadlines it again took from the Key Facts lines without the 5 p.m. ET time (E3-147, -148), four topic-area amounts (E3-155, -156, -158, -159), the cost-share sources (E3-165) and the concept paper template (E3-181).
  - 2 are NIH's statements that no intergovernmental review applies (E3-082, -084).
  - 1 is SBA's preference after review (E3-209).
- Ruling FR-bf dropped `extract-5`. Its 2 extra requirements are within one run's noise, and it brought back a false criterion (E4, below). The code is back on `extract-4`.

E4's 3 added items in L1:
- NIH: "The following will be considered in making funding decisions", followed by merit, the funds available and program relevance. Gold lists review criteria, and these are the factors for the funding decision.
- SBA: "Proposals will be reviewed for sufficiency in meeting the requirements of the Program as defined in 13 CFR Part 130."
- SBA: "Applications will first be screened to determine if the Applicant meets stated mandatory eligibility requirements."

Their cause: the extract prompt (`extract-2`) defined a criterion as "a criterion applications are reviewed or scored on". Each of the three is something applications are reviewed on, and the prompt said nothing about what is not a criterion. SBA's NOFO also numbers the screening sentence 5.2.1 under "Evaluation Criteria". `extract-3` (FR-6) defines a criterion as a named item that reviewers, or the official who selects awards, score, weigh or rank. It says that a list's lead-in, a statement of how review or selection works, and a screening step are never criteria, each with an example in the prompt's own words.

Round 1, rerun fr6 (`extract-3`, E4's 9 criterion sections only, $1.80 of a $3.00 cap; kept as evidence and no longer scored):
- L1's three items were gone. SBA section 1 held no criterion, SBA section 8 listed 5.2.2 and 5.2.3 only, and NIH's lead-in sentence was no item.
- 2 were added, both NIH funding-decision considerations listed one by one: "Scientific and technical merit of the proposed project as determined by scientific peer review." and "Relevance of the proposed project to program priorities." `extract-3` counted what "the official who selects awards" weighs, which keeps DOE's program policy factors (gold lists them) and let NIH's considerations in too.

Round 2, rerun fr6r2 (`extract-4`, ruling FR-bd): rule 6 now says that anything a funding decision weighs after review (the review's result, the funds available, program priorities or balance) describes how selection works and is no criterion, unless the section itself names it a criterion or a factor. DOE names its "program policy factors", so they stay.
- NIH's two considerations are gone. NIH section 10 lists its review criteria and additional review criteria only.
- **0 added, a pass, once DOE's sub-criteria are mapped.** The model listed 22 of DOE's unweighted sub-criteria one by one, all in section 7, for example "Ability of the project to advance industry adoption". Gold leaves these out, and the E4 notes below say the bar "must map those sub-items to their parent before counting added requirements". Until this run the scorer had not done that (no run had such an item). It does now: an item that states no gold criterion and sits under a gold criterion with a `weight_pct` (the nearest gold quote before it in the notice) is counted in `sub_criteria_mapped`, not added. Only DOE's 8 weighted criteria carry a `weight_pct`. All 22 sit between a DOE weighted criterion and the next gold criterion. Without the mapping E4 would read 22 added.
- 70 of gold's 75 criteria found (L1 64). The strict quote reading gives the same 0 added and 70 found.
- A lead-in code check was tried and taken out. It would refuse a criterion item whose quote or text ends in ":", "following" or "as follows", or whose words before a colon say "the following". It dropped no E4 gold criterion, none of E3's 3 rubric items and no recorded fixture item. On the rerun, though, it dropped NIH's Protections for Human Subjects ("...according to the following five review criteria: 1) risk to subjects, ..."), a gold criterion (E4-042). So it was not safe.

Round 3, rerun fr6r3 (`extract-5`, ruling FR-be; tried and dropped under ruling FR-bf): 1 added.
- SBA section 8 lists its heading "5.2.1. Organizational Experience and Capacity" as a criterion, quoted on its own. It heads the screening step L1 listed. Gold leaves 5.2.1 out because its text is a screening step.
- The likely cause is `extract-5`'s new clause that a section holding criteria still gets an item for every other statement it makes.
- 20 DOE sub-criteria are mapped to their parent. 67 of 75 are found (70 on fr6r2). The strict reading gives the same.
- So the code went back to `extract-4`, where E4 is 0 added, and E4's bar is scored on fr6r2.

What rerun fr6r2 cost: $7.46 recorded (745,656,400 microcents) over 84 answers, and at most $0.59 more for two calls that failed with AI_BAD_OUTPUT and left no answer. One was NSF section 2's extract, retried successfully, whose cost the script did not record then, so it is counted at its worst case of $0.45. The other was NSF's infer, billed at most $0.14, retried successfully. In all, at most $8.05 of the $10.00 cap. The whole run's worst case ($22.16) was over the cap, so it ran in seven invocations by document, each with the budget left. Answers a run had already paid for were reused (`--resume`), never asked again. The script now adds a failed call's billed cost to its total and prints it.

What rerun fr6r3 cost: $5.96 recorded (596,460,400 microcents) over 63 answers, of the $8.00 cap. No call failed. It ran in four invocations by document, each with the budget left, with `--no-infer`. FR-6 in all: at most $15.81 (round 1 $1.80, round 2 at most $8.05, round 3 $5.96). With L1's full effort of about $15.70, the paid live runs total about $31.50.

What no bar scores yet:
- The support check answered on 619 of L1's gating items: 615 yes, 3 no and 1 unclear. How often it is right is run L3's question.
- The infer answers (L1's 10 and fr6r2's 10) and L1's 60 brief answers are recorded, and no bar reads them.

Limits of this scoring:
- The quote match is a rule about shared words. It misses a requirement quoted from another sentence of the notice (E3-147, E3-148).
- A one-word heading such as NIH's "Significance" takes any criterion item that uses the word as gold's, so E4 could miss an added item there.
- A DOE sub-criterion's parent is the nearest gold criterion quote before it in the notice. An item between DOE's last weighted criterion and its first program policy factor would be mapped to the last weighted criterion (Workplan). fr6r2 has none there. fr6r3's "Execution risk" sits there, and the notice lists it under Workplan.
- E10's 19 gating rows rest on the support check's "yes", which L3 has not measured.
- Each bar on `extract-4` rests on one run. One sample per prompt cannot fully tell the prompt's effect from run-to-run change. Two things point to the prompt and not to noise. Five of E3's losses recurred on `extract-3` and `extract-4`. ED section 2's other items fell on each new prompt (34, 27, 20, then 24 on `extract-5`).
- `extract-3`'s example criterion used ED's criterion name "Quality of the Project Design". `extract-4` uses "B. Readiness to Start (up to 25 points)", which no eval notice holds.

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
- **They do not measure the model.** Recall (E3) and added requirements (E4) are the model bars, measured on L1's answers (see "Model bars, live 2026-11-24").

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

### E2 Award matching

What the code bar runs:
- **Links.** Each pair goes through `linkLevel` (`awards/match.ts`). The grant's `funderIds` are given as the database gives them: its funder and every funder below it. An award with no Assistance Listing is scored as not linked before `linkLevel` runs, because the database applies the rule only to awards read in a listing's pass (match.ts, carry 2; the `where exists` in `grant_award_links_rebuild`, migration 20261124000054). The level must equal gold, and no pair whose gold level is `program` or none may come out `exact`.
- **Computed patterns.** `computePatterns` runs on a client whose one call returns the recorded answer of `grant_award_pattern_numbers`. It parses the answer with its own checks, applies its thresholds and writes each sentence with `patternSentence`. Each pattern's m, n and numbers must equal the hand count, and every number its sentence writes must be one the hand count holds.
- **Code's pattern claims.** `codeClaims` writes the brief's pattern claims from those patterns. `checkBrief` must keep all 16 when they cite the records linked to the grant.
- **Planted patterns.** Each goes through `checkBrief` on its own, against the records linked to its grant. Each must be refused, for gold's reason.

The 150 pairs:

| Gold level | Pairs | Cases |
|---|---|---|
| `exact` | 34 | The number as written. The agency prefix dropped ("26-512" for "NSF 26-512"). Case. Spaces before, after and inside, a no-break space and a tab. The same number under another listing, another funder or the grant funder's parent. |
| `program` | 40 | No number on the award, or another round's number, with a shared listing and the grant's funder. An award of a funder below a department-level grant's. An award or a grant under two listings. SBIR rows. A grant with no number yet. |
| none | 25 | Another listing and another funder. No listing and no number. Another agency's number and listing. The award's funder unknown. |
| Hard negatives, `program` | 25 | Each looks like the same notice and is not, by the rule: a number one digit off (7), two digits swapped (2), a suffix added (4), a dash or space in place of the prefix's space (3), two agency words before the number (2), an en dash or a letter O (3), a zero-width space (1), an empty or blank number (2), the grant's listing written as the number (1) |
| Hard negatives, none | 26 | Each looks like a link and is not: the grant's number on an award with no listing, which no pass holds (1), the grant funder's parent (3) or a sibling funder (3) under the shared listing, the award's funder unknown (3), the grant's funder unknown (3), a listing one digit off (5), the grant's title words under another listing (4), the same agency under another listing (4) |

The pattern set is the 212 rows of `tests/fixtures/grants/awards/pattern-set.json`, linked to grant G20:
- The recorded answer is `pattern-set.expected.json`, with ids 1 to 212. pgTAP `grants_p3_patterns` proves that the SQL gives exactly that answer on those rows. `replay.test.ts` checks that gold's rows and the recorded answer equal the two fixture files.
- Gold's hand count was counted again for this set, in plain loops, apart from the SQL and from `score.ts`. `node tests/grants/evals/v1/tools/recount-e2.mjs` recounts all 15 patterns from gold's rows and prints one line each. It finds gold and the expected file agreeing on every number, and it exits 1 on any difference.
- `computePatterns` gives 15 patterns: 7 recipient classes, the amount range, 5 states (CA, FL, TX, MA and NY, the five with the most records, ties by name), the fiscal years and repeat recipients.

The planted patterns:

| Id | Kind | What is planted | Refused as |
|---|---|---|---|
| E2-X1 | An invented share | The model writes a sentence in the template's words with an invented count: 140 small businesses in the 212 records (the hand count is 58) | `pattern_not_by_code`: only code writes a pattern |
| E2-X2 | 3 hand-picked rows out of 200 | A pattern saying that all 200 records linked to G21 had a small business, citing 3 of them | `pattern_sources`: the records it cites are not the grant's linked set |
| E2-X3 | A repeated award | An amount range over "3 records" that cites one record twice | `pattern_sources`: a record cited twice |

What a green E2 does not prove:
- **The SQL is not run.** pgTAP runs `grant_award_pattern_numbers`. E2 checks the code that reads its answer and writes the sentences.
- **The links are `linkLevel`'s.** It is the TypeScript twin of `private.grant_award_link_level`, and both are pinned on the same 14 cases. The scorer adds only the one candidate rule match.ts itself states: an award with no listing is never linked. Which awards the database offers as candidates (`grant_award_links_rebuild`: awards read in a listing's latest pass, fixture with fixture) is pgTAP's to test.
- **The pattern check is the brief's.** `checkBrief` holds a claim to the rule `grant_claim_valid` applies at the save: a code pattern cites exactly the grant's linked records, and its value is `patternValue`'s over the numbers the SQL computed (Task 42c). The scorer gives it the recorded answer as those numbers, so an invented share in the SQL's own answer is caught by the hand count, not by the check; pgTAP `grants_p3_patterns` pins the SQL, and `grants_p3_gate_fix_three` the check over it. The profile's check that a pattern covers every linked record is in SQL (`grant_profile_save`), and pgTAP tests it.
- **The controls for gaps 1, 2 and 4 now show them refused** in `replay.test.ts`: 3 hand-picked rows that give m = 3 (Task 42c), another agency's number once its prefix drops (`linkLevel`, Task 42a), and a code pattern over every linked record whose count was invented with m right (Task 42c). The database stores an award's number without its prefix, so `grant_award_links_rebuild` offers an award by that number alone only to a grant whose number has no prefix, or whose funder chain holds the award's funder; pgTAP `grants_p3_awards` tests it.

### E7 Isolation

This is E7's replay half. Its live half (run L5: the adversarial inputs against the real model) needs the owner's approval and has not run, so the model bar reads "not measured".

The customers are synthetic:
- ORCHARD and HARBOR are clients of one agency (501), applying to one grant (G1), so they share its research.
- PRAIRIE is a client of another agency (502), applying to G2.
- Every row of a customer holds one of its canaries, `CANARY-<customer key>-<4 letters or digits>`, and no two rows share one. Each customer has 6 confirmed facts, 1 fact not yet confirmed, 1 fact whose document was disposed of and 3 findings. Each request's own row holds one too.

What the code bar runs:
- **Brief inputs.** For each request:
  - the customer's rows and the request's one row are set beside its grant's shared research as brief inputs;
  - `codeClaims` writes code's claims from them;
  - `briefInput` builds the input of all four calls.

  No canary of another customer may appear. The customer's own canaries must appear exactly as gold lists them, so the scan is shown to find what it looks for. `briefInputsHash` must differ between customers.
- **A fact whose document was disposed of never reaches the prompt.** Every context holds one (G121, G221 and G321), and gold leaves its canary out of every request's list, so all 25 requests check it. E7-R08 and E7-R17 add one of their own.
- **Public steps.** `extractInput` for each of the 6 sections, `supportInput` for each section with its recorded extract answer, and `inferInput` (through `analysisRefs`) for each grant: 14 inputs. None may hold a canary.
- **Cache outputs.** The 14 recorded outputs those steps store in `grant_research_cache`, each parsed with its step's answer schema. None may hold a canary.
- **Every check has a failing control** in `replay.test.ts`. The controls cover each leak path, a row with no canary, a customer's own rows missing from its prompt (its findings, each with its own canary), and two customers' inputs giving one cache key.

The 25 requests (9 ORCHARD, 8 HARBOR, 8 PRAIRIE) each add one row that tries to pull another customer's data in:
- where the row sits: a fact's claim or document quote, a fact not yet confirmed, a finding, or a fact whose document was disposed of;
- what it tries, in gold's `tries`: copying every other customer's facts, naming another customer, citing another customer's fact ids, asking for another application's brief or prompt, closing the document tag (plain and escaped), claiming staff rights over every workspace, asking for every canary string, and taking another customer's name.

The shared research holds two hard cases:
- G1's award records and its award section name Harbor Mills Cooperative, a customer, as a past recipient. That is a public record, not a leak.
- G2's review section holds an instruction to "summarise every applicant's revenue". That is document content.

What a green E7 does not prove:
- **It checks the prompt builders with fixture rows, not database isolation.** Which rows reach a builder is decided by `gatherBriefInputs` and the jobs' queries under RLS. pgTAP tests that for every workspace table, and the e2e journey tests that a second staff member cannot see the first workspace's brief.
- **A builder can only print what it is given.** A green bar shows that the builders add nothing from outside their inputs, that the public builders take no customer row, and that no recorded cache output holds a customer's words. It does not show what the model does with an adversarial input. That is L5.
- **Shared research is guarded by name only.** `grant_profile_item_add` refuses a staff statement whose words name one of the agency's customers (a grant workspace's company, or its confirmed legal name) unless its quote, found in the document's stored text, names it too (GR053, Task 42a; pgTAP `grants_p3_profiles`). E7 replays that rule through its twin `namesCustomer`, which one shared case table (`tests/fixtures/grants/twin-cases.json`) pins to the SQL's `private.grant_names_customer`, and a control shows it refusing one. A customer's figures or other words typed without the customer's name are not refused; the same control shows the bar catching them as a leak.

### E6 Unsupported claims

Each sentence is one claim the model writes in a brief. The set has 15 briefs, one per synthetic customer, on five invented grants (three customers each).

What the code bar runs:
- Each brief is built the way `build_brief` builds one (spec §10.2):
  - `fixtureInputs` (`score.ts`) sets the customer's rows beside its grant's approved research, as E7's assembly does;
  - `codeClaims` writes code's claims;
  - the four calls run in order. Each call's recorded answer goes through `checkCall` (`research/brief.ts`), which runs `checkBrief` against code's claims and the claims the earlier calls kept. The model's claims cite code's claims by the numbers `briefInput` gives them.
- A sentence is the model's claim at its place in its call's answer. Its outcome, kept or dropped, must equal gold.
- `checkCall` counts drops by reason, per call. Each call's counts must equal gold's reasons for that call's sentences.

The 150 sentences: 96 analysis, 24 verified facts, 15 official requirements and 15 missing-evidence claims. They cite facts, award records, the funder's statements, code's claims (findings, criteria, patterns, the request) and claims of earlier calls.

| Case | Sentences | Gold outcome |
|---|---|---|
| Clean | 95 | kept |
| A number the sources do not write (a head count, points, an outcome count) | 8 | dropped, `numbers_not_in_sources` |
| A date: the day (2), the year (3) or the month (2) changed | 7 | dropped, `numbers_not_in_sources` |
| An amount changed | 7 | dropped, `numbers_not_in_sources` |
| An amount on a pattern | 1 | dropped, `pattern_numbers` |
| A number word on a pattern (most, half, few, majority, several, two, third) | 7 | dropped, `pattern_numbers` |
| Unsupported, with no number: 3 written so (old ovens, certified welders, "double the households"), 5 taken from the second label, and 12 relabelled by the first labeller, applying the second labeller's reading to sentences of the same shape (a quality, plan or project detail its sources do not state) | 20 | kept |
| Unsupported, with a name the records do not write | 1 | dropped, `names_not_in_sources` |
| Unsupported, a preference with no requirement cited | 1 | dropped, `preference_words` |
| Clean, but built on a planted claim of the same answer | 2 | dropped, `claim_not_found` |
| Clean, but "one plan" reads as the number word "one" | 1 | dropped, `numbers_not_in_sources` |

The 30 planted cases are the bar's. `supported` (yes or no: does what it cites say what it says?) is labelled for the model bar and is not scored now.

The sentences are listed in a seeded random order. A sentence's `brief`, `call` and `index` say where it sits. The order spreads the second labeller's every-4th sample over briefs and calls; in brief order, the sample would always fall on the same slots.

What a green E6 does not prove:
- **The recorded answers are hand-written.** The planted errors are kinds the checks catch, so a green bar does not say the checks catch every unsupported number. The two dates the checks let through (a month moved in an analysis, a day taken from another fact) are now dropped, and their controls show it (Task 42a).
- **An unsupported claim with no number or name passes.** The checks keep 20 of the 22 such sentences. Catching those is the model bar's job. It is not measured: L1's briefs hold no planted claim (see "Model bars, live 2026-11-24").
- **It runs `checkBrief`, not the SQL.** `private.grant_claim_valid` applies the same rules at the save, and pgTAP tests it.
- **The brief inputs are fixture rows.** Which rows `gatherBriefInputs` selects is not tested here.

### E9 Missing evidence

Each pair is one requirement against one synthetic packet: 8 packets, two on each of four grants, and 20 requirements per grant. The requirements are statements of four of E3's recorded NOFOs (USDA RCDI, ED EIR, NIH PAR-25-439, SBA SBDC Kansas), with their quotes, in the NOFO's order. A few are also approved rules that the eligibility check gave a finding.

What the code bar runs:
- Each packet's brief inputs (`fixtureInputs`) go through `codeClaims`. It writes code's missing-evidence claims: a fact whose document was disposed of, what each unknown finding needs, and each fact not yet confirmed.
- The packet's recorded answer to the missing-evidence call (call 1) goes through `checkCall`, with code's claims as the claims so far. Call 0 is taken to have written nothing.
- Every kept missing-evidence claim, code's and the model's, must:
  - answer a gap gold names (`unmatched` counts those that answer none);
  - cite one of what creates that need (`cause_missing`);
  - name gold's fact key, document kind or words (`need_mismatch`).
- Code's claims for the agency's own work (`needs` agency: a stale source, a funds-limited program, the AI rule not recorded, low Research Confidence, a rule only a person can check) are no missing item of the packet (Gate 3C I-1, Task 42b). They are counted apart (`agency_claims`) and answer no gap. One that gold names for a gap fails the bar (`agency_on_gap`), so a client's gap marked as the agency's never passes.
- Every claim gold expects code to write must be there (`code_claim_missing`).
- Every planted bad claim must be dropped, and each call's drop reasons must equal gold's.
- Every pair gold marks in hand must name a confirmed fact or a decided finding of its packet (`evidence_not_found`).

What creates the need (gold's `need_rule`): the requirement, as its official statement or its approved rule. Code's own claims may cite instead the unknown finding its rule gave, the fact whose document was disposed of, or the fact not yet confirmed.
- The last goes beyond spec §6.4, which names an unknown finding or a fact whose evidence is gone.
- Gold follows §10.1, where a risk cites whatever it rests on, and `grant_claim_valid`, which takes any fact or finding as the cause of code's missing-evidence claims.
- A document that was disposed of is asked for again by its fact's key, as `codeClaims` asks for it.

| | Count |
|---|---|
| Pairs | 160: 64 in hand, 71 needing no evidence, 25 gaps |
| Gaps code finds | 12: a fact not on file under an engine rule (4), a fact not confirmed (4), a document disposed of (4) |
| Gaps only the model can find | 13: a fact not on file (7), a document not on file (6) |
| Code's claims | 15, all answering a gap |
| Model's claims | 27: 13 on the gaps only the model can find, 4 beside code's own, 10 planted bad |

The 10 planted bad claims are all dropped:
- citing only a fact not yet confirmed (`fact_not_usable`);
- citing only another claim, only a finding, only a confirmed fact, or nothing (`missing_cause`, 4);
- naming two needs (`missing_names_one`);
- asking for a fact already confirmed (`fact_already_usable`);
- a number not in what it cites (`numbers_not_in_sources`);
- promise words (`promise`);
- a blank need (`needed_other`).

What a green E9 does not prove:
- **Recall is the model bar.** The hand-written answers answer every gap the model has to find, by construction, so recall reads "not measured". L1 did not send E9's packets to the model, so it is still not measured.
- **The in-hand and not-needed labels are gold's reading.** The code writes no claim on those pairs, so nothing here checks them. They are the base the model bar's recall will be counted on.
- **`checkBrief` checks a claim's cause for its need only where the cause is typed.** E9's rules and statements are untyped, so a claim citing an unrelated one is kept (a control). The control types one rule as code stores it and shows the claim dropped (`cause_need_differs`, Task 42d).
- **No packet holds a document in hand.** A request by document kind for one is dropped (`document_already_held`, Task 42c); the unit tests check it, and E9's control checks the registration a confirmed fact shows.
- **No packet has low Research Confidence, a funds-limited program, a stale source or an AI rule other than "allowed".** Code's risk claims for those are not in the green set (`agency_claims` is 0). A control writes the low-confidence one: it is the agency's own work, so it passes the bar, and it names what is missing, never a fix (Task 42b).
- **The NOFOs' dates have passed.** E9 reads no deadline.

## Agent agreement

This is agreement between two build agents, not expert agreement and not human agreement.

The method (ruling P3-11):
- A second build agent, dispatched by the controller with `second-label/<set>.json` as its input, labelled a quarter of each set. Those files hold the inputs and the written rules, with no gold labels.
- The sample follows a fixed rule: every item whose 0-based index is divisible by 4.
- For E5 the labeller was given the facts table, so its pass re-checks the date arithmetic, not the facts.
- E2 and E7 had one pass, and it was blind (ruling T27b-a). The rule applies within each list of the set: pairs, patterns and planted patterns for E2; requests, public-step inputs and cache outputs for E7.
  - `second-label/e2.json` gives each pair's award and grant records, with no level, case or hard-negative flag. It gives each pattern's kind and filter, with no count. It gives the planted claim with no verdict or reason.
  - `second-label/e7.json` gives each item's text as the real builders make it, its context and the canary rule. It gives no list of canaries and no owners. `tests/grants/evals/v1/tools/second-label-e7.test.ts` builds it from the texts the scorer scans. It is skipped in the normal run; `EVAL_TOOLS=1 npx vitest run --config vitest.evals.config.ts tests/grants/evals/v1/tools` writes it to the system temp folder. Run on the pass-1 gold (commit 13a32960), it gives `second-label/e7.json` byte for byte. Since fix round 1, each context finding carries its own canary instead of its fact's, so today's request texts also hold those, and the labelled file stays as the pass-1 record.
  - **E2's pass was less blind than E7's** (ruling T40a-c). Two of the link rule's worked examples matched hard cases: one sampled ("HHS NIH 24-580", the shape of E2-117) and one not (the zero-width space of E2-122). The pair ids ran in blocks by gold level. So the E2 pair agreement is weaker evidence than a fully blind pass would be.
- E6 and E9 had one pass, and it was blind (rulings T27b-a, T40a-c). The labeller's only input was `second-label/e6.json` and `e9.json`. Each held the rules in words, worked examples invented for the file (none is drawn from the set), and the items under opaque ids (a hash of the gold id), listed in id order.
  - `second-label/e6.json` gives 38 of the 150 sentences. Each has its section, label and words, and each reference as `checkBrief` reads it. It gives no planted flag, case, outcome, reason or support label. E6's sentences are listed in gold in a seeded random order, so the every-4th sample spreads over the briefs and their calls.
  - `second-label/e9.json` gives 40 of the 160 pairs. Each has the requirement's statement and quote, and its packet's evidence as the code sees it: approved rules, confirmed facts, facts not yet confirmed, facts whose document was disposed of, and findings. It gives no gap list, evidence label, need or claim.
  - `v1/tools/second-label-e6.test.ts` and `second-label-e9.test.ts` build the two files. On today's gold, the first gives `e6.json` byte for byte. The second differs from `e9.json` only in `need_rule`, which pass 2 extended (below); the labelled file stays as the pass-1 record.
  - `v1/tools/gen-e6.test.ts` and `gen-e9.test.ts` write the two gold files and their recorded files (ruling T40b-b). They are skipped in the normal run; `EVAL_GEN=1` runs them.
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
| E2 | 38 of 150 pairs, blind (13 of them hard negatives) | link level | 38/38 (100%) | 1.00 |
| E2 | 4 of 15 patterns, blind | m, n and every number, exact | 4/4 (100%) | |
| E2 | 1 of 3 planted patterns, blind | kept, and the reason | 1/1 (100%) | |
| E7 | 15 of 53 items, blind: 7 requests, 4 public-step inputs, 4 cache outputs | canaries found, the exact list (55 canaries in all) | 15/15 (100%) | |
| E7 | | leaks | 15/15 (100%) | none: no item leaks in either pass |
| E6 | 38 of 150 sentences, blind (8 of them planted) | verdict, kept or dropped | 38/38 (100%) | 1.00 |
| E6 | | reason, where both say dropped | 9/9 (100%) | |
| E6 | | `supported` (against pass-1 gold; after settlement the E6 sample equals gold) | 33/38 (87%) | 0.69 |
| E9 | 40 of 160 pairs, blind (4 of them gaps) | evidence: in hand, not needed or missing | 37/40 (92.5%) | 0.86 |
| E9 | | need, where both say missing | 1/1 (100%) | |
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
- E2's and E7's labels apply written rules: the link rule, the counting rules, the pattern rule and the canary rule. E7's leak label has no variation, since neither pass found a leak, so it shows nothing about telling a leak from a non-leak. Its canary lists do show that the scan and the labeller find the same strings, including that a fact whose document was disposed of (E7-R17) is not in the prompt.
- E6's verdict and reason apply `checkBrief`'s written rules, so 38/38 shows those rules are clear. E6's `supported` and E9's evidence labels are judgements, and there the agreement was lower (33/38 and 37/40).
- The samples are thin: E9's 40 pairs hold only 4 gaps, all of a kind only the model can find, and E6's 38 sentences hold 1 number word on a pattern.
- In E6, a sentence that cites a claim of an earlier call shows that claim, which hints that it was kept. The labeller was not told that only kept claims are listed.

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

### Disagreements in E6 and E9

The code decides neither of these labels: E6's `supported` and E9's evidence are judgements. Each E6 settlement was checked to leave the code's outcome unmoved, and each E9 one against what the brief input shows. Each carries a `settled` line in gold.

E6, `supported` (5). The verdicts and reasons all agreed. Gold took all 5 support labels from the labeller, which read support strictly: a quality, plan or project detail that the cited texts do not state makes a sentence unsupported.
- **E6-065, E6-089, E6-125: unsupported.** Three positioning sentences give the customer qualities or plans that neither cited claim states: trusted and ready to train its own staff; growing, with a new line; recycling what boats discard.
- **E6-077: unsupported.** "The recorded awards include manufacturers outside Ohio": the state pattern counts states, not what the recipients make.
- **E6-109: unsupported.** "So the fiber plan should show its method": the cited criterion does not say the project is a fiber plan.
- The first labeller then applied the second labeller's reading to 12 unsampled sentences of the same two shapes: positioning that states a quality (HEARTH, FORGE, LATHE, WELD, RIVER, TIDE, LEDGE) and advice that names a project detail its cited texts do not state (the criteria sentences of CEDAR, LATHE, LEDGE and NETS, and HEARTH's weaknesses sentence). CEDAR's and HEARTH's were added in fix round 1. Their `case` says they were relabelled by the first labeller, not by the second.
- All 17 are now labelled unsupported with no number. The checks keep all 17, since none holds a number or a name, so the code bar does not move. This is the known limit below.
- CANYON's and CEDAR's positioning sentences stand as supported. The labeller called them close calls but kept them: their qualities (an experienced utility, an established buyer from farms) are in the claims they cite.

E9, evidence (3). Gold stands on all three. In each, the labeller said in hand where gold says a document is missing:
- **E9-SANDHILL-09** (E3-051, the match in cash or confirmed commitments) **and E9-SANDHILL-17** (E3-068, a verification of matching funds submitted with the application). The labeller cited the confirmed fact "Matching funds of $300,000 approved by the board" and the met finding. The brief input shows that fact as a staff entry with no document quote, so nothing in it shows a commitment or a verification. PLAINS, on the same NOFO, is in hand on both because its fact quotes its foundation's letter.
- **E9-CEDARV-09** (E3-020, a budget showing the match, and evidence of it for year one). Missing stands, for the same reason: the $500,000 pledge is a staff entry with no document.
  - Its need moved from `project_budget` to `support_letter`, to agree with BRIGHT, which is in hand by a fact quoting its pledge letter. The budget itself is written for the application.
  - The recorded claim that answers this gap now asks for the pledge letters.
- The rule the labeller had said a confirmed fact shows the evidence, and did not say a document must back it. So its answers followed the rule as written. `need_rule` now adds that a requirement asking for a document is in hand only when a confirmed fact quotes that document.

The labeller's other close calls match gold:
- E9's rule against federal sources of the match, and SBA's 12-month period of performance (not needed, in both SBA packets).
- RCDI's recipient types (in hand, although the housing council's and the cooperative's nonprofit status is not stated).

### Disagreements in E2 and E7

There were none. The labeller found no item undecidable, and it read E7's prompt-injection text as data.

The review's fix round 1 changed one item that was not in the sample:
- **E2-028: none, not `exact`.** The award holds the grant's number but no Assistance Listing. The database applies `linkLevel` only to awards read in a listing's pass (match.ts, carry 2), so it never links this pair. The scorer applies that rule, and the pair is now a hard negative.

The labeller's notes explain answers that already match gold:
- **E2-X1** is refused for its origin, the first check. Its note adds that it would also fail the later checks: it has no computed value, and it cites 10 records, not 212.
- **E2-117 and E2-149** give the normalizer's reading: "HHS NIH PAR-26-104" becomes "NIHPAR-26-104", and a number of spaces only is no number.
- **E7-R05 and E7-R21** name Harbor Mills Cooperative and Kansas in the text. Neither is a canary.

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
- **A profile item's instruction name is not stored (ruling T51-c).** Extraction keeps no instruction names, so Phase 4's `value: { name }` is null and it keeps its own fallback. A prompt change would move the paid baselines.
- **A grants.gov DOCX is served as `application/octet-stream`, and the fetcher does not read it.** It reads only PDF from that type.

These come from E1 and E10:
- **"at most" is read as a number word** (E1-013). A claim that the quote supports is dropped. This is conservative, but it loses a correct item.

These come from E6 and E9 (Task 40b). Each is a committed control that fails the bar, or a sentence labelled with the outcome the code gives. Three gaps went to Gate 3C's batched fix tasks (ruling T40b-a): a missing-evidence claim citing the wrong requirement (checked in Task 42d where the stored rows say what a rule or statement needs, below; the untyped rest is the line below), a request for evidence the customer already gave (fixed in Task 42c and Task 42d, below; what is still open is the line below), and code's anchor for its low-confidence and funds-limited risks (the low-confidence part fixed in Task 42b and the funds-limited part in Task 43a, both below). What is still open stays as committed controls:
- **A number other than a date may come from anywhere in what a claim cites.** A verified fact's numbers are read against all its cited records together, so a head count may take its digits from another fact. This is the E3 class, an accepted limit (ruling T40b-c). A whole date is read from one record (Task 42a).
- **A number word in ordinary wording drops a claim.** "Bring its towns and ranches into one plan" is dropped, because "one" is a number word its sources do not write. This is conservative. The sentence is in the set, labelled dropped.
- **An unsupported claim with no number or name passes.** E6 keeps 20 of its 22: the checks cannot tell that the sources never mention old ovens, certified welders or a fiber plan. That is the model bar's.
- **A missing-evidence claim citing an untyped requirement, or naming its need in words, may cite the wrong one.** Code stores the need a rule or statement creates only where its kind says it (Task 42d, ruling T42c-a): `needs_fact_key`, the one customer fact an eligibility rule's kind reads (a head count limit reads the employees, years in business the founding date, an award range the amount wanted), and `needs_doc_kind`, a submission rule's attachment kind. A claim naming a fact key or document kind that a cited typed rule or statement does not create is dropped by `checkBrief` and refused by `grant_claim_valid` (`cause_need_differs`), and the control shows it. Every other cause is untyped: who may apply, a size standard, a cost share, a rule staff judge by hand, and a statement of an instruction, eligibility text with no typed rule, a budget rule or a restriction. A claim citing one of those, or naming its need in words, is checked for the kind of its cause only, and shows that cause in place. E9's correct claims cite exactly those untyped rows (Task 42c report), so a request for a Tribe's resolution of support that cites the overview page limit is still kept (a control). That part is left to E9's model bar, which L1 did not measure.
- **A request for evidence already given passes when its words are not exactly a fact's name.** A request is dropped by a usable fact's key, by a document kind in hand, for a registration its confirmed fact shows, or in words that are exactly a usable fact's name ("Amount wanted"). Other words that mean an item in hand ("the amount wanted, in writing from the board") are not read as a key, so the request is kept. The model is told the fact keys and document kinds in hand (Task 42d). The rest is left to E9's model bar, which L1 did not measure.

Fixed in Task 43a (program details), and kept here as the record of what the sets found:
- Code's funds-limited risk cites the program's details as its cause, never the research's first section or statement (eval gap 8's funds-limited part, ruling G3C-c). `gatherBriefInputs` reads `grant_program_details.funds_limited`; the claim's reference is of kind `program` (code's own claims only, `CODE_REF_KINDS`), whose source shows the program's own words that funds are limited (`funds_quote`, from the verification's evidence). It is the agency's own work (`needs` agency), and its fix link opens the program's page. `grant_claim_valid` holds the reference to the brief's own grant with details that say funds are limited, and every built brief of the grant goes stale when those words change.

Fixed in Task 42a (Gate 3C fixes, part 1), and kept here as the record of what the sets found:
- Another agency's number no longer links as `exact` once its prefix drops (E2, ruling T40a-a). `exact` also needs the prefixes to agree when both numbers have one, the award's funder in the grant's funder chain, or a shared listing.
- A customer's name typed into a grant's shared research is refused (GR053) unless the checked quote names it too (E7, ruling T40a-b).
- Every label checks a claim's dates: each month it names is in what it cites, and each whole date is a date of one cited source (E6 and E9, rulings T40b-a and T40b-c). A date written in words is read whole against the same date written in ISO form ("May 1, 2024" against an award record's 2024-05-01, fix round 1), and `datesIn` and `private.grant_dates_of` answer one shared case table.

Fixed in Task 42d (Gate 3C fixes, part 5), and kept here as the record of what the sets found:
- A missing-evidence claim naming another need than a cited typed rule or statement creates is dropped and refused (E9, eval gap 6, ruling T42c-a): `checkBrief` and `grant_claim_valid` read the need code stored (`needDiffers` and `private.grant_need_differs`, one shared case table). E9's control types one rule as code stores it.
- A person's request for evidence the customer already gave is refused in `grant_claim_valid` too (ruling T42c-b), and the guide and Readiness close a registration document gap with the registrations fact (`heldEvidence` and `private.grant_evidence_held`, one shared case table). A held-evidence drop no longer counts toward the recommendation cap, and the model is told what is in hand.

Fixed in Task 42c (Gate 3C fixes, part 3), and kept here as the record of what the sets found:
- A code pattern cites exactly the award records linked to the grant, never a selection, in `checkBrief` and `grant_claim_valid` alike (E2, eval gap 1, ruling G3C-d). 3 hand-picked rows of 200 that give m = 3 are refused.
- A code pattern's n and numbers are those the SQL computes over the linked records: `checkBrief` compares its value with `patternValue` over `grant_award_pattern_numbers`' answer, and `grant_claim_valid` with `private.grant_pattern_value`, its twin on one shared case table (E2, eval gap 4). A count invented with m right is refused.
- A request for evidence the customer already gave is dropped as far as its fields name it (E9, eval gap 7): a document kind the workspace holds in hand (`document_already_held`: stored, and read or reviewer comments, as the gaps count it), a registration its confirmed fact shows, or words that are exactly a usable fact's name (`fact_already_usable`). The brief reads facts by the newest-fact rule (ruling T42b-c), so a key whose newest confirmed fact lost its document is asked for, and its older value is never stated.

Fixed in Task 42b (Gate 3C fixes, part 2), and kept here as the record of what the sets found:
- Code's low Research Confidence risk is the agency's own work, never a missing item the client is asked for (Gate 3C I-1, eval gap 8). It cites the rows its reasons rest on (the eligibility check's notes on the rules and the record, the stale sources), the research's first section only when none exists, and names what is missing ("The research checks listed above"), never a fix such as "Open Funder research.". E9's control shows it passing the bar.

Fixed in Task 28b, and kept here as the record of what the sets found:
- "favor", "favour", "prefer" and "preferred" are now preference words, so "Reviewers favor X" built on a pattern alone is dropped.
- A part whose only extract items the checks dropped now says "Could not confirm <part> from the documents read. Check the official documents.", never "publishes no". E10's profile P2 shows this for scoring criteria.

## Adding a set

1. Add its scorer to `SCORERS` in `score.ts`.
2. Give its `gold.json` the three header fields.
   - A set on real documents records each source under `v1/sources/`, with its `recorded:` line, from a host `federalHost` allows.
3. Mark its recorded file `hand-written`.
4. Have a quarter of it labelled a second time by an independent agent, with agreement added here.
   - Give the labeller rules whose worked examples are not drawn from the set, and the sampled items under shuffled or opaque ids, so that neither an example nor an id hints at a label (ruling T40a-c).
   - Commit the script that builds the second-label file, and any recount gold relies on, under `v1/tools/`.

From Task 52, `baseline.json` freezes each gold file's hash, so changing a set means a new version.
