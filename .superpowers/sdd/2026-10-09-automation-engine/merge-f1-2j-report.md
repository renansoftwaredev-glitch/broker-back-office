# Merge F1-2j (EN764): whole gate report

**Status: GREEN.** Every failure was a load timeout: each failed file passed in the batch rerun or alone. There is no red.

The gate agent's session ended during a Claude update at about 20:45Z. The gate script kept running and finished on its own. The controller wrote this report from the script's logs.

## Refs
- **Head:** `0bc1a21d3bce4406bfa61974fae424f3beac5f5c`.
- **Rebase:** a plain rebase of the 13 commits onto origin feat `4970eb18` (Merge F1-8). These are F1-2j's 10 code and report commits plus 3 controller ledger commits. There were no conflicts.
- **Backup:** the new branch `origin/feat/lane1-f1-2j-b` = `0bc1a21d`. `origin/feat/lane1-f1-2j` is unchanged at `cb7d843f`.
- **Feat:** at the final check origin feat was still `4970eb18`, an ancestor of the head. The controller pushed `0bc1a21d` to feat at about 21:27Z (fast-forward, no force).
- **Changes on top of the base:** 14 files outside `.superpowers`.
- **npm ci:** not run, because no package file changed.

## Lock
Lane 2's F1-11 part A held the lock from 16:59:14Z, so the gate waited. It took the lock at 17:32:55Z as "lane1 Merge F1-2j 2026-11-10T17:32:55Z". It held it without a gap and released it at 21:24:28Z.

## Steps
| Step | Result |
|---|---|
| db reset | 443 migrations, the last `20261110142407_funding_f1_offer_fees.sql` |
| seed:packs | 14 new packs |
| gen:types | line endings only; file restored |
| test:db | 231 files, 12,737 tests, PASS |
| unit | 443 files, 10,230 of 10,230 |
| integration | 1,303 of 1,304 (127 files) in 3,168 s; `invoices-run.test.ts:696` timed out at 33.8 s, then passed alone 27/27 (load flake) |
| typecheck | exit 0 |
| lint | 0 errors, 2 warnings (the known ledger mock files) |
| build | exit 0; 38 static pages |
| demo:seed | built the funding demo (client 2153) |
| port 3100 / tracked changes before e2e | free / 0 |
| whole e2e (`--workers=1`), 18:37Z to 20:30:49Z | 459 passed, 19 failed, 140 did not run, of 618 (1.9 h) |
| batch rerun of the 19 files | 51 passed, 13 failed, 151 did not run (15.6 min) |
| alone runs of the 13 files | all passed on the first alone run (below) |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | the old demo client 2206 had 20 vault files and 6 link tokens before; 0 rows or files left after; the new demo client is 2350 |
| tracked changes after / port 3100 | 0 / free |

## The 19 run-1 failures, and how each settled
**Passed in the batch rerun (6):**
- `a2p` 2/2;
- `funding-hq` 9/9;
- `funding-portal` 10/10, including C470's `:416`, which in run 1 showed the dead-link page under load;
- `outreach-sending` 6/6;
- `owner-interview` 6/6;
- `partners` 5/5.

**Passed alone after failing again in the batch (13):**

| File | Alone result |
|---|---|
| `funding-deal` | 18/18 |
| `payments` | 11/11 |
| `pipelines-tasks` | 10/10 |
| `plans` | 27/27 |
| `proposals` | 18/18 |
| `prospecting-results` | 4/4 |
| `prospecting-review` | 10/10 |
| `prospecting` | 7/7 |
| `readiness-page` | 5/5 |
| `settings` | 11/11 |
| `signing-fields` | 3/3 |
| `signing-handoff` | 3/3 |
| `workflows` | 50/50 |

Every run-1 failure was a timeout: a test, hook or URL wait at its limit. Each happened while the CPU was pinned.

**F1-2j meeting F1-8:** no red. The portal signing (C478 `shown` required), Remind (C480), the deadlines (C481) and the portal view (C477) all passed in the batch or alone.

## CPU
VALORANT ran for the whole gate, restarting with new process ids. From about 19:12Z the CPU was at 87 to 100% in almost every sample, with `VALORANT-Win64-Shipping` on top. That matches the run-1 timeouts. During the alone runs it was about 57%, with Roblox Studio on top.

## Restored files (C420)
`git checkout --` restored the tracked ledger screenshots the e2e rewrote:
- 57 after run 1;
- 39 after the batch;
- 23 after `funding-deal` alone.
None was committed. There were no tracked changes at the end.

## Not run
The paid statement eval and any real-model call. `calls-transcripts.spec.ts:87` (EN740) did not fail.
