# Merge Audit C report: feat/lane2-audit-c2 = origin/feat (R5b-1, 86175a56) + Audit Batch C (with fix rounds 1 and 2)

**Status:** DONE. The full gate is green, so the EN381 push condition is met. Both branches are pushed:
- `origin/feat/lane2-audit-c2`: new branch, at **a4755f3f**.
- `origin/feat/automation-engine`: **86175a56..a4755f3f**, a fast-forward of 28 commits. No force; main not touched.

feat did not move during the gate. It was 86175a56 at the start (17:10:20), at the end (18:29:32), and at the fetch just before the push.

## Commit map (28 picked, none skipped: no Batch C commit touches `.superpowers/`)

| Batch C | Here | Subject (short) |
|---|---|---|
| 170290e8 | 5023851b | Task 0 (EN366): Workflows, Conversations and Payments live in the proposal registry |
| a04bfbf2 | 47011f69 | Task 9: live Google listing, nearby places, usage meter (the one conflict, see below) |
| 14242d5f | ffe7d847 | Task 10: person checks |
| 4d079468 | 5be3e1c5 | Task 11: the assistant-answer sample |
| f8c3761d | 60f20409 | Task 12: the report builder and auditFactsCheck |
| 0b524e43 | 8b6cd3cf | Task 13: review, freeze, the one-page report |
| 00325c0f | 741bff8d | Google lookups gate on entitlements |
| 39283ce8 | ddf8f5ab | e2e: Audit Batch C |
| dbe73abe | c971bd27 | the print-only cut shows on paper |
| 96091edd | 78db2443 | fix round 1 I1 |
| eeed7c6b | 17207252 | fix round 1 I2 |
| 4c2ada2d | 50bf4ece | fix round 1 I3 |
| a85250be | 4ae8b331 | fix round 1 M1, M2, M3, M13 |
| 49128723 | ccf1269d | fix round 1 M4 |
| 06eb78d0 | 17b1a6fb | fix round 1 M5 |
| 0a953932 | 56f091b1 | fix round 1 M6 |
| 163d801e | cff06ace | fix round 1 M7 |
| d6eb2f95 | 1771e0a4 | fix round 1 M8 |
| 53c35419 | 92114149 | fix round 1 M9 |
| 849b6bd9 | 07956903 | fix round 1 M10 |
| 68fc0f81 | d707f071 | fix round 1 M11 |
| 8b835026 | 83c2d023 | fix round 1 e2e |
| 5f4528e1 | b491ef1a | fix round 1 table cells |
| 286dc22f | d5f37089 | fix round 2 R-I1 |
| fc290f7a | 7555872d | fix round 2 R-M1 |
| 8c57e566 | 49637010 | fix round 2 R-M3 |
| 95edde24 | cb7f2ade | fix round 2 R-M2 |
| 6f05e213 | a4755f3f | fix round 2 R-M4 |

The branch was made with `git switch -c feat/lane2-audit-c2 origin/feat/automation-engine --no-track`, so a bare `git push` could not reach feat. `npm ci` ran before the gate (exit 0).

## Conflicts (one, in a04bfbf2)

- **`supabase/tests/schema.test.sql`**, the grant-matrix description line (one long string).
  - feat (R5b-1) added `calendar_busy` to the calendar list.
  - Batch C changed "observations and opt-outs)" to "observations, opt-outs and Google usage)".
  - Both kept. A script checked that the result is feat's line with only Batch C's words changed, and that removing `calendar_busy` gives Batch C's line exactly.
- **Auto-merged.** Each was checked by reading both sides' diffs:
  - `supabase/tests/rls.test.sql`: R5b-1's `calendar_busy` fixture row and table list; Batch C's `business_audit_usage` row and lists. These are different lines.
  - `tests/unit/admin-client-guard.test.ts`: R5b-1's `calendars.ts` ALLOWED entry and `engine_busy_alerts_due`; Batch C's audit worker and action pins.
  - `tests/unit/automation/describe.test.ts`: R5b-1's two NOT_REASONS codes and Batch C's `PLACES_BASE_URL` entry.
  - `docs/go-live.md`: R5b-1's freebusy scope and release step; Batch C's `AUDIT_GOOGLE_API_KEY` (Places), `ANTHROPIC_API_KEY` and test-override rows.
