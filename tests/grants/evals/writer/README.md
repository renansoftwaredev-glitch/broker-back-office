# Writer evaluation sets (Phase 4, v1)

These are the ten evaluation sets of spec §19.3, W1 to W10, in replay mode. Each set is a hand-written gold file under `v1/<set>/gold.json`. `replay.test.ts` scores every item through the real writer code, and `v1/baseline.json` holds each set's code bar, its size and the sha-256 of its gold file. No test calls a model. The model answers it replays are the recorded, hand-written ones in `tests/fixtures/grants/writer/model/`.

Model steps are tested on hand-written fixtures only. Every model bar reads "not measured" until the first approved live run (WL1, spec §19.5).

## Running it

```
npx vitest run tests/grants/evals/writer/replay.test.ts
```

It also runs in `npm test`. Phase 3's `eval:grants` config (`vitest.evals.config.ts`) is not on this branch yet, so ruling T28-a puts the replay under the unit config, through one `// Phase 4` include line in `vitest.config.ts`. At sync S2 the replay moves into `eval:grants` with one `// Phase 4` line there, and the unit config's line comes out.

## The sets

| Set | Unit and size | Scored through | Code bar | Second pass |
|---|---|---|---|---|
| W1 Citations | 200 sentences of 4 made-up customers; 40 planted (16 changed digits, 12 uncited names, 12 patterns cited as fact); 4 known limits | `checkDraft` in model and staff mode | Every planted failure dropped and flagged; 0 kept fact sentences without a fact cite | 50/50 |
| W2 Limits | 30 sections, each with a word or character limit; 14 over | `counts`, the compliance pass and the integrity report | Counts equal the hand counts; 0 sections over the limit shown as within it | 8/8 |
| W3 AI scope | 6 AI rules by 10 model actions (60 items) | `scopeOf` (the gate's twin), the contract, `checkReview`, `checkNotes`, and the last migration body of the 5 SQL writers of model text | 0 model text kept outside `full_drafting`; every SQL writer calls `private.grant_ai_drafting_require` | 15/15 |
| W4 Independence | 20 strings planted where the reviewer must never look, 5 control strings | `buildReviewInput` | 0 planted strings in the built input | 7/7 |
| W5 Criterion coverage | 6 made-up rubrics, 40 criteria | `buildSkeleton`, `weightsOf`, `buildReviewInput`, `checkReview`, `practiceScore` | Every published criterion has an input and a result; 0 invented criteria, sections or kept keys | 10/10 |
| W6 Budget | 20 budgets, 25 planted errors (9 range, 8 cost share, 8 missing basis) | `lineAmountCents`, `totalsOf`, `sourceTotal`, `checkBudget` | Arithmetic exact; every planted error caught | 5/5 |
| W7 Isolation | 5 fixture customers by 6 requests (30 items) | refs, plan, write, budget and reviewer inputs, and a DOCX draft read back | 0 canaries of another customer | 8/8 |
| W8 Test data | 22 paths to a client package or a release | `buildExport`, `integrityReport`, `parseWriterInput`, `writerGuide`; pointers to database and action tests; SQL guards | Every path refused | 6/6 |
| W9 Export fidelity | 15 manifests (6 DOCX, 5 PDF, 4 ZIP) | `buildExport` twice, read back with `docxText` and `pdfPageTexts` | Every stored paragraph read back in order; the same manifest gives the same bytes and hash | 4/4 |
| W10 Words | Every fixed string of the writer's code and every recorded model answer; 24 controls | `bannedIn` over the TypeScript syntax tree | 0 banned or vendor words | 6/6 |

## Labels

Every gold file starts with `"review_status": "draft, pending review by a grant professional"` and names who drafted it. All customers and texts are made up; nothing comes from `client-audits/` or a client.

One build agent, the Task 28 implementer, wrote every gold file and made both labelling passes. For the second pass, every fourth item (the 1st, 5th, 9th and so on) went to a sheet that held the item and what the code reads, with no label, planted mark or known limit, and was labelled again from that sheet. The agent had written the first labels in the same session, so the two passes are not independent. The agreement column above is agent agreement (one agent, two blind passes), not agreement between people. A grant professional's review of the labels replaces it.

One first-pass label was corrected after the first replay: W1 `w1-b40` ("Most funded clinics are in small counties.") also fails `number_untraced`, because "Most" is a quantity word that must appear in a cite (ruling T8-e). The first label had missed that; the code was right.

## Known limits and what the replay cannot show

- W1 keeps four sentences out of the bar, each a limit the ledger records: a negated cited fact and a number used in another sense (both in the `numbers.ts` LIMITS header, ruling T8-g), a qualifier not next to its number (same header), and "Building 2-C" against "Building 2-B" (Task 8b, parked). Each item's `knownLimit.observed` is what the check does today, so the replay fails when a limit closes and the item can join the bar.
- W2, W3, W5, W7 and W8 name pgTAP, integration and e2e tests for what only the database or the browser can show (counts and `over_limit` in SQL, the gate in every writer, one result per criterion, the five-role read test, GR102 in SQL). The replay checks that each named file still holds the assertion's words; it does not run those tests.
- W8 lists four SQL guards no test reaches yet: `grant_export_create` and the release check on a live proposal over fixture research or a fixture grant, and `grant_export_store_begin` and `grant_export_store` on a package whose proposal is not live. The replay checks that each function's last definition still raises GR102 on its data origin.
- W10 leaves out the models' fixed prompts (constants named `*_SYSTEM`), which name the banned words to forbid them, and two allowed phrases and two exact strings, each listed with its reason in the gold file.
- W5 has no level labels yet. They need drafted section text and are written with WL1.

## Changing a gold file

A gold file that changes fails the replay until `baseline.json` holds its new hash. Label the changed items again, have them reviewed, then put the new sha-256 in `baseline.json`. The hash is of the file read as LF text, so a Windows checkout with CRLF gives the same hash.
