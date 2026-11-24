# FR-6 report: E4's live bar and E3's match rule (ruling FR-bc)

Status: done; **E4 still fails** (2 added against 0). Commits: `3e68dd96` (fix), `219a5318` (test), `8e1aed43` (docs). Nothing pushed. progress.md not touched.

## The cause

`extract-2` defined a criterion as "a criterion applications are reviewed or scored on" (prompts/extract.ts PART_WORDS) and said nothing about what is not one. L1's three additions are each something applications are "reviewed on": NIH's lead-in plus its funding-decision list, SBA's "reviewed for sufficiency ... 13 CFR Part 130", and SBA's screening sentence, which the NOFO itself numbers 5.2.1 under "Evaluation Criteria". The criterion value form also sets `scored: true` unless the section says otherwise, so all three read as scored criteria. E4's gold note uses the same broad words ("reviewed or scored on"), but its lists show the narrower reading: review criteria and named factors, not process lines.

## The prompt diff (`extract-2` to `extract-3`)

- `PROMPT_VERSION` "extract-3". The extract cache key and the support key (which carries `extract_prompt_version`) both change, so no cached answer is reused.
- PART_WORDS.criterion: "a named item that reviewers, or the official who selects awards, score, weigh or rank applications on: a criterion, a sub-criterion or a factor, with its points or weight where the section states them".
- Rule 6, added after the cost-share contrast: `"B. Quality of the Project Design (up to 25 points)" is a criterion. These are never a criterion: a sentence that introduces a list ("Applications will be evaluated on the criteria below:"), whose listed items are each a criterion only if they are one on their own; a statement of how review or selection works: who reviews, in what order, or that applications are checked against the program's rules ("A panel of outside experts will review each application"); and a screening step for eligibility or completeness, even under a criteria heading ("Staff will check each application for completeness before review"), which is an eligibility or submission_rule item if it states a rule, and otherwise no item.`
- "the official who selects awards" is there to keep DOE's program policy factors and USDA's administrator points, which gold lists.
- Tests: research-prompts.test.ts pins `extract-3`, the definition and rule 6's three exclusions, and checks that no eval NOFO sentence is in the prompt. The integration pin in extract-section.test.ts moved to `extract-3` (not run: it needs the local database).

## The code check and its gold sweep

Tried, then removed. The rule: a criterion item whose text or quote ends in ":", "following" or "as follows", or whose words before its first colon say "the following" or "as follows".
- Gold sweep: 0 of E4's 75 criteria (quote and statement), 0 of E3's 3 rubric items (E3-143, -208, -209, all `reviewer_guidance`). 5 E3 requirements of other parts would match (E3-015, -066, -074, -165, -207), and the check was criterion-only. 0 criterion items in the recorded fixtures (e1 12, e4 88, e10 5). Of L1's 95 criterion items, it caught 1, NIH's lead-in.
- On the rerun it dropped a gold criterion: NIH's Protections for Human Subjects, quoted "...according to the following five review criteria: 1) risk to subjects, ..." (E4-042). So it is not safe. Commit 1 was amended before commit 2 to take it out (HEAD, unpushed), so the three commits stay as briefed. Without it, the rerun finds 68 criteria; with it, 67.

## E3 under each match reading

Spec §17.3 and gold define no match. The rule is the scorer's (Task 54). README "How a model item is matched to gold" now gives the rule, its reasons and the strict figure. `found_strict` and `recall_strict_pct` are in E3's baseline detail.
- Scored rule (one shared run of at least half of gold's quote, or the model's whole quote): **197 of 215, 91.6%, pass**.
- Strict (`strictQuote`: one quote holds the other whole): **191 of 215, 88.8%, fail** (194 needed).
- The 6 between, each read: E3-010, -054 and -063 differ only by gold's list label; E3-015 and -030 by a lead-in on one side; E3-206 quotes the next sentence ("This information ... not to exceed 35 pages", the technical proposal). All 6 state gold's requirement.
- Also seen: 5 requirements found only through a model quote wholly inside gold's and under half of it (E3-105, -114, -140, -165, -179). They count under both readings, and on reading they are the same requirement.

## The rerun

- Folder `tests/grants/evals/v1/recorded/live-2026-11-24-fr6/`, marked `live 2026-11-24, rerun fr6`: 9 extract and 9 support answers on `extract-3` and `support-1`.
- Sections: E4's 8 (`--only e4`) and `sba-sbdc-kansas-2027#1`, which held L1's "sufficiency" item. These 9 are every section of E4's NOFOs where L1 wrote a criterion.
- New script options: `--only <sets or section keys>` (extract and support only, and an unknown name is refused) and `--tag <name>` (folder `live-<date>-<name>`, mark `live <date>, rerun <name>`). `readLive` accepts the rerun mark. `scoreLive(live, sets, { e4 })` scores E4 on the rerun. The baseline and replay tests read `RERUNS.e4`.
- **Spend: $1.7972 (179,724,800 microcents) of the $3.00 cap.** The whole rerun's worst case was $4.87, so it ran as three invocations, each with its budget set to what was left of the cap. Per-call worst-case stops stayed on throughout:
  1. budget 300 cents, 5 sections, $0.8954;
  2. budget 210, 3 sections, $0.6504;
  3. budget 145, 1 section, $0.2515.
