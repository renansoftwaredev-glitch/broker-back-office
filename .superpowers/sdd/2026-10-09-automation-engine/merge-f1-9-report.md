# Merge F1-9 report (lane 2, EN721)

**Status: green.** Every gate step passed. The whole e2e passed **593 of 593** on its first run, so no e2e rerun was needed. One
integration test failed in the whole run and again in the first alone run, then passed in the second alone run, so it counts as a flake.
The cause was another program writing to the machine's temp folder, not F1-9 (see Flakes). Nothing was pushed to feat, main or staging;
the controller fast-forwards feat. The gate ran under EN688 and EN699, with no quiet-machine wait.

**The controller must decide one thing:** the local `feat/automation-engine` in the main worktree is at `cb7ccb10`, which is 14 commits
ahead of origin feat `06fb78c3` and not pushed. Those commits are F1-2f, C459 and three ledger commits. The new head is built on origin feat
06fb78c3, so origin feat can fast-forward to it, but the local feat cannot. F1-9 and those 14 commits change no file in common, and a
trial `git merge-tree` of the local feat with the new head is clean. See "Base and the local feat".

## Refs

- **Head:** `0fe6d59b79d79edb18025eae92e0a2d7bfed7b75` (0fe6d59b) on `feat/lane2-f1-9`, lane 2 (`Worktrees\lane2`).
- **Rebase:** the old head was 7215d60c, on base 14b95d51. It was rebased with a plain `git rebase` onto origin `feat/automation-engine`
  `06fb78c3` (FETCH_HEAD, fetched just before the gate started at 11:09:50Z; Merge F1-3b plus ledger commits, 14 commits ahead of 14b95d51).
  - 7 commits replayed. `git range-diff` shows each one unchanged:

    | Old | New |
    |---|---|
    | 58784db6 | `eda3fb11` |
    | 15379422 | `791b4302` |
    | 1908d6ad | `c6b63582` |
    | 74921d75 | `f1e75be3` |
    | 7ae14b31 | `7480394e` |
    | 98678868 | `8d02d227` |
    | 7215d60c | `0fe6d59b` |

  - **No conflicts.** No file outside `.superpowers` changed on both sides since 14b95d51. Origin's 25 changed files are F1-3b's:
    `src/lib/funding/hq.ts`, `next.config.ts`, `src/lib/actions/common.ts`, the statement worker route and server, `src/lib/vault/access-log.ts`,
    `docs/go-live.md`, 3 migrations, `database.types.ts`, pgTAP, integration and unit tests. F1-9's 22 changed files (the Funding HQ page and
    its components, `pipelines/page.tsx`, the staff form files, `statement-scan.test.ts`, `statement-eval.test.ts`, `deadlines.spec.ts`,
    `funding-hq.spec.ts`, `plans.spec.ts` and the unit tests) touch none of them. Lists: `origin-changed.txt`, `f19-changed.txt`.
