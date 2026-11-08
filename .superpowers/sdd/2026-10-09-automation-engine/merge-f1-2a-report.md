# Merge F1-2a report (lane 1, EN668, EN669)

**Status: green after one test-only commit (EN669).** The whole gate ran on the rebased head b33831e0. It had two reds, both
merge-interaction test misses. F1-2a added the lost stage `did_not_finish` to business_funding and took the funding pack to v18, while two
tests still expected the old values. Commit 5195d027 fixed both tests and changed no code. Then the whole unit suite (408 files, 9,726
of 9,726) and the whole e2e (575 of 575) passed. Nothing was pushed to feat, main or staging; the controller fast-forwards feat.

## Refs

- **Head:** `5195d027d9b3aaeaa0379119308a3247ee04b312` (5195d027) on `feat/automation-engine`, lane 1 (`AI CRM Platform Automations`).
- **Rebase:** old head 8c5c6b4b (merge base 33368150), plain `git rebase` onto origin `feat/automation-engine` 5a142e6d (Merge F1-6a).
  - 17 commits replayed, new head b33831e0.
  - **No conflicts.** The two lanes changed no file in common (lane 1: 74 files since 33368150; lane 2: 42 files).
- **Commit on top:** `5195d027` test(funding): Merge F1-2a (EN669): phases counts Did not finish, settings opens funding v18.
  - Stages only `tests/unit/funding/phases.test.ts` and `tests/e2e/settings.spec.ts`, +3 -2.
- **Base:** origin feat 5a142e6d is an ancestor of HEAD (checked after a fetch at the end), so feat can fast-forward.
- **Backup:** new branch `origin/feat/lane1-f1-2a-b`.
  - Pushed at b33831e0 right after the rebase.
  - Fast-forwarded b33831e0..5195d027 after the green rerun. No force.
- **Migrations:** 408 on reset (Merge F1-6a had 404). The last is `20261107211425_funding_f1_intake_fix_3.sql`.

## Gate, head b33831e0

**Lock** "lane 1 Merge F1-2a gate EN668 (feat/automation-engine b33831e0) 2026-11-07T21:51:27Z":

