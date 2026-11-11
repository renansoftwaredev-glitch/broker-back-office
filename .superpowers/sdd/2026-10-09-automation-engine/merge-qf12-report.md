# Merge QF-1 + QF-2: whole gate report (lane 1)

**Status: GREEN.** Every step passed on its first run. Nothing failed, so there were no reruns, no flakes and no setup errors. The whole e2e passed 631 of 631.

I pushed nothing to feat, main or staging. The only push was the new backup branch. Origin feat can fast-forward from `81500230` to `659ed187`.

## Refs
- **Head:** `659ed18713ae2d103588d8ae3669689a9d7503dc` on `feat/automation-engine` in lane 1 (`AI CRM Platform Automations`). HEAD was exactly `659ed187`, with no ledger commits after it.
- **Commits on top of feat:** 24 (QF-2 with its fix round, QF-1 cherry-picked, and the ledger commits). They change 115 files, +9,055 −272: 97 files outside `.superpowers/` and 18 inside it. They add two migrations, `20261111061500_contact_tag_keys` and `20261111061600_funding_qf2_lender_files`.
- **Backup:** I pushed the new branch `origin/feat/lane1-merge-qf12` at `659ed187` at 12:18:51Z, without force. Before the push, `git ls-remote` showed the branch did not exist. After the gate, it confirmed the branch at `659ed187`.
- **Feat:**
  - At the start (12:18:45Z), `git ls-remote` gave `815002308b9c0a3b5a790e6fdaf1228ff5a836dc`, and `81500230` was an ancestor of HEAD.
  - At the end (14:23:30Z), origin feat was still `81500230`, and a fresh fetch of it was still an ancestor of HEAD.
- **Main and staging:** origin main is `8ca795f0`. There is no `staging` branch on origin. I touched neither.
- **Migrations after the db reset:** **445**. The last one applied was `20261111061600_funding_qf2_lender_files.sql`. That is F1-11's 443 plus QF-2's two.
- **npm ci:** not run. `package.json` and `package-lock.json` are the same at `81500230` and at HEAD, and `node_modules/.package-lock.json` matches the lockfile (0 version differences, 0 missing packages).
- **Skip-worktree:** no file in lane 1 is flagged. I staged nothing.
- **Untracked files:** the same before and after the gate (15 entries, listed by folder). I did not open `client-audits/`.

## Lock
- The lock was free, so there was no wait. The gate took it with noclobber at **12:18:57Z** as "lane1 Merge QF-1+QF-2 2026-11-11T12:18:57Z".
- The gate held it with no gap from the db reset through the e2e, audit and demo:reset. Lane 2 never asked for it.
- The EXIT trap checked the holder line and removed the file only because the line was ours, at **14:23:17Z**. At 14:23:30Z there was no lock file.

## Script
`gate.sh` is Merge F1-11's script with these changes:
- the folder (`merge-qf12`);
- the worktree, now lane 1;
- port 3100 instead of 3200, in all four checks;
- the holder line;
- C420 tightened, as described in its section below.

The backup push ran by hand before the gate, as last time (`00-push.log`).

I read `supabase/config.toml` without changing it. The stack is `AI_CRM_Platform_Engine`, with the API on 55321 and the db on 55322. At 13:10:35Z the e2e app was listening on **3100** (PID 29808, started by Playwright). After the gate, nothing listened on 3100.

`report.mjs` is unchanged. In `demo-left.mjs`, only the header comment changed.

