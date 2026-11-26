# Report: B6, B4, B5 and the small flow fixes (builder ab7d025bd26b8e144, 2026-11-25)

The builder could not write this file, so the controller saved its returned text. The decisions per piece are in the design document (`docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md`).

**Status: DONE_WITH_CONCERNS.** Nothing pushed.

**Commits** on `claude/grant-operations-p5`: `8d4d40517` B6; `54c1625ca` B4; `a2cd484b5` B5; `340b6d6ad` flow fixes and B6-f; `60f17bc38` full journey spec and docs; `62ff80dd1` docs path; `7e1aae0bc` journey timing fix (spec only).

**Tests:** grant e2e 154 of 155 in one run on a fresh seeded database (`grants-guided-journey` 9 of 9); the failing `full-journey` passes 4 of 4 alone after `7e1aae0bc`; pgTAP 396 of 398 files; unit 14,930 pass, 3 fail; integration 1,835 pass, 6 fail; `eval:grants` 141 pass, 5 skipped; reset, all five seeds, typecheck, lint and build exit 0; `gen:types` gives no diff.

**Failures in those runs**
- pgTAP: `outreach_gate` (27 tests) and `outreach_answers` (9 tests, then stops): a date bomb in main's tests. Their findings are fixed at 2026-10-26 15:00Z and went stale after 30 days, 2026-11-25 15:00Z. With Oct 27 in a scratch copy they pass 195 of 195 and 185 of 185. Every branch fails from now on.
- Unit: the two demo-safety baseline tests, and `writer/pdf.test.ts` (5 s timeout under load; 22 of 22 alone).
- Integration: `payments-schedules` (30 s timeouts under load; 17 of 17 alone).
- e2e: `full-journey` test 4 entered the client's decision in the same minute as the version, which the existing rule refuses. The spec now waits, as `grants-ops-journey` does.

| What | RED | GREEN |
|---|---|---|
| B6 pgTAP | tests 4 to 7, then stop at "Start strategy work on this application before build" | 55 of 55 |
| B6 unit | 7 failed | pass |
| B4 pgTAP | tests 1 and 2, then "function grant_version_from_release does not exist" | 54 of 54 |
| B4 unit | 11 failed | pass |
| B4 integration | not seen RED (written with the code) | 35 of 35 |
| B5 pgTAP | 7 of 8, plus test 17 of `grants_p5_analytics` | 8 of 8, 21 of 21 |
| B5 unit | 4 failed | pass |
| Flow fixes unit | 2 failed | pass |
| B6-f unit | 2 failed | pass |

The full journey also found a real bug: a long step label scrolled the page sideways at 390 px. The labels now wrap.

**Decisions added, with cost if wrong:** B6-e the submit step stays while writing (one more press for an owner who works alone). B6-f a brief approved as Investigate further can be built again there (one more brief build). B4-h no "waiting for approval" notice for a released package (after a refused approval, the others learn from the page or the 2-day reminder). B4-i between a second release and its registration, the old version takes no approval, GR504 (one trigger). B4-j a package made here is never registered as an upload (one condition). B4-k the package's approval wording names no page count (one wording). B4-l changes asked for on a package send staff to the writing (words and one condition). B5-d review rounds count up to the first release (one condition). The Writing page's step numbers are dropped (one line). An application found ineligible while being written keeps one step, "Check eligibility again" (one label).

**Concerns**
1. B6 at `internal_review` is covered by pgTAP and unit tests, not e2e.
2. When a fact is missing or unconfirmed, Phase 3's profile and documents steps come before "Check eligibility again".
3. After an approval, the queued re-check can change the research again, so "Take the new research" may be needed twice (existing behavior).
4. Retention also labels a stored but unreleased package "Released client package".
5. Phase 4's "1 sections." plural, and the "Draft" badge on a released section, are unchanged.
