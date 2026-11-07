# Merge AU-1 report (lane 1, ruling EN630)

REPORT: AU-1 implementer: Merge AU-1 gate on 4a95eeb7: FAILED

**Status: the gate did not pass on 4a95eeb7.** AU-1 causes two failures, both deterministic and both in tests that AU-1's intended behaviour changes; neither is in an AU-1 file:
1. one integration test (`tests/integration/outreach-calls.test.ts:142`);
2. one e2e test (`tests/e2e/business-audits.spec.ts:319`, a lane 2 file).

The other twelve e2e failures in run 1 are load flakes: they passed in a targeted rerun, where different tests failed instead. The build failed twice on a stale `.next` cache and passed from a fresh cache (no source change).

Nothing was pushed, and feat, main and staging were not touched. Both failures go to the controller first (EN525). The fixes are yours to rule (see "Failures"), and the gate must run again on the fixed head.

## Refs

- **Head:** `4a95eeb7ae31668fd153db849d30a5de41b4dda1` (4a95eeb7), local `feat/automation-engine` in `C:\Users\Renan\Desktop\AI CRM Platform Automations`. `origin/feat/lane1-au-1` is the same commit.
- **Rebase:** none. At 21:12Z `git fetch origin` showed `origin/feat/automation-engine` = 8a7536ee, the head's base.
- **Backup:** `origin/feat/lane1-au-1` = 4a95eeb7, from fix round 1. No new backup was pushed, because nothing was rebased and the gate failed.
- **Ancestry after the gate:** a fresh fetch at 23:57Z still showed `origin/feat/automation-engine` = 8a7536ee. `git merge-base --is-ancestor refs/remotes/origin/feat/automation-engine HEAD` held. 8a7536ee..HEAD is bdc7e776, 787d1d23 and 4a95eeb7.
- **Worktree after:** it equals HEAD outside `.superpowers` (`git diff --quiet`). Your `progress.md` and `audit-upgrade-spec.md` edits are untouched. The `.next` cache I moved aside was removed after the clean build.
- **Lock (EN493):** `Worktrees\e2e.lock`, holder "lane 1 Merge AU-1 gate (AI CRM Platform Automations, 4a95eeb7) 2026-11-06T21:12:16Z". It was free when I took it (noclobber) at 21:12:16Z. I released it at 23:57:05Z after checking that the holder line was mine. No waiting was needed.

## Gate (from a fresh reset, in your order; lane 1 stack 553xx; app 3100)

