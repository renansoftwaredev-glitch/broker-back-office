# Grant platform Phase 5, stage 1 report

Branch `claude/grant-operations-p5`, worktree `.claude/worktrees/grant-operations-p5`, base 94131345. 34 commits, 94131345..6d2bbd2b. Nothing is pushed, merged or deployed. Staging and main are untouched. No Phase 3 or Phase 4 file was changed.

Documents: spec `docs/superpowers/specs/2026-11-16-grant-operations-phase-5-design.md`, plan `docs/superpowers/plans/2026-11-16-grant-operations-phase-5.md`, dependency map `...-phase-5-dependencies.md`, contracts `docs/superpowers/specs/2026-11-16-grant-platform-contracts-v1.md` (C-3 is at 1.1). Every ruling is in `progress.md` with what it costs if wrong.

## What was built

Every write goes through a SQL function with row-level security, an audit row and a stated error code (GR501 to GR518). Phase 5 pages use house components only. Three e2e specs cover them: the journey from lead to closeout, the board and the analytics.

| System | What a person can do | Where it lands |
|---|---|---|
| Application pipeline | The application's stage is the only pipeline (no mirror deals, ruling P5-4). An owner or admin starts the outside track: prepare it outside the platform, then upload the final file (P5-5, T6-a). | Application page, "What happens next" line names the next step and who does it |
| Staff operations | Choose a lead. Plan dates from the funder's deadline (14/7/4/2 days before). Each milestone is a CRM task with its assignee and reminders (P5-3). | CRM task list, agency board, Deadlines tab (60 days by week), My grant work |
| Deadline automation | A daily run reminds the lead about funder deadlines and milestone dates in the deadline's own time zone (T5-a). Pre-submission reminders stop once the application is submitted (T11-a). Submission closes the open pre-submission tasks and marks why (F-1). | CRM notifications and tasks |
| Client approval | The final file becomes a numbered version with a server-computed fingerprint (P5-2). An owner or admin approves it inside the agency. The client approves that exact version by signed form, saved email (PDF) or the CRM's e-signature (T7-a, T8-a). Changes requested make a new version. | Versions and client approval section; every approval names who, what version, when |
| Document management | Checklist in the funder's words. Staff send a client request link for missing items (reuses document links and the vault). Status: missing, received, accepted, waived, expired (T3-a to T3-c). | Checklist section, vault |
| Submission management | Staff record a submission only after the client submitted it, with the confirmation attached. Nothing is ever submitted automatically. Funder updates are recorded as they arrive. | Submission section, timeline |
| Outcome tracking | Record the decision with the funder's notice, reporting dates as tasks, and the closeout. Closeout dates start the retention periods of the application's documents (T10-a, T10-b). | Outcome section, Retention page |
| Agency analytics | Owners and admins only (Q6 default). Every number is a count of recorded rows with its list; nothing estimated or invented. Test data is counted apart. | Analytics tab |

Test data: the fixture (`npm run seed:grants-ops`) lives in the demo agency's funding client. Every fixture row says "Test data" where it shows, and a fixture version can never count as a real approval.

## Defaults taken (spec section 17, ruling P5-7). Each is a setting or a small change if Renan answers differently.

- Q1: the client submits. Staff never press Submit in a funder's portal.
- Q2: email saved as a PDF, a signed form or an e-signature all count as written approval.
- Q3: milestone offsets 14, 7, 4 and 2 days before the deadline.
- Q4: no automatic reminder emails to clients in stage 1. Staff send the request link.
- Q5: the outside track exists, started by an owner or admin.
- Q6: analytics for owners and admins only.

## Not built (bridges for after Phases 3 and 4 merge)

