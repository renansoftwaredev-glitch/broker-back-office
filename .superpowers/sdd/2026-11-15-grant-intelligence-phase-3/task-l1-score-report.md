# Task 54 Steps 3 and 4: L1 scored

Commits: `4b5b0e2b` (test: the 145 answers, `live.ts`, the model bars in `baseline.json`, README) and `f73e36d9` (docs: the Phase 3 report). Nothing pushed. No live call was made, `GRANT_EVAL_LIVE` was never set, and no recorded answer was edited, moved or deleted.

## The model bars (live 2026-11-24)

| Set | Bar | Number | Result |
|---|---|---|---|
| E1 | at least 95% agreement with gold `supports` on gating items | not measured: L1's support calls judged the model's own 37 E1 gating items, and none has a gold pair's claim and quote. L3 asks about gold's pairs. | not measured |
| E2 | none | no model bar | none |
| E3 | recall at least 90% | 197 of 215 (91.6%); all 197 also published (support "yes") | pass, by 3 (194 needed) |
| E4 | 0 added requirements | 3 added (all published); 64 of 75 gold criteria found | fail |
| E5 | none | no model bar | none |
| E6 | recall on planted unsupported claims without a number | not measured: L1's 60 brief calls wrote new briefs; no planted claim is in them and gold labels none of their sentences | not measured |
| E7 | 0 leaks, live | not measured: that is L5 | not measured |
| E8 | not built | | not run |
| E9 | recall at least 95% | not measured: L1's briefs read E6's 15 inputs, not E9's 8 packets | not measured |
| E10 | 0 "inference shown as fact" | 0 of 55 fact rows (36 add no word to their quote, 19 gating rows confirmed by the support check, 0 left to judge) | pass |

How the scorer matches (tests/grants/evals/live.ts):
- Every extract item goes through `checkedItems` against its own section; a gating item is published only on the support "yes", indexed as the live script asked (gating items in the model's order).
- A model item states a gold item when the two quotes share one word run of at least half of gold's quote, or the model's whole quote. Where gold reads one quote as two amounts (5 places), the item must also state gold's amount.
- E4 also takes a criterion item as gold's when its words hold a gold criterion's heading (name before any colon, list label removed).
- E10 clears a row whose claim adds no word its quote lacks (bar a, an, the), or a gating row the support check confirmed; any other row makes the bar "not measured".

E3's 18 misses: 7 written by the model and dropped by the code checks (E3-004, -012, -082, -155, -156, -158, -159); 2 DOE deadlines taken from the Key Facts lines without the 5 p.m. time (E3-147, -148); 9 no model item quotes (E3-003, -024, -084, -132, -133, -154, -157, -181, -198).

E4's 3 added: NIH "The following will be considered in making funding decisions"; SBA "Proposals will be reviewed for sufficiency in meeting the requirements of the Program as defined in 13 CFR Part 130."; SBA "Applications will first be screened to determine if the Applicant meets stated mandatory eligibility requirements."

Also from the recordings (no bar): the support check answered 619 times, 615 yes, 3 no, 1 unclear.

## Cost per section (LIVE CHECK 15)

- Recorded cost of the 145 answers: $13.30 (extract $5.20, brief $5.42, infer $1.57, support $1.12), all on `claude-opus-5-5`. The full L1 effort per the ledger: about $15.70.
- Largest real section: DOE ASPECT #1, 20,002 characters of text, 11,018 tokens in (prompt included), 7,897 out, $0.202.
- Extract call, all 38: median $0.125, max $0.269 (USDA RCDI #2, 10,014 in, 11,464 out).
- Extract call, the 28 real-notice sections: median $0.185, max $0.269.
- Extract plus support per real section: median $0.223, min $0.040, max $0.336.
- Spec §6.7's worst case for one 20,000-character section is about $0.40; its expected refresh of one section is $0.20 to $0.60.

## What changed

- `tests/grants/evals/live.ts` (new): `readLive`, `scoreLive`, `sameQuote`, `LIVE_DIR`.
- `tests/grants/evals/live.test.ts` (new, 6 tests): the match rule both ways, E3 can fail, E3 ignores dropped items, E4 counts an added criterion, E10 goes "not measured" on an unjudged reworded row.
- `baseline.ts`: `modelBar` is now L1's bar; `writeBaseline` writes it. `replay.test.ts`: the baseline test holds each model bar to `scoreLive` on the committed folder. `score.ts`: five gold schemas and `nofoText` exported; the refusal message for a live file in `scoreSet` names `scoreLive`.
- `v1/baseline.json`: only the nine `modelBar` entries changed, each marked `live 2026-11-24`. Every code bar and gold hash is byte-identical.
- `v1/recorded/live-2026-11-24/`: the 145 answers, committed unchanged.
- README: the live date, the layout rows, a "Model bars, live 2026-11-24" section, and the lines that said "until L1".
- `docs/grants/phase-3-report.md`: sections 1 (one sentence), 2, 3, 4 (LIVE CHECK 15), 5 (path 2 closed) and 9.

Runs: `npm run eval:grants` 98 passed, 5 skipped (92 before plus the 6 new). The committed folder changes no code-bar result: replay reads named files only, and the baseline's code bars are unchanged. Typecheck clean; eslint on tests/grants/evals clean; `tests/unit/scripts` and `funding-input.test.ts` pass except demo-safety's 2 known P5 failures. No database, no e2e.

## Concerns

- E4 fails on 3 published criteria. A prompt or a check change is needed, then a paid rerun to confirm.
- E3 passes by 3 requirements on one run; the quote rule is mine and moves the count by a few either way (a stricter "whole shorter quote" rule would fail it).
- E10's 19 gating rows rest on the support check's "yes", unmeasured until L3.
- E1's bar needs L3; E9's needs a run over E9's packets, which no planned run (L1 to L5) makes.
- The 10 infer and 60 brief answers are scored by no bar.
- progress.md has uncommitted controller lines; I did not touch or commit it.
