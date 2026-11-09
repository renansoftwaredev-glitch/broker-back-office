# Merge F1-4 report (lane 2, EN712, EN714)

**Status: green.** The first gate run stopped red at test:db. One pgTAP test, outreach_gate M7, failed because of the calendar, not
because of F1-4. Under EN714 I fixed that test in its own commit on top of the rebased head, as a named one-time exception. The whole gate
then ran again from db reset, and every step passed on the first try. The e2e passed **590 of 590**, so no rerun was needed. Nothing was
pushed to feat, main or staging; the controller fast-forwards feat. The gate ran under EN688 and EN699, so there was no quiet-machine wait.

## Refs

- **Head:** `14b95d51554568949230e7b050e660b0a9990b6f` (14b95d51) on `feat/lane2-f1-4`, lane 2 (`Worktrees\lane2`).
- **Rebase:** the old head was e86e50ae, on base 6e302303. It was rebased with a plain `git rebase` onto origin `feat/automation-engine`
  e0270135 (FETCH_HEAD; Merge F1-2b plus ledger commits, 39 commits ahead of 6e302303).
  - 7 commits replayed. `git range-diff` shows each one unchanged:

    | Old | New |
    |---|---|
    | 274618c2 | `a63e5b54` |
    | 0a465322 | `d826ffc5` |
    | 9537d44e | `f33c9a37` |
    | 70069391 | `0bb7699d` |
    | f71a3b5d | `9b68c1c5` |
    | 9bf5651c | `d6b46bf9` |
    | e86e50ae | `32322a1d` |

  - One commit added on top under EN714: `14b95d51` "test(outreach): EN714 outreach_gate M7 takes its day from the transaction's own
    time, never the real today". It changes only `supabase/tests/outreach_gate.test.sql` (+9 -4).
  - **No conflicts.** No file outside `.superpowers` is changed on both sides since 6e302303. Origin's changes (F1-2b: lane 1's actions and
    connectors, `src/lib/vault/link.ts`, `tests/e2e/submissions.spec.ts`, 6 migrations, pgTAP and unit tests) do not touch F1-4's files
    (`/d/[token]/page.tsx`, `link-page.tsx`, `portal-footer.tsx`, `link-copy.ts`, `src/lib/nav.ts`, `tests/unit/funding/email-paths.test.ts`
    and the rest). Lists: `origin-changed.txt`, `f14-changed.txt`.
