# Merge F1-10 report (lane 2, EN748)

**Status: green.** Every step of the whole gate passed.
- The whole e2e had one failure, `funding-portal.spec.ts:367`, and the serial test after it did not run. The file passed 9 of 9 in the
  batch rerun, so no alone run was needed.
- The failure is a time-of-day bug in that test, not in the app (see "The e2e"). It fails only between 06:00Z and 08:00Z, and the
  run reached it at 07:46Z.
- There were no unit or integration flakes and no setup errors.
- `calls-transcripts.spec.ts:87` passed in 25.7 s against its new 90 s limit (EN740, C467).

Nothing was pushed to feat, main or staging. Origin feat can fast-forward from `839f47ac` to `014c8650`.

## Refs

- **Head:** `014c8650ad4a10e5202cd399ade2fb2a60a721aa` (014c8650) on `feat/lane2-f1-10`, lane 2 (`Worktrees\lane2`).
- **Rebase:**
  - The old head was 73845e78, on base bd7b6747.
  - I rebased it with a plain `git rebase` onto origin `feat/automation-engine` at `839f47ac`. That was FETCH_HEAD, fetched at 06:32Z:
    bd7b6747 plus 5 ledger-only commits.
  - All 17 commits replayed. `git range-diff` shows each one unchanged (`=`):

    | Old | New | Old | New |
    |---|---|---|---|
    | cd0de9ef | `e39c72c4` | 5df9b3f2 | `a603ef36` |
    | 4c6947f0 | `0029eb93` | 69408ef4 | `5f24b927` |
    | 42c03c73 | `d28293ca` | e741b1e8 | `03cc4f5c` |
    | 58709dd3 | `7ab2a410` | cfe03fc0 | `36080b58` |
    | 5a448eff | `d1c68aa4` | 159d03ef | `16b70c16` |
    | 0a5ab44f | `ee95e6f3` | 40bbe116 | `d73f4807` |
    | ac23528c | `a844f1ba` | 22adb76d | `13369f2d` |
    | 6c3b9641 | `9699754b` | 73845e78 | `014c8650` |
    | 3f461875 | `01303ea2` | | |

  - **No conflicts.**
    - Origin's 19 changed files since bd7b6747 are all under `.superpowers/`.
    - F1-10's 40 files have none under `.superpowers/`.
    - No file changed on both sides.
    - Outside `.superpowers/`, the new head is identical to 73845e78.
