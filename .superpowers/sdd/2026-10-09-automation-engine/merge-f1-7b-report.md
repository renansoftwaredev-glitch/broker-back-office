# Merge F1-7b report (lane 2, EN689)

**Status: green.** The whole merge gate ran on the rebased head 9b2d2610. One unit test failed once under load and passed alone at once
(load flake, below). Every other step passed on the first try, the e2e had no failure, and no second e2e was run. No commit was added.
Nothing was pushed to feat, main or staging; the controller fast-forwards feat. Run under EN688 (no quiet-machine wait).

## Refs

- **Head:** `9b2d26106aa1f88174652648d571368a71f6b741` (9b2d2610) on `feat/lane2-f1-7b`, lane 2 (`Worktrees\lane2`).
- **Rebase:** old head 673c5944 (merge base a27fa5dd, Merge F1-5a), plain `git rebase` onto origin `feat/automation-engine` 44c745f7
  (Merge F1-2e, 8 commits ahead of the merge base).
  - 3 commits replayed: b393fc6d → `a58c4c34`, cfc6b967 → `be0cb7ed`, 673c5944 → `9b2d2610`.
  - **No conflicts.** The two sides changed no file in common since a27fa5dd.
  - **Blocker cleared before the rebase:** origin feat now tracks 10 F1-5a screenshots under `design/built/f1-5a/` that lane 2 had as
    untracked copies. I moved those 10 (not deleted) to `scratchpad\merge-f1-7b\lane2-untracked\f1-5a\`: close-dialog-390,
    closed-390, dead-link-1440, dead-link-390, dead-link-sent-390, empty-link-1440, empty-link-390, offers-1440, offers-390,
    preferences-390. The list is in `moved.txt`. Lane 2's `design/built/f1-5a/` folder is now empty; the rebase brought origin's copies.
- **Base:** origin feat 44c745f7 is an ancestor of HEAD (checked after the rebase and again after a fetch at the end, 17:44Z), so feat
  can fast-forward.
- **Backups (no force):** `origin/feat/lane2-f1-7b` stays at the old head 673c5944, untouched. New branch `origin/feat/lane2-f1-7b-b`
  pushed at 9b2d2610 right after the rebase.
- **Package:** package.json and package-lock.json unchanged on both sides since a27fa5dd, so no `npm ci`.
- **Migrations:** 412 on reset, as expected (410 at Merge F1-5a plus origin's `20261108083845_funding_f1_held_read.sql` and
  `20261108091750_funding_f1_held_read_fix.sql`). The last is `20261108091750_funding_f1_held_read_fix.sql`. F1-7b adds none.

## Gate, head 9b2d2610

**Lock** "lane2 Merge F1-7b 2026-11-08T15:50:27Z (EN689, feat/lane2-f1-7b 9b2d2610)": free when the gate started; taken at 15:50:27Z,
released at 17:43:53Z by the script's EXIT trap after checking the holder line. Lane 1's F1-2c fix 1 took it 3 s later (17:43:56Z).

| Step | Result | Time (Z) |
|---|---|---|
| db reset | 412 migrations | 15:50:27–15:51:04 |
| seed:packs | 14 new packs, 0 already up to date | 15:51:05 |
| gen:types | line endings only; file restored, not staged | 15:51:07 |
| test:db | Files=209, Tests=12,144, PASS (222 s) | 15:51:07–15:54:51 |
| unit | 420 files, 9,801 tests: **9,800 passed, 1 failed** (load flake, see Flakes); the failing file alone **27 of 27** | 15:54:51–15:56:04 |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 124 files, **1,270 of 1,270** (2,474 s) | 15:56:04–16:37:18 |
| typecheck (.next cleared first) | exit 0 | 16:37:54 |
| lint | 0 errors; 2 warnings, both in the untracked `.superpowers` mock-src files (`98-batch1.mjs`, `partners.mjs`), the same as Merge F1-5a | 16:38:27 |
| build (.next cleared first) | exit 0, compiled in 12.7 s, 37 static pages | 16:39:23 |
| demo:seed | exit 0 | 16:39:44 |
| e2e run 1 (NODE_OPTIONS unset, .next cleared, port 3200 free, 0 tracked changes before, `--workers=1`) | **583 passed**, 0 failed, 0 flaky, 0 did not run, 1.1 h | 16:39:45–17:43:35 |
| e2e run 2 | not needed (run 1 had no failure) | – |
| npm audit --omit=dev | 0 vulnerabilities | 17:43:37 |
| demo:reset | exit 0 | 17:43:52 |
| worktree after | 0 tracked changes; port 3200 free | 17:43:53 |

- The e2e count is 583, 1 more than Merge F1-5a's 582 (F1-7b's new tests and changes on top of origin's F1-2e).
- Slowest spec file: `workflows.spec.ts` (5.9 min).

## Flakes

- **Unit, `tests/unit/funding/statement-scan.test.ts`**, test "fix round 2: the scan's memory, outside the V8 heap (EN649 I-1, M-9) >
  where the worker cannot report its memory, the process's own growth stops it": in the whole suite (15:54:51–15:55:52Z) it failed a
  timing assert, "expected 14622 to be less than 10000" (the test took 18.4 s). Rerun alone at once (15:55:53–15:56:04Z): **27 of 27
  passed** in 10 s. Load flake; the same file flaked the same way in F1-7b's own run. F1-7b does not touch it.
- Nothing else failed; the e2e log has no flaky or retry entry.

## Restored, not committed (C420)

- The e2e rewrote **12 tracked ledger screenshots**: the 10 F1-6a ones under `design/built/f1-6a/` (documents, funded, lost, offers,
  passed at 1440 and 390) and 2 F1-7 ones under `design/built/f1-7/` (card-1440, card-390), the same 12 as Merge F1-5a.
- The script restored them with `git checkout --` (only files the run changed; nothing was changed before the e2e). Not staged, not
  committed. List in `restored.txt`.
- The skip-worktree flags on `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` are still set; neither was staged.

## CPU (cpu.log, a sample every 30 s; the 5 top processes are logged at 90% or more)

| Window | Samples | Median | Min | Max | At 90% or more | Game |
|---|---|---|---|---|---|---|
| Whole gate (15:50–17:44) | 215 | 57% | 20% | 100% | 26 | RobloxPlayerBeta in every sample |
| Before the e2e (15:50–16:39) | 94 | 46% | 20% | 100% | 11 | RobloxPlayerBeta |
| e2e run 1 | 121 | 65% | 28% | 100% | 15 | RobloxPlayerBeta |

- A Roblox player (`RobloxPlayerBeta`) ran through the whole gate; no VALORANT process was seen. EN688: the gate ran anyway, with no
  quiet-machine wait.

## Not run

- No second whole e2e (not needed).
- The paid statement eval was not run.

## Processes I stopped

- None. Every process this gate started ended on its own.

## Files

- Gate script and logs: `C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-7b\`
  (`gate.sh`, `summary.txt`, `cpu.log`, `01-reset.log` … `13-demo-reset.log`,
  `rerun-unit-tests_unit_funding_statement-scan.test.ts.log`, `restored.txt`, `moved.txt`, `lane2-untracked\f1-5a\`).
- Minors M1 and M2 from the F1-7b review were not touched here; they go to F1-5b as carry C436.
