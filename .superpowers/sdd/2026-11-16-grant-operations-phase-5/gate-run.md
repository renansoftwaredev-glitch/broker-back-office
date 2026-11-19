# Phase 5 stage 1 gate run 1

Run by the test-runner agent on 2026-11-18 at HEAD 4279206c, from the worktree. The runner may not write files, so the controller wrote this file from its reply.

| Step | Command | Exit | Result |
|---|---|---|---|
| 1 | `npm run typecheck` | 0 | clean |
| 2 | `npm run lint` | 0 | clean |
| 3 | `npm test` | 1 | 11,445 passed, 2 failed (521 files, 1 failed) |
| 4 | `npx supabase db reset` | 0 | reset |
| 5 | `npm run test:db` | 0 | 272 files, 14,695 tests, PASS (funding_f1_hq passed) |
| 6 | `npm run demo:seed`, `npm run seed:grants`, `npm run seed:grants-ops` | 0, 0, 0 | 14 packs; 6 grant fixture records; grant operations fixture |
| 7 | `npm run test:int -- --maxWorkers=2` | 1 | 1,387 passed, 23 failed; 16 files failed, 125 passed (141) |
| 8 | `npm run test:e2e -- --workers=2` | not run | the runner may not create the lock file; the controller runs it |

## Unit failures

Both in `tests/unit/scripts/demo-safety.test.ts`, and the same two alone (36 passed, 2 failed). Baseline: this worktree's `supabase/config.toml` (skip-worktree) puts the API on 60321, and the test expects 54321.

- "the API port is read from the [api] section of supabase/config.toml, and only from there": `expected 60321 to be 54321`.
- "demo script refuses a key that does not belong to the local stack, and does not echo it": expected the refusal text to contain `npx supabase start`.

## Integration failures and alone reruns (`npm run test:int -- <file> --maxWorkers=1`)

| File | Full run | Alone | Classification |
|---|---|---|---|
| grants/check.test.ts | suite: `fixture: could not remove the agency: 23503` | suite fails the same way, 12 tests pass | Baseline B2 (Phase 4's ledger): Phase 2's NO ACTION key `grant_eligibility_findings (workspace_id, fact_id)`. Confirmed with psql on leftover agency 493: `update or delete on table "grant_facts" violates foreign key constraint "grant_eligibility_findings_workspace_id_fact_id_fkey"`. Phase 3 owns the fix (Task 23b). |
| invite.test.ts | 2 failed | suite fails, 3 failed | Environment: the test reads `MAILPIT_URL` (default 54324); this stack's Inbucket is 60324. |
| payments-schedules, calendars, connectors-google, grants/documents, outreach-imports, receptionist-booking, receptionist-fields, receptionist-knowledge | failed | pass | Load flakes |
| payments-authorizenet | 3 failed | 3 failed | Rerun by the controller after the fix wave |
| autopilot | 1 failed | 1 failed | same |
| outreach-pipeline | 1 failed | 1 failed | same |
| connectors-stripe-connect | 5 failed | 4 failed | same |
| connectors-twilio | 1 failed | 1 failed | same |
| receptionist-voice | 1 failed | 1 failed | same |

The six files in the last rows ran alone while the Phase 4 session ran a targeted e2e on the same machine. None of them touches a grant table. Phase 5 adds no trigger, column or function on a shared CRM table (final review, C-6 check).

## Controller alone reruns (after the fix wave, HEAD 0e5c4769, nothing else running)

| File | Result |
|---|---|
| payments-authorizenet | 27/27 pass |
| outreach-pipeline | 21/21 pass |
| connectors-stripe-connect | 21/21 pass |
| connectors-twilio | 34/34 pass |
| receptionist-voice | 22/22 pass |
| invite (with `MAILPIT_URL=http://127.0.0.1:60324`) | 3/3 pass |
| autopilot | 38/38 pass (a first run timed out at 30 s while typecheck ran beside it) |

Every integration failure is a load flake, this worktree's Mailpit port, or baseline B2.

## Gate run 2 (controller, 2026-11-18 to 2026-11-19)

| Step | Command | Result |
|---|---|---|
| DB reset | `npx supabase db reset` (23:51Z) | exit 0 |
| pgTAP | `npm run test:db` (HEAD 0e5c4769) | 272 files, 14,705 tests, PASS |
| Seeds | `demo:seed`, `seed:grants`, `seed:grants-ops` | 0, 0, 0 |
| Full e2e | `npm run test:e2e -- --workers=2`, lock 03:52Z to 04:29Z (HEAD 0e5c4769) | first start stopped on the Next.js upgrade notice; second: 458 passed, 44 failed, 230 did not run, 1 skipped |
| e2e rerun | the 43 failed or not-run files, `--workers=1`, `MAILPIT_URL=http://127.0.0.1:60324`, lock 04:33Z to 05:11Z (fix 6d2bbd2b on disk) | 291 passed, 3 failed, 31 did not run, 1 skipped |
| Lint | `npm run lint` (6d2bbd2b) | exit 0 |
| Unit | `npm test` (6d2bbd2b) | 11,446 passed, 2 failed (demo-safety port baseline), 521 files |

Full e2e failures:

| Cause | Tests | Classification |
|---|---|---|
| `demo-funding.spec.ts:282`: `npm run demo:reset` raised GR003 ("This company has grant documents that must still be kept.") | 1 | Phase 5 bug: the ops fixture's protected grant documents stopped the demo agency's delete. Reproduced by hand; fixed in 6d2bbd2b (`removeOpsFixture()` before the delete); `demo:reset` then passed with the fixture present; the spec passed in the rerun |
| "More than one agency exists; the e2e suite expects a single agency." | 32 | Run setup: 2 workers on a fresh database, two specs created the single agency at once. Passed in the rerun at 1 worker |
| `listen EADDRINUSE 127.0.0.1:4697` (calls specs) | 4 | Run setup: two specs started the same fake server. Passed in the rerun |
| `ECONNREFUSED 127.0.0.1:54324` (auth, team) | 3 | Environment: Mailpit is 60324 on this stack. Passed in the rerun with `MAILPIT_URL` |
| `funding-money.spec.ts:122` text check | 1 | Load flake. Passed in the rerun |
| `design.spec.ts:375`, `loading.spec.ts:100`, `navigation.spec.ts:47` | 3 | Baseline, identical to Phase 3 Gate 3A: the Next.js dev overlay's security notice covers the sidebar and its link trips the href check. The same 3 failed in the rerun, with the 31 tests after them in the same serial files not run |

Every Phase 5 spec (grants-ops-journey, grants-ops-board, grants-ops-analytics) passed in the full run.
