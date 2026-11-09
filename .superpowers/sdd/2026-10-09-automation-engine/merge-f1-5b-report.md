# Merge F1-5b report (lane 2, EN700)

**Status: green.** The whole merge gate ran on the rebased head 6e302303. test:db, unit, integration, typecheck, lint, build, audit and
the demo steps all passed on the first try. In the whole e2e, 3 tests failed on 5 s waits while the CPU was at 100%, and the 7 tests after
them in the same serial groups did not run. The 3 files were rerun together in one run, and all 11 of their tests passed. No file needed
an alone run. No commit was added. Nothing was pushed to feat, main or staging; the controller fast-forwards feat. The gate ran under
EN688 and EN699, so there was no quiet-machine wait.

## Refs

- **Head:** `6e302303f4a75cb30fb4d942a52ede090e7e1a22` (6e302303) on `feat/lane2-f1-5b`, lane 2 (`Worktrees\lane2`).
- **Rebase:** the old head was da1f5d6b, on base 9b2d2610 (Merge F1-7b). It was rebased with a plain `git rebase` onto origin
  `feat/automation-engine` eac10a93 (FETCH_HEAD; Merge F1-2c plus ledger commits, 17 commits ahead of 9b2d2610).
  - 5 commits replayed. `git range-diff` shows each one unchanged:

    | Old | New |
    |---|---|
    | e510a725 | `c7883127` |
    | 6168a46d | `4fa0990a` |
    | a7bae4e2 | `40d25e63` |
    | 8ca40dbd | `15a9d16a` |
    | da1f5d6b | `6e302303` |

  - **No conflicts.** Since 9b2d2610, origin changed only `.superpowers` ledger files, `src/lib/database.types.ts`, `src/lib/funding/hq.ts`,
    3 migrations, `supabase/tests/funding_f1_hq.test.sql`, `tests/fixtures/funding/phases.json` and three HQ test files. F1-5b touches none
    of them.
  - **Moved files: none.** No untracked or ignored file in lane 2 is tracked at eac10a93, so nothing blocked the rebase and nothing was
    moved. The check lists are `untracked-before.txt`, `base-tracked.txt` and `collide.txt` (empty).
  - Origin tracks the 6 F1-5b ledger documents: brief, report, review, re-review and the two package diffs. It does **not** track the
    11 F1-5b screenshots under `design/built/f1-5b/`. In lane 2 they are still untracked files. The e2e drew them again on this head
    (about 00:45Z).
- **Base:** origin feat eac10a93 is an ancestor of HEAD. I checked after the rebase and again after a fresh fetch at 01:36:11Z, when origin
  feat was still eac10a93. So feat can fast-forward by 5 commits (16 files, +1,507 -86).
- **Backups (no force):** `origin/feat/lane2-f1-5b` stays at the old head da1f5d6b, untouched. The new branch `origin/feat/lane2-f1-5b-b`
  was pushed at 6e302303 right after the rebase.
- **Package:** package.json and package-lock.json are unchanged on both sides since 9b2d2610, so `npm ci` was not run.
- **Migrations:** **415** were applied on reset, as expected. That is Merge F1-7b's 412 plus origin's `20261108125618_funding_f1_hq.sql`,
  `20261108160327_funding_f1_hq_fix.sql` and `20261108175253_funding_f1_hq_fix_2.sql`. The last is
  `20261108175253_funding_f1_hq_fix_2.sql`. F1-5b adds none.
- **Skip-worktree:** `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` are still flagged (`S`), and neither was staged.

## Gate, head 6e302303

**Lock** "lane2 Merge F1-5b 2026-11-08T23:17:50Z": it was free when the gate started (no wait). I took it at 23:17:50Z with noclobber.
It was held with no gap through the whole e2e and its rerun. The script's EXIT trap released it at 01:36:00Z, after checking the holder
line.

| Step | Result | Time (Z) |
|---|---|---|
| db reset | 415 migrations | 23:17:50–23:18:30 |
| seed:packs | 14 new packs, 0 already up to date | 23:18:32 |
| gen:types | line endings only; file restored with `git checkout --`, not staged | 23:18:33 |
| test:db | Files=210, Tests=12,196, PASS (242 s) | 23:18:33–23:22:38 |
| unit | 423 files, **9,866 of 9,866** passed (49 s) | 23:22:38–23:23:28 |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 125 files, **1,274 of 1,274** passed (2,540 s) | 23:23:28–00:05:49 |
| typecheck (.next cleared first) | exit 0 | 00:06:34 |
| lint | 0 errors; 2 warnings, both in the untracked `.superpowers` mock-src files (`98-batch1.mjs`, `partners.mjs`), the same as Merge F1-7b | 00:07:28 |
| build (.next cleared first) | exit 0, compiled in 17.2 s, 37 static pages | 00:08:35 |
| demo:seed | exit 0 (it did not refuse) | 00:08:58 |
| e2e run 1 (NODE_OPTIONS unset, .next cleared, port 3200 free, 0 tracked changes before, `--workers=1`) | 585 tests: **575 passed, 3 failed, 7 did not run**, 0 flaky, 1.4 h | 00:08:59–01:33:22 |
| e2e batch: run 1's 3 files together (`--workers=1`) | **11 of 11 passed**, 2.3 min | 01:33:24–01:35:42 |
| e2e alone runs | not needed (no file failed the batch) | – |
| npm audit --omit=dev | 0 vulnerabilities | 01:35:44 |
| demo:reset | exit 0 | 01:36:00 |
| worktree after | 0 tracked changes; port 3200 free | 01:36:00 |

