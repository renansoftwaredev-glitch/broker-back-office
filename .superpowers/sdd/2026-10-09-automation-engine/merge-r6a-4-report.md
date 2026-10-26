# Merge R6a-4 report: site and address finder, after fix round 1 (Ruling EN441)

Status: DONE. Pushed `origin/feat/automation-engine` 5f5ca3b9..6692e30e, a plain fast-forward (no force; main untouched).

- Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations` (lane 1), branch `feat/automation-engine`; Supabase 553xx, app 3100.
- Origin had not moved since 5f5ca3b9 (R6a-2) when fetched before the gate and again before the push: no rebase was needed, and the
  lockfile was unchanged (no `npm install`). Lane 2's R6a-3 had not landed.

## Commits pushed

| Commit | Subject |
|---|---|
| 233c86e4 | test(e2e): C210 the keyboard reschedule picks a time other than the booking's own |
| b3c8d879 | feat(outreach): R6a-4 site and address finder |
| d32d1a47 | test(e2e): C212 the scheduled-text edit moves half an hour earlier, never into quiet hours |
| cc2b69da | fix(outreach): R6a-4 fix round 1 (EN441): notices fail closed, best privacy link read anywhere, first names personal, m1-m8 |
| 6692e30e | test(e2e): C210 (review m10) the keyboard reschedule always moves to another day |

## Gate

Lock `Worktrees\e2e.lock` ("lane 1 Task R6a-4 merge gate (fix round 1, EN441)"), taken atomically at 01:35:01 when free, held through the
push, released at 02:42:56.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok (14 new pack versions seeded) |
| test:db | 168 files, **8299/8299** PASS |
| unit | 315 files, **6632/6632** |
| int (verbose: `LEDGER\merge-r6a-4-int.log`) | 92 files, **946/946** (1,323 s). `reply-suggest.test.ts` (C184) passed; it ran outside its failing window |
| typecheck | pass |
| lint | 0 errors, 2 warnings (the two existing `.superpowers` mock-src files) |
| build | pass (`/api/outreach-worker` listed) |
| gen:types | no diff (line endings only; restored) |
| e2e, whole suite (`LEDGER\merge-r6a-4-e2e.log`) | **482/482** passed (40.5 min), first run; no rerun needed |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | ok |

The e2e log's `requestfailed ... /auth/v1/user net::ERR_CONNECTION_RESET` lines come from `auth.spec.ts` and `hq.spec.ts`, which make the
user read fail on purpose; those tests passed.

## Notes

- C184 (`reply-suggest.test.ts:223`, proposed C213 in the task report) did not fail in this gate: the int run reached it after midnight
  Chicago, when no zone at 18:xx comes first in its list. It is unchanged and still fails between about 11 PM and midnight Chicago (reproduced
  in the first gate). Not fixed here, since it did not fail.
- m9 is carried to R6a-5: one reader per site for the finder and the light audit, and no `readSitePages` after a `phoneOnly` prescreen.
- The fix round's details, failing-first evidence and the m10 reproduction are in `task-r6a-4-report.md`, "Fix round 1".