## Steps
| Step | Result | Time (Z) |
|---|---|---|
| db reset | **445** migrations; the last was `20261111061600_funding_qf2_lender_files.sql` | 12:18:57–12:19:39 |
| seed:packs | 14 new packs, 0 already up to date | 12:19:40 |
| gen:types | Only line endings differed; the file was restored with `git checkout --` and never staged | 12:19:42 |
| test:db | Files=233, Tests=**12,775**, PASS (266 s) | 12:19:42–12:24:10 |
| unit | 445 files, **10,313 of 10,313** (64 s) | 12:24:10–12:25:15 |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 127 files, **1,304 of 1,304**, no load flakes (2,510 s) | 12:25:15–13:07:06 |
| typecheck (.next cleared first) | exit 0 | 13:07:43 |
| lint | 0 errors, 2 warnings, both in the known ledger mock files (`98-batch1.mjs`, `partners.mjs`) | 13:08:30 |
| build (.next cleared first) | exit 0; compiled in 24.8 s; 38 static pages; no font-fetch error | 13:09:45 |
| demo:seed | exit 0; built the funding demo (client 2130) | 13:10:28 |
| .next cleared / port 3100 / tracked changes before the e2e | done / free / 0 | 13:10:29 |
| whole e2e (`--workers=1`, line + JSON) | **631 passed, 0 failed, 0 flaky, 0 did not run, of 631** (1.2 h; 94 files) | 13:10:31–14:22:35 |
| batch and alone reruns | none needed | |
| C420 restore | 101 ledger `.png` files restored, one path at a time | 14:22:42 |
| npm audit --omit=dev | 0 vulnerabilities | 14:22:44 |
| demo:reset | "Deleted 1 demo workspace(s) and 20 vault file(s)." | 14:23:15 |
| demo:reset left nothing | The old funding demo client 2183 had 20 vault files and 6 link tokens. After the reset, **0 rows or files were left**, and there is one new funding demo client (2302) | 14:23:16 |
| after | 0 tracked changes; port 3100 free; head `659ed187` | 14:23:17 |

- The demo client id changed twice. `demo-funding.spec.ts` runs its own demo:reset (2130 to 2183), and the gate's last demo:reset replaced 2183 with 2302.
- The e2e has 631 tests, 10 more than Merge F1-11's 621. These are QF-1's and QF-2's new cases.

## e2e
**631 passed, 0 failed, 0 flaky, 0 did not run.** The JSON stats: expected 631, unexpected 0, flaky 0, skipped 0, errors 0. The log has no retry. Run 1 had no failed or not-run test, so there was no batch run, no alone run and no red.

Every e2e spec file that QF-1 or QF-2 touched passed in full in run 1:

| File | Result |
|---|---|
| `agency-os.spec.ts` | 7/7 |
| `booking-after.spec.ts` | 8/8 |
| `business-audits.spec.ts` | 12/12 |
| `calendar-settings.spec.ts` | 5/5 |
| `clients-contacts.spec.ts` | 10/10 |
| `crm-flow.spec.ts` | 5/5 |
| `csv-import.spec.ts` | 1/1 |
| `design.spec.ts` | 41/41 |
| `funding-deal.spec.ts` | 20/20 |
| `funding-hq.spec.ts` | 9/9 |
| `funding-money.spec.ts` | 8/8 |
| `grants.spec.ts` | 2/2 |
| `hq.spec.ts` | 13/13 |
| `lenders.spec.ts` | 9/9 |
| `loading.spec.ts` | 2/2 |
| `navigation.spec.ts` | 16/16 |
| `outreach-replies.spec.ts` | 6/6 |
| `outreach-sending.spec.ts` | 6/6 |
| `owner-interview.spec.ts` | 6/6 |
| `payments.spec.ts` | 11/11 |
| `pipelines-tasks.spec.ts` | 10/10 |
| `plans.spec.ts` | 27/27 |
| `proposals.spec.ts` | 18/18 |
| `receptionist-knowledge.spec.ts` | 4/4 |
| `rules.spec.ts` | 6/6 |
| `settings.spec.ts` | 11/11 |
| `team.spec.ts` | 6/6 |
| `vault.spec.ts` | 4/4 |
| `winback.spec.ts` | 4/4 |