- The e2e has 585 tests, 2 more than Merge F1-7b's 583.
- F1-5b's own specs all passed in run 1: funding-portal 6 of 6, document-link 9 of 9, funding-hq 4 of 4 and funding-consent 4 of 4.
  The file-view phase test (`funding-portal.spec.ts:252`, limit now 480 s) took 68.4 s.
- Slowest spec file: `workflows.spec.ts` (5.8 min).

## Flakes (EN688, EN699)

**Unit, integration and test:db: none.** Every file passed in the whole run. The known flake C443 (`payments-authorizenet.test.ts:142`)
did not fail this time.

**E2e:** run 1 had 3 failures. Each one waited 5 s for a status line, under load. The batch rerun of their 3 files then passed all 11
tests. That covers the 3 failures and the 7 tests that did not run, plus the 1 test in those files that passed in run 1. So all 3 are load
flakes, settled in the batch. No file failed the batch, so no file needed an alone run.

| Test | Run 1 | Batch |
|---|---|---|
| `a2p.spec.ts:41` › an owner fixes what the review names, sees the fees and submits once | failed at 20.4 s: `toBeVisible` (5 s), the "Texting through Trifecta now: +13125550177." status under Twilio texting; `:129` did not run | `:41` passed in 7.2 s, `:129` in 2.5 s |
| `appointment-series.spec.ts:77` › at 375 with the keyboard only: every week, 4 visits… | failed at 20.8 s: `toBeVisible` (5 s), the dialog's "1 visit falls on a taken time out of 3." status; `:130` and `:183` did not run | `:77` passed in 9.1 s, `:130` in 7.0 s, `:183` in 6.7 s |
| `signing.spec.ts:93` › the deal shows Signed within a tick and the owner opens the signed copy with fresh MFA | failed at 15.8 s: `toBeVisible` (5 s), the "Enter a code from your authenticator app to continue." status; `:122`, `:134`, `:140` and `:171` did not run | `:93` passed in 28.7 s; `:62`, `:122`, `:134`, `:140` and `:171` passed |

- None of the 3 files is changed by F1-5b.
- No run's global setup failed, so the retry for that case was not used.

## Restored, not committed (C420)

- Run 1 rewrote **17 tracked ledger screenshots**. The script restored them with `git checkout --` right after the run, restoring only
  files the run changed (none were changed before it). They were not staged and not committed. The 17 are:
  - 5 under `design/built/f1-5a/`: close-dialog-390, closed-390, offers-1440, offers-390, preferences-390;
  - 10 under `design/built/f1-6a/`: documents, funded, lost, offers and passed, each at 1440 and 390;
  - 2 under `design/built/f1-7/`: card-1440, card-390.
- The batch changed no tracked file (0 restored).
- The untracked `design/built/f1-5b/` screenshots were redrawn by run 1 and left as they are. Git has no copy to restore them from.
- List in `restored.txt`.

## CPU (cpu.log, a sample every 30 s; the 5 top processes are logged at 90% or more)

| Window | Samples | Median | Min | Max | At 90% or more | At 100% | Games |
|---|---|---|---|---|---|---|---|
| Whole gate (23:17–01:36) | 257 | 74% | 23% | 100% | 93 | 82 | RobloxPlayerBeta and RobloxStudioBeta in every sample |
| Before the e2e (23:17–00:08) | 97 | 60% | 26% | 100% | 22 | 19 | both |
| e2e run 1 | 155 | 85% | 23% | 100% | 70 | 63 | both |
| e2e batch | 4 | 60.5% | 43% | 96% | 1 | 0 | both |

- A Roblox player and Roblox Studio ran through the whole gate. No VALORANT process was seen.
- The Roblox player's process id changed between the first sample (27504) and the last (27724), so it was restarted during the gate.
  I did not do that.
- Under EN688 the gate ran anyway, with no quiet-machine wait.

## Not run

- No e2e alone runs were needed.
- No second whole e2e was run.
- The paid statement eval was not run.
- `npm ci` was not needed.

## Processes I stopped

- None of the gate's. Every process the gate started ended on its own. I stopped only my own two watchers of `summary.txt` (a wait loop
  and a log monitor).

## Files

- Gate script and logs: `C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-5b\`
  - `gate.sh` (Merge F1-7b's gate with EN699's batch-then-alone e2e rerun, F1-2c's test:db rerun and the JSON summaries of `report.mjs`)
  - `summary.txt`, `cpu.log`, `01-reset.log` … `13-demo-reset.log`
  - `11-e2e-1.{log,json,txt}`, `14-e2e-batch.{log,json,txt}`, `run1-bad-files.txt`, `e2e-results.txt`
  - `restored.txt`, `flakes.txt` (empty)
- Carries are unchanged and were not touched here:
  - I1 is C440 (lane 1 `stopped_at`, then lane 2's "Stopped on" card, before staging or main).
  - N1 is C444.
  - C443 (the payments-authorizenet id collision) is with F1-2b.