- **E4: 2 added against 0, both published, a fail.** 68 of 75 gold criteria found (L1 64). 70 model criteria, all kept. The strict reading gives the same 2 added and 67 found.
  - L1's three are gone. SBA #1 has no criterion, SBA #8 lists 5.2.2 and 5.2.3 only, and NIH's lead-in is no item.
  - Remaining: NIH #10 "Scientific and technical merit of the proposed project as determined by scientific peer review." and "Relevance of the proposed project to program priorities." These are two of NIH's three funding-decision considerations, now listed one by one.
  - Cause: `extract-3`'s own words. The lead-in rule judges each listed item on its own, and the definition counts what "the official who selects awards" weighs. Gold counts DOE's selection factors (program policy factors) and not NIH's funding-decision considerations. That needs a ruling before a next prompt. A candidate rule: what a funding decision weighs after review (the review's result, the funds available, program priorities or balance) is a statement of how selection works, unless the section names it a criterion or factor.
- Gold, thresholds and L1's folder are unchanged.

## Runs

- Changed unit files: 63 of 63.
- `npm run eval:grants`: 101 passed, 5 skipped.
- Typecheck and eslint on the changed files: clean.
- `npm test`: 13,855 of 13,858. The 2 demo-safety (P5) failures are known. `funding/statement-server.test.ts` B16 timed out at 5 s under load and passes alone (25 of 25).

## Concerns

- E4 still fails. Fixing it needs a ruling on the DOE and NIH line, then about $0.20 to $2 more of paid calls, depending on how many sections are rerun.
- E3 and E10 baselines are L1's `extract-2` answers, while the code now sends `extract-3`. With the rerun's 9 sections swapped in, E3 finds 192 of 215 (89.3%, under the bar). The 7 lost are E3-005, -013, -014, -028, -030, -075 and -186, none of them criterion or screening statements, and 2 were gained. One sample per prompt cannot separate the prompt from run-to-run variance. E3's own calls need a rerun on `extract-3`.
- E3's pass rests on the scored rule. The strict reading fails it by 3.
- Rule 6's positive example uses ED's criterion name "Quality of the Project Design" (gold E4-011 scores it as "C. ... (up to 20 points)"). It can help recall and cannot raise the added count. A neutral name would be cleaner in the next prompt version.
- The rerun covered 9 of 26 sections of E4's NOFOs.

## Round 2

Ruling FR-bd. Commits: `08f9370f` (prompt, `extract-4`), `d3ac1384` (rerun and scores), `4ad280d6` (docs). Nothing pushed. progress.md not touched. The L1 and fr6 folders are not touched.

### The prompt (`extract-4`)

- Rule 6 adds: "anything a funding decision weighs after review (the review's result, the funds available, program priorities or balance), unless the section itself names it a criterion or a factor ("Funding decisions will also weigh the funds available and program balance" is not a criterion; "Selection factors: the degree to which the project serves rural areas" is)".
- The positive example is now "B. Readiness to Start (up to 25 points)". It no longer uses ED's "Quality of the Project Design", and no eval notice holds the new wording.
- Tests pin `extract-4` and the new rule, and check that "Quality of the Project Design" and "program policy factors" are not in the prompt.

### The run (`live-2026-11-24-fr6r2`, mark `live 2026-11-24, rerun fr6r2`)

- **Calls.** Every extract call L1 made (38), with support (36: one section had no gating item) and infer (10). No brief.
- **Script.** `--only` now also takes a document (a NOFO id or `e10/P<n>`), and runs infer on each document whose sections are all named. No `--no-brief` option was needed, because `--only` never runs briefs.
- **Bug found and fixed in the run.** `wholeDocSections` compared section objects from two `sectionsOf` calls by identity, so batch 1 ran no infer. A test now drives `main`, and the comparison uses section keys. The missing infer calls ran later with `--resume`, and no extract was asked twice.
- **Failed calls.** Two calls failed with AI_BAD_OUTPUT: NSF #2 extract, then NSF infer. Both were retried and succeeded. The script now adds a failed call's billed cost to `spent` and prints it (new test).
- **Batches.** Seven invocations, each with the budget left of the $10.00 cap. Per-call worst-case stops stayed on.

### Spend