- **Moved files: 10.** These untracked screenshots in lane 2 are tracked at 06fb78c3 and would have blocked the rebase. They were moved,
  not deleted, to `scratchpad\merge-f1-9\lane2-untracked\` with their paths kept (list in `collide.txt`). All are under
  `design/built/f1-9/`: hq-money-1440, hq-money-200-percent, hq-money-390, hq-money-processor-1440, hq-money-processor-390, hq-staff-1440,
  hq-staff-390, hq-staff-processor-1440, hq-staff-processor-390 and staff-form-required-field-1440.
  - 9 of the moved copies differ byte for byte from origin's tracked copies; staff-form-required-field-1440 is identical. Lane 2 now has
    origin's tracked copies of all 10.
- **Base:** origin feat 06fb78c3 is an ancestor of HEAD. I checked after the rebase and again after a fresh fetch at 13:01:35Z, when origin
  feat was still 06fb78c3. So origin feat can fast-forward by 7 commits (22 files outside `.superpowers`, +1,834 -337).
- **Backups (no force):** `origin/feat/lane2-f1-9` stays at the old head 7215d60c, untouched. The new branch `origin/feat/lane2-f1-9-b` was
  pushed at 0fe6d59b right after the rebase. Both were checked with `git ls-remote` after the gate.
- **Package:** package.json and package-lock.json are unchanged on both sides since 14b95d51, so `npm ci` was not run.
- **Migrations:** **424** were applied on the reset, as expected. The last is `20261109080316_funding_f1_statements_fix.sql`. F1-9 adds none.
- **Skip-worktree:** `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` are still flagged (`S`), and neither was staged.

## Base and the local feat

- Origin feat at the final fetch (13:01:35Z): `06fb78c3`. The new head is built on it.
- The main worktree's local `feat/automation-engine` is at `cb7ccb10`: 14 commits on top of 06fb78c3, not on origin. They are c08a002f,
  9e6ac9f8, cc7b3307, 3ea21318 (ledger and F1-2f failing first), a9eaf4e5 to 1d24fbed (F1-2f: C441, C445, C448, C449, C450, C452, with 2
  migrations, `20261109110024_funding_f1_signed_text.sql` and `20261109111847_funding_f1_preferences_keep.sql`), and cb7ccb10 (C459).
- 0fe6d59b does not contain them, so local feat cannot fast-forward to 0fe6d59b. The two sides share no changed file outside `.superpowers`
  (`local-feat-changed.txt` against `f19-changed.txt`), and `git merge-tree --write-tree cb7ccb10 0fe6d59b` exits 0 (clean).
- This gate did not test F1-9 together with those 14 commits or their 2 migrations (426 in all).

## The gate, head 0fe6d59b: green

**Lock** "lane2 Merge F1-9 2026-11-09T11:09:50Z": it was free (no wait). I took it at 11:09:50Z with noclobber. It was held with no gap
from before the e2e started until after the last step. The script's EXIT trap released it at 13:01:09Z, after checking the holder line.

| Step | Result | Time (Z) |
|---|---|---|
| db reset | 424 migrations | 11:09:50–11:10:24 |
| seed:packs | 14 new packs, 0 already up to date | 11:10:25 |
| gen:types | line endings only; file restored with `git checkout --`, not staged | 11:10:27 |
| test:db | Files=215, Tests=12,457, PASS (216 s) | 11:10:27–11:14:05 |
| unit | 434 files, **10,024 of 10,024** passed (44 s) | 11:14:05–11:14:50 |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 127 files, **1,288 of 1,289** passed; 1 failed: `funding-statements.test.ts`, "the worker route reads it in memory …" (2,272 s) | 11:14:50–11:52:42 |
| integration, that file alone (1st) | 8 of 9; the same test failed | 11:53:20 |
| integration, that file alone (2nd) | **9 of 9** passed: flake | 11:54:08 |
| typecheck (.next cleared first) | exit 0 | 11:54:54 |
| lint | 0 errors; 2 warnings, both in the untracked `.superpowers` mock-src files (`98-batch1.mjs`, `partners.mjs`), the same as Merge F1-4 | 11:55:32 |
| build (.next cleared first) | exit 0, compiled in 12.8 s, 38 static pages | 11:56:26 |
| demo:seed | exit 0 (it did not refuse) | 11:56:43 |
| e2e run 1 (NODE_OPTIONS unset, .next cleared, port 3200 free, 0 tracked changes before, `--workers=1`) | **593 of 593 passed**, 0 failed, 0 did not run, 0 flaky, 1.1 h | 11:56:45–13:00:51 |
| e2e batch and alone runs | not needed (no file had a failed or not-run test) | – |
| npm audit --omit=dev | 0 vulnerabilities | 13:00:54 |
| demo:reset | exit 0 | 13:01:09 |
| worktree after | 0 tracked changes; port 3200 free | 13:01:09 |

- The e2e has 593 tests, 3 more than Merge F1-4's 590.
- F1-9's own spec and the specs next to it all passed: funding-hq 7 of 7, plans 27 of 27 (the whole file, not only its lender-hub part),
  deadlines 2 of 2 (I1), vault 4 of 4, loading 2 of 2, navigation 11 of 11, hq 12 of 12, funding-money 8 of 8 and funding-apply 4 of 4.
- **C451 held:** `statement-scan.test.ts` and `statement-eval.test.ts` passed in the whole unit run (no timeout).
- Slowest spec file: `workflows.spec.ts` (5.7 min).

## Flakes (EN688, EN699)

- **`tests/integration/funding-statements.test.ts`, "the worker route reads it in memory: one call, the cost added, the summary saved,
  nothing written to Storage or disk"**: it failed in the whole run, failed in the first alone run, and passed 9 of 9 in the second alone run.
  - **Cause, not F1-9:** line 175 checks that no new name appears anywhere in the machine's temp folder (`os.tmpdir()`,
    `C:\Users\Renan\AppData\Local\Temp`) while the worker runs.
    - In the whole run a folder `labbot-preview-transcripts-mt1SUj` was made there at 11:41:06Z, during the test.
    - In the first alone run a file `soakprobe.ts` was written there at 11:52:50Z. It imports from
      `C:/Users/Renan/Desktop/Plus1LabBot/...`, a separate project open in another session.
    - That temp folder holds 5,806 `labbot-preview-transcripts-*` folders, made at about 20 to 140 an hour. No file in this repo mentions
      "labbot".
  - F1-9 does not touch this test or the statement worker (F1-3b's files).
  - **Already handled:** the local feat's `cb7ccb10` (C459, EN722) gives the worker call its own empty temp folder. It is not in this head
    (see "Base and the local feat").
- No other test failed. test:db, unit and the whole e2e passed on their first runs.

## Restored, not committed (C420)

- The e2e rewrote **37 tracked ledger screenshots**. The script restored them with `git checkout --` right after the run, restoring only
  files the run changed (none were changed before it). They were not staged and not committed. The 37 are:
  - 2 under `design/built/f1-4/`: step-5-1440, step-5-390;
  - 5 under `design/built/f1-5a/`: close-dialog-390, closed-390, offers-1440, offers-390, preferences-390;
  - 9 under `design/built/f1-5b/`: file-funded, file-lenders, file-lost and file-offers at 1440 and 390, and file-offers-200-percent;
  - 10 under `design/built/f1-6a/`: documents, funded, lost, offers and passed, each at 1440 and 390;
  - 2 under `design/built/f1-7/`: card-1440, card-390;
  - 9 under `design/built/f1-9/`: hq-money-1440, hq-money-200-percent, hq-money-390, hq-money-processor-1440, hq-money-processor-390,
    hq-staff-1440, hq-staff-390, hq-staff-processor-1440, hq-staff-processor-390.
- List in `restored.txt`.

## CPU (cpu.log, a sample every 30 s; the 5 top processes are logged at 90% or more)

| Window | Samples | Median | Min | Max | At 90% or more | At 100% |
|---|---|---|---|---|---|---|
| Whole gate (11:09–13:01) | 211 | 55% | 15% | 100% | 34 | 29 |
| Before the e2e (11:09–11:56) | 90 | 41.5% | 15% | 100% | 9 | 8 |
| e2e (11:56–13:00) | 121 | 65% | 24% | 100% | 25 | 21 |

- A Roblox player (RobloxPlayerBeta, process id 22084) ran in every sample. No Roblox Studio and no VALORANT process was seen.
- At 90% or more, the top processes were node (44 times), vmmemwsl, python and MsMpEng (Defender) (33 each), chrome-headless-shell (13),
  System (6), claude and chrome (2 each). The python process is not the gate's.
- Under EN688 the gate ran anyway, with no quiet-machine wait.

## Not run

- No e2e batch or alone runs were needed, and no second whole e2e was run.
- F1-9 was not tested together with the local feat's 14 unpushed commits (see "Base and the local feat").
- The paid statement eval and the real model were not called.
- `npm ci` was not needed.

## Processes I stopped

- None. Every process the gate started ended on its own. My log monitors on `summary.txt` expired or ended on their own.

## Files

- Gate script and logs: `C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-9\`
  - `gate.sh` (Merge F1-4's gate with the folder and the holder line changed), `report.mjs`
  - `summary.txt`, `cpu.log`, `00-rebase.log`, `01-reset.log` … `13-demo-reset.log`, `11-e2e-1.{log,json,txt}`,
    `rerun-int-tests_integration_funding-statements.test.ts.log`, `rerun2-int-tests_integration_funding-statements.test.ts.log`,
    `flakes.txt`, `restored.txt`, `run1-bad-files.txt` (empty), `e2e-results.txt` (empty), `status-before-e2e.txt` and `status.txt` (both empty)
  - `mapping.txt` (range-diff), `old-commits.txt`, `new-commits.txt`, `old-head.txt`, `base.txt`, `collide.txt`, `untracked-before.txt`,
    `base-tracked.txt`, `origin-changed.txt`, `f19-changed.txt`, `local-feat-changed.txt`
  - `lane2-untracked\` (the 10 moved screenshots)
- Carries are unchanged and were not touched here: C458 (R1 from the F1-9 re-review, the no-hub page's money wiring check) is the
  controller's.
