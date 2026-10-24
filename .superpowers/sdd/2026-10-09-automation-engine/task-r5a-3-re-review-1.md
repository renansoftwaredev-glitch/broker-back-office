# Task R5a-3 re-review 1 (fix round 1: 89252531..8ae51cf6, 10 commits, unpushed; Rulings EN386, EN387)

Reviewer: opus, 2026-10-24. Scope: review I1, EN386 (1)–(4), M1–M8; members read-only on appointments; no regression on the writers;
the edited `20261024031503_calendar_page.sql` (EN387: in place, unpushed). Read: the report's "Fix round 1", EN387, the fix package diff.
Outside it, each for a named risk: `engine_appointment_events` in 20261018184727 (newest body before this one), `engine_waits`/`step.ts`
`runRecordWait` (reminders after a revival), `lead_scoring` (what a second `appointment.booked` does), the member grants on contacts and
opportunities (the FK actions on appointments).

**Runs (lane 1, 553xx only; CPU 56%):** pgTAP `calendar_page` (62), `appointments`, `calendars`, `rls`, `schema`: **276/276**. Int
`calendars.test.ts` **10/10** (74 s). Unit `calendars/board`, `actions/appointments`, `actions/calendars`, `audit/labels` **44/44**. Live
catalog reads. One probe script: a single `do` block ending in `raise exception`, so nothing could commit (checked after: no `probe-r5a3%`
agency). No Playwright, no full suites, no server, no reset.

