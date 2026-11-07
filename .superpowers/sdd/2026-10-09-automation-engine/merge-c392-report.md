# Merge C392 report (lane 2, EN639)

**Status: the full merge gate passed on head 46380f2d. e2e run 2 gave 565 of 565 with nothing failing.**

**Update (EN643):** the open item below is closed. The rebased head is 62430029 on c6ad2fd0, and its scoped re-check passed. See
"Re-check (EN643)" at the end.

**One open item (EN525): origin feat moved during the gate.** At the fetch after the gate (04:03Z), `origin/feat/automation-engine` was
c6ad2fd0: AU-1 merged, 5 commits past 8a7536ee. `git merge-base --is-ancestor refs/remotes/origin/feat/automation-engine HEAD` now
fails, so feat cannot fast-forward to 46380f2d. I did not rebase or push. The rebase and any re-gate are the controller's call.

e2e run 1 failed four tests under a saturated machine; that is recorded under Failures. feat, main and staging were not touched.

## Refs
- **Head:** `46380f2d670b318d82d9d2871a2297902457b2cc` (46380f2d), local `feat/lane2-c392` in `Worktrees\lane2`. `origin/feat/lane2-c392`
  is the same commit.
- **Backup:** `origin/feat/lane2-c392-b` = 46380f2d, a new branch pushed at 01:47:13Z after the fetch, no force.
- **No rebase at the lock.** At 01:47Z, `git fetch origin` showed `origin/feat/automation-engine` = 8a7536ee, the head's base. The
  ancestry check passed, and 8a7536ee..HEAD is the 11 C392 commits.
- **After the gate (04:03Z):** a fresh fetch showed `origin/feat/automation-engine` = c6ad2fd0 (5 new commits: bdc7e776, 787d1d23,
  4a95eeb7, 171646c8, c6ad2fd0, i.e. AU-1 and the ledger). The ancestry check **fails** (see Status).
  - The two sides touch no common file. `git diff --name-only` was compared both ways from 8a7536ee.
  - `git merge-tree --write-tree origin/feat/automation-engine HEAD` gives a clean tree (ec5e6353), so a rebase should apply cleanly.
  - AU-1 brings 1 migration (business_audit_three_states). The gate above ran without it.
- **Migration:** none in C392.
- **Lock (EN493):** `Worktrees\e2e.lock`, holder "lane 2 Merge C392 gate (feat/lane2-c392-b) 2026-11-07T01:46:52Z".
  - Lane 1's "Merge AU-1 gate run 2" held the lock from 00:04:32Z. A background until-loop took it atomically (noclobber) at 01:46:52Z,
    when it was free.
  - I released it at 04:03:50Z, after checking that the holder line was mine.