- B1: FunderResearchChecklistSource (the checklist filled from Phase 3's funder research).
- B2: guideFor() steps (Phase 3's guide shows Phase 5's next step).
- B3: Readiness counts the checklist.
- B4: Phase 4 exports call registerVersion, and export_ref becomes a foreign key. First check the live platform_export rows.
- B5: strategy and writing durations in analytics.

## Gate (commands and counts)

| Step | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | exit 0 (4279206c); `npx tsc --noEmit` exit 0 at 6d2bbd2b |
| Lint | `npm run lint` | exit 0 (6d2bbd2b) |
| Unit | `npm test` | 11,446 passed, 2 failed, 521 files (6d2bbd2b). Both in `demo-safety.test.ts`: this worktree's API port is 60321, the test expects 54321. Baseline, environment |
| DB reset | `npx supabase db reset` | exit 0 |
| pgTAP | `npm run test:db` | 272 files, 14,705 tests, PASS (0e5c4769) |
| Seeds | `demo:seed`, `seed:grants`, `seed:grants-ops` | all exit 0 |
| Integration | `npm run test:int -- --maxWorkers=2` | 1,387 passed, 23 failed in 16 files (4279206c). Each failing file rerun alone: all pass except `grants/check.test.ts` (baseline B2, Phase 2's NO ACTION key on `grant_eligibility_findings`; Phase 3 owns the fix as Task 23b). `invite.test.ts` passes with this stack's `MAILPIT_URL` |
| Full e2e | `npm run test:e2e -- --workers=2` under the lock | 458 passed, 44 failed, 230 did not run, 1 skipped (0e5c4769). Triage below |
| e2e rerun | the 43 failed or not-run files, `--workers=1`, under the lock, `MAILPIT_URL=http://127.0.0.1:60324` (6d2bbd2b) | 291 passed, 3 failed, 31 did not run, 1 skipped. The 3 failures and the 31 not run are Phase 3 Gate 3A's baseline exactly: the Next.js dev overlay's security notice covers the sidebar (`loading.spec.ts:100`, `navigation.spec.ts:47` click timeouts) and its link trips `design.spec.ts:375`'s href check; the 31 sit after them in the same serial files. None is a grant page. `demo-funding.spec.ts` passes |

Every e2e failure left is the Next.js dev overlay baseline. Every Phase 5 spec (journey, board, analytics) passed in the full run.

Details: `gate-run.md`.

### Full e2e triage

- **Phase 5 bug, fixed in 6d2bbd2b.** `demo-funding.spec.ts` ("demo:reset leaves nothing of the old run") failed with GR003: the Phase 5 fixture keeps protected grant documents in the demo funding client, so `npm run demo:reset` could not delete the demo agency. Reproduced by hand, fixed (`removeOpsFixture()` runs first), and `npm run demo:reset` then passed with the fixture present.
- **Run setup, not code (32 tests).** "More than one agency exists; the e2e suite expects a single agency." With 2 workers on a fresh database, two specs each created the single agency at once. Earlier phases ran the full e2e with 1 worker. The rerun uses 1 worker.
- **Run setup, not code (4 tests).** `EADDRINUSE 127.0.0.1:4697`: two call specs started the same fake server at once on 2 workers.
- **Environment (3 tests).** `ECONNREFUSED 127.0.0.1:54324`: the e2e reads Mailpit at `MAILPIT_URL`; this stack's Mailpit is 60324.
- **Environment (1 test).** `design.spec.ts`: the Next.js dev overlay showed its version-staleness notice.
- **Load (1 test).** One text check in `funding-money.spec.ts`; it passed in the rerun.
- **Baseline (2 tests).** Click timeouts in `loading.spec.ts` and `navigation.spec.ts`: the dev overlay (see the rerun row).

## Reviews

- Each task had a spec review and a code review, with fix rounds recorded in `progress.md`.
- Final review (`final-review.md`): Important 1 fixed by ruling F-1. Minors 1 and 2 fixed. Minor 4 became a plan note. Minor 3 waits for Renan.
- Fix wave re-review (`task-15-rereview.md`): 0 critical, 0 important, 6 minor. M4 and M5 fixed in 0e5c4769. M1, M2, M3 and M6 wait.

## Minors waiting for stage 2

- Task 11: M4, M5, M6, M7, M9, M10, M12, M13, M14, M15 (triage in `final-review.md`).
- Re-review M1: closing milestone tasks at submission fires `task.completed` for any workflow that listens. Withdraw already does the same. The backfill finds no rows on a real database.
- Re-review M2: a task reopened after submission still counts as "closed without being ticked".
- Re-review M3 and M6: see `task-15-rereview.md`.

## For Renan

1. Next.js shows a security upgrade notice on every first `next dev` start. No upgrade was done. Decide whether to run it on its own branch.
2. Final review Minor 3: a submission the funder rejects on technical grounds still counts as submitted funding, as spec section 7 says. Change the rule if you want those counted apart.
3. On time for a deadline with a day and no time: the page says "Deadline not known, so neither on time nor late". You may want "on time" when the day is known.
4. Workload by lead (Task 13 M1) is not in analytics yet.
5. The Phase 1 to 2 grant page shows a review deadline that has not been approved (`data.ts:333`). Not Phase 5 code.
6. The Phase 3 and Phase 4 sessions showed "failed" on 2026-11-18, likely the API limit. Phase 3 was told about contract C-3 1.1.
7. Q1 to Q6 above.