- **$7.4566 recorded** (745,656,400 microcents, 84 answers).
- **Failed calls: at most $0.5890 more.** NSF #2 extract was not recorded then, so it is counted at its worst case, $0.4490. NSF infer was printed as billed $0.14, rounded up.
- **Total: at most $8.0456 of $10.00.** FR-6 in all (round 1 $1.7972): at most $9.8428.

### The bars on `extract-4`

- **E3: 190 of 215, 88.4%, against at least 90%: fail.** The strict reading gives 189 (87.9%), also a fail. The README defines the scored rule: a quote's start and end are a labeller's choice (list labels, lead-ins, the next sentence), so one shared run of at least half of gold's quote, or the model's whole quote, points at the same statement. Only E3-206 lies between the readings.
  - 13 lost against L1: E3-005, -008, -009, -013, -014, -026, -028, -030, -033 (ED), -112 (NIH appeals), -143 (NSF preference after merit review), -165 and -167 (DOE). 6 gained: E3-154 to E3-159.
  - The model wrote no item for any of the 13. Items fell from 1,164 to 1,076, and ED #2 from 49 to 35.
  - Five (E3-005, -013, -014, -028, -030) were also lost on `extract-3`, so the longer rule 6 is the likely cause.
  - E3-112 and E3-143 are review or selection statements that the new rules may have pushed out of every part.
  - Proposed, not made: tell rule 6 that a non-criterion statement still goes under its own part when it states a rule. That needs a ruling and a full rerun (about $8).
- **E4: 0 added against 0: pass.** 70 of 75 found. NIH's two funding-decision items are gone.
  - The model listed 22 DOE unweighted sub-criteria, all in section 7. Gold's E4 note says the bar "must map those sub-items to their parent before counting added requirements". `e4Bar` now does this: an unmatched item whose nearest gold quote before it is a criterion with a `weight_pct` (only DOE's 8) goes to `sub_criteria_mapped` (22).
  - Without the mapping: 22 added. The strict reading gives the same 0 and 70.
  - TDD: a sub-criterion under DOE is mapped, and an unmatched item under ED is still added.
- **E10: 0 of 56 fact rows against 0: pass.** 37 restate their quote and 19 were confirmed by the support check.
- E1, E6, E7 and E9 are unchanged: still not measured, with L1's reasons. E2 and E5 have no model bar.

### Runs

- Changed unit files: 51 of 51.
- `npm run eval:grants`: 102 passed, 5 skipped.
- Typecheck and eslint on the changed files: clean.
- `npm test`: 13,859 of 13,861. Only the 2 known demo-safety (P5) failures.

### Concerns

- E3 fails on the final prompt, by 4 under the scored rule and by 5 strict. Fixing it needs a ruling and about $8.
- E4's pass depends on the parent mapping, which is grounded in gold's E4 note but was written in this round. A DOE item between the last weighted criterion and the first program policy factor would be mapped to Workplan. fr6r2 has none there.
- Each bar on `extract-4` rests on one run.
- The cost of NSF #2's first failed extract is an upper bound, not the real figure.
- The integration pin (`extract-4`) was not run: it needs the database.

## Round 3

Ruling FR-be, the last iteration. Commits: `a0acda8b` (prompt, `extract-5`), `06fdb3d0` (rerun, scores, README), `a55e8e1a` (docs, sections 2, 3 and 9). Nothing pushed. progress.md and the earlier live folders are not touched.

### Diagnosis (no cost)