- **`src/lib/database.types.ts`**: auto-merged, never hand-edited.
  - It was **regenerated** after the reset (`npm run gen:types`).
  - The regenerated file differs from the merged one in line endings only (`git diff --ignore-cr-at-eol` is empty). So it was restored with checkout, and nothing was committed.
- The two sides overlap in exactly these six files.

## Migrations

- **No re-stamp.** feat's newest is `20261024120147_google_busy` (R5b-1). Every Batch C migration sorts after it, in Batch C's own order:
  - `20261024153716_business_audit_usage`
  - `20261024155425_business_audit_person_checks`
  - `20261024161945_business_audit_review_server`
  - `20261024192104_business_audit_place_id_check`
  - `20261024192246_business_audit_person_finding_checks`
  - `20261024203747_business_audit_check_save_person_gaps` (fix round 2, R-I1)
- **No combining migration.** Since Batch C's base c0763c79, feat gained one migration. It creates the calendar_busy objects. It re-creates:
  - `private.calendar_slots_for`
  - `appointment_book`
  - `appointment_move`
  - `private.health_check` (newest on feat: 20261024120147)
- Batch C re-creates only its own functions: `business_audit_start`, `_review`, `_findings_replace` and `_check_save`.
- Neither side re-creates a function the other changed. Batch C does not touch `health_check`.
- No pack or `content.test` change on either side, so **no pack bump**.
- **New migrations in this merge: none.**
- `db reset` applied everything through 20261024203747 with no error.

## Gate (lock `Worktrees\e2e.lock`, holder "lane 2 merge Audit C", 2026-10-24 17:10:19 to 18:29:32, lane 2 stack 563xx, app 3200, on a4755f3f)

| Step | Result |
|---|---|
| db reset | exit 0 (17:10:20 to 17:11:02) |
| seed:packs | "Seeded 14 new pack(s); 0 already up to date". **No PGRST205 this time**, so it was not run again |
| demo:seed | exit 0 |
| gen:types | no content diff (line endings only; restored) |
| test:db | **PASS, 160 files, 7,701 tests** (208 s) |
| unit | **6,238 / 6,238, 290 files** (27 s) |
| int | **898 / 898, 86 files** (1,355 s). C180 and C184 did not fire |
| typecheck | clean (next typegen + tsc) |
| lint | 0 errors, 2 warnings: the known `.superpowers/.../mock-src/98-batch1.mjs` `fee` and `partners.mjs` `CSS`. These are not code |
| build | OK (compiled in 9.9 s) |
| WHOLE e2e | **463 passed, 0 failed, 0 flaky, 0 did not run** (49.4 min, 17:39:54 to 18:29:17). No C172, no C183 |
| npm audit --omit=dev | **0 vulnerabilities** |
| demo:reset | exit 0 (18:29:31); lock removed 18:29:32 |

The draft timeout that EN385 accepts did not occur. Every step passed on its first run.

The logs are not in the ledger; this folder takes only the report. They are in
`C:\Users\Renan\AppData\Local\Temp\claude\C--Users-Renan--claude-spares-spare-GrgiN1\c779e422-3cb0-4a44-bf97-bd5ab7386f82\scratchpad\merge-audit-c\`.
There is one log per step. The run's summary is `C:\Users\Renan\AppData\Local\Temp\claude\C--Users-Renan--claude-spares-spare-GrgiN1\c779e422-3cb0-4a44-bf97-bd5ab7386f82\scratchpad\cgate.out`.

## Notes

- Before the merge, fix round 2 (Ruling EN400) was pushed to `origin/feat/lane2-audit-c` (5f4528e1..6f05e213). See "Fix round 2" in task-audit-c-report.md.
- Lane 1's "Task R5b-2 fix round 1" held the lock before the fix round's audit e2e. That run waited until 17:01. The merge gate took the lock at 17:10.
- C194 (the Google logo download) is still open. It waits for Renan (EN396 (1)).
- `client-audits/` was not opened. No skip-worktree file was staged. The lane 1 tree and the 543xx stack were not touched.
- The lane 2 tree has an untracked `.superpowers/.../design/built/33/` folder. It is not this task's work. It was not touched or staged.
