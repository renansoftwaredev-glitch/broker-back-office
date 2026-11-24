# FR-4 review: section size and extract limits (5f000bbd8..a1058186a)

Reviewed read only in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\grant-l1` (branch fix/grant-extract-size). No test run; the fixture checks below were done with a scratch Node script on `git show` copies.

### Verdicts

1. **Limits from measurement: pass on output, weak on time.**
   - The line holds. 800 + 0.19 a character gives 2,350, 3,870 and 6,530 tokens for the three windows, against the measured 2,317, 3,909 and 6,541. The break-even is (8,000 - 800) / 0.19 = 37,900 characters, so the 43,534 section needed about 9,100 tokens, which matches L1's `max_tokens` stop.
   - A 20,000-character section plus its 160 wrapper characters comes to about 4,630 tokens. That is 42% under 8,000 (more than the 30% asked) and about 24 items (under the 60 cap). Sources: `src/lib/grants/research/split.ts:6-9`, `src/lib/ai/step.ts:263-264`.
   - Time: 150 s is under `CALL_ROOM_MS` = 300 - 35 - 10 = 255 s (`src/lib/grants/jobs/extract-document.ts:37`). The guard is at `src/lib/grants/jobs/extract-section.ts:486`, and the route's `maxDuration` is 300 (`src/app/api/grants/worker/route.ts:10`).
   - The time margin is not established, though. See finding I-1.
2. **Every place the numbers feed: pass, with two stale plan lines.**
   - These are all updated: `split.ts:8-10`, `unreadDocumentCalls` (`extract-section.ts:318-329`), the spec (§5.9 item 15 at line 647, §6.2 at 676, §6.3 at 684, §6.7 at 739-740, the values table at 1524) and the plan constants table (plan:91).
   - `reserve.ts` needed no change. It takes the call sizes and does not hard-code them.
   - `scripts/grants-eval-live-plan.ts` calls `split` directly (line 13), so L1 to L5 follow the new size.
   - A grep of the grant src, scripts, unit tests, evals and supabase/tests found no other `SECTION_MAX_CHARS`, `WINDOW_CHARS`, `60_000` or `30_000` tied to the section size.
   - Stale: plan:302 (window starts 0, 28_500, 57_000) and plan:655 (six calls of 60_000 is 240 cents). See finding M-1.
3. **E3/E4 rekey: pass.**
   - I parsed the old and new `e3-requirements/gold.json` and `e4-rubric/gold.json` and removed every `section` and `index` key. What remains is deep-equal, so no label, value, outcome or quote changed. The line diff agrees: 235 lines in e3 and 98 in e4, all of them `section` or `index`.
   - `recorded/e3-extract.json` went from 18 keys to 26 and `recorded/e4-extract.json` from 7 to 8. The item multiset is identical overall and per NOFO, and only the `recorded` header text changed.
   - `baseline.json` changed only in `sections_read` and the two `goldHash` values. Every outcome count is the same.
   - Hash readers: only `tests/grants/evals/replay.test.ts:678`, against `baseline.json`. No README, doc or other test holds the old or the new hashes (grepped for all four prefixes).
   - Keeping `version: "v1"` breaks no pin. It does go against the comment in `tests/grants/evals/baseline.ts:1-2`, "a set changes only by a new version". That is a ruling for the controller, not a defect. See M-3.
   - `tests/grants/benchmark/v1` and `supabase/tests/grants_hash_content_only.test.sql` are untouched (0 diff lines).
4. **Splitting: pass.**
   - Finding headings does not use the size constants. Only the window loop does (`split.ts:176-189`), so real documents are still cut at headings first.
   - The loop moves by WINDOW_CHARS - WINDOW_OVERLAP = 18,500 and the last window ends at the section's end. Nothing is lost, and each window is at most 20,000 characters.
   - The 1,500 overlap repeats text by design. Repeated items are merged by `mergeDuplicates` (`src/lib/grants/jobs/infer-profile.ts:254`).
   - At the boundary, 20,000 characters stays one section. 20,001 becomes [0, 20,000] and [18,500, 20,001]: a paid call for 1 new character (M-2).
5. **Money estimate: pass.**
   - For one section at the official limit, 1 + ceil((1,500,000 - 20,000) / 18,500) = 81 windows, which is what `split` gives.
   - Per call: extract is 8¢ of section, about 4.5¢ of system prompt and title, and 16¢ of output, which is about 28.5¢; 81 calls make $23.05. Support is about 53,500 input characters (section plus the assumed 32,000-character answer) and 3¢ of output, which is about 24.4¢; 81 calls make $19.77.
   - Analysis is 81 × 60 × 640 = 3.11 M characters, which is $12.44 of input plus 24¢ of output, about $12.7. The total, $55.55, is consistent.
   - The wording is an upper bound ("Up to $X", `src/components/grants/ai-limit-notice.tsx:32`). It is shown only to owners and admins, makes no promise, and gates nothing: the batch reserve gates (`src/lib/grants/progress.ts:65-71`). The figure is very pessimistic, since no analysis call can take 3.1 M characters, but it is honest as a ceiling (M-4).
6. **Tests: pass.**
   - `tests/unit/grants/split.test.ts:72,75,84-89,139-143` and `tests/unit/grants/reserve.test.ts:19-20,26,33,57,68-70` pin 20,000, 24¢, 144¢ and 81 calls, and they include the new 43,534-character case. All of these fail on the old 60,000 / 30,000 code, where the 43,534 section is one piece and the call counts are 40¢ and 25.

### Findings

**Important**

- **I-1: the timeout margin rests on a misread bound** (`src/lib/ai/step.ts:263,265`; spec line 684; report "Limits chosen").
  - Scenario: L1's retry did not finish 8,000 tokens inside 150 s. That proves throughput was *at most* about 53 tokens a second, not *at least* that. The report's "about 87 s at the slowest speed L1 saw" turns this upper bound into a floor.
  - A 20,000-character call (about 4,630 tokens) times out below about 31 tokens a second, plus the time to first token. Nothing measured rules that out on a slow episode like L1's retry. The second L1 failure was exactly this timeout, and a timeout bills the worst case and retries up to twice (spec §6.7).
  - Fix: raise `GRANT_RESEARCH_TIMEOUT_MS.grant_extract` to 240_000. That still fits `CALL_ROOM_MS` (255 s) and `maxDuration` (300 s), and `infer` and `brief` already use 240_000. Update the step.ts comment, spec §6.3 and the plan rows (plan:19, plan:93). Alternatively, keep 150 s and state the needed throughput (31 tokens a second) as unproven in §6.3.

**Minor**

- **M-1: two plan lines are stale.**
  - Where: `docs/superpowers/plans/2026-11-15-grant-intelligence-phase-3.md:302` (window starts 0, 28_500, 57_000) and `:655` (six 60_000-character calls cost exactly 240 cents).
  - Scenario: a later implementer reads those lines and pins the old values.
  - Fix: use 0, 18_500, 37_000, … and 20_000 characters for 144 cents.
- **M-2: a near-limit section pays for a nearly empty tail window** (`split.ts:177-178`).
  - Scenario: a 20,001-character section makes a second extract call and a support check over 1,501 characters, 1,500 of them repeated.
  - The old split did the same at 60,001; it now happens three times as often.
  - Fix (optional): when the rest past a window is no more than `WINDOW_OVERLAP`, end that window at the section's end. The 42% output margin covers 1,500 more characters. Otherwise leave it and note it.
- **M-3: the gold changed without a version bump** (`tests/grants/evals/baseline.ts:1-2`, `tests/grants/evals/v1/*/gold.json` `version: "v1"`).
  - The labels are identical, so nothing breaks.
  - The controller should rule on it, and record the ruling in `tests/grants/evals/README.md` so the next hash change is not read as a quiet gold edit.
- **M-4: the unread-document ceiling is much higher than any real run** (`src/lib/grants/jobs/infer-profile.ts:298-306` with 81 windows).
  - Scenario: an owner sees "Up to $55.55" per unread notice. About $12.7 of that is an analysis input of 3.1 M characters, which no real call can send.
  - It is honest, but it may alarm owners against a $20 default limit. Not in FR-4's scope.
  - Fix later: cap the analysis input at the model's real input limit.
- **M-5: sections stored before the fix keep the old size** (`src/lib/grants/jobs/fetch-official-document.ts:130,146`).
  - Scenario: a version is reused when its text has not changed, so any document already fetched on staging with sections over 20,000 characters still fails extract the way L1 did.
  - Fix: before Phase 4's EPA run, check staging for sections where `char_end - char_start > 20000`. If any exist, delete those versions or re-split them.
- **M-6 (test strength):** `reserve.test.ts:68` pins 81 as a literal. One extra assertion, `unreadDocumentCalls().extract.length === split("x".repeat(OFFICIAL_LIMITS.maxChars), [0]).length`, would keep the estimate tied to `split` if the window rule changes again.

### Verdict

**Approve with one Important fix (I-1).** The section size, the call count, the reserve inputs, the rekey and the tests are correct and complete. The gold labels are unchanged, and the protected benchmark and pgTAP files are untouched. Before merging, raise or re-justify the extract timeout, and fix the two stale plan lines.

Open: Critical 0, Important 1, Minor 6.
