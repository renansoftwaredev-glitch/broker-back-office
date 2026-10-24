# Merge R5b-1 report (Ruling EN394)

Lane 1, `feat/automation-engine`. **Pushed: feat 805c3368** (fast-forward from c0763c79) and the backup `feat/lane1-r5b1` at 805c3368.

## Rebase

- `git fetch`. origin feat was **c0763c79** (C172's auth changes). Lane 1 had 18 local commits on c6db351b: the R5b-1 build, fix round 1, fix round 2 and the controller's `chore(sdd)` commits.
- `git rebase origin/feat/automation-engine`: **no conflicts**. Since c6db351b, feat changed only auth pages, `src/lib/auth/messages.ts`, e2e auth, helpers, vault and workflows specs, and one unit test. It changed no migrations and no ledger files.
- **No re-stamp.** feat's newest migration is still 20261024031503_calendar_page, and 20261024120147_google_busy sorts after it.
- **No stale bodies.** No migration on feat re-creates `calendar_slots_for`, `appointment_book`, `appointment_move` or `private.health_check`, so the bodies re-created in 20261024120147 are still the newest (health_check from 20261024010300).
- `npm ci`.
- Then one commit at the gate, after the whole e2e found this task's spec setup out of date: 805c3368 test(e2e), described below.

## Gate (lock holder "lane 1 merge R5b-1", 11:43 to 13:33 EDT; the lock was free when taken)

| Step | Result |
|---|---|
| db reset → seed:packs → demo:seed | done (14 packs; demo workspace as before) |
| test:db | **PASS, 158 files, 7,669 tests** |
| unit | **6,154 / 6,154 (281 files)** |
| int | **886 / 887 (84 files)**. The one failure is **C180**: `payments-subscriptions.test.ts` "failed payment", whose random client stamp "Dunning gym 3a849e" contains "49" and matched `/\$\|49/`. It is on the EN381 list, and **the file alone passed 22 / 22** |
| typecheck | clean (run again after the spec fix) |
| lint | 0 errors, 2 old warnings (mock-src) |
| build | OK (Next 16.4.2) |
| gen:types | no diff (line endings only) |
| whole e2e, first run | **455 passed, 1 failed, 2 did not run (458), 40.0 min**. The failure was this task's own spec, `google-busy.spec.ts:62`. Its setup connects Google without busy times to stand for a connection made before this task, and since R2 that turns the business's switch off, so Settings showed "off" instead of "Reconnect". The 2 not run were the serial tests after it in that file. Fixed in the spec only (805c3368: it now checks that the switch went off, then puts it back to its default for a pre-task connection); the file alone **3 / 3** |
| whole e2e, second run | **458 / 458, 40.6 min** |
| npm audit --omit=dev | **0 vulnerabilities** |
| demo:reset | done; no Health problem left open; lock removed 13:32 |

## Push (EN381)

Every failure was either on the known list (C180, which then passed alone) or this task's own e2e setup, fixed and then green in a whole
second e2e run.

- `git push origin feat/automation-engine`: c0763c79..805c3368, a fast-forward.
- `git push origin HEAD:refs/heads/feat/lane1-r5b1`: a new branch.
- No force push, and nothing pushed to main.

## Left uncommitted for the controller

- `task-r5b-1-report.md`, with "Fix round 2" appended.
- This report.
- No screenshots were retaken in this round. The R2 "off" state shows in e2e only; the 14 R5b-1 screenshots from the build stand.

## Notes

- The newest `private.health_check` on feat is now the one in 20261024120147 (EN392's note for lane 2).
- Carries from EN394: C192, the Google polling cost; C193, staff unassigned from a client still on its calendars.
