# Merge F1-6b report (lane 2, EN732)

**After the resettle (EN739): no call on calls-transcripts, as EN739 asks; everything else is settled.**
- On the base `calls-transcripts.spec.ts` passed 3 of 5 alone runs; on the head, 2 of 5. That is the mixed case, so I make no call.
- The 15 other unsettled files all passed together on the head, 167 of 167.
- See "Resettle (EN739)".

**After the settle (EN736): still red, by EN736's rule.** On the base a1de8d92, `calls-transcripts.spec.ts` passed 1 of 2 alone runs.
On the head it passed 0 of 2. So the settle stopped before the 15 files. Every run was at about 100% CPU, and the test sits at its
30 s limit on both commits (see "Settle (EN736)").

**Status: red, by the rule (EN525).** `tests/e2e/calls-transcripts.spec.ts` failed in the whole e2e, in the batch rerun, and in two alone
runs, so the gate stopped there and handed back. Every step before the e2e passed. Unit and integration each had one load flake that
passed alone. npm audit and demo:reset passed.

**Everything I found says the red is the machine, not the merge.** The controller must decide (see "For the controller").
- The CPU was at 100% in 59 of 74 samples during the batch and in all 14 samples at 90% or more during the alone runs (median 100%).
  VALORANT ran from 18:05Z to the end. Roblox Studio ran the whole gate, and a python process that is not the gate's was the top
  process most often.
- The red test is "a recorded call is written out, summarized in three lines …" (`calls-transcripts.spec.ts:87`). It has a 30 s limit
  and took 25.7 s in Merge F1-9 and 27.3 s in Merge F1-2f. Here it hit 30 s every time.