- **Moved files: 12.** These untracked F1-10 screenshots in lane 2 are tracked in origin's ledger commits, so they would have blocked the
  rebase. I moved them, not deleted them, to `scratchpad\merge-f1-10\lane2-untracked\` with their paths kept. The list is in `collide.txt`.
  - All 12 are under `design/built/f1-10/`: deal-conditions-asked-390, deal-conditions-one-press-1440, hq-no-hub-staff-1440,
    hq-numbers-waiting-1440 and -390, offers-1440 and -390, signed-again-1440 and -390, signed-application-390,
    signed-stopped-1440 and step-5-document-390.
  - 7 are byte for byte the same as origin's tracked copies. 5 differ: deal-conditions-asked-390, deal-conditions-one-press-1440,
    hq-no-hub-staff-1440 and both hq-numbers-waiting shots.
  - Lane 2 now has origin's tracked copies. `deal-recheck-1440.png` is not tracked at origin, so it stayed in place, still untracked.
- **Base:** origin feat `839f47ac` is an ancestor of HEAD. I checked after the rebase and again after a final fetch at 08:23:19Z, when
  origin feat was still `839f47ac`. So origin feat can fast-forward by 17 commits: 40 files outside `.superpowers/`, +1,683 −334.
- **Backups (no force):**
  - `origin/feat/lane2-f1-10` stays at the old head 73845e78, untouched.
  - The new branch `origin/feat/lane2-f1-10-b` was pushed at 014c8650 right after the rebase.
  - I checked both with `git ls-remote` after the gate. Origin main is `864f8472`, and there is no `staging` branch on origin. I touched neither.
- **Package:** package.json and package-lock.json did not change on either side, so I did not run `npm ci`.
- **Migrations:** **431** were applied on the reset, as expected. The last is `20261109183146_funding_f1_vault_held_order.sql`. F1-10
  adds none.
- **Skip-worktree:** `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` are still flagged (`S`). I staged neither, and I
  staged nothing at all.
- **Ruling text:** EN748 is not in `progress.md` yet. I worked from the brief.

## The gate, head 014c8650: green

**Lock.**
- It was free when the gate started. The script took it atomically (noclobber) at 06:34:48Z with the holder line
  "lane2 Merge F1-10 2026-11-10T06:34:48Z".
- It was held with no gap from then, through the e2e and its rerun, until after demo:reset.
- The EXIT trap released it at 08:23:03Z after checking the holder line. No other holder was seen, and there was no wait.

| Step | Result | Time (Z) |
|---|---|---|
| db reset | 431 migrations | 06:34:48–06:35:27 |
| seed:packs | 14 new packs, 0 already up to date | 06:35:28 |
| gen:types | line endings only; the file was restored with `git checkout --`, not staged | 06:35:29 |
| test:db | Files=220, Tests=12,564, PASS (224 s) | 06:35:29–06:39:14 |
| unit | 440 files, **10,173 of 10,173** passed (47.5 s) | 06:39:14–06:40:03 |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 127 files, **1,297 of 1,297** passed (2,249 s) | 06:40:03–07:17:32 |
| typecheck (.next cleared first) | exit 0 | 07:17:39 |
| lint | 0 errors; 2 warnings, both in the untracked `.superpowers` mock-src files (`98-batch1.mjs`, `partners.mjs`), the same as before | 07:18:10 |
| build (.next cleared first) | exit 0, compiled in 11.4 s, 38 static pages; no font-fetch error | 07:19:01 |
| demo:seed | exit 0 (it did not refuse) | 07:19:17 |
| e2e run 1 (NODE_OPTIONS unset, .next cleared, port 3200 free, 0 tracked changes before, `--workers=1`) | **605 passed, 1 failed, 1 did not run, of 607** (1.0 h); 1 file with a failed or not-run test | 07:19:17–08:20:01 |
| e2e batch rerun of that file (`funding-portal.spec.ts`) | **9 of 9 passed** (2.7 min) | 08:20:06–08:22:46 |
| npm audit --omit=dev | 0 vulnerabilities | 08:22:49 |
| demo:reset | exit 0 | 08:23:03 |
| worktree after | 0 tracked changes; port 3200 free; head 014c8650 | 08:23:03 |

- The e2e has 607 tests, 7 more than Merge F1-6b's 600.
- **EN740 / C467:** `calls-transcripts.spec.ts` passed 2 of 2 in run 1. `:87` passed in **25.7 s** (started 07:29:14Z) against its new
  90 s limit, and `:136` passed in 4.2 s.
- **C469:** `funding-hq.spec.ts` passed **9 of 9** in run 1, including `:401` "Next lender to join". The run was after 06:00Z, outside the
  window, so no rerun was needed.
- **C468:** plans and proposals passed in run 1, and there was no "More than one agency exists" cascade.
- **F1-10's own specs passed in run 1:**
  - funding-deal, submissions, funding-apply, funding-hq, document-link, authorizations, client-messages, plans, proposals and
    calls-transcripts;
  - funding-portal passed in the batch.
- The `.next` cache was not cleared between e2e runs; the script keeps the dev cache warm, as before.

## The e2e

**Run 1: one failure, a test that fails between 00:00 and 02:00 Chicago time.**
- The test is `funding-portal.spec.ts:367`, "What you signed: a permission that stopped says so; given again, the new one does not"
  (F1-10's C440 test). It started at 07:46:28Z and failed after 14.9 s at line 382.
- It expected "Stopped on Nov 10, 2026" and the page showed "Stopped on Nov 9, 2026".
- **Why.** The test writes the revocation with `captured_at = now() - interval '2 hours'`. It then expects the stop date to be today in
  `America/Chicago` (its `today()` helper).
  - At 07:46Z, two hours earlier was 05:46Z, which is 23:46 on Nov 9 in Chicago. So the page was right to show Nov 9.
  - The test fails whenever it runs between 06:00Z and 08:00Z (00:00 to 02:00 Chicago time while Chicago is on standard time).
- **This is not a load failure and not an app bug.** The stop date is shown on the client's calendar, as C440 asks. Only the test's
  expectation is off in that window.
- `:410`, the test after it, did not run because the file is serial.

**The batch.** `funding-portal.spec.ts` alone in one run at 08:20Z: **9 of 9 passed**. `:367` passed in 12.2 s, starting at 08:22:23Z,
outside the window. No alone run was needed.

**Suggested carry (not this gate's to fix):** in `funding-portal.spec.ts:367`, write the revocation at `now()` or a few minutes earlier,
or compute the expected date from the inserted `captured_at` in Chicago time. As it stands, the test goes red in any gate that reaches it
between 06:00Z and 08:00Z.

## Flakes (EN688, EN699)

| Where | Test | Whole run | Rerun | Settled |
|---|---|---|---|---|
| e2e | `funding-portal.spec.ts:367` (with `:410` not run behind it) | failed at 07:46Z (date 2 hours back crosses Chicago midnight) | the file passed 9 of 9 in the batch at 08:20Z | settled in the batch; a time-of-day test bug, not load |

- Unit, integration and test:db: no failures, so there were no reruns.
- Build: no setup error.

## Restored, not committed (C420)

All 75 restored files are tracked ledger screenshots under `.superpowers/.../design/built/`. I restored them with `git checkout --` right
after each run, and only files that run changed; nothing was changed before the e2e. None was staged or committed.

- **After run 1: 58 files.**
  - `f1-4/`: step-5-1440, step-5-390 (2);
  - `f1-5a/`: close-dialog-390, closed-390, offers-1440, offers-390, preferences-390 (5);
  - `f1-5b/`: file-funded, file-lenders, file-lost and file-offers at 1440 and 390, and file-offers-200-percent (9);
  - `f1-6b/`: the 22 deal shots (apply, closing, documents, funded, lost, offers, offers-staff, passed and review at 1440 and 390, plus
    funded-staff-1440, missing-390, send-dialog-1440 and signed-1440);
  - `f1-7/`: card-1440, card-390 (2);
  - `f1-9/`: the 9 hq-money and hq-staff shots;
  - `f1-10/`: deal-conditions-asked-390, deal-conditions-one-press-1440, hq-no-hub-staff-1440, hq-numbers-waiting-1440 and -390,
    offers-1440 and -390, signed-application-390 and step-5-document-390 (9).
- **After the batch: 17 files.**
  - `f1-5a/`: close-dialog-390, closed-390, preferences-390;
  - `f1-5b/`: the same 9;
  - `f1-10/`: offers-1440 and -390, signed-again-1440 and -390, signed-stopped-1440.
- The full list, with the run that changed each file, is in `restored.txt`. After demo:reset the worktree had no tracked changes.
- `f1-10/deal-recheck-1440.png` is untracked, so the runs may have rewritten it; that is not a C420 restore.

## CPU (cpu.log: a sample about every 30 s; the 5 top processes logged at 90% or more)

| Window | Samples | Median | Min | Max | At 90% or more | At 100% |
|---|---|---|---|---|---|---|
| Whole gate (06:34–08:23) | 207 | 43% | 9% | 100% | 5 | 2 |
| Before the e2e (06:34–07:19) | 85 | 37% | 9% | 100% | 2 | 1 |
| e2e run 1 (07:19–08:20) | 116 | 48.5% | 10% | 100% | 3 | 1 |
| Batch (08:20–08:23) | 6 | 44% | 26% | 68% | 0 | 0 |

- **A much quieter machine than Merge F1-6b's** (e2e median 94%, batch 100%).
- **Other programs.** Roblox Studio (process id 29340) was in all 207 samples. No VALORANT, no Roblox player and no other game was seen.
- **Top processes in the 5 samples at 90% or more:** node 8, vmmemwsl 5, MsMpEng (Defender) 3, explorer 2, chrome-headless-shell 2, and
  one each of System, supabase, SearchIndexer, Docker Desktop and CorsairCpuIdService.
- Under EN688 the gate ran with no quiet-machine wait. I stopped no process.

## For the controller

1. **Fast-forward.** Origin feat can fast-forward from `839f47ac` to `014c8650` (17 commits). The backup is `origin/feat/lane2-f1-10-b`.
2. **A new test carry: `funding-portal.spec.ts:367` fails between 06:00Z and 08:00Z.** Its revocation is dated two hours back, and the
   test expects today's Chicago date. Choose one:
   - carry it to the next lane 2 task;
   - or accept that gates in that window will see it fail once and pass on the rerun.
3. **The moved screenshots.** The 5 lane 2 F1-10 shots that differ from origin's tracked copies are in `scratchpad\merge-f1-10\lane2-untracked\`
   if the ledger should hold them. They are the fix round 2 versions: deal-conditions-asked-390, deal-conditions-one-press-1440,
   hq-no-hub-staff-1440 and hq-numbers-waiting-1440 and -390. The untracked `deal-recheck-1440.png` is still in lane 2.

## Not run

- No alone e2e run: the batch settled the only failed file.
- The paid statement eval and the real model were not called.
- `npm ci` was not needed.

## Processes I stopped

- None of anyone else's. Every process the gate started ended on its own. I stopped only my own log monitors on `summary.txt`.

## Files

- Gate script and logs: `C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-10\`
  - `gate.sh` (Merge F1-6b's gate with only the folder, the holder line and the header changed) and `report.mjs` (unchanged)
  - `summary.txt`, `cpu.log`, `gate.out`, `00-rebase.log`, `00-push.log`, `01-reset.log` … `13-demo-reset.log`
  - the e2e runs: `11-e2e-1.{log,json,txt}` and `14-e2e-batch.{log,json,txt}`
  - `flakes.txt` (empty), `e2e-results.txt`, `run1-bad-files.txt`, `restored.txt`, `status-before-e2e.txt` and `status.txt` (both empty)
  - `mapping.txt` (range-diff), `old-commits.txt`, `new-commits.txt`, `old-head.txt`, `base.txt`, `collide.txt`, `new-in-base.txt`,
    `untracked-before.txt`, `untracked-all-before.txt`, `base-tracked.txt`, `origin-changed.txt`, `f110-changed.txt`
  - `lane2-untracked\` (the 12 moved screenshots)
- This report is not committed (`.superpowers/` is never staged).
