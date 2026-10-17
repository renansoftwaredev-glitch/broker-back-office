# Merge 92-10b report (lane 2, 2026-10-17) — DONE_WITH_CONCERNS, pushed

Branch `feat/lane2n` in lane 2, from origin/feat/automation-engine f6777285 (base checked). **Pushed head cdbd566a** (`git push -u origin feat/lane2n`, new branch; upstream now origin/feat/lane2n). First pass stopped at 01763230 (BLOCKED, e2e finding below); Ruling EN269 fixed the test and the push followed.

## Commit map (18 picked, in order; no ledger-only commits, nothing under .superpowers/)
- 58979bdf -> 3cc29d0e fix(builder): a step's card says the name the picker gave it (Task 92-10b: C82, C103)
- 64519771 -> ca1b9f14 fix(builder): setup words say "texting" and "texting registration", and Publish waits for a change (Task 92-10b: C103)
- 26694a69 -> 13e216e0 fix(builder): the partner triggers say their run is the referred business's, not the partner's (Task 92-10b: C52)
- 9ccb3fb5 -> b0ac8754 fix(connections): an incoming webhook's last delivery says what happened, not a status the sender never got (Task 92-10b: C78)
- 1d6de257 -> 59246cfb fix(builder): an AI step's note links to the Plan tab only for owners and admins (Task 92-10b: C83)
- 7585f4cf -> 9cf86b4b fix(engine words): a gone or deleted target workflow and a last failure say what is true (Task 92-10b: C105, C106)
- 8bcc607b -> 42169255 fix(builder): a stage trigger with both a stage and a kind of stage says both (Task 92-10b: C121)
- b5d4dfda -> b533362b fix(builder): triggers and missing records read in the client's words, never keys, and as the gallery says them (Task 92-10b: C109, C112)
- ce2e0e59 -> 424f2568 fix(builder): a date condition's "now" is a choice of its own, not an empty date box (Task 92-10b: C117)
- 2310e1a8 -> e29692ae fix(workflows): a copy of a keyed workflow gets a key of its own (Task 92-10b: C111)
- e558a669 -> 070bc2fd test(builder): every sentence Task 92-10b wrote passes claimProblems and names no tool, texting provider or A2P
- f6a89f5a -> 0c489b7f fix(builder): the partner triggers' picker sentences say it in fewer words (Task 92-10b: C52, seen in the screenshots)
- 61670c02 -> f169d4cf test(engine): another client's workflow named by a step reads as one that no longer exists (Task 92-10b: C105)
- 85374e97 -> ee2fd131 fix(builder): Task 92-10b fix round 1: Publish says in text beside the button why it is off, and a keyboard user can reach it (M1, C103)
- 75eedd17 -> c8fa4781 fix(builder): Task 92-10b fix round 1: a Workflow trigger condition reads quoted and in lower case (M3, C109); tests for the missing-record selects, C112 words and C117 (M2)
- bf7e106e -> 216e4604 fix(builder): Task 92-10b fix round 1: the partner picker sentences say whose texts and emails go to the business (N4, C52)
- 8495f79d -> 4705d917 docs(builder): Task 92-10b fix round 1: comments use the picker's step names (N5)
- b96140c1 -> 01763230 fix(builder): Task 92-10b fix round 1: the monthly results email and a signing event do not end a final failure with so it tries again (N6, C106)

## Conflicts
None. All 18 cherry-picked cleanly. Only file touched by both sides: tests/unit/automation/describe.test.ts (auto-merged). R4a-1 does not touch workflow-builder.tsx, step-card.tsx, describe.ts or globals.css; 92-10b does not touch design.spec.ts. No migration in 92-10b (`git diff --name-only 65799a1c..origin/feat/lane2m -- supabase/migrations` empty); database.types.ts not touched.

