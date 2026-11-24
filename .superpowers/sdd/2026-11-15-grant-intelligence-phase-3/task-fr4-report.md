# FR-4 report: section size and extract limits from live measurement (L1, LIVE CHECK 15)

- **Status:** DONE_WITH_CONCERNS
- **Branch / commit:** `fix/grant-extract-size` in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\grant-l1`, commit `a1058186a` on 5f000bbd. Not pushed, not merged.
- **Money spent:** $0.37 (36.92 cents), three calls, cap $3.00.

## Measurement (2026-11-23)

Section `ed-eir-expansion-2025#1` (43,534 characters, kind `other`, heading "Document"), first N characters, real extract system prompt, effort `medium`, `extractAnswerSchema`, server-side fallback as `ask()` sends it. Measurement only: max_tokens 20,000, timeout 300 s.

| Window | Input chars (wrapped) | Input tokens | Output tokens | Items | Stop | Seconds | Cost |
|---|---|---|---|---|---|---|---|
| 8,000 | 8,160 | 6,421 | 2,317 | 17 | end_turn | 16.2 | $0.072 |
| 16,000 | 16,160 | 8,780 | 3,909 | 20 | end_turn | 28.5 | $0.113 |
| 30,000 | 30,160 | 13,255 | 6,541 | 36 | end_turn | 46.7 | $0.184 |

All three were served by the requested model, and all passed the schema. The answers are in `tests/grants/evals/v1/recorded/live-2026-11-23/fr4-measure/` (uncommitted, for the controller to move).

**Root cause.** Output tokens (thinking included) grow with section length: about 800 + 0.19 a character. All three points sit on that line. The full 43,534-character section needs about 9,100 output tokens, which passes `grant_extract`'s 8,000. That explains the `AI_BAD_OUTPUT` (`max_tokens` stop) on L1's first try. A 60,000-character section, the old ceiling, would need about 12,200 tokens and about 70 items, which also breaks the schema's 60-item cap. Throughput was about 140 output tokens a second. L1's diagnostic retry timed out at 150 s with at most 8,000 tokens, so throughput can drop to about 53 a second.

## Limits chosen and why

| Limit | Before | After |
|---|---|---|
| `SECTION_MAX_CHARS` | 60,000 | **20,000** |
| `WINDOW_CHARS` | 30,000 | **20,000** (set equal to `SECTION_MAX_CHARS`) |
| `WINDOW_OVERLAP` | 1,500 | 1,500 |
| `grant_extract` max_tokens | 8,000 | 8,000 (unchanged) |
| `grant_extract` timeout | 150 s | 150 s (unchanged) |

- **Output:** a 20,000-character section writes about 4,600 tokens on the measured line, 42% under 8,000, so the brief's "about 30% to spare" holds. The per-character part could be 1.9 times denser and still fit.
- **Items:** about 24 at 20,000 characters, under the 60-item schema cap. At 30,000 there were 36.
- **Time:** about 33 s at the measured speed and about 87 s at the slowest speed L1 saw, both under 150 s. 150 s fits under the no_time room (`CALL_ROOM_MS` = 255 s) and the worker route's `maxDuration` of 300 s, so neither changed.
- **Why not 30,000 with a higher max_tokens:** that leaves 35% spare on one sample, needs about 10,000 tokens and a timeout near 240 s, and is "a huge single call". The brief prefers a smaller section. The 20,000 cut costs about 20% more per document in real spend (more calls, each repaying the system prompt), but no call is near its limits.
- **Window equal to section:** a window is never larger than the largest whole section, so every extract call fits the same limits.

## Every place changed

- `src/lib/grants/research/split.ts`: the constants, with the measured line in a comment.
- `src/lib/grants/jobs/extract-section.ts` `unreadDocumentCalls` (the per-document call count): it now counts the windows of one section at the official limit, `1 + ceil((1,500,000 - 20,000) / 18,500)` = 81 calls, not `ceil(1,500,000 / 60,000)` = 25. The old formula also under-counted the old windows (53 real windows of 30,000). It imports `WINDOW_CHARS` and `WINDOW_OVERLAP` in place of `SECTION_MAX_CHARS`.
- `src/lib/ai/step.ts`: a one-line comment says extract's 8,000 tokens and 150 s were checked against the measurement. The values did not change.
- The reserve (`reserve.ts`) is unchanged code. Its inputs moved, worst case per call:

| Call | Before | After |
|---|---|---|
| Extract, one largest section | 44.5¢ | 28.5¢ |
| Support, before its claims are known | 40.4¢ | 24.4¢ |
| Batch of 6 extract calls (most) | about $2.67 | about $1.71 |
| Unread document (progress.ts "Up to $X"): extract + support + analysis | about $25.36 (25 + 25 calls) | **$55.55** (81 + 81 calls: $23.05 + $19.77 + $12.73) |

