# Merge F1-8 report (lane 2, EN759)

**Status: green.** Every step of the whole gate passed.
- One integration file failed in the whole run and passed alone (5 of 5). It is listed as a flake below, with its likely cause.
- One e2e file had a failure: `outreach-replies.spec.ts:80` could not sign in, and the 4 serial tests after it did not run. The file
  passed 6 of 6 in the batch rerun, so no alone run was needed.
- F1-2i's "Photo ID, owner N of M" request met lane 2's e2e and the demo with no red. Every funding, link and demo file passed in run 1.
- `funding-portal.spec.ts:367` (now `:369` after F1-8) passed, but at 15:43Z. That is outside the 06:00Z to 08:00Z window, so this gate
  does not prove the C475 fix inside the window.

Nothing was pushed to feat, main or staging. Origin feat can fast-forward from `c4d40e06` to `4970eb18`.

## Refs

- **Head:** `4970eb18be1173e3b74c9e7acf27ace08f50ad5c` (4970eb18) on `feat/lane2-f1-8`, lane 2 (`Worktrees\lane2`).
- **Rebase:**
  - The old head was a782400c, on base a3c57068.
  - I rebased it with a plain `git rebase` onto origin `feat/automation-engine` at `c4d40e06`. That was FETCH_HEAD, fetched at
    14:25:07Z: a3c57068 plus 9 commits (F1-2i's 6 code commits and 3 ledger commits).
  - All 24 commits replayed at 14:25:30Z. `git range-diff` shows each one unchanged (`=`):

    | Old | New | Old | New |
    |---|---|---|---|
    | d280e6dd | `b2a0fa18` | b2bbb582 | `65e8dc1b` |
    | 97de3f89 | `01c91688` | a9ccc1f2 | `c1758365` |
    | 2bb788d7 | `98a0ea06` | 99a19276 | `441ee12c` |
    | 836620c7 | `f71d81dd` | 44859809 | `071f909e` |
    | aac4fb1d | `4d34633b` | 1a0037aa | `dccef6f8` |
    | e7e93c23 | `03d0d0cf` | aebc6127 | `db396e64` |
    | 1a68249b | `27c028b4` | 0a69333f | `346010da` |
    | 7c8d213b | `84e753db` | 6157dda1 | `c9952c4a` |
    | 17aa54ad | `b1827329` | ccb58f7a | `d9af50bc` |
    | ebbdbdee | `c227bcb4` | a782400c | `4970eb18` |
    | 7f2c7159 | `6b70d88e` | | |
    | 67cb4c68 | `fda67cc4` | | |
    | c498d3cd | `11073d29` | | |
    | 2185aa9d | `33430198` | | |

  - **No conflicts.**
    - Origin changed 12 files since a3c57068: 5 under `.superpowers/` and 7 outside it (`src/lib/funding/missing.ts`, F1-2i's three
      migrations, `supabase/tests/funding_f1_owner_id_requests.test.sql`, `tests/integration/funding-messages.test.ts` and
      `tests/unit/funding/missing.test.ts`).
    - F1-8 changed 25 files, none under `.superpowers/`.
    - No file changed on both sides.
    - Outside `.superpowers/`, the new head differs from a782400c in exactly origin's 7 files.
- **Moved files: none.** No untracked file in lane 2 is tracked at c4d40e06, so nothing blocked the rebase. `lane2-untracked\` was not
  needed.
- **Base:** origin feat `c4d40e06` is an ancestor of HEAD. I checked after the rebase and again after a final fetch at 16:20:59Z, when
  origin feat was still `c4d40e06`. So origin feat can fast-forward by 24 commits: 25 files, +1,536 −97, none under `.superpowers/`.
- **Backups (no force):**
  - `origin/feat/lane2-f1-8` stays at the old head a782400c, untouched.
  - The new branch `origin/feat/lane2-f1-8-b` was pushed at 4970eb18 at 14:26:45Z, right after the rebase.
  - I checked both with `git ls-remote` after the gate. Origin main is `864f8472`, and there is no `staging` branch on origin. I touched
    neither.
- **Package:** package.json and package-lock.json did not change between a3c57068 and c4d40e06, so I did not run `npm ci`.
- **Migrations:** **442** were applied on the reset, as expected. The last is `20261110115512_funding_f1_owner_id_lock.sql`. F1-8 adds
  none.
- **Skip-worktree:** `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` are still flagged (`S`). I staged nothing at all.

## The gate, head 4970eb18: green

**Lock.**
- It was free when the gate started. The script took it atomically (noclobber) at 14:28:14Z with the holder line
  "lane2 Merge F1-8 2026-11-10T14:28:14Z". There was no wait.
- It was held with no gap from then, through the e2e and its rerun, until after demo:reset.
- The EXIT trap released it at 16:20:33Z after checking the holder line. Lane 1's F1-2j took it 4 seconds later
  ("lane1 F1-2j 2026-11-10T16:20:37Z"). I did not touch that lock.

**The script.** `gate.sh` is Merge F1-10's with the folder, the holder line and the header changed, plus two demo checks run by
`demo-left.mjs`, which uses the same queries as `demo-funding.spec.ts`:
- after demo:seed, the funding demo client must exist (a refusal because the demo exists runs demo:reset first; it did not happen);
- around the last demo:reset, it saves the old funding demo client's id and vault paths, then counts what is left of them.

| Step | Result | Time (Z) |
|---|---|---|
| db reset | 442 migrations | 14:28:14–14:28:52 |
| seed:packs | 14 new packs, 0 already up to date | 14:28:54 |
| gen:types | line endings only; the file was restored with `git checkout --`, not staged | 14:28:55 |
| test:db | Files=229, Tests=12,693, PASS (234 s) | 14:28:55–14:32:51 |
| unit | 443 files, **10,225 of 10,225** passed (57.1 s) | 14:32:51–14:33:50 |
| integration (NODE_OPTIONS=--max-old-space-size=4096) | 127 files, **1,301 of 1,302** passed (2,233 s); 1 failed in `deadlines.test.ts` | 14:33:50–15:11:03 |
| integration rerun of `deadlines.test.ts`, truly alone | **5 of 5** passed: a flake | 15:11:03–15:12:06 |
| typecheck (.next cleared first) | exit 0 | 15:12:16 |
| lint | 0 errors; 2 warnings, both in the untracked `.superpowers` mock-src files (`98-batch1.mjs`, `partners.mjs`), the same as before | 15:12:51 |
| build (.next cleared first) | exit 0, compiled in 14.0 s, 38 static pages; no font-fetch error | 15:13:46 |
| demo:seed | exit 0 (it did not refuse). The funding demo client exists (id 2126). | 15:14:14 |
| e2e run 1 (NODE_OPTIONS unset, .next cleared, port 3200 free, 0 tracked changes before, `--workers=1`) | **613 passed, 1 failed, 4 did not run, of 618** (1.1 h); 1 file with a failed or not-run test | 15:14:17–16:17:58 |
| e2e batch rerun of that file (`outreach-replies.spec.ts`) | **6 of 6 passed** (1.9 min) | 16:18:04–16:20:00 |
| npm audit --omit=dev | 0 vulnerabilities | 16:20:01 |
| demo:reset | exit 0: "Deleted 1 demo workspace(s) and 20 vault file(s)." | 16:20:31 |
| demo:reset left nothing | old funding demo client 2179 (20 vault files, 6 link tokens before): **0 rows or files left**; one new funding demo client (2298) | 16:20:32 |
| worktree after | 0 tracked changes; port 3200 free; head 4970eb18 | 16:20:33 |

- The e2e has 618 tests, 11 more than Merge F1-2i's 607: `demo-funding.spec.ts` (10) and one more in `funding-portal.spec.ts`.
- The demo client ids changed twice because `demo-funding.spec.ts`'s last case runs its own demo:reset (2126 to 2179 at 15:32Z). The
  gate's last demo:reset then replaced 2179 with 2298.
- No setup error in the build or the e2e.

## Where F1-2i meets lane 2 (the meeting point)

F1-2i asks for "Photo ID, owner N of M" on a co-owner deal after one owner's ID is accepted. No test and no demo screen went red on it.
All of these passed in run 1:

| File | Result |
|---|---|
| `demo-funding.spec.ts` | 10/10 (15:31:47Z–15:33:24Z), including "demo:reset leaves nothing of the old run" |
| `funding-deal.spec.ts` | 18/18 (`:693`, the C463/C464 case, in 16.1 s) |
| `funding-portal.spec.ts` | 10/10 |
| `funding-apply.spec.ts` | 5/5 |
| `funding-hq.spec.ts` | 9/9 (`:401` in 7.6 s) |
| `funding-consent.spec.ts` | 4/4 |
| `funding-money.spec.ts` | 8/8 |
| `document-link.spec.ts` | 9/9 |
| `submissions.spec.ts` | 12/12 |
| `vault.spec.ts` | 4/4 |
| `calls-transcripts.spec.ts` | 2/2 (`:87` in 25.0 s against its 90 s limit) |
| `plans.spec.ts` | 27/27 |
| `proposals.spec.ts` | 18/18 |

This matches F1-8's C466 answer: no e2e file and no demo deal names a co-owner, so one photo ID still holds the item.

**C475.** The test is now `funding-portal.spec.ts:369` ("What you signed: a permission that stopped says so ..."). It passed in 12.6 s,
starting at 15:43:35Z. That is outside the 06:00Z to 08:00Z window, so this gate shows only that the new code passes at an ordinary hour.
It does not show the fix inside the window.

## Flakes (EN688, EN699)

| Where | Test | Whole run | Rerun | Settled |
|---|---|---|---|---|
| integration | `deadlines.test.ts` "alerts at 60, 30 and 7 days with a fixed clock, one task, and none once marked done" (line 51) | failed: `expected +0 to be 2` at `run("2026-11-01")` | the file alone: 5 of 5 passed | flake (passed alone) |
| e2e | `outreach-replies.spec.ts:80` "Needs you, a person's label, ..." (with `:217`, `:375`, `:454`, `:469` not run behind it) | failed at 15:52:31Z: `loginWithMfa` stayed on `/login` instead of reaching `/mfa` within 20 s (helpers.ts:103) | the file passed 6 of 6 in the batch at 16:18Z | settled in the batch |

**The likely cause of the integration flake is the real hourly job, not load.** I did not prove this; it comes from reading the code.
- `cron.schedule('state-deadlines', '7 * * * *', ...)` runs `private.state_deadline_alerts()` at minute 7 of every hour, with today's
  date, for every funding client.
- On Nov 10, Texas's Dec 31 date is 51 days away, so the real job sends the 60-day alert to any funding client that exists at that moment.
  That includes the test's own new client.
- The test then calls `run("2026-11-01")`, expects 2 alerts, and gets 0, because the 60-day alert was already sent. That is the exact
  error.
- This can happen only when the hourly run lands inside the few seconds between the test's client creation and line 51. The whole
  integration run spanned 15:07Z.
- Since Nov 1, any gate whose integration run reaches that test around minute 7 of an hour can see it fail once. EN757's removal of state
  deadlines would remove the test too.

**The e2e flake** is a sign-in that did not finish. Nothing in F1-8 or F1-2i touches sign-in or Replies, and the whole file passed in the
batch.

- test:db and unit had no failures, so there were no reruns.
- No file failed alone, so no second alone run was needed.

## Restored, not committed (C420)

All 60 restored files are tracked ledger screenshots under `.superpowers/.../design/built/`. I restored them with `git checkout --` right
after run 1. Nothing was changed before the e2e, and the batch changed no tracked file. None was staged or committed.

- `f1-4/`: step-5-1440, step-5-390 (2);
- `f1-5a/`: close-dialog-390, closed-390, offers-1440, offers-390, preferences-390 (5);
- `f1-5b/`: file-funded, file-lenders, file-lost and file-offers at 1440 and 390, and file-offers-200-percent (9);
- `f1-6b/`: the 22 deal shots (22);
- `f1-7/`: card-1440, card-390 (2);
- `f1-9/`: the 9 hq-money and hq-staff shots (9);
- `f1-10/`: deal-recheck-1440, hq-no-hub-staff-1440, hq-numbers-waiting-1440 and -390, offers-1440 and -390, signed-again-1440 and -390,
  signed-application-390, signed-stopped-1440 and step-5-document-390 (11).

The full list is in `restored.txt`. F1-8's own 34 screenshots under `design/built/f1-8/` are untracked in lane 2, so the run rewrote them in
place; that is not a C420 restore. After demo:reset the worktree had no tracked changes.

## CPU (cpu.log: a sample about every 30 s; the 5 top processes logged at 90% or more)

| Window | Samples | Median | Min | Max | At 90% or more | At 100% |
|---|---|---|---|---|---|---|
| Whole gate (14:28–16:20) | 215 | 42% | 10% | 100% | 6 | 3 |
| Before the e2e (14:28–15:14) | 88 | 37% | 10% | 100% | 2 | 2 |
| Integration alone (14:33–15:11) | 71 | 32% | 10% | 62% | 0 | 0 |
| e2e run 1 (15:14–16:18) | 122 | 48.5% | 16% | 100% | 4 | 1 |
| Batch (16:18–16:20) | 5 | 48% | 25% | 82% | 0 | 0 |

- The load was close to Merge F1-10's (e2e median 48.5% both times). The integration run never passed 62%, which fits the flake not being
  load.
- **Other programs.** Roblox Studio (process id 29340) was in all 215 samples. No VALORANT, no Roblox player and no other game was seen.
- **Top processes in the 6 samples at 90% or more** (14:32:56Z, 14:33:31Z, 15:14:50Z, 15:15:24Z, 16:06:43Z, 16:17:44Z): node 10,
  vmmemwsl 6, MsMpEng (Defender) 4, System 2, Docker Desktop 2, chrome-headless-shell 2, and one each of SearchIndexer, RobloxStudioBeta,
  explorer and com.docker.backend.
- Under EN688 the gate ran with no quiet-machine wait. I stopped no process.

## For the controller

1. **Fast-forward.** Origin feat can fast-forward from `c4d40e06` to `4970eb18` (24 commits). The backup is `origin/feat/lane2-f1-8-b`.
2. **`deadlines.test.ts` can fail when the real hourly job runs at minute 7** (see Flakes). It is a test bug, not a load flake. If state
   deadlines stay in the code for long, the test should give its client a deadline the real date cannot reach, or turn the cron job off
   while it runs. If EN757's removal lands first, no action is needed.
3. **C475 is not yet shown inside its window.** `funding-portal.spec.ts:369` passed at 15:43Z. The first gate that reaches it between
   06:00Z and 08:00Z will show whether the fix holds.
4. **Still open from F1-8's report and review:** C473 (waiting for lane 1's read), the HQ state deadline cards, and the re-review's N1
   (the first three days of a year). The gate checked none of these.

## Not run

- No alone e2e run: the batch settled the only failed file.
- No second alone integration run: `deadlines.test.ts` passed on its first alone run.
- `npm ci` was not needed.
- The paid statement eval and the real model were not called.

## Processes I stopped

- None. Every process the gate started ended on its own.

## Files

- Gate script and logs: `C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-8\`
  - `gate.sh`, `report.mjs` (unchanged) and `demo-left.mjs` (new: the demo checks)
  - `summary.txt`, `cpu.log`, `gate.out`, `00-rebase.log`, `00-push.log`, `01-reset.log` … `13-demo-reset.log`
  - `rerun-int-tests_integration_deadlines.test.ts.log` (the alone run)
  - `10-demo-exists.txt`, `13-demo-before.txt`, `13-demo-old.json`, `13-demo-left.txt`
  - the e2e runs: `11-e2e-1.{log,json,txt}` and `14-e2e-batch.{log,json,txt}`
  - `flakes.txt`, `e2e-results.txt`, `run1-bad-files.txt`, `restored.txt`, `status-before-e2e.txt` and `status.txt` (both empty)
  - `mapping.txt` (range-diff), `old-commits.txt`, `new-commits.txt`, `old-head.txt`, `base.txt`, `collide.txt` (empty),
    `new-in-base.txt`, `added-in-base.txt`, `untracked-before.txt`, `untracked-all-before.txt`, `base-tracked.txt`, `origin-changed.txt`,
    `f18-changed.txt`
- This report is not committed (`.superpowers/` is never staged).