- **Moved files: 27.** These untracked screenshots in lane 2 are tracked at e0270135 and would have blocked the rebase. They were moved,
  not deleted, to `scratchpad\merge-f1-4\lane2-untracked\` with their paths kept (list in `collide.txt`):
  - 16 under `design/built/f1-4/`: check-email-1440, check-email-390, preferences-held-390, staff-apply-1440, staff-apply-390,
    step-1-1440, step-1-390, step-2-1440, step-2-390, step-3-1440, step-3-200-percent, step-3-390, step-4-1440, step-4-390, step-5-1440,
    step-5-390;
  - 11 under `design/built/f1-5b/`: file-documents, file-funded, file-lenders, file-lost and file-offers at 1440 and 390, and
    file-offers-200-percent.
  - Lane 2 now has origin's tracked copies of all 27.
- **Base:** origin feat e0270135 is an ancestor of HEAD. I checked after the rebase, after the EN714 commit, and again after a fresh fetch
  at 07:39:24Z, when origin feat was still e0270135. So feat can fast-forward by 8 commits (33 files outside `.superpowers`, +3,232 -42).
- **Backups (no force):** `origin/feat/lane2-f1-4` stays at the old head e86e50ae, untouched. The new branch `origin/feat/lane2-f1-4-b`
  was pushed at 32322a1d right after the rebase, then fast-forwarded to 14b95d51 after the EN714 commit.
- **Package:** package.json and package-lock.json are unchanged on both sides since 6e302303, so `npm ci` was not run.
- **Migrations:** **421** were applied on each reset, as expected. The last is `20261109031926_funding_f1_stips_fix_3.sql`. Neither F1-4 nor
  EN714 adds one.
- **Skip-worktree:** `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` are still flagged (`S`), and neither was staged.

## First run, head 32322a1d: red at test:db

**Lock** "lane2 Merge F1-4 2026-11-09T05:39:14Z": it was free (no wait). I took it with noclobber. The EXIT trap released it at 05:43:46Z,
after checking the holder line. The e2e never started.

| Step | Result | Time (Z) |
|---|---|---|
| db reset | 421 migrations | 05:39:14–05:40:05 |
| seed:packs | 14 new packs, 0 already up to date | 05:40:06 |
| gen:types | line endings only; file restored with `git checkout --`, not staged | 05:40:07 |
| test:db | Files=213, Tests=12,325, **1 failed** (outreach_gate test 161), FAIL (213 s) | 05:40:07–05:43:43 |
| test:db, outreach_gate alone (1st) | 195 tests, **test 161 failed again** | 05:43:43–05:43:46 |
| test:db, outreach_gate alone (2nd, by hand) | 195 tests, **test 161 failed again** | about 05:45 |
| everything after test:db | not run (the gate stopped) | – |

- **The test** (from 7ade83d6, R6c-3 fix round 1, EN457, 2026-10-27): under a Los Angeles session it took a mailbox at
  `2026-11-10 06:00+00` (1:00 on Nov 10 in New York) and expected `[Nov 10's caps lock held, Nov 9's not]`. It got `{t,t}`.
- **Why:** earlier in the same transaction, `message_begin` runs the gate at the real `now()` and takes the caps lock for today's New York
  day. A rolled-back probe showed that just before M7's take, New York's day was 2026-11-09 and the Nov 9 lock was already held. A second
  probe showed `message_begin` (lines 391–420) takes it. So the old M7 failed on every branch while it was Nov 9 in New York (2026-11-09
  05:00Z to 2026-11-10 05:00Z). Merge F1-2b's gate passed the same file at 03:51Z, when it was still Nov 8 there.
- F1-4 changes nothing under `supabase/` and not `src/lib/database.types.ts`.
- The first run's logs are in `run1\`.

## The EN714 fix

- **What changed:** M7's day is now New York's today + 400 days, worked out from the transaction's own time. A new helper,
  `pg_temp.m7_at()`, gives 1:00 in New York on that day. M7 takes the mailbox at that time and checks the same two locks as before: that
  day's lock is held, and the Los Angeles session's day (22:00 the day before) is not. The helper `caps_lock`, the single `is()` and the
  plan count (195) are unchanged. No migration and no app code were touched.
- **Proof, run at about 05:48Z, still Nov 9 in New York** (`en714\`; each probe ran a copy of the file through psql, rolled back):

  | Run | Test 161 | File |
  |---|---|---|
  | old file (the copy at 32322a1d) | **not ok**, have `{t,t}`, want `{t,f}` (194 ok, 1 not ok) | `old.log` |
  | new file | **ok** (195 ok) | `new.log` |
  | new file with a mutant `outreach_caps_lock` that locks the session's day | **not ok**, have `{f,t}`, want `{t,f}` (194 ok, 1 not ok) | `new-mutant.log` |
  | new file with a probe line | ok. New York's today 2026-11-09; M7's time 2027-12-14 01:00 in New York, 2027-12-13 22:00 in Los Angeles; the session's day 2027-12-13 | `new-probe.log` |
  | new file alone through `npx supabase test db` | **PASS**, Files=1, Tests=195 | `alone-new.log` |

  The mutant run shows M7 still catches a take that locks the session's day, so the check was not loosened.

## Second run, head 14b95d51: green

**Lock** "lane2 Merge F1-4 2026-11-09T05:48:41Z": it was free when the gate started (no wait). I took it at 05:48:41Z with noclobber. It
was held with no gap through the whole e2e. The script's EXIT trap released it at 07:38:59Z, after checking the holder line. Lane 1 took
it at 07:39:14Z ("lane1 F1-3b"); I did not touch that.

| Step | Result | Time (Z) |
|---|---|---|
| db reset | 421 migrations | 05:48:41–05:49:15 |
| seed:packs | 14 new packs, 0 already up to date | 05:49:16 |
| gen:types | line endings only; file restored with `git checkout --`, not staged | 05:49:17 |
| test:db | Files=213, Tests=12,325, PASS (258 s) | 05:49:17–05:53:36 |
| unit | 430 files, **9,959 of 9,959** passed (51 s) | 05:53:36–05:54:29 |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 126 files, **1,280 of 1,280** passed (2,393 s) | 05:54:29–06:34:23 |
| typecheck (.next cleared first) | exit 0 | 06:34:56 |
| lint | 0 errors; 2 warnings, both in the untracked `.superpowers` mock-src files (`98-batch1.mjs`, `partners.mjs`), the same as Merge F1-5b | 06:35:30 |
| build (.next cleared first) | exit 0, compiled in 12.3 s, 37 static pages | 06:36:22 |
| demo:seed | exit 0 (it did not refuse) | 06:36:38 |
| e2e run 1 (NODE_OPTIONS unset, .next cleared, port 3200 free, 0 tracked changes before, `--workers=1`) | **590 of 590 passed**, 0 failed, 0 did not run, 0 flaky, 1.0 h | 06:36:39–07:38:42 |
| e2e batch and alone runs | not needed (no file had a failed or not-run test) | – |
| npm audit --omit=dev | 0 vulnerabilities | 07:38:45 |
| demo:reset | exit 0 | 07:38:59 |
| worktree after | 0 tracked changes; port 3200 free | 07:38:59 |

- The e2e has 590 tests, 5 more than Merge F1-5b's 585.
- F1-4's own spec and the specs next to it all passed: funding-apply 4 of 4 (step 2 with every held box left ticked took 2.3 s; steps 2
  to 5 at 390 took 18.1 s), document-link 9 of 9, funding-portal 7 of 7, funding-hq 4 of 4, funding-consent 4 of 4, submissions 12 of 12
  and authorizations 2 of 2.
- Slowest spec file: `workflows.spec.ts` (5.6 min).

## Flakes (EN688, EN699)

- **Second run: none.** Every test:db, unit, integration and e2e test passed in its whole run. The known flakes (statement-scan and
  statement-eval timings, C451) did not fail this time.
- **First run:** outreach_gate M7 was not a flake. It failed the same way in all three runs. It was the calendar fault fixed under EN714.

## Restored, not committed (C420)

- The second run's e2e rewrote **28 tracked ledger screenshots**. The script restored them with `git checkout --` right after the run,
  restoring only files the run changed (none were changed before it). They were not staged and not committed. The 28 are:
  - 2 under `design/built/f1-4/`: step-5-1440, step-5-390;
  - 5 under `design/built/f1-5a/`: close-dialog-390, closed-390, offers-1440, offers-390, preferences-390;
  - 9 under `design/built/f1-5b/`: file-funded, file-lenders, file-lost and file-offers at 1440 and 390, and file-offers-200-percent;
  - 10 under `design/built/f1-6a/`: documents, funded, lost, offers and passed, each at 1440 and 390;
  - 2 under `design/built/f1-7/`: card-1440, card-390.
- The first run changed no tracked file (no e2e ran).
- List in `restored.txt`.

## CPU (cpu.log, a sample every 30 s; the 5 top processes are logged at 90% or more)

| Window | Samples | Median | Min | Max | At 90% or more | At 100% | Games |
|---|---|---|---|---|---|---|---|
| First run (05:39–05:43) | 9 | 42% | 19% | 100% | 1 | – | RobloxPlayerBeta and RobloxStudioBeta in every sample |
| Second run, whole gate (05:48–07:38) | 209 | 49% | 14% | 100% | 29 | 22 | both, in every sample |
| Second run, before the e2e (05:48–06:36) | 91 | 48% | 14% | 100% | 15 | 12 | both |
| Second run, e2e (06:36–07:38) | 118 | 49% | 14% | 100% | 14 | 10 | both |

- A Roblox player and Roblox Studio ran through both runs. No VALORANT process was seen.
- The Roblox player's process id changed during the second run (10516 in the first 56 samples, 34708 after), so it was restarted. I did not
  do that.
- Under EN688 the gate ran anyway, with no quiet-machine wait.

## Not run

- No e2e batch or alone runs were needed.
- No second whole e2e was run.
- The paid statement eval was not run.
- `npm ci` was not needed.

## Processes I stopped

- None of the gate's. Every process the gate started ended on its own. I stopped only my own wait loops and my log monitor on
  `summary.txt`.

## Files

- Gate script and logs: `C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-4\`
  - `gate.sh` (Merge F1-5b's gate, plus F1-2b's gen:types patch save, `FROM=int` resume and `finish` after the e2e; failed unit or
    integration files rerun one per vitest run)
  - second run: `summary.txt`, `cpu.log`, `01-reset.log` … `13-demo-reset.log`, `11-e2e-1.{log,json,txt}`, `run1-bad-files.txt` (empty),
    `restored.txt`, `flakes.txt` (empty)
  - first run: `run1\` (`summary.txt`, `cpu.log`, `01-reset.log` … `04-testdb-rerun2.log`)
  - the M7 diagnosis: `probe-outreach-gate.{sql,log}`, `probe2-outreach-gate.sql`
  - the EN714 proof: `en714\` (`old`, `new`, `new-mutant`, `new-probe` as `.sql` and `.log`, and `alone-new.log`)
  - `mapping.txt`, `old-commits.txt`, `new-commits.txt`, `old-head.txt`, `collide.txt`, `untracked-before.txt`, `base-tracked.txt`
  - `lane2-untracked\` (the 27 moved screenshots)
- Carries are unchanged and were not touched here: C448, C449, C450, C452 and C453 from the F1-4 re-review.
