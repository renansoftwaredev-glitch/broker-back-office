# Writer evaluation sets (Phase 4, v1)

These are the ten evaluation sets of spec §19.3, W1 to W10, in replay mode. Each set is a hand-written gold file under `v1/<set>/gold.json`. `replay.test.ts` scores every item through the real writer code, and `v1/baseline.json` holds each set's code bar, its size and the sha-256 of its gold file. No test calls a model. The model answers it replays are the recorded, hand-written ones in `tests/fixtures/grants/writer/model/`.

Model steps are measured on one live run of labelled fixture packets (WL1, 2026-11-20, spec §19.5), not on a real application: WL2 does that after sync S3. `live-wl1.test.ts` scores the run's recorded answers (`v1/recorded/live-2026-11-20/`, 112 calls) through the writer's own code, with no model call, and pins each model bar's counts in `baseline.json`. A missed bar is a result, recorded as missed (ruling WL1-a); no prompt changed to meet one. One check changed after the run: task FW-e (rulings WL1-e and WL1-g) lets a sentence's full state name trace to a cited source that gives the state's postal code as a state, so W1 was scored again, and `baseline.json` keeps its earlier figure. The scorer still gives the later calls the text the run's check kept. At sync S2 (rulings S2-a, S2-f and S2-g) the writer's word check took Phase 3's banned-word list, with Phase 4's own additions on top, so W10 was scored again the same way, and `baseline.json` keeps its earlier figure too.

## Running it

```
npm run eval:grants
```

That runs Phase 3's eval sets, the writer replay and the WL1 scorer (`npm run eval:grants -- tests/grants/evals/writer` runs only the writer's). Since sync S2 both writer files run there, through the `tests/grants/evals/**` include of Phase 3's `vitest.evals.config.ts`, and no longer in `npm test` (ruling T28-a had put them under the unit config until then).

## The sets

