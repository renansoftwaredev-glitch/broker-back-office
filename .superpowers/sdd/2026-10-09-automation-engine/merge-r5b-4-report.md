# Merge report: Task R5b-4 (Google write-back for app bookings), after fix round 1 (EN433)

Lane 1, `feat/automation-engine`. Pushed as a plain fast-forward: **f2b08748..3e205a20** (origin `feat/automation-engine` = 3e205a20). No
force, nothing to main.

## Base

`git fetch origin` before the gate and again after it: origin `feat/automation-engine` stayed at f2b08748 (lane 2's R6a-1 had not landed),
so no rebase or re-stamp was needed. The task's migration `20261025172501_google_write_back.sql` is the newest on feat, after C200's
`20261025104843_booking_change_states.sql`.

## Commits pushed (9, on f2b08748)

| Commit | What |
|---|---|
| c40cb863 | feat(db): the migration, pgTAP `google_write_back`, generated types |
| f816bf3d | feat(engine): the write job, the Calendar connector's insert / patch / delete, the poll and busy times skip our events, carry 8b, the mock |
| e04d789a | feat(calendars): Settings → Calendars words and banner, the invite toggle, the appointment's Google line, `?open=` |
| c765bb5a | docs(go-live): real-Google checks; the Google card's sentence |
| c1a4cf6b | fix(db): a recorded past visit is never written |
| ebfa4714 | test(engine): the tick's cross-client calls pin `google_events_claim` |
| 1ca270b3 | fix(db), fix round 1: M1, M2, concern 4 (tombstones), concern 2 (backfill on grant); M3's pgTAP (63) |
| ce417881 | fix(engine), fix round 1: I1, I2, M4, concern 1 (the step adds nothing while write-back is on); int tests |
| 3e205a20 | fix(calendars), fix round 1: M5; go-live §12 (c) (g) and (h) |

## Gate (run once on the final base 3e205a20, holding `Worktrees\e2e.lock` throughout: taken 16:07:45 after lane 2's R6a-1 gate released it, released 17:15:27, after the push)

| Step | Result |
|---|---|
| db reset → seed:packs → demo:seed | done (14 packs; demo workspace as before) |
| test:db | **PASS, 165 files, 8,026 tests** |
| unit | **6,384 / 6,384 (299 files)** |
| int (verbose: LEDGER `merge-r5b-4-int.log`) | **929 / 929 (89 files)**, 1,264 s |
| typecheck | clean |
| lint | 0 errors, 2 warnings (the old `.superpowers/.../mock-src` ones) |
| build | OK (Next 16.4.2) |
| gen:types | no diff |
| whole e2e | **479 / 479 passed, 41.5 min, first run** (no file needed a rerun) |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | done |

## Not done here

- Concern 3 is carried as C209 (not built).
- What still needs real Google is go-live §12 (c) "Google Calendar bookings" (a) to (h), in `docs/go-live.md`.
