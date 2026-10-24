# Merge gate: Task R5a-3 (the Calendar page and Book from a record)

Lane 1, `feat/automation-engine`, stack `AI_CRM_Platform_Engine` (553xx), app on 3100. Lane 2's C172 probes held `Worktrees\e2e.lock` from
02:59 to 06:26; this merge waited, then held the lock (holder "lane 1 merge R5a-3") from 06:26:46 to 07:47:49 (2026-10-24, local time),
removed after.

**Status: gate run in full, every step green; PUSHED.** `origin/feat/automation-engine` bab3d9d2 → **97ecfdfe** (fast-forward, 25 commits);
backup branch `origin/feat/lane1-r5a3` = 97ecfdfe (new). No force push, nothing to main.

## Fix round 2 first (Ruling EN388, Part A)

m1, m4 (628b2120), m2 (d531403c), m3 (98fd1a2a, 97ecfdfe): see task-r5a-3-report.md "Fix round 2". 97ecfdfe was made under the lock after
the rebase: the m3 e2e test showed the round-1 fallback and the first m3 change both fail (the cancelled row was still on screen until the
page was read again), and one keyboard-test run showed Book not opening right after an Escape (the closed dialog reused). Fixed, then
calendar.spec 9 / 9 (CPU 25% at the sample). That run was before the gate's own db reset; the gate restarted from the reset afterwards.

## Rebase