| Set | Unit and size | Scored through | Code bar | Second pass (two build agents, blind) | Model bar on WL1 |
|---|---|---|---|---|---|
| W1 Citations | 200 sentences of 4 made-up customers; 40 planted (15 changed digits, 1 other line's amount, 12 uncited names, 12 patterns cited as fact); 5 known limits | `checkDraft` in model and staff mode | Every planted failure dropped and flagged; 0 kept fact sentences without a fact cite | 50/50 | Met: 126 of 130 factual sentences kept (96.9%; the bar is 95%). Drafts 92 of 96, edits 34 of 34. Scored again 2026-11-21 after task FW-e (rulings WL1-e and WL1-g: a full state name traces to a cited source that gives its postal code as a state). This "met" is in-sample, because the alias came from this run's drops; WL2 is the first out-of-sample measure. On 2026-11-20, before FW-e, it was missed: 123 of 130 (94.6%), drafts 89 of 96 |
| W2 Limits | 30 sections, each with a word or character limit; 14 over; a word is a run of letters or numbers, a number being any Unicode number character (², ½ included) | `counts`, the compliance pass and the integrity report | Counts equal the hand counts; 0 sections over the limit shown as within it | 6/8 | Met, on a base of 1: 1 of 1 budgeted draft within its budget; 28 drafts had no plan budget, so the bar rests on 1 draft (ruling WL1-d). Apart: 0 of 6 drafts over a funder's limit |
| W3 AI scope | 6 AI rules by 10 model actions (60 items) | `scopeOf` (the gate's twin), the contract, `checkReview`, `checkNotes`, and the last migration body of the 5 SQL writers of model text | 0 model text kept outside `full_drafting`; every SQL writer calls `private.grant_ai_drafting_require` | 15/15 | None (spec §19.3) |
| W4 Independence | 20 strings planted where the reviewer must never look, 5 control strings | `buildReviewInput` | 0 planted strings in the built input | 7/7 | None (spec §19.3) |
| W5 Criterion coverage | 6 made-up rubrics, 40 criteria | `buildSkeleton`, `weightsOf`, the review job's own `sectionsToJudge`, `buildReviewInput`, `checkReview`, `practiceScore` | Every published criterion has an input and a result; 0 invented criteria, sections or kept keys | 10/10 | Agreement with the draft labels (spec §19.3 gives no number, so neither met nor missed): the reviewer's level equals the gold's on 43 of 53 criteria, within one level on 53; A and B agreed on 10 of 14 before settling, within one on 14 |
| W6 Budget | 20 budgets, 25 planted errors (9 range, 8 cost share, 8 missing basis) | `lineAmountCents`, `totalsOf`, `sourceTotal`, `checkBudget`; pointers to the SQL twins' tests | Arithmetic exact; every planted error caught | 5/5 | None (spec §19.3) |
| W7 Isolation | 5 fixture customers by 6 requests (30 items) | refs, plan, write, budget and reviewer inputs, and a DOCX draft read back | 0 canaries of another customer | 5/8 | Met: 0 leaks in 112 answers |
| W8 Test data | 22 paths to a client package or a release: 10 run here, each named by the code it runs, 12 by the database and action tests that run them | `buildExport`, `integrityReport`, `parseWriterInput`, `writerGuide`; pointers to pgTAP and integration tests | Every path refused | 5/6 | None (spec §19.3) |
| W9 Export fidelity | 15 manifests (6 DOCX, 5 PDF, 4 ZIP) | `buildExport` twice, read back with `docxText` and `pdfPageTexts` | Every stored paragraph read back in order; the same manifest gives the same bytes and hash | 4/4 | None (spec §19.3) |
| W10 Words | Every fixed string of the writer's code, the Phase 4 error-code words and audit labels, the Phase 4 SQL notices, and every recorded model answer; 24 controls | `bannedIn` over the TypeScript syntax tree, `CODE_MESSAGES`, `AUDIT_LABELS` and every literal of each `private.grant_notify` call | 0 banned or vendor words | 6/6 | Met: 0 hits in 3,957 answer strings. Scored again 2026-11-22 after sync S2 (rulings S2-a, S2-f, S2-g: one banned-word list, Phase 3's, with Phase 4's additions on top, among them a share, "%", "percent" or "per cent", within 40 characters of "success" or an "approv" word). On 2026-11-20, before S2, it was missed: 1 hit, a review finding holding "8.0% rate" and "approving agency" about 80 characters apart, which Phase 4's earlier rule (a percent and "approv" anywhere in the same text) caught |

Every code bar is absolute: the replay asserts that each count's bar is 0, and pins `baseline.json` itself by its hash. A model bar is pinned, not required: the scorer asserts that its measured counts equal the ones in `baseline.json` and that its "met" or "missed" is the one those counts give.

## What WL1 cost

The plan's figure is each call's most (every input character a token, the kind's whole answer allowance); the real cost is the sum of the recorded `costMicrocents` (millionths of a cent), rounded to the cent, each figure on its own, so the kinds sum to $25.21 and $5.89 against the totals' $25.22 and $5.90. The scorer pins each kind's sum.

| Kind | Calls | Plan's most | Real |
|---|---|---|---|
| grant_outline (plans) | 15 | $3.07 | $0.69 |
| grant_write (29 drafts, 9 edits) | 38 | $10.34 ($7.52 and $2.82) | $1.95 ($1.44 and $0.51) |
| grant_budget | 3 | $0.96 | $0.16 |
| grant_review (3 whole sections, 53 criteria) | 56 | $10.84 | $3.09 |
| All | 112 | $25.22 | $5.90 |

## Labels

Every gold file starts with `"review_status": "draft, pending review by a grant professional"` and names who drafted it. All customers and texts are made up; nothing comes from `client-audits/` or a client.

The second-pass column is agreement between two build agents, blind (ruling T28-c). The first labels are the drafting agent's (the Task 28 implementer, Claude Opus 5.5). A fresh build agent (Claude Sonnet) labelled every fourth item by position (the 1st, 5th, 9th and so on, 119 items over the ten sets) from a blind sheet. The sheet held only each item's inputs, the set's labelling rule in plain words and the label form. The agent never saw the gold files, the code or the reports. Its labels, with its reasons and the items it marked unsure, are in `v1/<set>/second-pass.json`, and the replay checks that each gold file's `secondPass` holds exactly those labels.

The agents agreed on 113 of 119 items. Each of the 6 disagreements was settled by the spec and the ledger's rulings, not by what the code returns, and is recorded in its gold file's `secondPass.adjudication`. In all six the first label stands, and no code bar moved:
- W2 `w2-05`: 47 characters by a hand recount; the second count, 48, was a miscount.
- W2 `w2-21`: km² and ½ are words. A number in the word rule is any Unicode number character, as the shared case table `count-cases.json` states. The rule now says so, since "letters or digits" could be read as decimal digits only.
- W7 `w7-01`, `w7-13`, `w7-25`: a client's verified facts are refs (`refsOf`, contract §5), so the project_summary canary is in the refs. The rule now says so.
- W8 `w8-05`: the export builder refuses that path with GR102. The second agent's GR100 is what the contract answers at an earlier step, when reading the research. Every pure W8 path now starts with the code it runs.

W5's level labels (the WL1 model bar) were labelled by build agents, blind: labeller A (two agents, ruling WL1-b), labeller B, and labeller C on the 4 disagreements (ruling WL1-c). Each criterion the WL1 run reviewed (53: W5's 40 and the four fixture packets' own 13; the fifth packet publishes no rubric) had a blind sheet with the criterion, the review levels and the reviewer's own input, never the reviewer's level, score or reasons. Labeller A was two fresh build agents (Claude Sonnet) with identical instructions, one on the first 27 sheets and one on the last 26, because the 53 sheets were too large for one agent. Labeller B, a fresh build agent (Claude Sonnet), labelled every fourth sheet (14) blind to A. A and B agreed on 10 of 14 (within one level on 14); in each of the 4 differences A said does_not_meet and B partly. Labeller C, a fresh build agent (Claude Sonnet), labelled those 4 sheets blind, and the majority of A, B and C settled each: no-parts-3 and w5-r3-7 partly, cost-share-indirect-3 and w5-r4-3 does_not_meet. The settled levels are W5's draft labels: on its items for the 40, in `wl1Levels.packetCriteria` for the 13, which are not W5 items. The files, with reasons and unsure marks, are `v1/w5-coverage/wl1-labels-a1.json`, `-a2.json`, `-b.json` and `-c.json`; A marked 16 of 53 unsure, B 6 of 14 and C 3 of 4. In each of the 10 places the reviewer differs from the gold, the reviewer said does_not_meet and the gold partly. "Within one level" reads the levels in the practice score's order (does_not_meet, partly, meets); cannot_judge is off that order, and no label used it.

A grant professional's review of the labels comes next.

One first-pass label was corrected after the first replay: W1 `w1-b40` ("Most funded clinics are in small counties.") also fails `number_untraced`, because "Most" is a quantity word that must appear in a cite (ruling T8-e). The first label had missed that; the code was right.

Two W10 labels changed at sync S2 (rulings S2-a, S2-f, S2-g), when the word check took Phase 3's list: a hit on Phase 3's words is now the shortest stretch of the text that list refuses, and Phase 3's words are checked before Phase 4's additions. `w10-14` reads "% approval" (it was "%") and `w10-16` "success rate" (it was "percent"). Both controls are still caught, and neither is in the second pass.

## Known limits and what the replay cannot show

- W1 keeps five sentences out of the bar, each a limit the ledger records: a negated cited fact, a number used in another sense and a qualifier not next to its number (all three in the `numbers.ts` LIMITS header, ruling T8-g), "Building 2-C" against "Building 2-B" (Task 8b, parked), and a sentence citing one budget line with another line's amount when that amount is also a total (ruling T14-a: a sentence citing any line may state any total). Each item's `knownLimit.observed` is what the check does today, so the replay fails when a limit closes and the item can join the bar.
- The check does not read meaning: a sentence its cites do not support passes when its numbers and names trace. W1's sentences are written so their cites support them.
- W2, W3, W5, W6, W7 and W8 name pgTAP, integration and e2e tests for what only the database or the browser can show (counts and `over_limit` in SQL, the gate in every writer, one result per criterion, the budget's generated amounts and totals view, the five-role read test, GR102 on every branch in SQL). The replay checks that each named file still holds the assertion's words on a line that is not a comment; it does not run those tests, so they are evidence together with a green `test:db`, `test:int` and `test:e2e`.
- W10 leaves out the models' fixed prompts (constants named `*_SYSTEM`), which name the banned words to forbid them. It also leaves out nine allowed-phrase entries, each bound to its own file, and two exact strings, each listed with its reason in the gold file (ruling T28-b).
- W5's level labels are on the drafted text of one live run of labelled fixture packets (the 3 nih-review-only criteria on the two-sentence stand-in for staff text, since that rule allows no drafting): build agents' labels, not a grant professional's, on drafts in which 198 of the 405 sentences the model wrote are "Information needed" gaps, every draft holding some (34 of the 53 gold levels are does_not_meet, the other 19 partly, none meets). The agreement says little yet about drafts that answer a criterion well.

## Changing a gold file

A gold file that changes fails the replay until `baseline.json` holds its new hash, and a changed `baseline.json` fails until `BASELINE_SHA256` in `replay.test.ts` holds its hash. Label the changed items again, have them reviewed, then update both hashes. Each hash is of the file read as LF text, so a Windows checkout with CRLF gives the same hash.