The 13 requirements that `extract-2` found and `extract-4` missed:
- **By NOFO.** ED 9 (E3-005, -008, -009, -013, -014, -026, -028 in ED #2; -030 in #1; -033 in #3), NIH 1 (-112, #10), NSF 1 (-143, #2) and DOE 2 (-165 #2, -167 #1). USDA and SBA lost none.
- **By part (gold).** budget_rule 2, restriction 4, eligibility 3, application_instruction 1, submission_rule 1, priority 1 and reviewer_guidance 1. No single part.
- **By wording.** In ED, award estimates, the project period, eligibility details and the intergovernmental review rule. In review sections, statements that are not criteria (appeals of peer review, a preference after merit review).
- **The cluster.** Against L1, the 11 sections holding criteria wrote 20% fewer non-criterion items (370 to 295): 10 lost, 0 gained. The 17 sections without criteria wrote 605 to 575: 3 lost, 6 gained, which is noise both ways.
- **ED #2** (award info, eligibility and 15 criteria in one window). The criteria stayed at 15 on every prompt, while the other items fell 34 → 27 → 20 (`extract-2`/-3/-4). Five of its losses recur on `extract-3` and `extract-4`.
- **NIH #10.** Its restriction and its 2 application instructions went to 0 on `extract-4`.
- **Not length.** No answer reached 16,000 tokens. Only NSF #2 came near 60 items (59), and it lost 1.
- **Cause found.** Rule 6's never-a-criterion list (`extract-3` and -4) said where only the screening step goes, so in sections holding criteria the model listed less of everything else.

### The fix (`extract-5`)

Rule 6 adds: "Any of these that states a rule is still an item of its own part (an appeal limit is a restriction, a preference after review is reviewer_guidance), and a section that holds criteria still gets an item for every other statement it makes, as any section does." Tests pin `extract-5` and the sentence.

### The run (`live-2026-11-24-fr6r3`, mark `live 2026-11-24, rerun fr6r3`)

- **Calls.** E3's and E4's 28 sections, extract and support. E10's 4 profiles too, since its extract prompt changed. No infer and no brief.
- **New option.** `--no-infer`, test first.
- **Answers.** 32 extract and 31 support, in 4 invocations by document, each with the budget left. No call failed.
- **Spend.** $5.9646 (596,460,400 microcents) of $8.00. FR-6 in all: at most $15.81.

### The bars on `extract-5`

- **E3: 192 of 215, 89.3%, against at least 90%: fail by 2.** That is under the README's half-quote rule; strict gives 190 (88.4%).
  - Against `extract-4`: 9 recovered (E3-008, -026, -030, -112, -132, -133, -143, -167, -198) and 7 newly lost (E3-021, -032, -155, -156, -158, -159, -209).
  - The sections holding criteria wrote 311 non-criterion items (295 on `extract-4`, 370 on L1).
  - ED #2 wrote 24 (L1 34). 8 of the 10 lost against L1 are ED's.
  - 23 misses: ED 12 (10 in #2), DOE 8, NIH 2, SBA 1. The model wrote nothing for 14 of them. 9 were written and then dropped, or lack gold's amount.
- **E4: 1 added against 0: fail.** SBA #8 lists its heading "5.2.1. Organizational Experience and Capacity" as a criterion. Gold leaves it out as a screening step. The likely cause is `extract-5`'s "every other statement" clause. 20 DOE sub-criteria are mapped; 67 of 75 found. On `extract-4` E4 was 0 added (70 found).
- **E10: 0 of 54 against 0: pass.**

### Runs

- Changed unit files: 67 of 67.
- `npm run eval:grants`: 102 passed, 5 skipped.
- Typecheck and eslint on the changed files: clean.
- `npm test` was not asked for this round and was not rerun after it. Round 2's run: only the 2 known P5 failures.

### Concerns

- Both E3 and E4 now fail on the code's prompt, `extract-5`. On `extract-4`, E4 passed (0) and E3 was 88.4%. Going back to `extract-4` would cost nothing: fr6r2's answers are kept, so only the prompt version and `RERUN_DIR` would change. That is the controller's call.
- Each bar rests on one run per prompt.

## Close-out

Ruling FR-bf. Commits: `03333141` (revert of `a0acda8b`: prompt back to `extract-4`, history kept), `586d16de` (scorer back on fr6r2, baseline and README), `5eef9756` (report, sections 2, 3 and 9). No paid call. Nothing pushed. progress.md and the live folders are not touched.

- **Prompt.** `PROMPT_VERSION` is "extract-4" again, so cached answers match fr6r2. The extract-4 tests and the integration pin are back.
- **Scoring.** `RERUN_DIR` points at `live-2026-11-24-fr6r2`. fr6 and fr6r3 stay committed as evidence. The live test checks fr6r2's mark and that it repeats all 38 of L1's extract keys.
- **baseline.json** is byte-identical to round 2's (`d3ac1384`).
- **Final bars (extract-4, fr6r2):**
  - E3: 190/215, 88.4%, under 90%: fail, a known limit. Strict reading: 189 (87.9%).
  - E4: 0 added: pass. 70/75 found, 22 DOE sub-criteria mapped to their parent.
  - E10: 0 of 56: pass.
- **Misses.** 25 of 215, about 1 in 9. In sections that hold criteria: 16 of 77, about 1 in 5. Elsewhere: 9 of 138, about 1 in 15.
- **README.** It says `extract-5` was tried and dropped (E3 89.3%, E4 1 added), and why.
- **Report.**
  - Sections 2 and 3: the final numbers, one bar below its line, and the paid spend. L1 cost about $15.70 and FR-6 at most $15.81, about $31.50 in all.
  - Section 9: the known-limits line. Staff check each requirement against the notice before research is approved and can add a missing one by hand. A separate pass that only lists requirements is the later fix.
- **Prose.** I ran no-ai-slop over the changed text and removed its colon reveals.
- **Runs.** Changed unit files 67/67. `npm run eval:grants` 102 passed, 5 skipped. Typecheck and eslint clean.