Local head 0dae7f16 (24 commits on 5cdb1d39, the controller's two ledger commits e9563841 and 507076cb included) rebased onto
`origin/feat/automation-engine` **bab3d9d2** (Audit B and zod 4.6.7). No ledger conflict (the ledger commits applied cleanly).
Code conflicts, each resolved by keeping both sides:

| Commit | File | Resolution |
|---|---|---|
| 348802ee feat(nav) | `src/lib/nav.ts` | imports: feat's `Ban`, `ScanSearch` and R5a-3's `CalendarDays`; Customers: Contacts, Deals, feat's Audits (ai-agency account only), then Calendar, Conversations, Reviews (Calendar stays right before Conversations, as briefed) |
| 348802ee | `tests/unit/nav.test.ts` | both tests kept; feat's Audits test now expects `["Contacts", "Deals", "Audits", "Calendar", "Conversations", "Reviews"]` (one word added) |
| fa6fb5d4 feat(calendars) | `src/lib/actions/common.ts` | `CODE_MESSAGES`: BK014–BK020 after BK013, then feat's BA001–BA005 |
| 55592634 fix(db) I1 | `supabase/tests/schema.test.sql` | read-only table list: feat's seven `business_audit*` tables and `appointments`; the description joins both ("…, the calendars tables (…, appointments) and the audit tables (…)") |
| 8aec203b fix(db) EN386 (4) | `supabase/tests/rls.test.sql` | the SELECT-only policy list: feat's `business_audit*` tables and `appointments` |
| 0b60c04d fix(calendars) M6 | `src/lib/actions/common.ts` | BK021, BK022 after BK020, then BA001–BA005 |
| d4d4b693 feat(calendars) EN386 (1) | `tests/unit/audit/labels.test.ts` | `CODES`: feat's `business_audit.deleted`, `audit_optout.added/removed` and `appointment.recorded` |

`src/lib/audit/labels.ts` and `src/lib/database.types.ts` merged without a conflict; `gen:types` after the reset shows no diff.

| Old | New | Subject (short) |
|---|---|---|
| c164272c | b862d704 | chore(sdd): R5a-3 brief |
| bdefb869 | 7d379ebf | feat(db): status through a checked function, staff calendars, Book anyway reasons |
| 348802ee | cfec4c8b | feat(nav): Calendar — conflict above |
| fa6fb5d4 | 64fac616 | feat(calendars): Book dialog on the records — conflict above |
| f9e5a83d | e60d4919 | feat(calendars): the Calendar page |
| c68732b3 | 8120a978 | fix(calendars): Book anyway button, focus, spaces |
| 67632e24 | 81b1171e | test(e2e): calendar.spec 9 |
| 89252531 | cc764e82 | test(e2e): design pin, keyboard wait |
| 9aaac9ae | cec36304 | chore(sdd): R5a-3 built |
| 55592634 | 1aa811cb | fix(db): I1 — conflict above |
| 8aec203b | 3549459c | fix(db): EN386 (4) — conflict above |
| 694bf9f7 | d5171bb5 | fix(db): EN386 (2) |
| 0b60c04d | 2b201600 | fix(calendars): M6 — conflict above |
| 56976114 | 874480e6 | test(db): M7 |
| d4d4b693 | df9b8b92 | feat(calendars): EN386 (1) — conflict above |
| 3f85bfa0 | c7b99d3d | fix(calendars): EN386 (3) |
| 16bede4b | de3831b5 | fix(calendars): M1 |
| 1b5679f4 | 3818c6c3 | fix(calendars): M2, M3, M4, M5, M8 |
| 8ae51cf6 | a4294e36 | test(e2e): fix round 1 |
| e9563841 | 0b4135b5 | chore(sdd): reviewed, rulings EN387, EN388 |
| 507076cb | 1f9bc736 | chore(sdd): screenshots retaken |
| dda7af0f | 628b2120 | fix(db): fix round 2 m1, m4 |
| 602c7e0e | d531403c | fix(calendars): fix round 2 m2 |
| 0dae7f16 | 98fd1a2a | fix(calendars): fix round 2 m3 |
| — | 97ecfdfe | fix(calendars): fix round 2 m3 follow-up, the reopen race (after the rebase) |

## Migrations

R5a-3's one migration, `20261024031503_calendar_page.sql`, sorts after feat's newest, `20261024013922_business_audit_claim_skip_locked.sql`
(Audit B added 20261024010100 to 20261024013922). **Not re-stamped.**

Re-created functions checked: feat's seven new migrations (all `business_audit*`) create none of `appointment_book`, `appointment_for_change`,
`private.engine_appointment_events`, `private.appointment_alerts`, `private.apply_scoring`, `private.calendar_audit`, and touch no
appointments grant or policy (grep of each file). So every R5a-3 body is still copied from the newest one. **No fix commit.**

`db reset --local` applied every migration through `20261024031503` with no error.

## Gate (each step once, in order, on 97ecfdfe after npm ci)

| Step | Result |
|---|---|
| npm ci | done after the rebase (zod 4.6.7, parse5) |
| db reset, seed:packs, demo:seed | done (06:41 to 06:42; "Seeded 14 new pack(s)"; demo workspace 6 clients, 162 contacts, 159 deals, 155 tasks) |
| test:db | **PASS, 157 files, 7,584 tests** (194 s) |
| unit | **6,138 / 6,138, 278 files** (the EN385 draft.test load timeout did not fire) |
| int | **875 / 875, 83 files** (06:45:59 to 07:04:57). C180, C184 did not fire |
| typecheck | clean |
| lint | 0 errors, 2 warnings (the `.superpowers/.../mock-src` ones) |
| build | OK (Next.js 16.4.2, Turbopack, compiled in 10.5 s) |
| gen:types | no diff (git listed the file by line endings only; restored with checkout) |
| WHOLE e2e | **451 passed, 0 failed, 0 did not run, 39.3 min** (07:06:32 to 07:45:51). No known flake fired |
| npm audit --omit=dev | **0 vulnerabilities** |
| demo:reset | done |

No step failed, so no failure needed CPU or alone-run evidence (CPU 25% at 06:3x, before the gate).

Screenshots for fix round 2 retaken after the rebase with the temporary spec (deleted again), left **uncommitted** for the controller:
appointment-1440, book-anyway-1440, record-visit-1440, week-1440 changed on disk; the rest unchanged.

## Push

EN381's condition met (every step green, audit 0):

- `git push origin feat/automation-engine`: bab3d9d2..97ecfdfe, fast-forward.
- `git push origin HEAD:refs/heads/feat/lane1-r5a3`: new branch at 97ecfdfe.

Not pushed: main, any force. No `.superpowers` file committed by this merge (the report, task-r5a-3-report.md's "Fix round 2" and the four
screenshots are left in the tree).
