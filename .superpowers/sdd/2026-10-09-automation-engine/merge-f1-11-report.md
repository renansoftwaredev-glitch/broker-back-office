# Merge F1-11: whole gate report (lane 2)

**Status: GREEN.** Every step passed on the first run: no failure, no rerun, no flake, no setup error. The whole e2e passed 621 of 621.

I pushed nothing to feat, main or staging. The only push was the backup branch. Origin feat can fast-forward from `0bc1a21d` to `70c8b211`.

## Refs
- **Head:** `70c8b21193dc0cc40b85169f66038cacaf6e358c` on `feat/lane2-f1-11`, lane 2 (`Worktrees\lane2`). This is the same commit as `origin/feat/lane2-f1-11-r`.
- **Commits on top of feat:** 7 (F1-11 part A, part B and fix round 1, each with its failing-first test commit). They change 29 files, +1,016 −439, none under `.superpowers/`. They add no migration.
- **Backup:** I pushed the new branch `origin/feat/lane2-f1-11-b` at `70c8b211` at 01:05:18Z (no force). `git ls-remote` confirmed it after the gate.
- **Feat:**
  - Before the gate, `git ls-remote` gave `0bc1a21d3bce4406bfa61974fae424f3beac5f5c` and `0bc1a21d` was an ancestor of HEAD.
  - At the final check (03:18:23Z), origin feat was still `0bc1a21d`. A fresh fetch of it was still an ancestor of HEAD.
- **Main and staging:** origin main is `864f8472`. There is no `staging` branch on origin. I touched neither.
- **npm ci:** not run. package.json and package-lock.json are the same at `0d838aa0` and at HEAD.
- **Skip-worktree:** `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` are still flagged (`S`). I staged nothing.
- **Moved file:** I moved the untracked `tests/unit/funding/zz-scratch-claims.test.ts` to the scratchpad as `zz-scratch-claims.test.ts`. I did not delete it. Every other untracked file was the same before and after the gate.

## Lock
- The lock was free. The gate took it with noclobber at **01:06:40Z** as "lane2 Merge F1-11 2026-11-11T01:06:40Z". There was no wait.
- The gate held it without a gap from the db reset through the e2e, audit and demo:reset.
- The EXIT trap checked the holder line and removed only that line's file at **03:18:11Z**. At 03:18:23Z there was no lock file.

## Script
`gate.sh` is Merge F1-8's script with these changes:
- the folder and the holder line;
- the CPU sampler also logs the top 3 processes on every 4th sample (about every 2 min), as well as at 90% or more.

`report.mjs` is unchanged. In `demo-left.mjs`, only the header line changed. I checked the paths, the stack (`AI_CRM_Platform_Lane2`, API 56321, db 56322) and port 3200 before the run.

## Steps
| Step | Result | Time (Z) |
|---|---|---|
| db reset | **443** migrations, the last `20261110142407_funding_f1_offer_fees.sql` | 01:06:40–01:07:50 |
| seed:packs | 14 new packs, 0 already up to date | 01:07:53 |
| gen:types | line endings only; restored with `git checkout --` | 01:07:56 |
| test:db | Files=231, Tests=**12,737**, PASS (385 s) | 01:07:56–01:14:28 |
| unit | 443 files, **10,268 of 10,268** (216 s) | 01:14:28–01:18:06 |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 127 files, **1,304 of 1,304** (2,744 s) | 01:18:06–02:03:55 |
| typecheck (.next cleared first) | exit 0 | 02:04:03 |
| lint | 0 errors, 2 warnings, the known ledger mock files (`98-batch1.mjs`, `partners.mjs`) | 02:04:38 |
| build (.next cleared first) | exit 0; compiled in 11.5 s; 38 static pages; no font-fetch error | 02:05:31 |
| demo:seed | exit 0; built the funding demo (client 2125) | 02:06:04 |
| .next cleared / port 3200 / tracked changes before the e2e | done / free / 0 | 02:06:05–02:06:06 |
| whole e2e (`--workers=1`, line + JSON) | **621 passed, 0 failed, 0 flaky, 0 did not run, of 621** (1.2 h); 94 files | 02:06:07–03:17:16 |
| batch and alone reruns | none needed | |
| npm audit --omit=dev | 0 vulnerabilities | 03:17:28 |
| demo:reset | "Deleted 1 demo workspace(s) and 20 vault file(s)." | 03:18:08 |
| demo:reset left nothing | old funding demo client 2178 (20 vault files, 6 link tokens before): **0 rows or files left**; one new funding demo client (2296) | 03:18:10 |
| after | 0 tracked changes; port 3200 free; head `70c8b211` | 03:18:10 |

