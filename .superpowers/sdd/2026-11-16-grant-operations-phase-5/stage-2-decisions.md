# Phase 5 stage 2: decisions and triage (controller, 2026-11-19)

Renan was away and asked, through the parent session, for each session to decide for itself from facts and data and to record each decision with its reason. Each one below says what it rests on and what it costs if wrong. Sources: `final-review.md` (triage table), `task-11-review.md`, `task-15-rereview.md`, the spec and the code.

## Decisions on the items the stage 1 report gave Renan

- **D-1. A day-only deadline ends at the end of that day in the deadline's zone.** A submission made by 23:59:59 local time on the deadline day is on time; a later one is late. Facts: many federal notices set the closing time at 11:59 PM Eastern on the closing date, so a day with no time most often means the whole day; and Phase 5 already counts deadline days as calendar days in the deadline's zone, America/New_York when none (ruling T5-a). The page says the deadline was taken as the end of its day, so nobody reads it as a stated time. A deadline with no date at all stays "not known". Cost if wrong: a funder whose cutoff is earlier in the day would show a late submission as on time. That funder would refuse it anyway, and the refusal is recorded as a funder update.
- **D-2. Submitted funding keeps counting a submission the funder later rejects on technical grounds** (final review Minor 3). Spec §7 defines the figure as the requested amount of each application's newest submission, and that submission was made. The Awards panel and the funder updates show the rejection. Cost if wrong: one more filter on one figure.
- **D-3. Workload stays by lead** (T13 M1). Spec §7 says "Per lead", and the lead is the one person responsible (spec §9). Per-assignee task counts are on My grant work. Cost if wrong: one more grouping.
- **D-4. Closing milestone tasks at submission keeps firing `task.completed`** (re-review M1). The step is done when the client submits. Phase 2's `grant_application_withdraw` already closes tasks the same way, and C-6 keeps Phase 5 off triggers on shared CRM tables. Cost if wrong: a client's workflow on "task completed" runs for a grant step nobody ticked.
- **D-5. The claims check (FC32) on client-facing checklist titles stays in the action** (final review recommendation 4, first part). Every other client-facing staff text in the CRM checks FC32 in its action (`links.ts`, `offers.ts`, `link-copy.ts`), with no SQL copy. A SQL copy of the word list would drift. Bridge B1 must call the same check. Cost if wrong: a staff member who calls the database function directly could put a promise in a title the client reads.
- **D-6. The Next.js security upgrade stays parked.** It is a shared dependency of every phase and every worktree, and it is not Phase 5's to change. Cost if wrong: none for Phase 5.
- **D-7. "Lessons learned and private playbooks from outcomes"** (spec §14, proposed for stage 2) **stays parked.** The spec says it starts "after outcomes have real rows", and there are none. Cost if wrong: none.
- **D-8. The Phase 1–2 page that shows an unapproved review's deadline** (`grants/data.ts:333`) **stays with Phase 1–2.** It is not Phase 5 code. Cost if wrong: none for Phase 5.

## Stage 2 fixes

W1 (database, one migration `20261125002000_grants_ops_stage2.sql`, plus the submission action and the submission and outcome words):

| Item | Fix |
|---|---|
| T12 M9 | the T11-a predicate (a planned pre-submission milestone stops counting once the application is submitted) becomes one private helper, used in all five places |
| Re-review M2 | a task reopened after submission counts as open again in analytics |
| T1 M3 | lead cleanup writes an audit row |
| T2 M3 | the date plan skips a kind that already has a milestone (no duplicate task) |
| T5 M5 | the checklist notice counts an attached document that has expired as missing |
| T5 M4 | the "deadline moved" notice also fires when the deadline is removed or moved earlier |
| T9 M3 | follow_up_due_at must not be before the submission |
| T9 M1, M4, M8 | the off-label 22008, the stage message on a withdrawn version, and the second GR509 wording |
| T10 M4 | an amount-only correction does not repeat the award notice |
| D-1 | day-only deadline on time, as above |

W2 (pages and actions, no database change):

| Item | Fix |
|---|---|
| T11 M4 | Disclose keeps a refusal's words when the next step changes |
| T11 M5, M14 | contracts doc: getOpsSnapshot needs a request context for the team; the doc nits |
| T11 M6 | a unit test for the snapshot shaping |
| T11 M7 | one primary button when a signed request exists |
| T11 M10 | the closeout step says only this application's own keep rules |
| T11 M15 | the word nits that sit in W2's files |
| T12 M1, M3, M4 | Deadlines list key, the empty state when every application is withdrawn, a removed assignee's hint |
| T12 M6 | `Term` moves to a shared component |
| T1 M4 | the action uses the shared helper |
| T2 re-review, T4 M3, T6 M5 | error words that fit each path |

W3 (tests, seed and e2e; after W1 and W2, because it needs the database):