**Live catalog (after the implementer's reset):** `authenticated` holds only SELECT on `appointments`. It has no column INSERT or UPDATE.
The only remaining policy is `appointments_select`. `appointment_book` (11 args), `_status_set`, `_notes_set`, `_record`, `_move`, `_cancel`
and the private helpers `appointment_for_change`, `_for_member`, `_may_change`, `_taken`, `calendar_rule_broken`, `calendar_audit`,
`engine_appointment_events`, `appointment_alerts`: one signature each, owner postgres, SECURITY DEFINER, `search_path=""`; private ones
executable by postgres only; `appointment_record`, `_status_set`, `_notes_set` by authenticated only.

**Probe results (all rolled back):**
- **Q1:** A member deleting a deal clears the appointment's deal link (the FK set-null action runs as the table owner). A member deleting a contact removes its appointment by cascade. Both still work with members read-only on appointments.
- **Q2:** `appointment_record` accepts a visit that started 10 minutes ago and lasts 720 minutes. That visit ends in the future and holds the recorder's time (`appointment_taken` is true 3 h ahead). See m1.
- **Q3:** A service-role insert, as Calendly makes it, still emits `appointment.booked` once. A service-role booked → confirmed update, as SMS reply C makes it, still works and emits `appointment.confirmed` once.
- **Q4:** Cancelled → confirmed through `appointment_status_set` emits two events (`appointment.booked` and `appointment.confirmed`), writes two timeline lines ("booked again" and "marked confirmed") and sends one alert to the person.
- **Q5:** `appointment_record` with a deal that is not the client's gets 23503 from the composite FK.

---

## 1. Spec Compliance: ✅

| Item | Fixed | Test that fails without it |
|---|---|---|
| I1 members' direct DELETE | `revoke delete`, `drop policy appointments_delete` | `calendar_page`: no DELETE privilege; owner and staff delete 42501; `appointments`: outsider and owner delete 42501; `schema` matrix |
| EN386 (1) record a past visit | `appointment_record` (definer, aal2 via `require_client_access`, BK021, 5–720 min, the recorder's, completed, no calendar); the INSERT trigger now emits `appointment.booked` only for booked/confirmed; timeline line; audit `appointment.recorded` via `calendar_audit`; dialog on contact and deal pages | `calendar_page` record block (the row, **0 engine events**, the line, the audit row, BK021, 22023, CR020, 42501, grants); unit `recordVisit`; labels test; e2e (Filter swap, 0 events) |
| EN386 (2) revival emits | `engine_appointment_events` and `appointment_alerts` re-created from their newest bodies (verified line by line), plus a cancelled → booked/confirmed branch | `calendar_page`: `appointment.booked` = 2, the timeline line = 1, the person's alert = 1; e2e revival from the List panel (2 events) |
| EN386 (3) hide buttons | `mayChange` (one rule, mirrors `private.appointment_may_change` clause for clause) used by `getCalendarBoard` and, through `getAppointmentViewer`, by the contact and deal pages, which now read `calendar_id, assigned_user_id` | unit `mayChange` (6 cases); e2e: staff on a contact page see Mark on their calendar's, none on the owner's |
| EN386 (4) members' INSERT | `revoke insert` (takes the column grants), `appointments_insert` and `appointments_update` dropped | `calendar_page` privilege checks and insert 42501; `calendars.test.sql:171` and `appointments.test.sql` flipped to 42501; `rls`/`schema` matrices |
| M1 zone | "Free times on … (Central Time)", "Time (Central Time)", "When (Central Time)" | e2e labels; unit `zoneName` |
| M2 label in name | `freeLabel` "Book 2:00 PM" starts `freeName`; blocks show the whole name (CSS cut); agenda names start with the shown time | unit `freeName`/`appointmentName`/`agendaName`; e2e names |
| M3 focus after cancel | the panel stays on the cancelled appointment (`kept`), focus on its name; close falls back to the grid's tab stop | e2e (heading focused, Status "cancelled") |
| M4 24 px | cells 24 px, blocks `max(h - 2, 24)` | e2e: every `[data-col]` ≥ 24 px (see m2) |
| M5 caps and URL | every view reads cap + 1 and says so; ids in chunks of 200 | unit `chunk`, `countWords` (the data layer's use is not asserted: a revert of `getCalendarBoard` would pass; acceptable) |
| M6 BK022 | `appointment_for_member` raises BK022 with its own words | `calendar_page` 4 cases; unit words |
| M7 untested guards | cross-calendar taken; aal1 status and note | `calendar_page` (BK001 on the second calendar; BK006 × 2). By reading, a mutant that checks "taken" on the booked calendar only would book the second-calendar case, so `throws_ok` would fail. The report says the same mutant was killed. |
| M8 `open!` | Move's calendars fixed when it opens (`moveCalendars`); `moveOnly(open!)` gone | unit `moveCalendars` |
| M9 | accepted (EN387) | none needed |

**Every writer of appointments is now a definer or the service role:**
- **src:** The only `appointments` writes are `connectors/booking.ts` (Calendly and Cal.com: cancel, move, and an upsert that ignores duplicates) and `sms-inbound.ts` (reply C: booked → confirmed). Both use the service-role scoped db. Every page reads only.
- **SQL:** Every `insert`/`update public.appointments` is in a postgres-owned definer: `engine_appointments_sync`, `appointment_book`, `_move`, `_cancel`, `_status_set`, `_notes_set` and `_record`.
- **Engine:** The engine and SMS reply R write no status.
- **Deletes and FK actions:** No member path deletes. The FK actions from members' contact and deal deletes run as the owner (Q1).

**No regressions found:**
- **Manual booking:** booking from the contact and deal pages goes through `appointment_book` (int 10/10, including the deal link).
- **SMS C and Calendly:** both still work (Q3).
- **Google poll:** the poll is a definer and is unchanged.
- **Engine reminders:** a booked insert emits once (Q3). After a revival, a reminder wait whose time has passed goes through the engine's `passed` handling. A live earlier run blocks a second one under the default `after_end` re-entry.
- **Recorded visits:** a recorded visit emits nothing.
- **Revival:** it emits `appointment.booked`, a timeline line and the alert, once each (pgTAP).

⚠️ Could not verify:
- The e2e specs (calendar.spec 9/9 and the 83 + 43 the report lists) were not re-run, because Playwright was out of scope. M1, M3, M4 and EN386 (3) are proven by those e2e tests and by reading the code.
- The full int suite was not completed in the fix round: lane 2 held the lock, the machine was at 100% CPU, and six payment and deadline files timed out at 30 s, then passed alone (114/114). The merge gate's full int run is the check.
- The retaken screenshots were not reopened.

## 2. Strengths

- The table is now read-only for members, enforced by the database (grants and policies) and pinned by the `rls`/`schema` matrices. Every change goes through a checked definer. The FK actions still work.
- The trigger changes are copied from the newest bodies with only the new branches added. The INSERT rule ("emit booked only for an appointment that is on") closes the reminder risk for recorded visits without a new flag.
- `appointment_record` is tight: aal2, the contact must be the client's, the deal checked by the composite FK, only the recorder's own, title and notes through CR020. It is audit-logged by a postgres-owned definer, and the label and object page are added.
- `mayChange` makes one rule shared by the page, the board and the database, and its unit test mirrors the SQL clause for clause. BK022's words now match the rule.

## 3. Issues

### Critical
None.

### Important
None.

### Minor
- **m1. A "past visit" can still be going on.**
  - Where: `20261024031503_calendar_page.sql:504` checks only `p_starts_at >= now()`.
  - Effect: a visit that started 10 minutes ago can last 720 minutes (Q2), so a completed appointment ends up to 12 h ahead. It holds the recorder's time with no slot check. It also lists under "Upcoming" on the contact page, since that list sorts by `ends_at`.
  - Fix: refuse `p_starts_at + make_interval(mins => p_minutes) > now()` with BK021's words ("…has ended"), add the same rule to the zod refine and add a pgTAP case.
- **m2. A grown block can sit under the next one or under an invisible free cell.**
  - Where: `calendar-grid.tsx:153,201`. `lanes()` and `freeCells()` still use the real end (`start + 15` floor), while the block now draws 24 px (30 minutes).
  - Effect: two back-to-back 15-minute appointments share a lane and the second covers the first's lower half. A free cell at the next half hour (z-index 2, `opacity-0` but clickable) covers a short block's grown part, so a click there opens Book instead of the appointment. The e2e checks heights, not overlap.
  - Fix: feed `lanes()` and `freeCells()` the drawn end, `max(endMin, startMin + 30)`.
- **m3. The focus fallback after a close can land nowhere.**
  - Where: `calendar-board.tsx:65`.
  - Effect: at 390 the grid is `display:none`, so `[data-col][tabindex="0"]` matches a hidden button. `main h2` is not focusable (no `tabindex`), so focus still drops to `body` there. This only happens after Cancel, then Back on a phone.
  - Fix: pick the first visible agenda button, or give the range `h2` `tabIndex={-1}`.
- **m4. A revival scores the lead again.**
  - Effect: the second `appointment.booked` (EN386 (2)) also adds the "booked an appointment" points (`lead_scoring`: once per event). A cancel/revive loop adds 10 each time. Cancelled → confirmed also writes two lines (Q4).
  - Fix: emit the revival with `{"match": {"again": true}}`. Triggers with empty params still match it, and scoring can skip it.

## 4. Assessment

**Task quality:** Approved

**Reasoning:** I1, the four EN386 items and M1–M8 are each fixed with a test that fails without the fix. Members can only read appointments, every writer is a definer or the service role, the edited definers follow the rules, and no booking, SMS, Calendly, Google or reminder path regressed. The four minors are small and can ride with the next calendar task.
