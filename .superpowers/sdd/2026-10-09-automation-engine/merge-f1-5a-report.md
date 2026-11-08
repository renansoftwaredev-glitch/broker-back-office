# Merge F1-5a report (lane 2, EN683)

**Status: green on the first run.** The whole merge gate ran on the rebased head a27fa5dd with no failure, no flake and no second e2e
run. No commit was added. Nothing was pushed to feat, main or staging; the controller fast-forwards feat.

## Refs

- **Head:** `a27fa5dda966798a0db689820b45197f31dc3472` (a27fa5dd) on `feat/lane2-f1-5`, lane 2 (`Worktrees\lane2`).
- **Rebase:** old head 5ecb2f59 (merge base a4554263, Merge F1-7), plain `git rebase` onto origin `feat/automation-engine` 26c57ca4
  (Merge F1-2d, 14 commits ahead of the merge base).
  - 5 commits replayed: 32396bdd → `2608a3e0`, 34bb45ec → `3c0d1cb3`, 30d68ca8 → `88fb7659`, 87e4b93f → `a00a4a27`, 5ecb2f59 → `a27fa5dd`.
  - **No conflicts.** The two sides changed no file in common since a4554263.
  - **Blocker cleared before the rebase:** origin feat now tracks 7 F1-7 screenshots under `design/built/f1-7/` that lane 2 had as
    untracked copies (written 2026-11-07 23:36 local). I moved those 7 (not deleted) to
    `scratchpad\merge-f1-5a\lane2-untracked\f1-7\` (broker-profile-1440, broker-profile-390, broker-profile-no-address-1440, card-1440,
    card-390, partner-footer-1440, partner-footer-390). `f1-7/confirm-390.png` stays in lane 2 untracked (origin does not track it).
- **Base:** origin feat 26c57ca4 is an ancestor of HEAD (checked after the rebase and again after a fetch at the end), so feat can
  fast-forward.
- **Backups (no force):** `origin/feat/lane2-f1-5` stays at the old head 5ecb2f59, untouched. New branch `origin/feat/lane2-f1-5-b`
  pushed at a27fa5dd right after the rebase.
- **Package:** package.json and package-lock.json unchanged on both sides since a4554263, so no `npm ci`.
- **Migrations:** 410 on reset, as expected (408 at Merge F1-7 plus origin's `20261108023709_funding_f1_signing.sql` and
  `20261108033508_funding_f1_signing_fix.sql`). The last is `20261108033508_funding_f1_signing_fix.sql`. F1-5a adds none.

## Gate, head a27fa5dd

**Lock** "lane 2 Merge F1-5a gate EN683 (feat/lane2-f1-5 a27fa5dd) 2026-11-08T09:01:14Z": held by lane 1's F1-2e implementer (taken
08:58:04Z) when the gate started at 09:00:44Z; the gate waited, took it at 09:01:14Z once free, and released it at 10:40:04Z by the
script's EXIT trap after checking the holder line. The quiet check passed at 09:02:19Z (8 / 20 / 17%, no game).

| Step | Result | Time (Z) |
|---|---|---|
| db reset | 410 migrations | 09:02:19–09:02:52 |
| seed:packs | 14 new packs, 0 already up to date | 09:02:53 |
| gen:types | line endings only; file restored, not staged | 09:02:55 |
| test:db | Files=208, Tests=12,085, PASS (205 s) | 09:02:55–09:06:22 |
| unit | 418 files, **9,793 of 9,793** (39.3 s) | 09:06:22–09:07:02 |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 124 files, **1,267 of 1,267** (2,152 s) | 09:07:02–09:42:54 |
| typecheck (.next cleared first) | exit 0 | 09:43:29 |
| lint | 0 errors; 2 warnings, both in the `.superpowers` mock-src files (`98-batch1.mjs`, `partners.mjs`), the same as Merge F1-7 | 09:43:58 |
| build (.next cleared first) | exit 0, compiled in 10.2 s, 37 static pages | 09:44:44 |
| demo:seed | exit 0 | 09:45:00 |
| e2e run 1 (NODE_OPTIONS unset, .next cleared, port 3200 free, 0 tracked changes before) | **582 passed**, 0 failed, 0 flaky, 0 did not run, 1 worker, 54.8 min | 09:45:01–10:39:49 |
| e2e run 2 | not needed (run 1 had no failure) | – |
| npm audit --omit=dev | 0 vulnerabilities | 10:39:50 |
| demo:reset | exit 0 | 10:40:04 |
| worktree after | 0 tracked changes; port 3200 free | 10:40:04 |

- The e2e count is 582, 4 more than Merge F1-7's 578 (origin's F1-2b..F1-2d work plus F1-5a on top).
- Slowest spec file: `workflows.spec.ts` (5.2 min).

## Restored, not committed (C420)

- The e2e rewrote **12 tracked ledger screenshots**: the 10 F1-6a ones under `design/built/f1-6a/` (documents, funded, lost, offers,
  passed at 1440 and 390) and 2 F1-7 ones under `design/built/f1-7/` (card-1440, card-390).
- The script restored them with `git checkout --` (only files the run changed; nothing was changed before the e2e). Not staged, not
  committed. List in `restored.txt`.
- The skip-worktree flags on `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` are still set; neither was staged.

## Flakes

- None. Every step passed on the first try; the e2e log has no flaky or retry entry.

## CPU (cpu.log, a sample every 30 s; the 5 top processes are logged at 90% or more)

| Window | Samples | Median | Min | Max | At 90% or more | Game |
|---|---|---|---|---|---|---|
| Whole gate (09:01–10:40) | 190 | 39% | 5% | 100% | 1 | none |
| Before the e2e (09:01–09:45) | 84 | 27.5% | 5% | 100% | 1 | none |
| Integration (part of the row above) | 68 | 26% | 5% | 63% | 0 | none |
| e2e run 1 | 105 | 46% | 17% | 88% | 0 | none |

- No game, Roblox (player or Studio), steam or java process appeared in any sample.
- The one sample at 90% or more (09:06:27Z, 100%, at the end of test:db) had msmpeng (Defender), node, vmmemwsl (Docker) and two more
  node processes on top: the run itself plus Defender.

## Processes I stopped

- None. Every process this gate started ended on its own.

## Files

- Gate script and logs: `C:\Users\Renan\AppData\Local\Temp\claude\1f33112691e2530b\98b76c45-fba0-492d-9fee-6bf3ea830129\scratchpad\merge-f1-5a\`
  (`gate.sh`, `summary.txt`, `cpu.log`, `01-reset.log` … `13-demo-reset.log`, `restored.txt`, `lane2-untracked\f1-7\`).