| Item | Fix |
|---|---|
| T1 M5, T4 M5, T7 M5, T8 M6, T9 M7, T10 M3, T12 M8, T14 (awarded) | the missing tests |
| Re-review M3 | a catalog check that the milestone's submission key is `on delete set null` |
| T13 M3 | remove the redundant pgTAP case |
| T11 M8 | the journey e2e records events in time order |
| T11 M9 | the C-2 stand-in is seeded as Phase 4 releases it (internal_approved), and its e2e follows |
| T11 M13 | the seed's file read is as narrow as its delete |
| D-1 | the journey's on-time words |

## Not fixed, with the reason

| Item | Reason |
|---|---|
| T1 M2 lead on an archived workspace or ended application | one notice; no guard reads it |
| T2 M2 planned_from_close_at round trip | no wrong date found |
| T3 M2, M3, T3 re-review | same answer within one request; status ignores the fields; needs a crash between two calls |
| T4 M1, T4 re-review | no wrong move found; the registerer hashes anyway; cost only |
| T5 M1 | off by seconds |
| T7 re-review (two items) | two staff at the same second; by design (T7-a) |
| T8 M1, M2, M3, T8 re-review | the page says so; unreachable from the UI; the signing system shows it; same trust as an uploaded email |
| T9 M2 | more people told, not fewer |
| T9 M5 | the only writer enforces it, and every writer is a definer function |
| T9 M6 | style |
| T10 M5 | staff-entered, and nothing counts them |
| T11 M12 | GR513 explains itself |
| T11 parked ⚠️4 | ruled; the fingerprint pins the file |
| T11 re-review e2e speed | speed only |
| T12 M2 | cost only |
| T12 M5 | the per-row Mark done is the action |
| T13 M4 | the filled page was rendered with live-origin rows in the fix wave (every figure equal to its count, axe clean); a lasting e2e would need live rows, which fixtures never are (C-8) |
| T13 M7 | the tooltips say so |
| T14 parked I1 | typecheck enforces the key sets |
| Re-review M6 | `planAhead` mirrors the database plan; a change to one must change the other, noted at both |

## Results (2026-11-19)

Commits 7b6b8d69 (database rules), 85845103 (pages and actions), ba722d19 (tests, seed, e2e). Worker reports: `stage-2-w1-report.md`, `stage-2-w2-report.md`, `stage-2-w3-report.md`. The controller read each diff before committing.

| Check | Result |
|---|---|
| `npm run test:db` (full, after `db reset`, by W3 on the final SQL) | PASS, 273 files, 14,754 tests |
| `npm run typecheck`, `npm run lint` (controller, final tree) | exit 0, exit 0 |
| `npm test` (controller, final tree) | 11,455 passed, 2 failed (the demo-safety port baseline); plus 3 new words tests passed |
| Phase 5 integration alone (`esign-approval`, `ops-contract`, `versions`, `documents`, `--maxWorkers=1`) | 4 files, 19 tests passed |
| `demo:seed`, `seed:grants`, `seed:grants-ops`, `demo:reset`, `seed:grants-ops` (W3) | all exit 0 |
| e2e journey alone, 1 worker (controller, after the helper fix) | 7 passed in each of 3 runs that started (the 3 other starts stopped on the Next.js upgrade notice before any test) |
| e2e journey, board, analytics and demo-funding together, 1 worker | 23 passed |

The journey hang (W3's blocker) had a found cause: after "Choose lead" is saved, the lead button's colour transition runs inside a `<details>` that then closes; the transition reads `finished` while its `finished` promise never settles, and the shared axe helper awaited that promise forever. A probe named the transitions (background, border and text colour on "Change the lead", state finished, promise unsettled). Fix in `tests/e2e/helpers.ts`: read the state again every 50 ms for at most 10 s. No page change: a person sees nothing wrong.

Not run: the full e2e suite after the shared helper change (the change only stops a wait sooner; the next full gate runs it). The action's P0002 mapping has no unit test (one line; the SQL side is covered by pgTAP).

### Stage 2 full e2e gate (2026-11-20)

`MAILPIT_URL=http://127.0.0.1:60324 npm run test:e2e -- --workers=1` under the machine-wide lock (taken 02:23:12Z, freed when the run ended), at HEAD fe8669f0 after `db reset` and the three seeds. The first start stopped on the Next.js upgrade notice; the second ran 2.8 h: **686 passed, 4 failed, 42 did not run, 1 skipped.**

| Failure | Classification |
|---|---|
| `design.spec.ts:375`, `loading.spec.ts:100`, `navigation.spec.ts:47` | Baseline: the Next.js dev overlay's security notice (Phase 3 Gate 3A has the same three); the 31 tests after them in the same serial files did not run |
| `grants-journey.spec.ts:219`: `listen EADDRINUSE: address already in use 127.0.0.1:4692` | Port clash with another process during the run (the port was free afterwards); the 11 tests after it in the serial file did not run. The file rerun alone at 1 worker: 12 passed. Not a Phase 5 file |

Every Phase 5 spec passed, and so did demo-funding. The stack was stopped after the rerun.