- `scripts/grants-eval-live-plan.ts`: no code change. Its calls follow `split` and the rekeyed fixtures.
- Spec `docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md`: §5.9 item 15 now records the measured result, dated. §6.2 has the new section and window size. §6.3 says why extract's 8,000 tokens and 150 s hold. §6.7 has the new reserve example and the `SECTION_MAX_CHARS = 20_000` ceiling. The values table has the new section size.
- Plan `docs/superpowers/plans/2026-11-15-grant-intelligence-phase-3.md`: the constants table row.
- Tests (RED first, 7 failing before the change):
  - `tests/unit/grants/split.test.ts`: the pinned constants; the 130,000-character windows (7 windows now); the edge case is now 20,000 whole and 20,001 in two windows; and a new case where a 43,534-character section becomes three windows ([0, 20,000], [18,500, 38,500], [37,000, 43,534]), each at most 20,000.
  - `tests/unit/grants/reserve.test.ts`: the reserve arithmetic now uses the largest section, `SECTION_MAX_CHARS`, and pins extract's 20,000 characters, 8,000 tokens and 150 s (24¢ a call, 144¢ a batch of 6, 96¢ for the run-reserve case). The unread document is pinned at 81 window calls, each at extract's max_tokens.
- E3 and E4 fixtures (`<nofo>#<n>` keys), rekeyed by a one-off script (`scripts/_rekey-fr4.ts`, uncommitted). The script saved each NOFO's sections under the old split. For each gold pair it then found its requirement's or criterion's gold quote inside the pair's old section, and moved the recorded item to the first new section that holds that quote whole. The item order is kept, and each pair's `section` and `index` were rewritten.
  - `recorded/e3-extract.json`: 18 keys become 26. `recorded/e4-extract.json`: 7 become 8. The items are unchanged as a multiset (checked against HEAD). Only the header line gained a "regrouped 2026-11-23 (FR-4)" note.
  - `e3-requirements/gold.json` and `e4-rubric/gold.json`: only `"section"` and `"index"` lines changed (checked: no other line differs).
  - `baseline.json`: rewritten with `writeBaseline()`. Only four values moved: E3 `sections_read` 18 to 26, E4 7 to 8, and the two gold hashes. Every outcome count (kept, value_cleared, dropped, withheld, planted caught, values compared) is identical.
- Deleted `scripts/_diag-l1.ts`. It was never committed.

## Run counts

- `npm test`: 569 files, 12,823 tests passed.
- `npm run eval:grants`: 92 passed, 5 skipped (the same before and after).
- `npm run typecheck`: clean. It needed `NODE_OPTIONS=--max-old-space-size=8192` because the first run ran out of memory while the unit suite ran beside it.
- `eslint` on the changed TypeScript files: clean.
- Not run (no database in this worktree): integration tests and pgTAP. A grep found no integration test that pins a section size or a window count.

## New L1 figure

`npx tsx --require ./scripts/server-only-preload.cjs scripts/grants-eval-live.ts --run L1 --plan`:

| Run | Before (HEAD 5f000bbd) | After |
|---|---|---|
| L1 | 125 calls (29 extract, 26 support, 10 infer, 60 brief), $30.28 | **142 calls (38 extract, 34 support, 10 infer, 60 brief), $31.82 (3182 cents)** |
| L2 | not recorded | 42 calls, $10.84 |
| L3 | not recorded | 34 calls, $3.04 |
| L4 | not recorded | 13 calls, $2.63 |
| L5 | not recorded | 100 calls, $27.86 |

L1's re-run needs `--budget 3182` or more. The 11 recorded E1 answers are unaffected: E1 sections are not split.

## Concerns

1. **Gold version.** `baseline.ts` says "a set changes only by a new version". The statements, quotes and labels did not change, only the derived section keys, so I kept `version: "v1"` and rewrote the two hashes. The controller should rule whether that needs a version bump.
2. **The owner-facing figure for an unread document rises from about $25 to $55.55.** This is `progress.ts`'s "Up to $X" before a funder's document is fetched. Most of the rise is the analysis call's worst case (60 items × 640 characters × 81 sections) and the support checks' assumed 32,000-character answer. Both are existing pessimistic models, not measured costs. Batch-level gating is cheaper than before. Worth a look before Phase 4's EPA run is shown to the owner.
3. **One notice measured.** The line comes from one ED notice. A denser notice has 1.9 times headroom on the per-character part before 8,000 tokens.
4. **Not checked:** whether a quote that sits in a 1,500-character overlap gives a duplicate item in a profile. Windows did this before, and now more sections have them. Also not checked: whether staging holds sections stored under the old 60,000 split. They would keep their old size until the document is split again.