## CPU (cpu.log: a sample about every 30 s)
| Window | Samples | Median | Min | Max | At 90% or more | At 100% |
|---|---|---|---|---|---|---|
| Whole gate (12:18–14:23) | 232 | 62% | 5% | 100% | 48 | 24 |
| Reset, test:db, unit (12:18–12:25) | 12 | 63% | 23% | 100% | 3 | 3 |
| Integration (12:25–13:07) | 78 | 49% | 5% | 100% | 11 | 5 |
| Before the e2e (12:18–13:10) | 96 | 52.5% | 5% | 100% | 17 | 10 |
| e2e run 1 (13:10–14:23) | 136 | 70% | 20% | 100% | 31 | 14 |

**Games:**
- The Roblox player ran for the whole gate. PID 18960 ran until about 12:38Z, then PID 9412 ran from 12:38Z to the end.
- The second process used 337 CPU-seconds in about 104 minutes, about 5% of one core on average. It was the top process in only 1 of 99 top-process samples, so it was not busy, and I did not wait for it.
- No other game ran.

**Top process:**
- Before the e2e: `vmmemwsl` (Docker's WSL VM) in 21 of 37 samples, then node in 15.
- During the e2e: `vmmemwsl` in 43 of 62, node in 15, System in 2 and chrome-headless-shell in 2.

I stopped no process.

## Restored files (C420, tightened)
The restore ran once, after run 1. It took only rewritten `.png` files under `.superpowers/sdd/**/design/built/`, one path at a time with `git checkout -- <path>`. Any other changed tracked file would have been left alone and listed; there was none (`left-changed.txt` is empty).

`git status --short -- .superpowers`:

| When | Lines |
|---|---|
| before the gate | 0 |
| before the e2e | 0 |
| after the e2e, before the restore | 101, all ` M` and all `.png` (no `.md` or `.diff` file) |
| after the restore | 0 |

The 101 restored screenshots, all under `.superpowers/sdd/2026-10-09-automation-engine/design/built/`:

| Folder | Files |
|---|---|
| `f1-8` | 29 |
| `f1-6b` | 22 |
| `f1-10` | 13 |
| `f1-9` | 10 |
| `f1-5b` | 9 |
| `f1-11` | 6 |
| `f1-5a` | 5 |
| `f1-7` | 4 |
| `f1-4` | 3 |

None was staged or committed. I restored no whole folder, `.superpowers` itself, or any `.md` or `.diff` file. The full path list is in `restored.txt`.

## Not run
- No batch or alone e2e rerun, and no test:db, unit or integration rerun: nothing failed.
- `npm ci`: no package file changed, and `node_modules` matches the lockfile.
- The paid statement eval and the real model were not called.
- I did not read `.env.local`, `.demo/login.md` or `client-audits/`.
- I did not leave the QA app on port 3300 (`release-1`) alone by checking it: I never touched it.
- I did not send this report to the coordinator session myself. The controller saves and forwards it.

## Processes I stopped
None. The CPU sampler the gate started ended with the gate's EXIT trap. The app on 3100 was started by Playwright and stopped with it.

## Files
The gate script and logs are in `C:\Users\Renan\AppData\Local\Temp\claude\27cd7bf7944ab9e4\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-qf12\`:
- the scripts: `gate.sh`, `report.mjs`, `demo-left.mjs`;
- the run logs: `summary.txt`, `cpu.log`, `gate.out`, `00-push.log`, and `01-reset.log` through `13-demo-reset.log`;
- the e2e output: `11-e2e-1.{log,json,txt}`;
- the C420 records: `restored.txt`, `left-changed.txt` (empty), `11-e2e-1-sp-before-e2e.txt`, `11-e2e-1-sp-before-restore.txt` and `11-e2e-1-sp-after-restore.txt`;
- the state checks: `sp-before-gate.txt`, `status-before-e2e.txt` and `status.txt` (both empty), `run1-bad-files.txt` (empty), `untracked-before.txt` and `untracked-after.txt` (the same), and `99-final.txt`.

This report is not committed, and nothing under `.superpowers/` was staged.
