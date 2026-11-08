# Merge F1-7 report (lane 2, EN675)

**Status: green on the first run.** The whole merge gate ran on the rebased head a4554263 with no failure, no flake and no second e2e
run. No commit was added. Nothing was pushed to feat, main or staging; the controller fast-forwards feat.

## Refs

- **Head:** `a45542639cebf1953c9ca3b0a25b61a3f4bc4151` (a4554263) on `feat/lane2-f1-7`, lane 2 (`Worktrees\lane2`).
- **Rebase:** old head f7eed299 (merge base 5a142e6d), plain `git rebase` onto origin `feat/automation-engine` 5195d027 (Merge F1-2a).
  - 4 commits replayed: 91231c09 → `70ea6dad`, f0f7fe33 → `6ea6d305`, 6cbf7d6d → `f7b8d43a`, f7eed299 → `a4554263`.
  - **No conflicts.** The two lanes changed no file in common since 5a142e6d.
  - **One blocker, not a conflict:** the first try stopped with "untracked working tree files would be overwritten". Origin feat now
    tracks the 10 F1-6a screenshots under `design/built/f1-6a/` (lane 1 committed them), and lane 2 had its own untracked copies,
    written by its e2e at 21:43 on 2026-11-07. I moved those 10 files (not deleted) to
    `scratchpad\merge-f1-7\lane2-untracked-f1-6a\` and the rebase then went through. The folder now holds feat's tracked copies.
- **Base:** origin feat 5195d027 is an ancestor of HEAD (checked again after a fetch at the end), so feat can fast-forward.
- **Backups (no force):** `origin/feat/lane2-f1-7` stays at the old head f7eed299, untouched. New branch `origin/feat/lane2-f1-7-b`
  pushed at a4554263 right after the rebase. No `-c` branch.
- **Package:** package.json and package-lock.json unchanged since 5a142e6d, so no `npm ci`.
- **Migrations:** 408 on reset, the same as Merge F1-2a. The last is `20261107211425_funding_f1_intake_fix_3.sql`. F1-7 adds none.

## Gate, head a4554263

**Lock** "lane 2 Merge F1-7 gate EN675 (feat/lane2-f1-7 a4554263) 2026-11-08T03:33:05Z": free when asked, taken at 03:33:05Z, released at
05:10:40Z by the script's EXIT trap after checking the holder line. The quiet check passed at 03:34:10Z (14 / 17 / 11%, no game).

| Step | Result | Time (Z) |
|---|---|---|
| db reset | 408 migrations | 03:34:10–03:34:57 |
| seed:packs | 14 new packs, 0 already up to date | 03:34:59 |
| gen:types | line endings only; file restored, not staged | 03:35:01 |
| test:db | Files=207, Tests=12,004, PASS (230 s) | 03:35:01–03:38:53 |
| unit | 411 files, **9,748 of 9,748** (37.8 s) | 03:38:53–03:39:31 |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 123 files, **1,261 of 1,261** (2,123 s) | 03:39:31–04:14:55 |
| typecheck (.next cleared first) | exit 0 | 04:15:29 |
| lint | 0 errors; 2 warnings, both in the `.superpowers` mock-src files (`98-batch1.mjs`, `partners.mjs`), the same as Merge F1-2a | 04:15:57 |
| build (.next cleared first) | exit 0, compiled in 9.8 s, 37 static pages | 04:16:42 |
| demo:seed | exit 0 | 04:16:57 |
| e2e run 1 (NODE_OPTIONS unset, .next cleared, port 3200 free, 0 tracked changes before) | **578 passed**, 0 failed, 0 did not run, 1 worker, 53.4 min | 04:16:58–05:10:25 |
| e2e run 2 | not needed (run 1 had no failure) | – |
| npm audit --omit=dev | 0 vulnerabilities | 05:10:26 |
| demo:reset | exit 0 | 05:10:40 |
| worktree after | 0 tracked changes; port 3200 free | 05:10:40 |

- The e2e count is 578, 3 more than Merge F1-2a's 575 (F1-7 is the only change on top of 5195d027).
- Slowest spec file: `workflows.spec.ts` (5.3 min).

## Restored, not committed (C420)

- The e2e rewrote the **10 tracked F1-6a screenshots** under `design/built/f1-6a/` (documents, funded, lost, offers and passed, at 1440
  and 390); `funding-deal.spec.ts` writes them on every run. Since the rebase they are tracked in lane 2 too.
- The script restored them with `git checkout --` (only files the run changed; nothing was changed before the e2e). Not staged, not committed.
- The skip-worktree flags on `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` are still set; neither was staged.

## Flakes

- None. Every step passed on the first try.

## CPU (cpu.log, a sample every 30 s; the 5 top processes are logged at 90% or more)

| Window | Samples | Median | Min | Max | At 90% or more | Game |
|---|---|---|---|---|---|---|
| Whole gate (03:33–05:11) | 187 | 35% | 6% | 100% | 5 | none |
| Before the e2e (03:33–04:17) | 84 | 27.5% | 6% | 100% | 2 | none |
| Integration (part of the row above) | 68 | 26.5% | 6% | 54% | 0 | none |
| e2e run 1 | 103 | 44% | 9% | 96% | 3 | none |

- No game, Roblox (player or Studio), steam or java process appeared in any sample.
- The top processes at 90% or more were node, vmmemwsl (Docker), msmpeng (Defender), system and chrome-headless-shell: the run itself
  plus Defender.

## Processes I stopped

- None. Every process this gate started ended on its own.

## Files

- Gate script and logs: `C:\Users\Renan\AppData\Local\Temp\claude\1f33112691e2530b\98b76c45-fba0-492d-9fee-6bf3ea830129\scratchpad\merge-f1-7\`
  (`gate.sh`, `summary.txt`, `cpu.log`, `01-reset.log` … `13-demo-reset.log`, `restored.txt`).