- Taken at 21:51:27Z. Released at 02:14:02Z (the script's EXIT trap, after checking the holder line).
- From 21:51:27Z to 23:09:25Z the lock was held while the script waited for a quiet machine (below).

| Step | Result | Time (Z) |
|---|---|---|
| db reset | 408 migrations | 23:09:25–23:10:00 |
| seed:packs | 14 new packs, 0 already up to date | 23:10:01 |
| gen:types | line endings only; file restored, not staged | 23:10:02 |
| test:db | Files=207, Tests=12,004, PASS (222 s) | 23:10:02–23:13:47 |
| unit | 408 files: **9,725 of 9,726**; 1 failed (`phases.test.ts:26`, below) | 23:13:47–23:14:29 (41.3 s) |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 123 files, 1,261 of 1,261 | 23:14:29–23:51:32 (2,222 s) |
| typecheck (.next cleared first) | exit 0 | 23:51:52 |
| lint | 0 errors; 2 warnings, both in the `.superpowers` mock-src files (`98-batch1.mjs`, `partners.mjs`), the same as Merge F1-6a | 23:52:23 |
| build (.next cleared first) | exit 0, compiled in 10.1 s, 37 static pages | 23:53:11 |
| demo:seed | exit 0 | 23:53:26 |
| e2e run 1 (NODE_OPTIONS unset, .next cleared, port 3100 free) | 575 tests: **572 passed, 1 failed (`settings.spec.ts:372`, below), 2 did not run**, 58.7 min | 23:53:27–00:52:08 |
| e2e run 2 | **stopped by me on ruling EN669** at test 168 of 575, no failure up to then (partial log) | 00:52:08–~01:09:37 |

**The two reds (EN669).** Both are deterministic, test-only and caused by the merge.

1. **`tests/unit/funding/phases.test.ts:26`.** The error: "expected [ …(4) ] to have a length of 3 but got 4".
   - business_funding's lost stages are now declined_by_all, changed_mind, not_qualified and did_not_finish.
   - personal_funding still has 3.
   - Fix: `toHaveLength(key === "business_funding" ? 4 : 3)`, with the comment "business_funding also has Did not finish (F1-2a)".
2. **`tests/e2e/settings.spec.ts:372`** ("internal packs are labelled…"). The heading "Funding brokerage" (level 1) was not visible
   after 5 s at `/packs/funding/17`, because `packs/overlays/funding.json` is now version 18.
   - Fix: line 381 goes to `/packs/funding/18`. Its version comment now starts "F1-2a (Did not finish) to v18; ".
   - The 2 tests that did not run in run 1 come after this one in the serial run. All 575 ran and passed in the rerun.

## EN669 rerun, head 5195d027 (the same lock)

| Step | Result | Time (Z) |
|---|---|---|
| quiet check | 40 / 13 / 21%, no game | 01:11:28–01:12:33 |
| unit (whole) | 408 files, **9,726 of 9,726** | 01:12:33–01:13:15 (41.2 s) |
| e2e (whole, .next cleared, port 3100 free, NODE_OPTIONS unset) | **575 passed**, 0 failed, 0 did not run (1.0 h) | 01:13:16–02:13:44 |
| npm audit --omit=dev | 0 vulnerabilities | 02:13:45 |
| demo:reset | exit 0 | 02:14:01 |
| worktree after | port 3100 free; tracked changes listed below | 02:14:01 |

**Tracked changes after the run:**

- **The 10 F1-6a screenshots** under `design/built/f1-6a/` (documents, funded, lost, offers and passed, at 1440 and 390). `tests/e2e/funding-deal.spec.ts` writes them on every run. In lane 1 they are tracked, because the ledger is tracked here.
  - I restored them with `git checkout --` on that folder; they were not committed.
  - **Watch:** every whole e2e on lane 1 rewrites tracked ledger files.
- **`progress.md`:** the controller's own ledger edits (EN669), not mine, so I left them alone.
- After both, the tracked tree has no change apart from `progress.md`.

## Flakes

- None. The only e2e failure in run 1 was the deterministic EN669 test miss, which passed in the rerun.
- document-link.spec.ts (C415) and funding-hq.spec.ts:286 (C418) passed in run 1 and in the rerun.

## CPU (cpu.log, a sample every 30 s; the 5 top processes are logged at 90% or more)

| Window | Samples | Median | Min | Max | At 90% or more | Game |
|---|---|---|---|---|---|---|
| Waiting before the start (21:51–23:09) | 144 | 61% | 13% | 100% | 41 | Valorant 21:52:30Z–23:08; Roblox player open, idle (about 0.6% of the machine) |
| Gate before the e2e (23:09–23:53) | 84 | 40.5% | 13% | 100% | 5 | none |
| Integration (part of the row above) | 70 | 36% | 13% | 99% | 2 | none |
| e2e run 1 | 111 | 50% | 15% | 100% | 11 | none |
| e2e run 2, before the stop | 33 | 60% | 30% | 100% | 7 | none |
| EN669 unit | 1 | 100% | – | – | 1 | none |
| EN669 e2e | 115 | 55% | 17% | 100% | 11 | Valorant from 02:09:17Z to the end (the last ~4.5 min); every test still passed |

- The start waited for 3 samples in a row (a minute) under 50% with no Valorant. The EN669 rerun also waited for no Roblox player.
- During the e2e, the top processes at 90% or more were node, chrome-headless-shell and vmmemwsl (Docker), that is the run itself, plus msmpeng (Defender).

## Processes I stopped (all started by this gate)

- **On EN669:** gate.sh (pid 24148) and its CPU logger (26668), killed with no trap so the lock stayed held.
- **The e2e run 2 tree:** npx 24616, playwright 8412, next dev 17136 with its workers, and chrome-headless-shell.
- **My expired monitor's `tail`** (17836).
- No other process was touched.
