# FR-4: extraction of large real sections (from paid run L1; ruling FR-ao)

## What L1 found (2026-11-23)

The paid L1 run passed 11 calls: 6 extract and 5 support on the small E1 sections, costing $0.29. It then failed on extract `ed-eir-expansion-2025#1`, a real ED EIR notice section of 43,694 characters:
- On the first try: `AI_BAD_OUTPUT`. In src/lib/ai/step.ts that is a `max_tokens` stop, text that is not JSON, or a schema refusal.
- On one diagnostic retry: `AI_NO_ANSWER`, the 150 s timeout.

The extract limits are `GRANT_RESEARCH_MAX_TOKENS.grant_extract = 8_000` and `GRANT_RESEARCH_TIMEOUT_MS.grant_extract = 150_000` (src/lib/ai/step.ts:263-264). Sections run up to `SECTION_MAX_CHARS = 60_000` (src/lib/grants/research/split.ts:6, spec §6.3 [A]).

The recorded small calls show the rate: an E1 section of about 900 characters gave 6 to 11 items, and 470 to 1,614 output tokens including thinking. They are in tests/grants/evals/v1/recorded/live-2026-11-23/ in the worktree below.

The live app uses the same `split`, so real research on any long notice fails the same way and loses the calls already paid for. Phase 4's paid brief run on a 46-page EPA notice is on hold until this is fixed.

## Where you work

- **Worktree:** C:\Users\Renan\Desktop\AI CRM Platform Worktrees\grant-l1. It is a detached HEAD at 5f000bbd, and its node_modules is a junction to the grant worktree's.
- **Branch:** first run `git switch -c fix/grant-extract-size`.
- **Do not touch** the grant worktree (.claude/worktrees/grant-intelligence-8d6ac1): a merge gate is running there. The controller merges your branch into it later.
- **No database:** this worktree has no local stack and no .env.local. Run unit tests and evals only (`npm test`, `npm run eval:grants`, typecheck, lint). Integration tests and pgTAP run after the controller's merge.
- **Delete before committing:** scripts/_diag-l1.ts is a temporary diagnostic the controller wrote. Delete it before you commit.

## Steps

1. **Measure first (systematic-debugging; no guessing).**
   - Use a one-off script, like scripts/_diag-l1.ts, that is never committed. Ask the real model once at each of three window sizes of the failing section: about 8,000, 16,000 and 30,000 characters.
   - Use the same system prompt, effort and schema as the real extract, with a raised cap for measurement only: max_tokens 20,000 and timeout 300 s.
   - Record each window's input characters, output tokens, items, stop reason, seconds taken and cost.
   - **Spend cap:** $3.00 for all measurement calls together. The script keeps a running total from each answer's costMicrocents and stops before a call whose worst case (`worstCaseMicrocents`) would pass it.
   - Pass the key with `--env-file="C:\Users\Renan\Desktop\AI CRM Platform\.claude\worktrees\grant-intelligence-8d6ac1\.env.local"`. Never read that file. The owner approved the paid runs; this measurement is part of L1 and LIVE CHECK 15.
2. **Choose the limits from the measurement**, so that the largest section of the size you pick fits with a safety margin:
   - its output stays under `grant_extract` max_tokens, with about 30% to spare;
   - its time stays under the timeout;
   - the timeout stays under the worker route's `maxDuration` (src/app/api/grants/worker/route.ts) and the job's own deadline logic (src/lib/grants/jobs/extract-section.ts).
   Prefer lowering `SECTION_MAX_CHARS` over a huge single call. If you raise `max_tokens`, keep it below 21,333 (the SDK's non-streaming guard; see the comment above `GRANT_FACTS_MAX_TOKENS`).
3. **Follow every place these numbers feed**, and grep for each:
   - the reserve and cost estimate (`worstCaseMicrocents`, src/lib/grants/research/reserve.ts);
   - the per-document call count (extract-section.ts:319-326);
   - scripts/grants-eval-live-plan.ts and the L1 to L5 estimates;
   - spec §6.3 and §6.7 [A] values (add the measured numbers, dated, as LIVE CHECK 15's result);
   - tests and fixtures pinned to the old values;
   - the E3 and E4 recorded fixtures keyed by section number (`<nofo>#<n>`). If the new size changes how a notice splits, rekey or regenerate those fixtures from the gold, and check `npm run eval:grants` still gives 92 passed and 5 skipped. Explain any change.
4. **Tests, RED first:**
   - a unit case where a section over the new limit splits into pieces that fit;
   - the reserve uses the new caps.
5. **New L1 estimate.** Run `npx tsx --require ./scripts/server-only-preload.cjs scripts/grants-eval-live.ts --run L1 --plan` and report the new call count and dollar figure.

## Rules

- Never push or merge. Never touch other worktrees.
- Stage by name; never `git add -A`; never `git stash`.
- Never read .env.local, .demo/login.md or client-audits/.
- Client-facing words: no AI vendor names, no promises, no odds.
- Commit as `fix(grants): section size and extract limits from live measurement (L1, LIVE CHECK 15)`, followed by a blank line and the Co-Authored-By line. Do not commit the measurement script or the recorded live answers; the controller moves those.
- Do not dispatch subagents.
- Report to the grant worktree's ledger folder, .superpowers/sdd/2026-11-15-grant-intelligence-phase-3/task-fr4-report.md. That is the one file you may write outside your worktree. It covers:
  - the measurement table;
  - the limits chosen and why;
  - every place changed;
  - the run counts;
  - the new L1 figure;
  - the money spent.