## Gate (each once)
- db reset (296 migrations), seed:packs (13), demo:seed: OK
- test:db: 6342 / 6342 (132 files) PASS
- unit: 5457 / 5457 (239 files) PASS
- int: 719 passed / 6 failed (725, 71 files; 1168 s). All 6 in tests/integration/payments-subscriptions.test.ts (232 s in the run). Alone once: 17/17 in 60 s. Failure messages were not captured (output truncated to the summary). 92-10b does not touch that file or the payments subscription code.
- typecheck: PASS
- lint: 0 errors, 2 warnings (ledger mock scripts under .superpowers, same as R4a-1's gate)
- build: PASS
- gen:types: no content diff (line endings only; restored)
- FULL e2e under the EN268 lock (03:09:56 to 03:46:45, lock removed): 393 passed / 1 failed / 3 did not run (36.7 min), CPU average 80% (37 one-minute samples, peaks 100%)
- demo:reset: OK

## Finding (blocks the push)
tests/e2e/calls.spec.ts:116 "an owner publishes the missed-call template and turns it on: its text is no longer held (Task 93)" fails: the Publish button is aria-disabled, the click waits 30 s. The 3 later serial tests in calls.spec.ts did not run. Alone once: same failure, same place (locator resolved to Publish with aria-disabled="true", "element is not enabled").
Cause: 92-10b C103 (64519771 -> ca1b9f14) disables Publish while the draft equals the live version. The pack installs the missed-call template at version 1, and the test publishes it unchanged expecting version 2 ("the pack installed version 1 already; this publish is the next"). Not load, not a merge conflict: the same break exists on feat/lane2m. 92-10b updated workflows.spec.ts for C103 but not calls.spec.ts.
Fix needs a decision: either the calls test stops publishing an unchanged template (check that Publish is off and says why, check no "only the missed-call reply can text" problem, then turn it on), or it edits the draft before publishing, or C103 allows publishing a pack-installed version. Then re-run calls.spec.ts and push.

## After Ruling EN269 (C103 is right; fix the test)
- Commit cdbd566a `test(calls): Merge 92-10b: a pack template installs published, so the owner turns it on (C103, Ruling EN269)` (tests/e2e/calls.spec.ts only, staged by path). The test (now "an owner turns the missed-call template on as installed: its text is no longer held (Task 93)") checks Publish is disabled, that "Nothing to publish: no changes since version 1" shows, and that no "only the missed-call reply can text" problem shows. It then turns the workflow on from the list at version 1. No draft change was needed: the pack runs the publish check at install. The unused publishIt helper was removed. eslint on the file: clean.
- calls.spec.ts alone once (no e2e.lock; lane 1 had a focused run going at the same time): **6/6 passed** (1.2 min).
- Integration capture run (same command as `npm run test:int`, `--reporter=verbose`, full output kept; 03:52 to 04:09, 1026 s): **724 passed / 1 failed (725)**.
  - payments-subscriptions.test.ts: **17/17 passed** (55 s). The 6 failures in the first int run stay **unexplained**: their messages were not captured, and the capture run did not reproduce them.
  - New failure: connectors-ghl-sms.test.ts "the poll reads every page up to its bound and goes on from where it stopped": `expected 800 to be 1000` at line 306 (26.5 s). The GHL poll stops at `Date.now() >= deadline - STOP_BEFORE_DEADLINE_MS` (src/lib/connectors/ghl-sms/inbound.ts:59), so it read 8 of 10 pages before its time budget ran out. That is the shape of a time limit hit under load. 92-10b's only change in that connector is a comment in sms.ts (line 1), and inbound.ts is untouched. Alone once: 19/19 passed (38 s).
  - CPU during the capture run: average 77% over 33 half-minute samples, 3 at 95% or more. Another lane's Playwright/vitest processes were running in 19 of 33 samples (up to 8 at 04:00).
- demo:reset after the push: OK.

## Concerns
- **C143 (watch): payments-subscriptions int under load.** 6 failures in the first full int run (232 s for the file there, against 55 to 60 s otherwise). It passed alone (17/17) and in the capture run (17/17). The cause is unknown.
- The GHL texting poll's int test depends on timing: its 10-page read is bounded by the engine deadline, so under load it stores 800. This was seen once in the capture run and passed alone. Candidate for the same watch, or a test that gives the poll a deadline it controls.
- Lane 1 ran focused Playwright runs during this lane's full e2e suite while the lock was held (about 03:19, `tests/e2e/conversations.spec.ts`, Automations checkout). EN268 forbids that. It did not cause the calls failure, which failed the same way alone.
- A React key warning from `WorkflowList` ("It was passed a child from WorkflowsPage") shows in the dev server log (11 times in the full e2e run, once in the calls run). I did not trace it to a commit or investigate it.
