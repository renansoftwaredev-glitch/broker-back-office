# Merge R5c-1 report: round robin, groups and C193 onto feat

Lane 1. Task R5c-1 (`task-r5c-1-report.md`, with its fix round 1 under Ruling EN436) was merged by a plain fast-forward push to
`origin/feat/automation-engine`.

## Base and history

- `git fetch origin` before the gate and again before the push: origin `feat/automation-engine` stayed at **1e3c27b7** (lane 2's R6a-1).
  Lane 2's R6a-2 (`*_outbound_imports`) had not landed, so there was nothing to rebase and nothing to re-stamp. The task branch was already
  rebased onto 1e3c27b7 before its first gate.
- The ledger commit **36c396e4** (the controller's 8d3e7e77, rebased) is in the pushed history, directly on 1e3c27b7.
- Migration `20261025213333_round_robin_groups.sql` sorts after feat's newest before it (`20261025192817_outbound_core.sql`). It was edited in
  place while unpushed (cf9cce29 and 47cc56ec) and is now pushed.

## Pushed

`git push origin feat/automation-engine`: **1e3c27b7..5d077f74**, fast-forward (16 commits: 36c396e4, then 15 of R5c-1). No force, and main
was not touched.

```
5d077f74 fix(calendars): Task R5c-1 fix round 1: the reason is sent as the generated type asks
aff4bc5e chore(types): Task R5c-1 fix round 1 generated types
934e35f6 test(e2e): Task R5c-1 fix round 1 (EN436): m6, m7, m1
ecea3a0e fix(calendars): Task R5c-1 fix round 1 (EN436): m1, m3, m5, m7, m9, m10, m12
47cc56ec fix(db): Task R5c-1 fix round 1 (EN436): I1, I2, m1, m2, m4, m8, m9, m11
8d0f9886 fix(booking): Task R5c-1 e2e findings
cf9cce29 fix(db): Task R5c-1 people put on in one save are added in the list's order
d6a34497 test(int): Task R5c-1 the round robin races book days no other test uses
f89b38da fix(calendars): Task R5c-1 self-review
6a21f834 test(e2e): Task R5c-1 round-robin.spec
e85d0beb feat(demo): Task R5c-1 Northside's people named, and a group
c07cf655 test(int): Task R5c-1 round robin through the public page, Google, reassign, races
07505b1f feat(booking): Task R5c-1 round robin booking page and the group page
70b166cb feat(calendars): Task R5c-1 round robin settings, Groups tab, flag and Reassign
4e3dc3e6 feat(db): Task R5c-1 round robin, groups and C193
36c396e4 chore(sdd): ledger (the controller's records)
```

## Gate (once, on the final base 1e3c27b7 plus the branch; lock `Worktrees\e2e.lock` "lane 1 Merge R5c-1 gate", 20:22 to 21:34)

Lane 2 released the lock at 20:21, after its R6a-2 task gate (which had no e2e). This gate took it then.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | done (14 packs; Northside "3 calendars (and Book a visit, off) in a group, 3 people, 12 visits") |
| test:db | **PASS, 167 files, 8,239 tests** |
| unit | **6,448 / 6,448 (302 files)** |
| int (verbose: LEDGER `merge-r5c-1-int.log`) | **933 / 933 (90 files)**, 1,250 s, first run |
| typecheck | first run: one error. `p_reason` was `string \| null`, and after gen:types the generated `appointment_reassign` args take `string \| undefined`. Fixed in 5d077f74 (`?? undefined`; the zod refine already refuses Assign anyway without a reason, so nothing else changes), then clean. The action's unit file passed 28/28 again |
| lint | 0 errors, 2 warnings (the old `.superpowers/.../mock-src` ones) |
| build | OK (Next 16.4.2; `/b/[client]/g/[group]` dynamic), after 5d077f74 |
| gen:types | one change, committed (aff4bc5e: `appointment_reassign`'s two new arguments); then no diff |
| whole e2e (LEDGER `merge-r5c-1-e2e.log`) | **482 / 482 passed, 42.7 min, first run**, after 5d077f74. `booking-after.spec.ts:131` (C210) passed, so no rerun was needed |
| npm audit --omit=dev | **0 vulnerabilities** |
| demo:reset | done |

Unit and int ran on 5d077f74's parent. 5d077f74 changes only how an optional value is passed (`null` to `undefined` for a field that is
set whenever it is sent); typecheck, lint, build and the whole e2e ran on 5d077f74 itself.

## C210 (`booking-after.spec.ts:131`, the keyboard reschedule at 375)

It passed in this run, so it was not investigated by a failing run. From reading the spec and the function (a likely cause, not proven): the spec picks the second time of the first open day, assuming the first is the booking's own. The reschedule list (`booking_change_slots`) does not count the booking itself as taken (`p_ignore`), so its own start is offered. When that day has a free time earlier than the booking, the second time can be the booking's own, and the move lands on the same instant. That fits lane 2's one failure ("landed on the booked time again"). R5c-1 does not change `booking_change_slots` or `appointment_move`. Its one change to the shared booking flow (8d0f9886: back to the times when the month or zone changes after a time was chosen) is not on this spec's path: the reschedule page keeps the booker's zone and the spec changes no month after choosing. The fix belongs to the spec: pick a time other than the booking's own (it can be read from the database before tabbing). Not changed here, as the coordinator asked only for a cause if it failed.

## Concerns

- The person-left reschedule gap (a round robin booking's reschedule link shows no times once its person has left the client) and the
  missing `appointment.assigned` engine event stay as recorded in `task-r5c-1-report.md`. The review accepted both.
- The `.superpowers` ledger files are left for the controller to commit, as before (never staged here): this file, `merge-r5c-1-int.log`,
  `merge-r5c-1-e2e.log`, the task report with its "Fix round 1" and the screenshots in `design/built/r5c-1/`.
