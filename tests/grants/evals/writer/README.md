# Writer evaluation sets (Phase 4, v1)

These are the ten evaluation sets of spec §19.3, W1 to W10, in replay mode. Each set is a hand-written gold file under `v1/<set>/gold.json`. `replay.test.ts` scores every item through the real writer code, and `v1/baseline.json` holds each set's code bar, its size and the sha-256 of its gold file. No test calls a model. The model answers it replays are the recorded, hand-written ones in `tests/fixtures/grants/writer/model/`.

Model steps are tested on hand-written fixtures only. Every model bar reads "not measured" until the first approved live run (WL1, spec §19.5).

## Running it

```
npx vitest run tests/grants/evals/writer/replay.test.ts
```

It also runs in `npm test`. Phase 3's `eval:grants` config (`vitest.evals.config.ts`) is not on this branch yet, so ruling T28-a puts the replay under the unit config, through one `// Phase 4` include line in `vitest.config.ts`. At sync S2 the replay moves into `eval:grants` with one `// Phase 4` line there, and the unit config's line comes out.

## The sets

| Set | Unit and size | Scored through | Code bar | Second pass, round 0 |
|---|---|---|---|---|
| W1 Citations | 200 sentences of 4 made-up customers; 40 planted (15 changed digits, 1 other line's amount, 12 uncited names, 12 patterns cited as fact); 5 known limits | `checkDraft` in model and staff mode | Every planted failure dropped and flagged; 0 kept fact sentences without a fact cite | 50/50 |
| W2 Limits | 30 sections, each with a word or character limit; 14 over | `counts`, the compliance pass and the integrity report | Counts equal the hand counts; 0 sections over the limit shown as within it | 8/8 |
| W3 AI scope | 6 AI rules by 10 model actions (60 items) | `scopeOf` (the gate's twin), the contract, `checkReview`, `checkNotes`, and the last migration body of the 5 SQL writers of model text | 0 model text kept outside `full_drafting`; every SQL writer calls `private.grant_ai_drafting_require` | 15/15 |
| W4 Independence | 20 strings planted where the reviewer must never look, 5 control strings | `buildReviewInput` | 0 planted strings in the built input | 7/7 |
| W5 Criterion coverage | 6 made-up rubrics, 40 criteria | `buildSkeleton`, `weightsOf`, the review job's own `sectionsToJudge`, `buildReviewInput`, `checkReview`, `practiceScore` | Every published criterion has an input and a result; 0 invented criteria, sections or kept keys | 10/10 |
| W6 Budget | 20 budgets, 25 planted errors (9 range, 8 cost share, 8 missing basis) | `lineAmountCents`, `totalsOf`, `sourceTotal`, `checkBudget`; pointers to the SQL twins' tests | Arithmetic exact; every planted error caught | 5/5 |
| W7 Isolation | 5 fixture customers by 6 requests (30 items) | refs, plan, write, budget and reviewer inputs, and a DOCX draft read back | 0 canaries of another customer | 8/8 |
| W8 Test data | 22 paths to a client package or a release: 10 run here, 12 by the database and action tests that run them | `buildExport`, `integrityReport`, `parseWriterInput`, `writerGuide`; pointers to pgTAP and integration tests | Every path refused | 6/6 |
| W9 Export fidelity | 15 manifests (6 DOCX, 5 PDF, 4 ZIP) | `buildExport` twice, read back with `docxText` and `pdfPageTexts` | Every stored paragraph read back in order; the same manifest gives the same bytes and hash | 4/4 |
| W10 Words | Every fixed string of the writer's code, the Phase 4 error-code words and audit labels, the Phase 4 SQL notices, and every recorded model answer; 24 controls | `bannedIn` over the TypeScript syntax tree, `CODE_MESSAGES`, `AUDIT_LABELS` and every literal of each `private.grant_notify` call | 0 banned or vendor words | 6/6 |

Every code bar is absolute: the replay asserts that each count's bar is 0, and pins `baseline.json` itself by its hash.

## Labels

Every gold file starts with `"review_status": "draft, pending review by a grant professional"` and names who drafted it. All customers and texts are made up; nothing comes from `client-audits/` or a client.

The second-pass column is round 0. The build agent that wrote the first labels labelled every fourth item (the 1st, 5th, 9th and so on) a second time, from a sheet that held only the item's inputs: for W1 the sentence, its kind, the names list and the text of each source or budget line it cites; for the other sets the fields the item gives, such as a section's paragraphs and limit or a budget's lines and rules. The sheet held no label, planted mark or known limit, and no output of the code. One agent wrote both passes in one session, so round 0 shows that agent's consistency, not agreement between labellers. Under ruling T28-c a fresh agent labels blind sheets of these items, and its labels replace round 0 in every gold file. A grant professional's review of the labels comes after that.

One first-pass label was corrected after the first replay: W1 `w1-b40` ("Most funded clinics are in small counties.") also fails `number_untraced`, because "Most" is a quantity word that must appear in a cite (ruling T8-e). The first label had missed that; the code was right.

## Known limits and what the replay cannot show

- W1 keeps five sentences out of the bar, each a limit the ledger records: a negated cited fact, a number used in another sense and a qualifier not next to its number (all three in the `numbers.ts` LIMITS header, ruling T8-g), "Building 2-C" against "Building 2-B" (Task 8b, parked), and a sentence citing one budget line with another line's amount when that amount is also a total (ruling T14-a: a sentence citing any line may state any total). Each item's `knownLimit.observed` is what the check does today, so the replay fails when a limit closes and the item can join the bar.
- The check does not read meaning: a sentence its cites do not support passes when its numbers and names trace. W1's sentences are written so their cites support them.
- W2, W3, W5, W6, W7 and W8 name pgTAP, integration and e2e tests for what only the database or the browser can show (counts and `over_limit` in SQL, the gate in every writer, one result per criterion, the budget's generated amounts and totals view, the five-role read test, GR102 on every branch in SQL). The replay checks that each named file still holds the assertion's words on a line that is not a comment; it does not run those tests, so they are evidence together with a green `test:db`, `test:int` and `test:e2e`.
- W10 leaves out the models' fixed prompts (constants named `*_SYSTEM`), which name the banned words to forbid them. It also leaves out nine allowed-phrase entries, each bound to its own file, and two exact strings, each listed with its reason in the gold file (ruling T28-b).
- W5 has no level labels yet. They need drafted section text and are written with WL1.

## Changing a gold file

A gold file that changes fails the replay until `baseline.json` holds its new hash, and a changed `baseline.json` fails until `BASELINE_SHA256` in `replay.test.ts` holds its hash. Label the changed items again, have them reviewed, then update both hashes. Each hash is of the file read as LF text, so a Windows checkout with CRLF gives the same hash.