## Fix round 1

- **Status:** DONE. Commit `b7458b620` on `fix/grant-extract-size` (after `a1058186a`). Not pushed. No live calls this round, so nothing more was spent (the total stays $0.37).
- **I-1, extract timeout:** `GRANT_RESEARCH_TIMEOUT_MS.grant_extract` is now 240,000 (was 150,000).
  - The largest extract call is 21,500 characters (see M-2). It writes about 4,900 tokens, which takes 35 s at the measured 140 tokens a second.
  - 240 s finishes that call at 21 tokens a second or more. At 150 s it needed 33.
  - No measurement shows the slowest speed. L1's timed-out retry proves only that speed was 53 tokens a second or less, once. I corrected my first report on this point: it read 53 as a floor.
  - 240 s fits under `CALL_ROOM_MS` (255 s) and the route's `maxDuration` (300 s). Under the no_time guard, an extract call now starts only up to 15 s after the run's deadline, where it used to start up to 105 s after. Infer and brief already work this way.
  - Updated: the `step.ts` comment, spec §6.3 and §5.9 item 15, and plan lines 19 and 93. Plan lines 185 and 738 also said 150_000, so I fixed them too.
- **M-1, stale plan lines:** plan:302 now gives window starts 0, 18_500, 37_000, …. plan:655 now says 6 calls of 20_000 characters cost 144 cents.
- **M-2, near-empty tail window:** a rest of up to `WINDOW_OVERLAP` past a window now joins that window. That is one condition in `split.ts`'s window loop.
  - A section of up to 21,500 characters is one call. A 21,501 section becomes [0, 20,000] and [18,500, 21,501].
  - RED first: the new case pins 20,000, 20,001, 21,500 and 21,501 characters, plus 40,000 (two windows) and 40,001 (three). It failed on the old loop.
  - `unreadDocumentCalls` now uses the same rule, `1 + ceil((1,500,000 - 20,000 - 1,500) / 18,500)` = 81, which is unchanged for the official limit.
  - Spec §6.2, §6.7 and the values table say so.
  - Fixtures: only `nsf-27-500-mri` splits differently (3 windows become 2: its 39,318 characters end inside the second window's reach). Its recorded items were all in sections 1 and 2, which still hold their quotes. The rekey script, run against a fresh dump, wrote byte-identical E3 and E4 gold and recorded files, so the hashes and `baseline.json` did not move.
- **M-3 (ruling FR-aq):** I added one dated line to `tests/grants/evals/README.md`. It says the E3 and E4 hashes changed on 2026-11-23 when the section size changed, that only `section` and `index` moved, that no label was edited, and that both sets stay `v1`.
- **M-4, unread-document estimate:** done; the change is small. `analysisCall` now caps its counted input at the model's context. Opus 5.5 takes 1,000,000 tokens, input and answer together (the claude-api skill's model table, cached 2026-11-03). The cap is 1,000,000 less `max_tokens` less the system prompt, and no call can bill more than that.
  - Only `progress.ts`'s estimate uses `analysisCall`.
  - Tests: `analysisCall(81)` sums to exactly 1,000,000, and `analysisCall(500)` equals it. RED first: it was 3,134,995 before.
  - The unread-document figure drops from $55.55 to **$47.01** (extract $23.05, support $19.77, analysis $4.19, which was $12.73).
- **M-6:** `reserve.test.ts` now asserts `unreadDocumentCalls().extract.length === split("x".repeat(OFFICIAL_LIMITS.maxChars), [0]).length`.
- **M-5:** nothing to do (ruling: staging has no grant tables).

### Run counts (fix round 1)

- `npm test`: 569 files, 12,823 tests passed.
- `npm run eval:grants`: 92 passed, 5 skipped.
- `npm run typecheck`: clean, with an 8 GB heap.
- `eslint` on the changed TypeScript files: clean.

### New L1 figure

L1 is **142 calls (38 extract, 34 support, 10 infer, 60 brief), $31.83 (3183 cents)**. That is 1 cent more than after the first commit, because the second window of `nsf-27-500-mri` grew to its section's end.

### Concerns

1. The speed floor for the 240 s timeout is still unmeasured. It is stated as such in §6.3 and in `step.ts`.
2. The unread-document estimate is still a pessimistic ceiling, $47.01 against a $20 default limit. The support checks' assumed 32,000-character answer is most of what remains. I did not change it.