- Neither F1-6b nor F1-2f touches calls, transcripts or the call summary. The spec imports nothing either change edited.
- Every funding spec passed in the whole e2e: funding-deal 16/16 (F1-6b's own), funding-apply 4/4, funding-portal 7/7, document-link 9/9.

Nothing was pushed to feat, main or staging.

## Refs

- **Head:** `bd7e50ea73d3cd269db2bdd0bec2faa99fdd61ac` (bd7e50ea) on `feat/lane2-f1-6b`, lane 2 (`Worktrees\lane2`).
- **Rebase:** the old head was 408f7178, on base 0fe6d59b. I rebased it with a plain `git rebase` onto origin `feat/automation-engine`
  `a1de8d92`. That was FETCH_HEAD, fetched at 17:19Z: Merge F1-2f plus ledger, 24 commits ahead of 0fe6d59b.
  - All 10 commits replayed. `git range-diff` shows each one unchanged (`=`):

    | Old | New |
    |---|---|
    | 3ef4f997 | `effee9d8` |
    | bfee3d76 | `63ba26c8` |
    | 2c61399a | `19193fca` |
    | d35442f8 | `ff5445fc` |
    | f75d6832 | `98d56a1c` |
    | 96731cd6 | `99e7d47c` |
    | d9a1a1dd | `2aed5e4a` |
    | 24a38c63 | `05a400f7` |
    | a508d304 | `3414e5ef` |
    | 408f7178 | `bd7e50ea` |

  - **No conflicts.** Outside `.superpowers`, no file changed on both sides since 0fe6d59b.
    - Origin's 34 changed files are F1-2f's. They include the ones the brief named: `offers.ts`, `vault/link.ts`, the signing path
      (`signing/steps.ts`, `signing/disclosure.ts`, the `/d/[token]` sign and preferences routes), `/d/[token]/page.tsx` (EN724),
      `portal-page.test.ts` and `funding-apply.spec.ts`. The rest are 3 migrations, `database.types.ts`, pgTAP, integration and unit tests.
    - F1-6b's 27 files are the deal page and its components, `documents/[requestId]/page.tsx`, `ai/statement.ts`,
      `statement-scan.ts`, `statements.ts`, `headline.ts`, `funding-deal.spec.ts` and the unit tests. None of them is in origin's list.
    - Lists: `origin-changed.txt`, `f16b-changed.txt`.
    - After the rebase, the head differs from 408f7178 in exactly origin's 34 files.
- **Moved files: 22.** These untracked screenshots in lane 2 are tracked at a1de8d92 (the controller's ledger commit) and would have
  blocked the rebase. I moved them, not deleted them, to `scratchpad\merge-f1-6b\lane2-untracked\` with their paths kept. The list is
  in `collide.txt`.
  - All 22 are under `design/built/f1-6b/`: apply, closing, documents, funded, lost, offers, offers-staff, passed and review, each at
    1440 and 390, plus funded-staff-1440, missing-390, send-dialog-1440 and signed-1440.
  - All 22 differ byte for byte from origin's tracked copies. The moved ones are the newer fix round 2 shots (17:17Z); origin holds an
    earlier round's. Lane 2 now has origin's tracked copies.
- **Base:** origin feat a1de8d92 is an ancestor of HEAD. I checked after the rebase and again after a final fetch at 20:33:19Z, when
  origin feat was still a1de8d92. So origin feat can fast-forward by 10 commits: 27 files outside `.superpowers`, +2,747 −133.
- **Backups (no force):**
  - `origin/feat/lane2-f1-6b` stays at the old head 408f7178, untouched.
  - The new branch `origin/feat/lane2-f1-6b-b` was pushed at bd7e50ea right after the rebase.
  - I checked both with `git ls-remote` after the gate.
- **Package:** package.json and package-lock.json did not change on either side since 0fe6d59b, so I did not run `npm ci`.
- **Migrations:** **427** were applied on the reset, as expected. The last is `20261109132545_funding_f1_signed_text_fix.sql`. F1-6b adds
  none.
- **Skip-worktree:** `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` are still flagged (`S`). I staged neither.

## The gate, head bd7e50ea: red at the e2e

**Lock.**
- Lane 1's "F1-2g 2026-11-09T17:17:26Z" held it at first. The script waited and took it at 17:21:11Z with noclobber
  ("lane2 Merge F1-6b 2026-11-09T17:21:11Z").
- At 18:22:03Z the build hit the font-fetch setup error (below). The script stopped, and its EXIT trap released the lock after
  checking the holder line.
- Lane 1 took the lock at 18:22:19Z ("lane1 F1-2g fix 1"). The resumed script waited and took it again at 18:25:48Z.
- From then on it was held with no gap, from before the e2e started (18:27:54Z) until after demo:reset. The trap released it at
  20:32:53Z.
- I never touched another holder's lock. The waits are in `lock-wait.log`.

| Step | Result | Time (Z) |
|---|---|---|
| db reset | 427 migrations | 17:21:11–17:21:51 |
| seed:packs | 14 new packs, 0 already up to date | 17:21:53 |
| gen:types | line endings only; the file was restored with `git checkout --`, not staged | 17:21:55 |
| test:db | Files=217, Tests=12,504, PASS (281 s) | 17:21:55–17:26:39 |
| unit | 438 files, **10,107 of 10,108** passed; 1 failed: `tests/unit/outreach/jobs.test.ts`, "DuckDB is loaded only inside the import …", 5 s timeout (102 s) | 17:26:39–17:28:23 |
| unit, that file alone | **23 of 23** passed: load flake | 17:28:27 |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 127 files, **1,292 of 1,294** passed; 2 failed in `outreach-imports.test.ts` (3,032 s) | 17:28:27–18:19:00 |
| integration, that file alone | **8 of 8** passed: load flake | 18:20:34 |
| typecheck (.next cleared first) | exit 0 | 18:21:12 |
| lint | 0 errors; 2 warnings, both in the untracked `.superpowers` mock-src files (`98-batch1.mjs`, `partners.mjs`), the same as before | 18:21:45 |
| build, try 1 (.next cleared first) | **setup error:** `next/font/google` could not fetch Petrona ("next/font/google queries have exactly one entry"), the same error Merge F1-2f, F1-9 and F1-7b recorded. Google Fonts answered HTTP 200 in 0.12 s right after. The script stopped; log `09-build-try1.log`. | 18:22:03 |
| resumed with `FROM=build` (typecheck, lint, build; integration not rerun) | typecheck exit 0; lint 0 errors, the same 2 warnings | 18:25:56, 18:26:33 |
| build (.next cleared first) | exit 0, compiled in 16.4 s, 38 static pages | 18:27:35 |
| demo:seed | exit 0 (it did not refuse) | 18:27:54 |
| e2e run 1 (NODE_OPTIONS unset, .next cleared, port 3200 free, 0 tracked changes before, `--workers=1`) | **342 passed, 37 failed, 221 did not run, of 600** (1.1 h), 36 files with a failed or not-run test | 18:27:56–19:32:53 |
| e2e batch rerun of those 36 files | **121 passed, 16 failed, 127 did not run, of 264** (51 min); 20 files all passed, 16 did not | 19:33:01–20:24:04 |
| `calls-transcripts.spec.ts` alone (1st) | 0 of 2: test :87 timed out at 30 s, :135 did not run | 20:24–20:27:40 |
| `calls-transcripts.spec.ts` alone (2nd) | 0 of 2, the same: **red (EN525)**; the gate stopped here | 20:27–20:31:36 |
| npm audit --omit=dev | 0 vulnerabilities | 20:31:39 |
| demo:reset | exit 0 | 20:32:49 |
| worktree after | 0 tracked changes; port 3200 free; head bd7e50ea | 20:32:51 |

- The e2e has 600 tests, 7 more than Merge F1-2f's 593: funding-deal went from 9 to 16.
- These specs passed in run 1:
  - F1-6b's own and the ones next to it: funding-deal 16 of 16, submissions 12 of 12 in the batch (it was cascade-blocked in run 1),
    document-link 9 of 9, client-messages 1 of 1, authorizations 2 of 2, funding-money 8 of 8.
  - F1-2f's: funding-apply 4 of 4 (its step 5 hash check included) and funding-portal 7 of 7.
  - Also funding-consent 4 of 4, funding-hq 7 of 7, hq 12 of 12, lenders 9 of 9, deadlines 2 of 2, loading 2 of 2 and navigation 11 of 11.
- **C451 held:** `statement-scan.test.ts` and `statement-eval.test.ts` passed in the whole unit run.
- The `.next` cache was not cleared between e2e runs; the script keeps the dev cache warm, as before.

## What happened in the e2e

**Run 1: load timeouts, then a cascade.**
- **The first 8 failures were load timeouts** (30 s test timeouts, an axe `frame.evaluate`, a focus check, a `page.waitForFunction`):
  calls-transcripts :87, outreach-sending :187, owner-interview :106, partners :194, payments :67, pipelines-tasks :86, and the
  `beforeAll` hooks of plans and proposals.
- **Then the cascade.** Both `plans.spec.ts` and `proposals.spec.ts` make an "E2E Empty Agency" member in `beforeAll`, and both hooks
  timed out at 30 s. That left a second non-demo agency in the database.
- **Every later file that makes a member** then failed at once with "More than one agency exists; the e2e suite expects a single
  agency" (`users.ts:383`, `:413`). That is failures 9 to 37, from prospecting-results to workflows. Their other tests did not run (221).
- **Global setup cleared it.** It removes that named agency at the start of each run. Before the batch, the database held only the
  demo agency and a fresh "E2E Agency".

**The batch (36 files).**
- 20 files passed in full: receptionist-texts, resend, results, round-robin, rules, scoring, settings, all six signing files,
  staff-alerts, submissions, sync-settings, team, twilio, vault and winback.
- 16 did not pass, each with its first failure a timeout or an aborted load (`page.goto: net::ERR_ABORTED`, `beforeAll` hook timeouts):
  calls-transcripts, outreach-sending, owner-interview, partners, payments, pipelines-tasks, plans, proposals, prospecting-results,
  prospecting-review, prospecting, public-links, readiness-page, receptionist-knowledge, reviews and workflows (24 of 50 passed before
  its failure).

**Alone runs.**
- `calls-transcripts.spec.ts` was the first of the 16 and failed both alone runs.
- Both times the test waited for the "AI summary" heading in Call notes (`toBeVisible({ timeout: 45_000 })` at line 105). The notes look
  again every 20 s, and the test's own 30 s limit ended first. The second test in the file (:135) did not run, because the file is serial.
- **The other 15 files were never run alone**, because the script stops at the first red. They are not settled.

**Why I read the red as load.**
1. This test took 25.7 s (Merge F1-9) and 27.3 s (Merge F1-2f) against its 30 s limit. Here it timed out at 30.2 s, 30.5 s and 30.1 s
   and twice alone, with the CPU at 100%.
2. Its imports are the Twilio signature, the Anthropic and Twilio mocks and the e2e helpers. Neither change edits any of them or the
   call notes code. F1-6b's `ai/statement.ts` is imported only by `funding/statement-server.ts` and `funding/statements.ts`.
3. In run 1 it failed somewhere else, at an axe check (`frame.evaluate` timeout). The failure point moves from run to run, which fits a
   slow machine.

I did not prove it with a run on base a1de8d92 or on a quiet machine. EN688 says no quiet wait, and EN525 says stop.

## Flakes (EN688, EN699)

| Where | Test | Whole run | Alone | Settled |
|---|---|---|---|---|
| unit | `tests/unit/outreach/jobs.test.ts` "DuckDB is loaded only inside the import, never at a module's top level" (a glob over all of `src`) | 5 s timeout | 23 of 23 | load flake |
| integration | `tests/integration/outreach-imports.test.ts`: "the import job imports the Tampa fixture …" (its `beforeEach` and `afterEach` hooks timed out at 30 s), then "re-running the same release changes no row counts" ("Could not take the import lease", left by the first) | 2 failed | 8 of 8 | load flake |
| build | `next/font/google` fetch of Petrona | setup error | built on the resume | setup error, not counted |
| e2e | 20 of run 1's 36 files | failed or blocked | passed in the batch | settled in the batch |
| e2e | `calls-transcripts.spec.ts:87` | failed in run 1, the batch and twice alone | 0 of 2, twice | **red** |
| e2e | the other 15 batch failures (listed above) | failed in run 1 and the batch | not run | **not settled** |

Neither merge touches outreach, imports or calls.

## Restored, not committed (C420)

- **After run 1: 47 tracked ledger screenshots.** I restored them with `git checkout --` right after the run, restoring only files the
  run changed (none were changed before it). None was staged or committed.
  - 2 under `design/built/f1-4/`: step-5-1440, step-5-390;
  - 3 under `f1-5a/`: close-dialog-390, closed-390, preferences-390;
  - 9 under `f1-5b/`: file-funded, file-lenders, file-lost and file-offers at 1440 and 390, and file-offers-200-percent;
  - 22 under `f1-6b/`, the same 22 that were moved before the rebase (funding-deal.spec.ts writes them);
  - 2 under `f1-7/`: card-1440, card-390;
  - 9 under `f1-9/`: the hq-money and hq-staff shots.
- **After the batch:** 2 files, `f1-5a/offers-1440` and `offers-390` (submissions ran in full only in the batch).
- **After the alone runs:** none.
- The full list, with the run that changed each file, is in `restored.txt`.
- After demo:reset the worktree had no tracked changes.

## CPU (cpu.log: a sample about every 30 s, slower under load; the 5 top processes logged at 90% or more)

| Window | Samples | Median | Min | Max | At 90% or more | At 100% |
|---|---|---|---|---|---|---|
| Whole gate (17:21–20:33) | 317 | 96% | 44% | 100% | 177 | 146 |
| Before the e2e (17:21–18:28) | 115 | 79% | 44% | 100% | 34 | 26 |
| e2e run 1 (18:28–19:33) | 113 | 94% | 52% | 100% | 65 | 47 |
| Batch (19:33–20:24) | 74 | 100% | 77% | 100% | 64 | 59 |
| Alone runs (20:24–20:33) | 15 | 100% | 65% | 100% | 14 | 14 |

- **Other programs.** Roblox Studio (process id 32944) was in every sample. A Roblox player was in 83 samples. VALORANT was first seen at
  18:05:03Z and was still running at 20:32:46Z.
- **Top processes at 90% or more:** python 215 times (not the gate's; I ran no python), vmmemwsl 147, valorant-win64-shipping 102,
  robloxstudiobeta 75, System 66, node 61, MsMpEng (Defender) 50, chrome-headless-shell 38, vgc (Vanguard) 28.
- This is much busier than Merge F1-9 (e2e median 65%) and Merge F1-2f (88%).
- Under EN688 the gate ran with no quiet-machine wait. I did not stop any of these processes.

## For the controller

1. **The red.** `calls-transcripts.spec.ts` failed twice alone on a machine at 100% CPU, and neither merged change touches it. Choose one:
   - rerun the e2e part (or only the 16 unsettled files) when the machine is less loaded;
   - accept the evidence above;
   - rule otherwise.

   I did not rerun it outside the rule.
2. **15 more e2e files are unsettled** (they failed in run 1 and the batch, and were never run alone): outreach-sending, owner-interview,
   partners, payments, pipelines-tasks, plans, proposals, prospecting-results, prospecting-review, prospecting, public-links,
   readiness-page, receptionist-knowledge, reviews and workflows. All their failures were timeouts, aborted loads or `beforeAll` timeouts.
   None is a funding file.
3. **A test weakness the cascade shows.** If `plans.spec.ts` or `proposals.spec.ts` times out in `beforeAll` after making its "E2E Empty
   Agency", the rest of the run fails on "More than one agency exists" until the next global setup. This is not new code; it is a
   possible carry.
4. **The lane 2 f1-6b screenshots** that origin tracks (from a1de8d92) are an earlier round's. The fix round 2 shots are in
   `scratchpad\merge-f1-6b\lane2-untracked\` if the ledger should hold them.
5. feat has not been fast-forwarded. If the controller accepts, origin feat can fast-forward from `a1de8d92` to `bd7e50ea`.

## Not run

- The alone runs of the 15 other files that failed in the batch: the script stops at the first red.
- A run of `calls-transcripts.spec.ts` on base a1de8d92, or on a quieter machine.
- Integration was not rerun after the build's setup error. The resume started at typecheck, with the same database state integration left.
- The paid statement eval and the real model were not called.
- `npm ci` was not needed.

## Processes I stopped

- None of anyone else's. Every process the gate started ended on its own. I stopped only my own log monitors on `summary.txt`.

## Settle (EN736)

**Result: red by EN736's rule, so the settle stopped before the 15 files.** The base passed 1 of 2 runs and the head passed 0 of 2.

**Lock and setup.**
- Lane 1's "F1-2g fix 2" held the lock from 20:33:07Z. The settle script waited, checking once a minute, and took it atomically
  (noclobber) at 21:16:02Z ("lane2 Merge F1-6b settle 2026-11-09T21:16:02Z").
- It held the lock with no gap through every run and demo:reset. It released it at 21:25:06Z, after checking the holder line.
- Setup:
  - `git checkout --detach a1de8d92`;
  - demo:seed refused because the demo existed (demo:reset rebuilds it), which is allowed;
  - `.next` cleared;
  - port 3200 free before every run;
  - `--workers=1`, the same `pw` helper as the gate.
- For the head: `git checkout feat/lane2-f1-6b`, then `.next` cleared again.
- There was no database reset: F1-6b adds no migration.

**calls-transcripts.spec.ts alone, base against head**

| Run | Commit | Start (Z) | Wall time | :87 "a recorded call is written out …" (30 s limit) | :135 "a funding client's call …" |
|---|---|---|---|---|---|
| base 1 | a1de8d92 | 21:16:13 | 3.4 min (with a cold dev compile) | **passed, 28.5 s** | passed, 9.8 s |
| base 2 | a1de8d92 | 21:19:36 | 1.5 min | **failed, 30.1 s** (test timeout during the axe check, `page.evaluate`) | did not run (serial file) |
| head 1 | bd7e50ea | 21:21:10 | 2.1 min | **failed, 30.0 s** (test timeout waiting for the "AI summary" heading, line 105) | did not run |
| head 2 | bd7e50ea | 21:23:19 | 1.5 min | **failed, 30.0 s** (it got past the summary, then hit the test timeout clicking "Copy transcript", line 119) | did not run |

**How I read it.**
- **What the rule says.** EN736 says it is red when the base passes and the head fails. The base passed once, so the script stopped and
  handed back.
- **The base also failed under the same load**, once, in the same way: a 30 s test timeout. Its one pass took 28.5 s, 1.5 s under the
  limit.
- **Earlier timings, all against the same 30 s limit:**

  | Where | Commit | Result |
  |---|---|---|
  | Merge F1-9 | 0fe6d59b | passed, 25.7 s |
  | Merge F1-2f | 51d9ebfb | passed, 27.3 s |
  | The gate's 4 runs | bd7e50ea | 30.0–30.5 s |
  | This settle | both | 28.5–30.1 s |
- **Four runs, 1 of 2 against 0 of 2,** cannot separate a regression from a coin flip at the limit.
- **The code does not reach this test.** `src/components/call-notes.tsx`, `src/lib/calls/transcripts.ts` and the conversation pages
  import none of F1-6b's modules:
  - `components/funding/deal/*`, `lib/funding/headline.ts`, `statements.ts` and `statement-scan.ts`, and `lib/ai/statement.ts`;
  - those are imported only by the deal page, Funding HQ, `actions/statements.ts`, `statement-server.ts` and `submissions-panel.tsx`.
- **Where it stops differs on every run.** It stopped at the axe check on the base, at the summary wait (line 105) in head 1, and at the
  "Copy transcript" click (line 119), past the summary, in head 2. Head 2 got further than head 1: the test runs out of time at whatever
  step it has reached at 30 s. That is the shape of a test at its limit, not of a step that breaks.

**The 15 other files were not run.** The settle stops at a red, as EN736 says. They stay unsettled: outreach-sending, owner-interview,
partners, payments, pipelines-tasks, plans, proposals, prospecting-results, prospecting-review, prospecting, public-links,
readiness-page, receptionist-knowledge, reviews and workflows.

**CPU during the settle (21:16–21:25Z, 17 samples).**
- Median 100%, minimum 71%, maximum 100%; 12 samples at 90% or more, 11 at 100%.
- VALORANT was not seen this time. Roblox Studio was in all 17 samples.
- Top processes at 90% or more: python 23 times (not mine), node 10, vmmemwsl 9, robloxstudiobeta 6, System 4, chrome-headless-shell 4.

**C420 and the end state.**
- No tracked file changed in any settle run, so none was restored. `settle\restored.txt` is empty.
- demo:reset exit 0 at 21:25:05Z.
- At the end:
  - lane 2 is on `feat/lane2-f1-6b` at `bd7e50ea73d3cd269db2bdd0bec2faa99fdd61ac`;
  - 0 tracked changes;
  - port 3200 free;
  - the lock file gone.

**Carries (EN736, not this gate's):**
- C467: `calls-transcripts.spec.ts:87`'s 30 s limit is too tight for a loaded machine.
- C468: a `beforeAll` timeout in `plans.spec.ts` or `proposals.spec.ts` leaves a second agency, and every later file fails.

**For the controller.** Choose one:
- Rule on the mixed base result. The literal rule says red. The data say the test sits at its limit on both commits.
- Settle again on a less loaded machine, or once C467 widens the limit.

The 15 files still need their batch and alone runs whatever the ruling.

Settle script and logs are in `scratchpad\merge-f1-6b\settle\`:
- `settle.sh` (the gate's e2e helpers unchanged, plus the base and head checkouts and the base-against-head decision);
- `summary.txt`, `cpu.log`, `lock-wait.log`, `results.txt`, `restored.txt` (empty), `status.txt` (empty), `demo-seed.log`,
  `demo-reset.log`;
- `base-ct-1`, `base-ct-2`, `head-ct-1` and `head-ct-2`, each as `.log`, `.json` and `.txt`.

## Resettle (EN739)

**Result.**
- **calls-transcripts.spec.ts: mixed, no call (EN739).** It passed 3 of 5 on the base and 2 of 5 on the head.
- **The 15 unsettled files: all settled.** They passed together on the head, 167 of 167, so no alone run was needed.

**Lock and setup.**
- Lane 1's "F1-2g fix 2 rerun 2026-11-09T21:31:06Z" held the lock. The script waited, checking once a minute, and took it atomically
  (noclobber) at 21:33:50Z ("lane2 Merge F1-6b resettle 2026-11-09T21:33:50Z").
- It held the lock with no gap through every run and demo:reset. It released it at 22:13:47Z after checking the holder line.
- Setup was the same as the settle:
  - demo:seed refused because the demo existed (allowed);
  - `git checkout --detach a1de8d92` for the base runs, `git checkout feat/lane2-f1-6b` for the head runs;
  - `.next` cleared at every switch;
  - port 3200 free before every run;
  - `--workers=1`.
- The order was base 1–2, head 1–2, then, because the result was mixed, base 3–5 and head 3–5, then the 15 on the head.

**calls-transcripts.spec.ts alone: every run** (`:87` has a 30 s limit; `:135` runs after it in the serial file)

| Run | Commit | Start (Z) | Wall time | :87 | :135 |
|---|---|---|---|---|---|
| base 1 | a1de8d92 | 21:33:59 | 2.0 min (cold compile) | passed, **13.9 s** | passed, 7.0 s |
| base 2 | a1de8d92 | 21:36:03 | 1.4 min | passed, **29.6 s** | passed, 4.5 s |
| head 1 | bd7e50ea | 21:37:31 | 1.9 min (cold compile) | passed, **28.4 s** | passed, 15.5 s |
| head 2 | bd7e50ea | 21:39:30 | – | **failed, 30.0 s** (summary wait, line 105) | did not run |
| base 3 | a1de8d92 | 21:41:36 | – | **failed, 30.0 s** (summary wait) | did not run |
| base 4 | a1de8d92 | 21:43:25 | – | **failed, 30.0 s** (summary wait) | did not run |
| base 5 | a1de8d92 | 21:44:48 | 1.3 min | passed, **17.5 s** | passed, 6.5 s |
| head 3 | bd7e50ea | 21:46:07 | – | **failed, 30.0 s** (summary wait) | did not run |
| head 4 | bd7e50ea | 21:47:58 | – | **failed, 30.0 s** (summary wait) | did not run |
| head 5 | bd7e50ea | 21:49:33 | 1.4 min | passed, **28.3 s** | passed, 4.6 s |

- The first two runs on each commit were base 2 of 2 and head 1 of 2. That is neither EN739 case (head 2 of 2, or base 2 of 2 with
  head 0 of 2), so each commit got 3 more runs.
- **Totals: base 3 of 5, head 2 of 5.**
- **Counting every alone run in this report:**
  - base: settle 1 of 2, resettle 3 of 5, so 4 of 7;
  - head: gate 0 of 2, settle 0 of 2, resettle 2 of 5, so 2 of 9.
  - The gate and settle runs were at about 100% CPU.

**Facts for the ruling (no call made).**
- **Every failure on both commits is the same step.** The test times out at 30.0 s waiting for the "AI summary" heading, which the
  notes show only on their next 20 s poll (line 105).
- **The time budget.** The 30 s has to cover creating a pack client, an MFA login, the page load, an axe scan, the transcript webhook,
  and then up to one 20 s poll.
- **Two kinds of pass.** A pass lands either before the first poll (base 13.9 s and 17.5 s) or on the next poll (base 29.6 s, head
  28.4 s and 28.3 s).
  - The head never had an early pass in 5 runs here; the base had 2 of 5.
  - Five runs each cannot tell whether that is chance or a slower setup on the head.
- **The code on this test's path is the same on both commits.** `git diff a1de8d92 bd7e50ea` over everything below changes only
  `src/lib/ai/statement.ts`, and nothing on the call path imports it:
  - `src/lib/ai/`, `src/lib/calls/`, `src/lib/connectors/`, `src/lib/sync/`, `src/lib/monitoring/` and `src/lib/automation/`;
  - `src/app/api/`, the root and app layouts, the conversations route, `call-notes.tsx` and `components/conversations/`.
  - On the path: the transcript webhook → `lib/calls/transcripts.ts` → `lib/ai/step.ts`.
  - `ai/statement.ts` is imported only by `funding/statement-server.ts`, `funding/statements.ts` and `scripts/statement-eval.ts`.
  - The dev server compiles each route on demand, and the deal page's route is not opened by this test.
- **C467** (the 30 s limit) stays a carry.

**The 15 files, together on the head** (21:50:59Z, 22.6 min, `settle-batch`): **167 passed, 0 failed, 0 did not run.**

| File | Passed | File | Passed |
|---|---|---|---|
| outreach-sending | 6/6 | prospecting-results | 4/4 |
| owner-interview | 6/6 | prospecting-review | 10/10 |
| partners | 5/5 | prospecting | 7/7 |
| payments | 11/11 | public-links | 2/2 |
| pipelines-tasks | 10/10 | readiness-page | 5/5 |
| plans | 27/27 | receptionist-knowledge | 4/4 |
| proposals | 18/18 | reviews | 2/2 |
| workflows | 50/50 | | |

No alone runs were needed. With these 15 and the 20 the gate's batch settled, every file from run 1 is settled except calls-transcripts.

**CPU during the resettle (cpu.log, 74 samples, 21:33–22:14Z).**

| Window | Samples | Median | Min | Max | At 90% or more | At 100% |
|---|---|---|---|---|---|---|
| calls-transcripts runs (21:33–21:51) | 32 | 93.5% | 20% | 100% | 17 | 11 |
| the 15 together (21:51–22:14) | 42 | 83.5% | 37% | 100% | 18 | 16 |
| whole resettle | 74 | 87.5% | 20% | 100% | 35 | 27 |

- **No python process and no VALORANT** were seen. The python ones are gone, as EN739 said.
- **Still above EN739's 25–55%.** Roblox Studio was in 70 of 74 samples.
- **Top processes at 90% or more:** node 40 (the dev server and tests), vmmemwsl 33 (Docker, the Supabase stack), MsMpEng (Defender) 27,
  robloxstudiobeta 19, Task Manager 17, System 15, chrome-headless-shell 12.

**C420 and the end state.**
- No tracked file changed in any resettle run, so none was restored. `resettle\restored.txt` is empty.
- demo:reset exit 0 at 22:13:47Z.
- At the end:
  - lane 2 is on `feat/lane2-f1-6b` at `bd7e50ea73d3cd269db2bdd0bec2faa99fdd61ac`;
  - 0 tracked changes;
  - port 3200 free;
  - no lock file.
- The remote branches were unchanged: origin feat `a1de8d92`, `feat/lane2-f1-6b` `408f7178`, `feat/lane2-f1-6b-b` `bd7e50ea`.

**For the controller: rule on calls-transcripts.**
- Base 3 of 5 against head 2 of 5 here (4 of 7 against 2 of 9 over all alone runs), on code that is identical along the test's path.
- Everything else in the gate is green or settled:
  - db reset 427, seed, gen:types, test:db, unit and integration (one load flake each), typecheck, lint and build;
  - e2e: run 1's funding specs, the gate batch's 20 files, the resettle batch's 15 files;
  - npm audit, demo:reset.
- If accepted, origin feat can fast-forward from `a1de8d92` to `bd7e50ea`.

Resettle script and logs are in `scratchpad\merge-f1-6b\resettle\`:
- `resettle.sh` (`settle.sh` with the folder, the holder line and EN739's decision);
- `summary.txt`, `cpu.log`, `lock-wait.log`, `results.txt`, `restored.txt` (empty), `status.txt` (empty), `demo-seed.log`,
  `demo-reset.log`;
- `base-ct-1` … `base-ct-5`, `head-ct-1` … `head-ct-5` and `settle-batch`, each as `.log`, `.json` and `.txt`.

## Files

- Gate script and logs: `C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-6b\`
  - `gate.sh` (Merge F1-9's gate with the folder and holder line changed, plus `FROM=build`, which skips integration on a resume, and
    a build retry on the `next/font/google` setup error) and `report.mjs`
  - `summary.txt`, `cpu.log`, `lock-wait.log`, `gate-try1.out`, `gate.out`, `00-rebase.log`, `01-reset.log` … `13-demo-reset.log`,
    `09-build-try1.log`
  - the e2e runs: `11-e2e-1.{log,json,txt}`, `14-e2e-batch.{log,json,txt}`, `15-alone-calls-transcripts.*`,
    `16-alone2-calls-transcripts.*`, and the `.clean.log` copies with carriage returns removed
  - `rerun-unit-tests_unit_outreach_jobs.test.ts.log`, `rerun-int-tests_integration_outreach-imports.test.ts.log`, `flakes.txt`,
    `e2e-results.txt`, `run1-bad-files.txt`, `restored.txt`, `status-before-e2e.txt` and `status.txt` (both empty)
  - `mapping.txt` (range-diff), `old-commits.txt`, `new-commits.txt`, `old-head.txt`, `base.txt`, `collide.txt`, `untracked-before.txt`,
    `base-tracked.txt`, `origin-changed.txt`, `f16b-changed.txt`
  - `lane2-untracked\` (the 22 moved screenshots)
- This report is not committed (`.superpowers/` is never staged).