## Gate (from a fresh reset, in the controller's order, head 46380f2d, lane 2 stack 563xx)
| Step | Result | Time (Z) |
|---|---|---|
| 1. db reset (`supabase db reset --local`) | exit 0 | 01:47:17–01:47:55 |
| 2. seed:packs | "Seeded 14 new pack(s); 0 already up to date" | 01:48:02–01:48:03 |
| 3. gen:types | no content diff; the line-endings-only file was restored, not staged | 01:48:03–01:48:04 |
| 4. test:db | Files=203, Tests=11604, Result: PASS | 01:48:16–01:51:53 |
| 5. unit | 389 files, 9,398 passed, 0 failed | 01:51:59–01:52:35 |
| 6. integration (NODE_OPTIONS=--max-old-space-size=4096) | 121 files, 1,244 passed, 0 failed | 01:52:42–02:29:52 |
| 7. typecheck | exit 0 | 02:30:10–02:30:16 |
| 8. lint | 0 errors; 2 warnings, both in the untracked `.superpowers` mock-src files | 02:30:16–02:30:48 |
| 9. build (stale `.next` removed first) | exit 0 (Next.js 16.4.2, Turbopack, 37 static pages) | 02:30:51–02:31:40 |
| 10. demo:seed | exit 0 | 02:31:45–02:32:00 |
| 11a. whole e2e, run 1 (NODE_OPTIONS unset, APP_URL=http://localhost:3200) | **stopped by me at 02:46:15Z: 87 passed, 4 failed, 11 skipped** (102 of 565; see Failures) | 02:32:06–02:46:15 |
| 11b. before run 2: db reset, seed:packs, demo:seed (run 1's start state again) | all exit 0 | 03:07:54–03:08:51 |
| 11c. whole e2e, run 2 (the last allowed; NODE_OPTIONS unset, APP_URL=http://localhost:3200) | **565 passed of 565** in 53.3 min; 0 failed, 0 flaky; warm-up 121 of 121 pages in 36 s | 03:09:41–04:03:01 |
| 12. npm audit --omit=dev | "found 0 vulnerabilities" | 04:03:11 |
| 13. demo:reset | exit 0 | 04:03:12–04:03:26 |
| Worktree after | 0 changed paths outside `.superpowers` | 04:03:26 |

- Port 3200 was free before each e2e run.
- **Counts against Merge C384 (the last lane 2 merge):**
  - test:db: 203 files and 11,604 tests in both;
  - unit: 9,312 → 9,398 (+86, all C392's: brain.test.ts 381 → 465, checks.test.ts 28 → 29, numbers.test.ts 11 → 12);
  - integration: 1,244 in both;
  - e2e: 565 in both.
- **C392's own files:** `src/lib/receptionist/checks.ts`, `numbers.ts`, and `tests/unit/receptionist/brain.test.ts`, `checks.test.ts`,
  `numbers.test.ts`. No integration, pgTAP or e2e file changed.

## Failures (EN525)
1. **origin feat moved during the gate** (see Status and Refs). Nothing was pushed after it was seen.
2. **e2e run 1: four failures, all timeouts, under a saturated machine.**
   - **The tests:**
     - `calendar-settings.spec.ts:86` (14.6 s): "New calendar" was not hidden after 5 s. The dialog was still saving, its buttons
       disabled. Serial siblings 79 to 81 were skipped.
     - `calendar.spec.ts:254` (14.8 s): `toBeFocused` failed after 5 s.
     - `calls-browser.spec.ts:74`: test timeout, 30 s.
     - `calls-dialer.spec.ts:320`: test timeout, 30 s. Its serial siblings were skipped.
   - **Cause: CPU went to 100% at 02:41Z and stayed there until about 03:02Z.**
     - The top process was the user's game, VALORANT-Win64-Shipping, at about 366% process CPU, with Roblox beside it.
     - My e2e's node processes ran at about 56% each.
     - Before about 02:40Z, run 1 had 77 passes and no failure.
   - **No failing file is a receptionist file.** All four passed in run 2.
   - **What I did:**
     - I stopped run 1: my own process tree (npx, Playwright runner and worker, `next dev` on 3200), with `taskkill /T`. I touched no
       process I did not start.
     - I waited until VALORANT had closed (Roblox was still open) and the one-minute samples were back to 28–51%, run 1's level before
       the game.
     - I re-made run 1's start state (db reset, seed:packs, demo:seed) and ran the second and last allowed run. It passed whole.

## CPU load (sampled every 60 s, 01:47–04:03Z, 134 samples)
- **Whole gate:** median 45%, min 6%, max 100%.
- **e2e run 1** (02:32–02:46Z, 15 samples): median 80%, min 29%, max 100%.
- **The game window** (02:41–03:02Z, 20 samples, nothing of mine running after 02:46Z): median 100%, min 51%, max 100%.
- **e2e run 2** (03:09–04:03Z, 52 samples): median 42.5%, min 6%, max 88%. For comparison, Merge C384's e2e had median 49% and max 90%.

## Re-check (EN643)

**Status: passed. Nothing failed. feat can fast-forward to the new head.**

- **New head:** `624300297331cf05d53e803b03771bb72174e439` (62430029), local `feat/lane2-c392`.
  - It is the 11 C392 commits rebased onto `refs/remotes/origin/feat/automation-engine` = c6ad2fd0. The rebase ran at about 04:05Z after
    `git fetch` and had no conflicts. AU-1's ledger files did not collide with lane 2's untracked `.superpowers` files.
  - At 04:32Z a fresh fetch still showed origin feat = c6ad2fd0, and `git merge-base --is-ancestor refs/remotes/origin/feat/automation-engine
    HEAD` passed.
- **Backup:** `origin/feat/lane2-c392-c` = 62430029, a new branch pushed at 04:06Z, no force.
  - `origin/feat/lane2-c392` and `origin/feat/lane2-c392-b` stay at 46380f2d. Moving them to the rebased head would need a force push, so
    I did not.
  - feat, main and staging were not touched.
- **Patch-id:** equal.
  - `git diff c6ad2fd0..HEAD | git patch-id --stable` and `git diff 8a7536ee..46380f2d | git patch-id --stable` both give
    `699dd7f604eb1486e687da247e5818f7aac023a8`. That holds with and without `.superpowers` excluded.
  - Both diffs are the same 5 files, +247/-24.
- **Lock (EN493):** `Worktrees\e2e.lock`, holder "lane 2 C392 re-check EN643 (feat/lane2-c392-c 62430029) 2026-11-07T04:27:36Z".
  - Lane 1 held it for its "FX-0 gate" from 04:04:18Z. A background until-loop took it atomically (noclobber) at 04:27:36Z, when it was
    free.
  - I released it at 04:32:46Z, after checking that the holder line was mine.
- **Under the lock, lane 2 stack 563xx, head 62430029:**

| Step | Result | Time (Z) |
|---|---|---|
| db reset (`supabase db reset --local`) | exit 0; "Applying migration 20261106200535_business_audit_three_states.sql" | 04:27:48–04:28:21 |
| gen:types | no content diff; the line-endings-only file was restored, not staged | 04:28:21–04:28:23 |
| whole unit suite | 391 files, 9,435 passed, 0 failed | 04:28:36–04:29:08 |
| receptionist integration (NODE_OPTIONS=--max-old-space-size=4096) | 6 files, 43 passed, 0 failed | 04:29:16–04:31:38 |
| typecheck | exit 0 | 04:31:48–04:32:18 |
| lint | 0 errors; the same 2 warnings in the untracked `.superpowers` mock-src files | 04:32:18–04:32:46 |
| Worktree after | 0 changed paths outside `.superpowers` | 04:32:46 |

- **Unit counts:** 389 → 391 files and 9,398 → 9,435 tests (+37), which is AU-1's addition on c6ad2fd0.
- **The six receptionist integration files:** every file under `tests/integration` that imports `src/lib/receptionist`, by two greps: the
  path forms (`@/lib/receptionist`, `src/lib/receptionist`, `lib/receptionist/`) and any import line naming the receptionist. They are
  `receptionist-booking`, `-data`, `-fields`, `-knowledge`, `-texts` and `-voice`.
- **Failures (EN525):** none.
