# FR-6: E4's live model bar fails; ground E3's match rule (ruling FR-bc)

Read task-l1-score-report.md in this folder first. Paid run L1 (live 2026-11-24) gave these model bars:
- **E3 recall:** 91.6% (197 of 215) against at least 90%. A pass, but by only 3 requirements, under a match rule the scorer wrote itself.
- **E4:** 3 requirements added against a bar of 0. A fail.
- **E10:** 0 of 55 against 0. A pass.

The parent's binding rule: no eval gap may stay unfixed. A gap that turns out not to be a defect gets its evidence and a ruling instead.

## E4's three additions

All three pass the support check, so the app would show them to staff as scoring criteria:
1. NIH: "The following will be considered in making funding decisions" (a lead-in sentence).
2. SBA: "Proposals will be reviewed for sufficiency in meeting the requirements of the Program as defined in 13 CFR Part 130." (a review-process statement).
3. SBA: "Applications will first be screened to determine if the Applicant meets stated mandatory eligibility requirements." (an eligibility screening step).

None of them is a criterion reviewers score or weigh.

## Do

1. **Confirm the cause** (systematic-debugging):
   - Read the extract prompt's definition of a rubric criterion (src/lib/grants/research/prompts/extract.ts) and E4's gold definition (tests/grants/evals/v1/e4/, README).
   - Find out why the model labelled these sentences criteria: what the prompt says, and what it leaves out.
2. **Fix the extract prompt.** A rubric criterion is a named item that reviewers score, weigh or rank. These are NOT criteria:
   - a sentence that introduces a list;
   - a statement of how review works;
   - a screening or eligibility step. That belongs to the eligibility or submission parts, if anywhere.
   Add one or two contrast examples in the prompt's own style. Bump the prompt version or hash rule, so cached answers are not reused.
3. **Add a code check if one is cheap and safe.** For example, refuse a criterion item whose text ends in ":" or "following", or is a single lead-in sentence with no criterion noun. Add it only if no gold criterion in E4, or in E3's rubric items, would be dropped. Check it against every gold row and say so.
4. **Ground E3's match rule.** The scorer (tests/grants/evals/live.test.ts and the code it tests) matches a live item to a gold requirement by a rule its author chose. Compare it with E3's definition in tests/grants/evals/README.md and spec §17 (grep "E3").
   - If the README or the spec defines matching, use exactly that.
   - If neither does, write the rule into the README with its reasoning, and report the result under the strict reading too.
   - Never loosen it to pass.
5. **Paid rerun of E4's calls only**, under these limits:
   - **Spend cap:** $3.00. The owner approved the paid runs; this rerun is part of L1.
   - **Run only E4's extract and support calls.** Add the smallest options the script needs: `--only e4` to limit the planned calls to one set, and `--tag <name>` so the answers go to `live-2026-11-24-<tag>/`.
   - Never write over or move the existing live-2026-11-24 folder.
   - Pass the key only with `--env-file=.env.local` and `GRANT_EVAL_LIVE=1`. Never read .env.local.
   - Score E4 from the new folder.
6. **Record the results.**
   - Update baseline.json (E4's model bar, "live 2026-11-24, rerun <tag>"), the README, and the report (docs/grants/phase-3-report.md, sections 2 and 3, in plain words).
   - If E4 still fails, report the remaining additions and their cause. Do not change gold or the threshold.

## Rules

- No promises and no odds. Never write "winning", "winners", "successful proposal" or "successful application".
- Runs: the changed unit files, `npm run eval:grants`, typecheck and lint, then the full `npm test` once (only P5's 2 may fail).
- Stage by name; never `git add -A`; never stash.
- Do not dispatch subagents.
- Commit by path, in three commits:
  - `fix(grants): a rubric criterion is what reviewers score, not a lead-in or a screening step (L1 E4)`;
  - `test(grants): E4 rerun live (<tag>) and E3's match rule written down`;
  - `docs(grants): report with E4's rerun`.
  Each ends with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Report to task-fr6-report.md:
  - the cause;
  - the prompt diff;
  - the check (if any) and its gold sweep;
  - E3 under each match reading;
  - the rerun's spend and E4's new result.
