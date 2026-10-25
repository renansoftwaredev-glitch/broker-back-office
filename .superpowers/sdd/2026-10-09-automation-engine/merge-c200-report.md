# Merge C200 + C198 report: feat/lane2-c200 (with fix round 1) fast-forwarded onto origin feat/automation-engine

**Status:** DONE. Fix round 1 is in (I1, M1, M2, M3, M4; EN422, EN423). Each fix's test failed first; the output is in
`task-c200-report.md`, "Fix round 1" (EN413). The gate was green: 1 e2e test failed in the full run and passed when its file was run
alone. Pushed with `git push origin HEAD:feat/automation-engine`: **d3e0ca93..1a5195c6**, a plain fast-forward of 10 commits. No force;
main not touched; nothing else pushed.

## Base and rebase

- `git fetch origin` before the gate and again before the push: origin feat was **d3e0ca93** both times, the base this branch was
  rebased on. So there was no rebase and no new conflict.
- **No re-stamp (EN13):** our migration `20261025104843_booking_change_states.sql` sorts after feat's newest,
  `20261025001057_booking_after.sql`.

## Commits pushed (oldest first)

| Commit | What |
|---|---|
| bfa9316f | C198: no `method="post"` beside a function action (4 forms); the unit scan |
| 865e2bf4 | C200 db: `booking_change_states`; pgTAP (11) |
| 0439e781 | C200: the change links in the Appointment reminders confirmation and 3-day emails; the email confirmation beside the text; every pack +1 |
| 492bf311 | C200: the reschedule and cancel hints (EN408) |
| 53e4afd8 | C200 gate fix: the quiet-hours int test picks only zones the page offers |
| b27cfd16 | fix round 1, I1 (C203): a text right after its own email counts as going by email in the Workflows list's Needs |
| c542cad9 | fix round 1, M1 + M2: a refused change-token write is a DbError (retry ladder); nothing left after the drops is skipped (workflow, test run) or refused (one-off) |
| 916f25e4 | fix round 1, M3: a test run shows the link lines with sample links through `appUrl` |
| c644c6ba | fix round 1, M4: the hints say each link is in the emails only while that change is open |
| 1a5195c6 | fix round 1: the M1 test's stub answers typed (typecheck) |

**Pushed head:** 1a5195c692b4a57301e207542099fee369cf03b5

## Gate

One run, on 1a5195c6, stack 563xx, app 3200. Lock `Worktrees\e2e.lock` (holder "lane 2 Merge C200 gate (fix round 1)") from 13:32:24 to
14:43:31; no other holder was waiting or found.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok (14 packs seeded) |
| test:db | 164 files, **7963/7963** pass |
| unit | 298 files, **6370/6370** pass (25.7 s) |
| int (verbose: `LEDGER\merge-c200-int.log`) | 88 files, **917/917** pass (1213 s) |
| `tests/integration/booking-after.test.ts` alone | **7/7** pass |
| typecheck | pass |
| lint | 0 errors, 2 warnings (the ledger's `design\mock-src\*.mjs`, as before) |
| build | pass |
| gen:types | no content diff (`database.types.ts` showed as modified for line endings only; checked out again) |
| e2e, the whole suite, one run | **473 passed, 1 failed, 4 did not run** (478; 42.0 min) |
| e2e failed file alone | `tests/e2e/clients-contacts.spec.ts`: **7/7** pass (1.1 min) |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | ok |

**The e2e failure:** `clients-contacts.spec.ts:95` ("search, tag filter and segment picker narrow the contact list").
- **What happened:** its sign-in stayed on /login with "Could not sign in right now. Try again." The log has
  `requestfailed POST http://127.0.0.1:56321/auth/v1/token net::ERR_NO_BUFFER_SPACE`, which is Windows running out of socket buffers.
- **Why 4 did not run:** they are the rest of that serial file.
- **Not this change's code:** the file passed 7/7 when run alone.

CPU over the e2e run, sampled each minute: 11% to 94%, median 56% (44 samples).

The e2e server log has 3 React "A tree hydrated" warnings, all from the `caret-color` attribute that Playwright's caret hiding sets in the
design screenshots (as in C200's own gate). There were 0 "Cannot specify a encType or method" errors.

## Concerns

- **The M2 example in the review does not render empty.** "Need a new time? {{appointment.reschedule_link}}" keeps "Need a new time?"
  (only the link's own sentence drops), so it is sent. A sentence that only makes sense with its link is still left behind when the change
  is closed. Not changed: it is the pay link's rule.
- **M3 is not visible on the pack's own emails yet.** A test run has no appointment, so the pack's confirmation email still shows "Would
  fail: missing value" at `{{appointment.when}}`. The sample link lines show only in a message without appointment values.
- **Carried, unchanged:**
  - C202: the booking page and contact zone lists refuse Asia/Kolkata (this runtime lists Asia/Calcutta);
  - C204: the calendar's own confirm request goes by one channel (EN423).
- **Stale branch:** `feat/lane2-c200` on origin is still the old 2ceb9895 (built on R5b-3's cherry-picks). Feat now has this work, so that
  branch can be deleted.
