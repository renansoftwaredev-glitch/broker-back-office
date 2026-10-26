# Merge R6a-2 report (lane 2; Ruling EN437)

Status: **NOT MERGED.** The gate is green except one e2e test that fails at this time of night on the base as well. I did not push to
`feat/automation-engine`. The decision is the controller's.

## Branch

- Worktree `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-r6a-2`, rebased onto origin
  `feat/automation-engine` **5d077f74** (lane 1's R5c-1). The rebase applied cleanly, with no conflicts in the shared files.
- Local head **5f5ca3b9**. The three R6a-2 commits on top of 5d077f74:
  - 75120ebc feat(outreach): R6a-2 import runner, outreach job registry and licence-file parsers
  - 5965b046 fix(outreach): R6a-2 fix round 1 (EN437): places keyed per area, import last, one import anywhere, licence files restart on a new file
  - 5f5ca3b9 fix(outreach): R6a-2 live check: DBPR files parsed in 1 MB chunks; fixtures carry the real file's 22nd column
- Migration order: `20261025213333_round_robin_groups` (lane 1) sorts before `20261025230225_outbound_imports`. No re-stamp needed (EN13).
- Nothing pushed:
  - The review branch `origin/feat/lane2-r6a-2` still points at the pre-rebase 9250f88b. Updating it would need a force push, which I did
    not do.
  - `feat/automation-engine` stays at 5d077f74.

## Gate (one run on the final base, `Worktrees\e2e.lock` held throughout)

Lock taken at 22:20:37 and released at 23:44:54, after the reruns and a second demo:reset.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok (14 new pack versions) |
| test:db | 168 files, **8299/8299** |
| unit | 307 files, **6486/6486** |
| int (verbose: `LEDGER\merge-r6a-2-int.log`) | 91 files, **941/941** (1,419 s) |
| typecheck | pass |
| lint | 0 errors (the two existing `.superpowers` mock warnings) |
| build | pass |
| gen:types | no diff |
| e2e (the whole suite, 482 tests, one worker) | **473 passed, 2 failed, 7 did not run** (the serial blocks after each failure), 46.4 min |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | ok (and once more after the reruns) |

### The two e2e failures, each rerun once alone

1. **`tests/e2e/booking-after.spec.ts:175`** ("cancel inside the calendar's window; past it, ..."). The helper's
   `supabase db query --local ... delete from private.booking_hits` command failed once (the CLI exited non-zero after "Connecting to local
   database..."). **Rerun alone: 6/6 passed.**
2. **`tests/e2e/conversations.spec.ts:448`** ("a refused text keeps its words and says why; Send later shows Scheduled for, and Cancel removes
   it"). **Rerun alone: still failing (11 passed, 1 failed, 4 did not run).**
   - The failure depends on the time of day. Send later scheduled the text for "Tomorrow 12:00 AM, Chicago time". The test then edits it
     to an hour later, 1:00 AM, which falls in the contact's quiet hours for texts. The app refuses the save with "That time is in this
     contact's quiet hours for texts. The next allowed time is Tomorrow 2:00 PM", so "Can we do 4 PM?" never appears.
   - The runs were at about 22:57 to 23:43 local, 9:57 to 10:39 PM in Chicago.
   - **The same test fails on the base without R6a-2.** I checked out origin `feat/automation-engine` 5d077f74 detached, ran that one test
     at 23:43, got the same failure and quiet-hours message, and returned to the branch.
   - It is lane 1's conversations work (the scheduled-text edit). R6a-2 does not touch it.
   - It should pass when run outside the hours where "now + 2 h" lands in quiet hours, so by daytime in Chicago.

By the rule ("a failing e2e file gets one rerun alone; if it is green, push"), the gate is not green, so I did not push. Two ways forward:
- Rerun `conversations.spec.ts` alone in Chicago daytime, then push the fast-forward (`git push origin HEAD:feat/automation-engine` from
  `feat/lane2-r6a-2` at 5f5ca3b9).
- Or accept the base's own time-of-day failure as unrelated.

Either way, lane 1 may want to make that test independent of the hour.

## The fix round and the live check

Both are in `task-r6a-2-report.md` ("Fix round 1" and "Live check").

**Live check numbers:**
- **Downloads:**
  - Construction file: 47,154,311 bytes, 263,858 rows.
  - Electrical file: 4,036,629 bytes, 20,297 rows.
  - Both downloaded into their own temp folders and deleted after the check.
- **Layout:** the real DBPR layout matches the parser (22 columns, the 22nd empty; the fixtures now carry it).
- **Overture import (Tampa Bay, release 2026-10-21.0):**
  - 30.6 s wall time, 625 MB peak memory, httpfs and spatial installed cold.
  - hvac 929 places, plumbing 527 places.
- **DBPR import:**
  - dbpr_construction 31,725 rows (hvac 13,190, plumbing 8,640, roofing 9,895); dbpr_electrical 13,012 rows.
  - 2.8 s wall time, 464 MB peak memory after the chunked-parse fix (2,836 MB before it).
- **Tampa Bay places matching a Florida licence by exact normalised name:**
  - hvac: 480 of 929 (409 with the licence in the three counties).
  - plumbing: 275 of 527 (220 in the three counties).

## Concerns

1. `conversations.spec.ts:448` fails at night on the base itself, as described above, and holds this merge.
2. The Overture path still has not run on Vercel. The live check ran on this PC: DuckDB 1.5.6-r.1 loads, its extensions install, and one
   area of two trades peaks at 625 MB including Node. The first staging deploy (EN430) remains the check.
3. TSBPE's column names are still unverified, because its file was not downloaded by ruling.
4. The review branch on origin (`feat/lane2-r6a-2` at 9250f88b) predates the fix round. The fix round is in the local branch only, until
   the merge or a decision to force that review branch.