- The demo client id changed twice. `demo-funding.spec.ts`'s last case runs its own demo:reset (2125 to 2178). The gate's last demo:reset then replaced 2178 with 2296.
- The e2e has 621 tests, 3 more than Merge F1-2j's 618 (F1-11's new cases).

## e2e failures
None. Run 1 had no failed or not-run test, so there was no batch, no alone run and no red.

These are the F1-11 files and the funding files near them, all from run 1:

| File | Result |
|---|---|
| `deadlines.spec.ts` | 2/2 |
| `demo-funding.spec.ts` | 10/10, including the new "no record after now" order checks, the fee line and the signed scope lines |
| `funding-apply.spec.ts` | 5/5 |
| `funding-deal.spec.ts` | 20/20 |
| `funding-hq.spec.ts` | 9/9 |
| `funding-portal.spec.ts` | 11/11 |
| `document-link.spec.ts` | 9/9 |
| `funding-consent.spec.ts` | 4/4 |
| `funding-money.spec.ts` | 8/8 |
| `submissions.spec.ts` | 12/12 |
| `vault.spec.ts` | 4/4 |
| `plans.spec.ts` | 27/27 |
| `proposals.spec.ts` | 18/18 |
| `calls-transcripts.spec.ts` | 2/2 (`:87` in 27.3 s; EN740) |

The e2e ran from 02:06Z to 03:17Z. That is outside C475's 06:00Z to 08:00Z window, so this gate does not show that fix inside the window.

## CPU (cpu.log: a sample about every 30 s)
| Window | Samples | Median | Min | Max | At 90% or more | At 100% |
|---|---|---|---|---|---|---|
| Whole gate (01:06–03:18) | 244 | 68% | 17% | 100% | 50 | 19 |
| Reset, test:db, unit (01:06–01:18) | 20 | 99.5% | 85% | 100% | 19 | 10 |
| Integration (01:18–02:04) | 85 | 74% | 31% | 100% | 16 | 3 |
| Before the e2e (01:06–02:06) | 109 | 77% | 31% | 100% | 35 | 13 |
| e2e run 1 (02:06–03:18) | 135 | 59% | 17% | 100% | 15 | 6 |

**Games:**
- VALORANT (`VALORANT-Win64-Shipping`) ran from the start until about 02:02Z. It was the top process in every top-3 sample before the e2e (53 of 55).
- The Roblox player ran from about 02:09Z to the end, and Roblox Studio from about 02:25Z to 03:16Z.

**Top process during the e2e:** `vmmemwsl` (Docker's WSL VM) in 32 of 44 top-3 samples, then chrome 3, node 2, MsMpEng 2, and one each of System, RobloxStudioBeta, RobloxPlayerBeta, Discord and chrome-headless-shell.

The pinned CPU under VALORANT caused no failure: test:db, unit and integration all passed on their first run. I stopped no process.

## Restored files (C420)
After run 1, `git checkout --` restored 87 tracked ledger screenshots under `.superpowers/.../design/built/`:

| Folder | Files |
|---|---|
| `f1-8` | 27 |
| `f1-6b` | 22 |
| `f1-10` | 11 |
| `f1-5b` | 9 |
| `f1-9` | 9 |
| `f1-5a` | 5 |
| `f1-4` | 2 |
| `f1-7` | 2 |

There was no tracked change before the e2e. None of the restored files was staged or committed. The full list is in `restored.txt`.

## Not run
- No batch or alone e2e rerun, and no unit or integration rerun: nothing failed.
- `npm ci`: no package file changed.
- The paid statement eval and the real model were not called.
- I did not read `.env.local`, `.demo/login.md` or `client-audits/`.

## Processes I stopped
None. The CPU sampler the gate started ended with the gate's EXIT trap.

## Files
Gate script and logs are in `C:\Users\Renan\AppData\Local\Temp\claude\27cd7bf7944ab9e4\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-11\`:
- `gate.sh`, `report.mjs`, `demo-left.mjs`;
- `summary.txt`, `cpu.log`, `gate.out`, `00-push.log`, and `01-reset.log` through `13-demo-reset.log`;
- the e2e: `11-e2e-1.{log,json,txt}`;
- `restored.txt`, `run1-bad-files.txt` (empty), `status-before-e2e.txt` and `status.txt` (both empty);
- `untracked-before.txt` and `untracked-after.txt` (the same), `99-final.txt`, `zz-scratch-claims.test.ts` (the moved file).

This report is not committed (`.superpowers/` is never staged).