| Step | Result | Time (Z) |
|---|---|---|
| 1. db reset (`supabase db reset --local`) | exit 0 | 21:12:40–21:13:14 |
| 2. seed:packs | exit 0: "Seeded 14 new pack(s); 0 already up to date" | 21:13:14–21:13:15 |
| 3. gen:types | exit 0; no diff (`git diff --quiet` exit 0); the line-endings copy restored, nothing staged | 21:13:15–21:13:17 |
| 4. test:db (whole) | **PASS: Files=204, Tests=11708** | 21:13:17–21:17:06 |
| 5. unit (`npm test`) | **391 files, 9,349 passed, 0 failed** | 21:17:06–21:17:47 |
| 6. integration (`test:int`, NODE_OPTIONS=--max-old-space-size=4096) | **FAILED: 121 files, 1,243 passed, 1 failed** (`outreach-calls.test.ts`); the single file again: 1 failed, 3 passed, the same assertion | 21:17:47–21:55:14 |
| 7. typecheck | exit 0 | 21:57:05–21:57:11 |
| 8. lint | exit 0: 0 errors, 2 warnings (the known two in `.superpowers/.../design/mock-src`) | 21:57:11–21:57:46 |
| 9. build | **exit 1** (and exit 1 on a retry at 23:29:19–23:29:26): Turbopack "Module not found: Can't resolve '@vercel/turbopack-next/internal/font/google/font' … next/font/google queries have exactly one entry", for the Petrona font in `src/app/layout.tsx`. With `.next` moved aside (a fresh cache): **exit 0, compiled in 61 s, 37/37 static pages** (23:29:41–23:32:50). So this was a stale `.next` cache, not AU-1 (no font or layout file changed, and an earlier build in this worktree had compiled) | 21:57:46–21:58:02 |
| 10. demo:seed | exit 0 | 21:58:02–21:58:25 |
| 11. whole e2e, run 1 (`playwright test`, APP_URL=http://localhost:3100, NODE_OPTIONS unset; port 3100 free) | **FAILED: 446 passed, 13 failed, 106 did not run, of 565, in 1.5 h.** Warm-up stopped at its 180 s limit with several pages not warmed | 21:58:25–23:28:03 |
| 12. npm audit --omit=dev | "found 0 vulnerabilities" | 23:28:03–23:28:06 |
| 13. demo:reset | exit 0 | 23:28:06–23:28:33 |

**The second e2e run allowed was not used for a whole run.** `business-audits.spec.ts:319` fails deterministically on this head, so a second whole run could not pass the gate. Instead I ran the twelve failing spec files once more as a targeted check (below), which is information only and not a gate run.

### e2e run 1: the 13 failures

| # | Test | Error | Cause |
|---|---|---|---|
| 1 | `a2p.spec.ts:41` | element not found | load flake (passed in the targeted run) |
| 2 | **`business-audits.spec.ts:319`** (review, dismiss, freeze) | the "Review and freeze the report" heading not visible; the page shows "Checks are still running: 8 of 9 done" | **AU-1** (see Failures, F2) |
| 3 | `calls-transcripts.spec.ts:87` | test timeout 30 s | load flake (passed) |
| 4 | `connections.spec.ts:94` | `apiRequestContext.post: read ECONNRESET` | load flake (passed) |
| 5 | `design.spec.ts:168` (setup) | `toHaveURL` failed | load flake (passed) |
| 6 | `document-link.spec.ts:149` | `toHaveText` failed | load flake (passed) |
| 7 | `navigation.spec.ts:43` | `toHaveURL` failed | load flake (passed) |
| 8 | `outreach-replies.spec.ts:80` | test timeout 30 s | load flake (passed) |
| 9 | `pipelines-tasks.spec.ts:366` | `toContainText` failed | load flake (passed) |
| 10 | `prospecting-review.spec.ts:172` | element not found | load flake (passed) |
| 11 | `signing-fields.spec.ts:58` | element not found | load flake (passed) |
| 12 | `signing-handoff.spec.ts:148` | element not found | load flake (passed) |
| 13 | `workflows.spec.ts:617` | `toHaveCount` failed | load flake (not reached in the targeted run, see below) |

- **"Did not run":** the 106 are the serial tests after each failure in their file: workflows 34, design 27, connections 11, navigation 10, prospecting-review 7, document-link 6, outreach-replies 4, business-audits 3, signing-fields 2, calls-transcripts 1, a2p 1.
- **The other audit-reading specs all passed in run 1:** demo-audit 3/3, demo-readiness 2/2, readiness-page 5/5, owner-interview 6/6, proposals 18/18, and business-audits 8 before its failure.

**Targeted rerun** of the twelve non-audit spec files (one run, app 3100, NODE_OPTIONS unset), 23:33:37–23:55:51:
- **Result:** 102 passed, 3 failed, 55 did not run, of 160, in 22.2 min.
- **Every test that failed in run 1 and ran here passed.** That is 11 of the 12; `workflows.spec.ts:617` did not run, because it sits behind a failure earlier in its serial file.
- **Three different tests failed instead:** `design.spec.ts:600` (1.0 min), `document-link.spec.ts:275` (30 s timeout) and `workflows.spec.ts:217`. A different set failing on each run is the sign of load, not of a code change.
- **The demo:** the `demo:seed` before it said "The demo workspace already exists" (exit 1), because step 13's `demo:reset` had already rebuilt it, so the specs ran on the rebuilt demo. A final `demo:reset` ran after it (exit 0).

## CPU (Win32_Processor LoadPercentage, sampled every 60 s, 21:12:40Z to 23:56:36Z, 162 samples)

| Window | Samples | Median | Min | Max |
|---|---|---|---|---|
| Whole gate | 162 | 93% | 10% | 100% |
| Integration (21:17–21:55) | 37 | 40% | 10% | 100% |
| **e2e run 1 (21:58–23:28)** | 88 | **99%** | 40% | 100% |
| Targeted e2e (23:33–23:56) | 23 | 100% | 71% | 100% |

- **Compared with Merge C384's gate:** the e2e there had a median of 49% and took 53 min. Here it took 1.5 h.
- **What used the CPU:** Spotify, Battle.net, Riot Client and several Chrome processes were running on the machine; none of them were started by me.
- The per-minute samples are kept in the session scratchpad, `C:\Users\Renan\AppData\Local\Temp\claude\1f33112691e2530b\c779e422-3cb0-4a44-bf97-bd5ab7386f82\scratchpad\cpu-gate.log`.

## Counts compared with Merge C384 (the last merge on the ledger)

| Suite | Merge C384 | Merge AU-1 | Why |
|---|---|---|---|
| test:db | 203 files, 11,604 tests | 204 files, 11,708 tests | AU-1's new file (103) and the light file's +1 |
| unit | 9,312 tests | 9,349 tests | AU-1 |
| integration | 1,244 tests | 1,244 tests | unchanged in number |
| e2e | 565 tests | 565 tests | unchanged in number |

## Failures (EN525: each goes to you before any push; nothing was pushed)

**F1, integration: `tests/integration/outreach-calls.test.ts:142`.** The test is "the callback job reads the leads' facts: a call in from that line within 48 hours is the call back…".
- **What fails:** the assertion `expect(await keys(back.auditId!)).toEqual(["call_not_answered"])` received `["call_not_answered", "no_callback"]`.
- **Cause:** AU-1's intended pass (spec §8.1; `people.ts`). A call back within 48 hours is now the item's Found, an `ok` `no_callback` row. The test's `keys` helper reads findings of every kind, while its intent is "the call back is no gap".
- **Smallest fix (one line):** add `.eq("kind", "lack")` to its `keys` helper. Or expect the `ok` row explicitly, for example `[call_not_answered:lack, no_callback:ok]`.
- **Lane:** the file is R6a-6's and is in neither lane's §18 list. It needs your ruling on who edits it.

**F2, e2e: `tests/e2e/business-audits.spec.ts:319`** ("review: dismiss one gap, show one assumption gain, freeze").
- **What fails:** the Glow audit never reaches review. The page reads "Checks are still running: 8 of 9 done", so the review region has no preview heading.
- **Cause:** AU-1's claim gate (spec §7.1). The speed check is claimed only once the booking check is finished, so it needs one more worker run. The spec's Glow worker loop (`:255-262`) stops as soon as "Assistant answers" and "Online booking and after-hours" read Done, before the speed check has run.
- **Smallest fix (one line):** add `await expect(checks.getByRole("listitem").filter({ hasText: "Site speed and mobile" })).toContainText("Skipped", { timeout: 1_000 });` inside that `toPass` loop, as the Lumen loop at `:119` already does.
- **Lane:** this is a lane 2 file (§18), so it needs your ruling, for example a one-time exception for AU-1 or a lane 2 edit.

**Not AU-1:**
- **The build's stale `.next` cache:** it passed from a fresh cache, with no change in the repo.
- **The twelve load flakes:** they passed on rerun.
- If the machine stays this loaded (median 99%), the next whole e2e may flake again.

**What happens next:** after a fixed head, the whole gate runs again, starting from db reset.

## Gate run 2 (ruling EN637: F1 and F2 fixed, the whole gate again)

REPORT: AU-1 implementer: Merge AU-1 gate run 2 on 171646c8: DONE

**Status: the full merge gate passed on head 171646c8. Every step passed on its first try, and the whole e2e passed in one run: 565 of 565. Nothing is open.** feat, main and staging were not touched; the fast-forward of feat is the controller's.

### The fixes

- **Commit:** 171646c8 test(audit): AU-1 merge fixes (EN637): the callback test reads gaps only, the Glow audit waits for its speed check.
  - **F1:** `tests/integration/outreach-calls.test.ts`, now lane 1's. The `keys` helper reads `kind = 'lack'` only (one line and its comment).
  - **F2:** `tests/e2e/business-audits.spec.ts:255-262`, lane 2's, edited as EN637's named one-time exception. The Glow worker loop also waits for "Site speed and mobile" to read Skipped, as the Lumen loop at `:119` does (one line and its comment).
- **Run alone first, under the lock:**
  - `outreach-calls.test.ts`: 4/4 passed (00:05:04–00:05:10Z).
  - `business-audits.spec.ts` on app 3100, NODE_OPTIONS unset: 12/12 passed in 1.7 min (00:05:18–00:06:59Z).

### Refs

- **Head:** `171646c8cd06628131c36bc7ce6bde35e19214ee`, local `feat/automation-engine`.
- **Rebase:** none. Before the gate and after it (fetch at 01:46Z), `origin/feat/automation-engine` was 8a7536ee.
- **Backup:** `origin/feat/lane1-au-1` moved fast-forward from 4a95eeb7 to 171646c8 at 01:46Z, after the gate passed. No force.
- **Ancestry after the gate:** `git merge-base --is-ancestor refs/remotes/origin/feat/automation-engine HEAD` held. 8a7536ee..HEAD is bdc7e776, 787d1d23, 4a95eeb7 and 171646c8.
- **Worktree after:** it equals HEAD outside `.superpowers` (`git diff --quiet`). Your `progress.md` and `audit-upgrade-spec.md` edits are untouched.
- **Lock (EN493):** lane 2's C392 fix round 2 gate held it from 23:57:08Z. My background loop took it atomically (noclobber) as soon as it was free, at 00:04:32Z. The holder was "lane 1 Merge AU-1 gate run 2 (AI CRM Platform Automations, EN637 fixes) 2026-11-07T00:04:32Z". I released it at 01:46:46Z, after checking that the holder line was mine.

### Gate (from a fresh reset, the same order as run 1; lane 1 stack 553xx; app 3100)

| Step | Result | Time (Z) |
|---|---|---|
| 1. db reset | exit 0 | 00:07:14–00:07:51 |
| 2. seed:packs | exit 0 | 00:07:51–00:07:52 |
| 3. gen:types | exit 0; no diff (`git diff --quiet` exit 0); the line-endings copy restored, nothing staged | 00:07:52–00:07:53 |
| 4. test:db (whole) | **PASS: Files=204, Tests=11708** | 00:07:53–00:11:36 |
| 5. unit | **391 files, 9,349 passed, 0 failed** | 00:11:37–00:12:17 |
| 6. integration (NODE_OPTIONS=--max-old-space-size=4096) | **121 files, 1,244 passed, 0 failed** | 00:12:17–00:48:23 |
| 7. typecheck | exit 0 | 00:48:23–00:48:28 |
| 8. lint | exit 0: 0 errors, 2 warnings (the known two in `.superpowers/.../design/mock-src`) | 00:48:28–00:49:02 |
| 9. build (stale `.next` cleared first, as ruled) | exit 0: compiled in 11.1 s, 37/37 static pages | 00:49:04–00:49:50 |
| 10. demo:seed | exit 0 | 00:49:50–00:50:09 |
| 11. whole e2e, run 1 (APP_URL=http://localhost:3100, NODE_OPTIONS unset; port 3100 free) | **565 passed of 565 in 55.6 min**: 0 failed, 0 flaky, 0 did not run | 00:50:09–01:45:48 |
| 12. npm audit --omit=dev | "found 0 vulnerabilities" | 01:46:17 |
| 13. demo:reset | exit 0 | 01:46:17–01:46:38 |

- **The second e2e run allowed was not needed.**
- **Counts against run 1 and Merge C384:** test:db 204/11,708, unit 9,349 and integration 1,244 are the same as run 1, and e2e is 565 as before. The F1 and F2 lines changed no test count.

### CPU (Win32_Processor LoadPercentage, every 60 s, 00:05:03Z to 01:45:47Z, 100 samples)

| Window | Samples | Median | Min | Max |
|---|---|---|---|---|
| Whole gate | 100 | 43.5% | 9% | 100% |
| Integration (00:12–00:48) | 36 | 34% | 9% | 100% |
| e2e (00:50–01:46) | 55 | 51% | 25% | 99% |

- The e2e median of 51% is close to Merge C384's 49%; run 1 had 99%.
- **Processes that are not ours, seen at the e2e's start (none killed):**
  - Battle.net
  - Chrome (several processes)
  - Riot Client Services
  - Discord
  - ChatGPT
  - BlueStacks Services
  - iCUE
  - Spotify, which used the most CPU during run 1, was no longer running.
- The per-minute samples are in the session scratchpad, `C:\Users\Renan\AppData\Local\Temp\claude\1f33112691e2530b\c779e422-3cb0-4a44-bf97-bd5ab7386f82\scratchpad\cpu2.log`.

### Failures

None. Nothing went to the controller under EN525 in run 2, because nothing failed.
