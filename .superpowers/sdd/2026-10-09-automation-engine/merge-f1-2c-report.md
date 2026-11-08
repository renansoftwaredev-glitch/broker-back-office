# Merge F1-2c (EN695): gate report

**Status after the EN699 rerun: GREEN.** Every one of run 1's 36 failed files passed under load, in one batch or alone; see the last
section, "Rerun under load (EN699)". The rest of this report is the first gate as it was handed back.

**First gate's status: NOT GREEN. The e2e step was unsettled, and the gate stopped and handed back.** Every other step passed: db reset, seed:packs,
gen:types, test:db, unit, integration (one flake, which passed alone), typecheck, lint, build, demo:seed, npm audit and demo:reset.

The whole e2e ran with 38 failed, 225 did not run and 320 passed. The failures began at test 302 of 583. VALORANT started at 20:00:24Z,
and from then on the machine sat at 100% CPU. The failures were then rerun alone twice, and both reruns stopped in Playwright's global
setup before any test ran. So no failure has yet been shown to pass or fail alone. Nothing was pushed to feat, main or staging.

## Refs

- Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`.
- Before: `366be922`, which is origin feat `44c745f7` plus 15 commits (F1-2c, its two fix rounds and controller ledger commits).
- Rebased onto FETCH_HEAD = `9b2d2610` (Merge F1-7b). All 15 commits replayed with no conflicts. No tracked change was in the way, and
  no untracked file blocked the rebase, so nothing was moved. The subjects match one for one.
- Final head **`db50d207662d1b762cca9ef9edbbb0828d7b42eb`** (`db50d207`), pushed as the new branch `origin/feat/lane1-f1-2c-b`
  (no force). `origin/feat/lane1-f1-2c` is unchanged at `ba183d32`. No commits were made after the push.
- Backups: `origin/feat/lane1-f1-2c` (`ba183d32`, the last F1-2c code commit before the rebase) and the new `origin/feat/lane1-f1-2c-b`.
  The old head `366be922` is in the reflog. No extra local branch was made.
- After a final fetch, origin feat is still `9b2d2610` and is an ancestor of HEAD (checked).
- `package.json` and `package-lock.json` did not change between `44c745f7` and `9b2d2610`, so no `npm ci` was run.

| Old | New | Subject |
|---|---|---|
| d200fa47 | 18ceb513 | docs(ledger): Merge F1-2e done, F1-2c and F1-5b briefs (EN686-EN687) |
| 14460f60 | f0133fe8 | test(funding): F1-2c failing first: Funding HQ's reads and the phase map's SQL twin |
| 4f3d770b | 3289c746 | feat(funding): F1-2c Funding HQ reads: the route by phase, the money by month, the lender scorecard; ... |
| 81c69d9b | 923e6cd2 | docs(ledger): EN688, F1-7b and F1-2c done by their implementers, ... |
| 64acd0bf | ccc89d35 | docs(ledger): F1-7b review ready to merge, Merge F1-7b dispatched (EN689), carry C436 |
| aa1c3c8c | 37fee8ad | docs(ledger): F1-2c review and fix round 1 ruling (EN690); ... |
| ac5f9e98 | 6313ad44 | test(funding): F1-2c fix round 1 failing first: ... |
| c27cbd87 | e081381e | fix(funding): F1-2c fix round 1: the route counts every stuck reason, caps old renewal checks |
| 8e93670f | 655ae57d | docs(ledger): Merge F1-7b done (feat 9b2d2610), F1-5b dispatched (EN691) |
| 2de44cef | 13c525c6 | docs(ledger): F1-2c fix round 1 done, EN692, carry C437, re-review dispatched |
| a967a111 | 017b6e85 | docs(ledger): F1-2c re-review 1, fix round 2 ruling (EN693) |
| d430eb5b | 3775b75f | test(funding): F1-2c fix round 2 failing first: ... |
| ba183d32 | 7008805e | fix(funding): F1-2c fix round 2: the route's stage clock is the newest stage change; ... |
| 9f176092 | bf667acd | docs(ledger): F1-2c fix round 2 done, EN694, carry C438, re-review 2 dispatched |
| 366be922 | db50d207 | docs(ledger): F1-2c re-review 2 ready to merge, carry C439, Merge F1-2c dispatched (EN695) |

## The whole gate

The script is `scratchpad\merge-f1-2c\gate.sh`, adapted from Merge F1-2e's with these changes:
- the new folder and the holder line `lane1 Merge F1-2c <UTC>`;
- no quiet-machine wait (EN688);
- the e2e runs with `--workers=1`;
- a failure is rerun alone at once (vitest by file, pgTAP by file, e2e with `--last-failed`);
- there is no automatic second whole e2e.

`rerun.sh` in the same folder is the second e2e rerun (below). Logs, `summary.txt`, `cpu.log`, `restored.txt`, `flakes.txt` and the test
lists are in `C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-2c\`.

| Step | Result |
|---|---|
| Lock | Lane 2's `lane2 F1-5b 2026-11-08T18:09:56Z` held it, and its Playwright run was live, so it was not stale. Polled every 60 s. Taken 18:38:16Z (`lane1 Merge F1-2c 2026-11-08T18:38:16Z`), released 20:55:39Z. |
| db reset | pass, **415 migrations** (412 + F1-2c's three), last `20261108175253_funding_f1_hq_fix_2.sql` |
| seed:packs | pass: 14 new packs seeded, 0 already up to date |
| gen:types | line endings only; the file was restored and not committed |
| test:db | PASS: 210 files, 12,196 tests |
| unit | 422/422 files, 9,815/9,815 tests |
| integration (`--max-old-space-size=4096`) | 124 of 125 files and 1,273 of 1,274 tests passed (2,387 s). One failed in `payments-authorizenet.test.ts`; rerun alone at once, it passed 27/27 (see Flakes). |
| typecheck | exit 0 |
| lint | exit 0: 0 errors and 2 warnings, the same two ledger mock files as before (`design/mock-src/98-batch1.mjs:414`, `partners.mjs:5`) |
| build | exit 0, 37 static pages |
| demo:seed | exit 0 |
| port 3100 | free before the e2e; nothing listening at the end |
| **e2e run 1** (`--workers=1`) | **38 failed, 225 did not run, 320 passed** (1.4 h), exit 1 |
| e2e rerun 1 (`--last-failed`, at once) | Stopped in global setup, so **0 tests ran** (details below). The script then stopped and released the lock. |
| e2e rerun 2 (the 36 failed files alone) | Lane 2 had taken the lock at 20:55:43Z (`lane2 F1-5b fix 1`). I waited, took the lock again at 21:29:11Z and released it at 21:31:37Z. The rerun stopped in global setup the same way, so **0 tests ran**. |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | exit 0 |

`.next` was cleared before typecheck, before build, before e2e run 1 and before each rerun.

## The e2e in detail

- **What failed.** 38 tests in 36 spec files failed, from `my-calendar.spec.ts:151` (test 302) to `workflows.spec.ts:105`. The list is in
  `failed-tests.txt` and the run 1 log. Every failure was a time limit or the server under strain:
  - a 5 s `expect`;
  - a 20 s page load;
  - a 30 s test or hook timeout (`beforeAll` or `beforeEach`);
  - a `page.goto` that was aborted;
  - one `supabase db query` CLI call that failed.

  Before test 302, 301 tests had passed. None of the failures named a funding HQ file, and F1-2c changed no screen.
- **The 225 that did not run.** All of them are in the same 36 files. Those files use `test.describe.serial`, so a failure skips the rest
  of its group. The 36 files hold 273 tests: 38 failed + 225 did not run + 10 passed. (An earlier count of 272 went by file and line, and
  one line holds two tests.)
- **Load.** There are 230 CPU samples (30 s apart while the sampler could keep up).
  - Before VALORANT (155 samples, Roblox open): median 54%.
  - From VALORANT's first sample at 20:00:24Z to the end (75 samples): median 100%, with 74 of 75 at 100%. The sampler itself was
    starved, and its samples spread to 3 to 4 minutes apart.
  - Roblox was seen until 20:55Z. VALORANT was still running at 21:32Z.
  - The run reached test 339 at about 20:12Z. Run 1's failures started in the same window VALORANT did.
- **Why both reruns ran nothing.** Global setup creates a fresh e2e owner and signs in with MFA before it warms the pages
  (`global-setup.ts:58`, `loginWithMfa`). After the code was sent, the page stayed on `/mfa` past the 20 s wait for `/hq`
  (`helpers.ts:105`), with `[WebServer] ... The destination stream errored while writing data`.
  - That is the first build of `/hq` on a cold `next dev` (with `.next` cleared) at 100% CPU.
  - The same global setup passed at the start of run 1 (19:26Z, before VALORANT), and no code changed in between.
  - Rerun 1 also replaced `test-results/.last-run.json` with an empty failed list, so `--last-failed` cannot be used again. Rerun 2
    therefore named the 36 files.
- **What settles it.** The 36 files run alone (`npx playwright test --workers=1 <the 36 files>`, list in `failed-files.txt`) once global
  setup can sign in. That covers all 38 failures and all 225 tests that did not run. A second whole e2e is not needed for this, because
  run 1's other 310 tests passed.

## Flakes

- **Integration, 19:23Z:** `tests/integration/payments-authorizenet.test.ts`, "a delivery that fails the same way on every retry answers
  200 with a logged code, and still counts as failed". It failed in the whole run and passed alone at once (27/27).
  - **This was not load. It was an id collision.** The `afterEach` check `expect(text).not.toMatch(/\/pay\/|XXXX1111|\b1111\b/)`
    (`:142`) guards against a card's last four digits in the logs. In this run the test's client got `clientId` 1111, so the logged
    `{"code":"DB_40001","clientId":1111}` matched `\b1111\b`.
  - The client id depends on how many clients the earlier integration files made. F1-2c's new integration tests moved that count, so
    the same collision may come back in later whole runs from a fresh reset.
  - The fix is in the test only, for example matching the card number only where it appears as one. I did not change it; that is a
    carry, if wanted.
- **e2e:** none settled (above).

## Restored files (C420)

After e2e run 1, 12 tracked files were restored with `git checkout --` and never committed. All are ledger screenshots:
- the 10 f1-6a ones: `design/built/f1-6a/{documents,funded,lost,offers,passed}-{1440,390}.png`;
- the 2 f1-7 ones: `design/built/f1-7/card-1440.png` and `card-390.png`.

The reruns changed no tracked file. No tracked changes are left in the worktree.

## Not run, and for the controller

1. **The e2e is not settled.** The controller needs to decide how to settle it:
   - rerun the 36 files alone (above) when global setup can sign in, which likely means after VALORANT closes. EN688 says not to wait
     for a quiet machine, so this needs a ruling; or
   - rule on run 1 as it stands.

   If the 36 files are rerun, follow the gate order first: `demo:seed`, clear `.next`, check that port 3100 is free, and take the lock.
   (demo:reset has already run.)
2. The `payments-authorizenet` id collision (Flakes): a test-only carry, if wanted.
3. R2-M1 (carry C439 for F1-2b) was not touched, as the brief says.
4. feat has not been fast-forwarded. This report is not committed (`.superpowers/` is never staged here).

No processes were stopped. Nothing outside the gate's own steps was started or killed.

## Rerun under load (EN699)

**Result: GREEN.** Every one of the 36 files passed:
- 27 passed in the batch;
- 8 were load flakes that passed on their first alone run;
- 1 (my-calendar) failed on its first alone run and passed on its second.

None failed twice alone, so nothing is red.

The run used the local head `5a51bbd0`, which is `db50d207` plus one controller ledger commit (no code change). Nothing was pushed. The
script is `en699.sh` in the gate folder. Its logs, `en699-results.txt`, the JSON reports and their per-test summaries (`30-batch.txt`,
`31-alone-*.txt`, `32-alone2-*.txt`) and `cpu-en699.log` are there too.

### Steps

1. **Lock.** It was free. I took it at 21:44:19Z with the holder line `lane1 Merge F1-2c rerun 2026-11-08T21:44:19Z` and held it without
   a break until 23:11:19Z.
   - The first start's `demo:seed` refused with "The demo workspace already exists". The earlier `demo:reset` deletes the demo and builds
     it again, so the demo was already seeded. The script read that refusal as a stop.
   - I stopped that script process myself before it could release the lock. Its `demo:reset` finished on its own.
   - I restarted the script so that it adopts the same holder line. The lock file never changed hands.
   - `demo:seed` gave the same answer (the demo is built, so it is seeded). `.next` was cleared and port 3100 was free.
2. **Warm-up.**
   - **What the config allows.** `playwright.config.ts` has `reuseExistingServer: false`, hard-coded. The MFA wait is the constant
     `PAGE_LOAD_MS = 20_000` in `tests/e2e/helpers.ts`. Neither reads an environment variable or a command-line option, so Playwright
     cannot run against a server I start, and the wait cannot be raised without editing a tracked file. I edited none.
   - **What I did instead.** Next 16 keeps its dev build cache in `.next/dev/cache/turbopack` (on by default) across restarts. `warm.ts`
     started `npm run dev` with the config's own webServer env, asked for `/` (307 in 0.7 s), `/login` (200 in 3.5 s) and `/mfa`
     (200 in 0.4 s), then stopped only its own server. `.next` was not cleared again, so Playwright's own server started on that cache
     (92 MB).
   - **What did not work.** The signed-in part, which runs the project's own global setup under tsx, failed three times with
     `page.waitForFunction: ReferenceError: __name is not defined`. The helper esbuild adds under tsx breaks the function sent to the
     browser; Playwright's own loader does not add it. So `/hq` and the specs' first pages were not warmed. No test ran in the warm-up.
   - **What happened next.** The batch's own global setup then signed in on its first try.
3. **The batch.** The 36 files in one invocation (`--workers=1`), 21:46:31Z to 22:38:08Z (51.6 min): **273 tests, 164 passed, 9 failed,
   100 did not run** (the rest of those 9 files' serial groups).
4. **Alone.** Each of the 9 files was rerun alone at once, the whole file each time.

### Per file

| File | Tests | Result |
|---|---|---|
| my-calendar.spec.ts | 2 | **flake, passed on its second alone run.** Batch: `:76` failed at 46.1 s (`toHaveURL`, 5 s). Alone 1: `:76` failed at 22.6 s. The log shows it did reach `...?connected=google` after the 5 s had run out, the Google callback route being built on its first visit. Alone 2: 2 passed (5.2 min; `:76` in 12.3 s). |
| navigation.spec.ts | 11 | **flake.** Batch: `:43` failed at 25.7 s (`toHaveURL`, 5 s). Alone: 11 passed (3.3 min; `:43` in 4.0 s). |
| outreach-sending.spec.ts | 6 | **flake.** Batch: `:187` failed at 30.1 s (test timeout, 30 s). Alone: 6 passed (2.1 min; `:187` in 16.9 s). |
| proposals.spec.ts | 18 | **flake.** Batch: `:319` failed at 30.0 s (test timeout, 30 s; the log also holds "Could not read the proposal: Cannot coerce the result to a single JSON object"). Alone: 18 passed (2.0 min; `:319` in 1.4 s). |
| prospecting-review.spec.ts | 10 | **flake.** Batch: `:94` failed at 31.0 s (test timeout, 30 s). Alone: 10 passed (1.9 min; `:94` in 4.7 s). |
| prospecting.spec.ts | 7 | **flake.** Batch: `:129` failed at 16.8 s (`toBeVisible`, 5 s). Alone: 7 passed (1.6 min; `:129` in 7.6 s). |
| submissions.spec.ts | 12 | **flake.** Batch: `:116` failed at 30.0 s (test timeout, 30 s; `toHaveText`). Alone: 12 passed (2.2 min; `:116` in 11.1 s). |
| team.spec.ts | 6 | **flake.** Batch: `:70` failed at 30.2 s (test timeout in `page.goto`). Alone: 6 passed (1.4 min; `:70` in 13.9 s). |
| workflows.spec.ts | 50 | **flake.** Batch: `:156` failed at 11.8 s (`toHaveText`). Alone: 50 passed (6.8 min; `:156` in 11.3 s). |
| The other 27 files | 123 | **passed in the batch:** number-porting, outreach-replies, owner-interview, partners, payments, pipelines-tasks, plans, prospecting-results, public-links, readiness-page, receptionist-knowledge, resend, results, reviews, round-robin, rules, scoring, settings, signing-fields, signing-handoff, signing-signer, signing-signers, signing-write, signing, twilio, vault, winback. |

### Totals against run 1

- Run 1's **38 failed: 38 passed**, 32 in the batch and 6 alone. The 6 are `my-calendar:151`, `navigation:43`,
  `prospecting-review:94`, `prospecting:129`, `submissions:193` and `team:70`; each passed in its file's alone run.
- Run 1's **225 that did not run: 225 passed.** Together with run 1's 10 passes in these files, these are 235 tests: 132 passed in the
  batch and 103 alone. The logs do not split those two counts between the 225 and the 10.
- The batch's 9 failures are not all run 1's failures. 4 were (`navigation:43`, `prospecting-review:94`, `prospecting:129`, `team:70`).
  The other 5 had passed or not run in run 1. All 9 passed alone.
- With run 1's other 310 passes, **all 583 tests have passed** on this head, in run 1, the batch or alone.
- Flakes in this rerun: the 9 files above (8 on the first alone run, my-calendar on the second). Red: none.

### CPU while it ran (30 s samples; VALORANT and Roblox were never started or stopped by me)

| Window | Samples | Median | At 100% | Games seen |
|---|---|---|---|---|
| The batch, 21:46Z to 22:38Z | 93 | 100% | 66 | VALORANT in all 93, Roblox in 52 |
| my-calendar's two alone runs, 22:38Z to 22:50Z | 22 | 100% | 20 | VALORANT and Roblox |
| The other 8 alone runs, 22:50Z to 23:11Z | 40 | 82% (14 to 100%) | 11 | Roblox only. VALORANT was last seen at 22:49:58Z, so it was closed during the alone runs, not by me. |

### After

- C420: no screenshot changed in this rerun (0 restored after each run). Only `.png` files are ever restored. The two tracked ledger files
  modified by the controller (`task-f1-2b-brief.md`, `task-f1-5b-report.md`) were there before and were left alone.
- `demo:reset` exit 0. Port 3100 is free. I released the lock at 23:11:19Z after checking that it still held my line.
- Processes I stopped, all my own: the first EN699 script and its CPU sampler (to keep the lock), and the warm-up's own dev server.
  Nothing else was started or killed.
- Still for the controller: the `payments-authorizenet` id collision carry (Flakes, above). feat has not been fast-forwarded, and this
  report is not committed.
