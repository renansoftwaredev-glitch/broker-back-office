# Merge R5b-3 report: feat/automation-engine (lane 1, R5b-3 with fix rounds 1 and 2) rebased onto origin feat a628175d (Audit D)

**Status:** DONE. Fix round 2 is in (Ruling EN413: accepted without a further re-review, both pins failed first). The full gate was green
on its one run. Pushed with `git push origin feat/automation-engine`: **a628175d..d3e0ca93**, a fast-forward of 14 commits. No force; main
not touched. origin feat was a628175d at the rebase and again at the fetch just before the push.

## Fix round 2 (before the rebase)

| Before | After the rebase | Item |
|---|---|---|
| a648164c | d3e0ca93 | n1, n2: migration 20261025001057 edited in place (it was unpushed), pgTAP 117 → 121, the int quiet-hours test |

- **n1:** a contact the page's own lead capture made (still marked) counts as the booking's for the zone:
  `v_new := v_contact is null or private.booking_lead_made(c.client_id, v_contact)`; the `timezone is null` guard kept. pgTAP pin (a lead
  through `booking_page_lead`, then a booking in `Pacific/Honolulu`: the zone is set) **failed first** on the round-1 migration (NULL). The
  int quiet-hours test saves both bookers through `leadOnPage` before `bookOnPage`; with the round-1 line put back in the database it failed
  (`[null, null]`).
- **n2:** one pgTAP line: a waiting booking cancelled, then set back to booked by the team, emits no `appointment.booked`. It passes on the
  right code and **failed** under the reviewer's F06 mutant (applied, run, restored).

## Rebase

- `git rebase --autostash origin/feat/automation-engine` (the controller's uncommitted `progress.md` was stashed and put back): 14 commits,
  **no conflict**. Two files changed on both sides merged on their own: `src/lib/database.types.ts` (gen:types then showed no diff) and
  `tests/unit/admin-client-guard.test.ts` (unit green).
- **No re-stamp:** Audit D's only new migration is `20261024225552_business_audit_contract`; ours, `20261025001057_booking_after`,
  sorts after it. Audit D creates only `business_audit_*` functions; none is one this migration re-creates (compared by name).
- **No `npm ci`:** `package.json` and `package-lock.json` are unchanged between 008157ff and a628175d.

| Lane 1 (before) | Here | Subject (short) |
|---|---|---|
| 63afeed3 | 0ba6baf0 | feat(db): R5b-3 after booking |
| 119cf038 | 41bc8751 | feat(booking): R5b-3 after booking |
| 5e502804 | 204727df | feat(calendars): R5b-3 settings |
| 783182a5 | c577adf1 | test(booking): the confirmation by text waits through quiet hours |
| 42430afb | 3450a5dd | chore(sdd): handoff 2026-10-25 (the controller's ledger commit) |
| a5b92fbe | b8f5c4fa | fix(booking): the cancel form's method left to React |
| bf918563 | 989eb98b | test(booking): e2e booking-after |
| fff03144 | 665e0fc0 | fix(db): the index for the default calendar's foreign key |
| 26654e52 | b20b2ee0 | fix round 1 R1 (EN408) |
| 8df23be7 | 68f1682e | fix round 1 I1 |
| 8d51e747 | 43f82078 | fix round 1 m7 |
| a432d047 | 0145433b | fix round 1 m1, m5, m6, m2 |
| f4b61a30 | 5c2faf99 | fix round 1 m5 (EN410) UI |
| a648164c | d3e0ca93 | fix round 2 n1, n2 |

## Gate (lock `Worktrees\e2e.lock`, holder "lane 1 Merge R5b-3 gate", 2026-10-25 11:55:13 to 13:10:20, on d3e0ca93, stack 553xx, app 3100)

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok (14 packs seeded) |
| test:db | 163 files, **7952/7952** pass |
| unit | 296 files, **6357/6357** pass |
| int (verbose: `LEDGER\merge-r5b-3-int.log`) | 88 files, **916/916** pass (1276 s) |
| typecheck | pass |
| lint | 0 errors, 2 warnings (the ledger's `design\mock-src\*.mjs`, as before) |
| build | pass |
| gen:types | no diff |
| e2e, the whole suite, one run | **478/478** pass first run (46.6 min) |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | ok |

CPU sampled each minute over the gate: 19% to 97%, median 63% (74 samples; Roblox Studio and Chrome open). No step failed, so no file was
run alone.

Watch rows: C197 (`calls-dialer.spec.ts:169`, axe contrast) passed; C141, C180, C183 and C184 (reply-suggest after midnight) did not show
(no e2e failure at all). The e2e server log has 6 React hydration-mismatch warnings, all after `design.spec.ts` and `partners.spec.ts`
tests (the partner portal's `method="post"` forms among them), none in the booking specs, as in R5b-3's own gate.

## Concerns

- `src/lib/database.types.ts` shows as modified in `git status` after gen:types, with no content diff (`git diff` empty; index and work
  tree both LF). Nothing was staged for it.
- Carried, unchanged: C200 (the change links and an email confirmation in the pack templates, m3), C201 (staff alerts by email or text, R5c,
  EN409), and the accepted round-1 notes (M6b/F10 the `timezone is null` guard survives as a race-only guard; F05 harmless; two moves in
  one second share a SEQUENCE; the quiet-hours check follows the database's clock, not the engine's injected one).
- The partner portal's hydration warnings (pre-existing, not R5b-3) are a candidate for C198's form clean-up.
