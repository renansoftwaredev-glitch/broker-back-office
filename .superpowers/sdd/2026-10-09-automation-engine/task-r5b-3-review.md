# Task R5b-3 review: after booking (package 008157ff..fff03144, 7 commits)

1. **Spec Compliance:** ❌. Two gaps:
   - The embed's booked step breaks: its Reschedule and Cancel links open inside the frame, and those pages refuse to be framed (I1).
   - The booking rules step tells owners something that is not true (R1, the hint question).

   Everything else in the brief is built and works: the change links and their policy, one-time links, Add to calendar, the default
   booking page, the placeholders, redaction, the hold for Confirm new bookers, and quiet hours.

   ⚠️ Not verified:
   - Playwright was not run (EN292: lane 2 holds `e2e.lock`). I judged the e2e from its code.
   - The gate's counts.
   - The 27 screenshots.
   - X-Frame-Options plus `frame-ancestors *` in any browser other than Chromium.

## Evidence (lane 1 stack 553xx only; every probe and SQL mutant ran inside the pgTAP file's own `begin … rollback`)

- **pgTAP:**
  - `booking_after.test.sql`: **95/95**.
  - `booking_page.test.sql`: **99/99**. It uses the new `booking_page_book` signature.
- **Unit:** **111/111** in 7 files:
  - `tests/unit/booking/*`;
  - `redact`, `next-config`, `admin-client-guard`, `placeholders`, `actions/calendars`.
- **Int:** `booking-after.test.ts` **6/6**.
- **Grants and settings, read from the database:**
  - Each new public definer has one signature, `search_path=""`, and execute for service_role only. The exceptions are
    `booking_once_make` (authenticated) and `client_booking_path` (authenticated and service_role).
  - `booking_page_book` has exactly one signature: `(bigint, timestamptz, jsonb, text, jsonb, bytea, bytea)`.
  - `private.booking_change_of` and `private.booking_change_state` have no grants.
  - The `clients` `audit_settings` trigger has no column list, so `calendar_default_id` changes are audited.
- **Newest bodies.** I diffed each re-created function against its newest earlier definition:
  - `client_booking_slug`, `calendar_save`, `booking_page_view`, `booking_take`, `booking_page_book` and `redact_text`: 20261024223817.
  - `engine_appointment_events`: 20261024031503.

  Each diff contains only the described change: the two kept slugs; the four policy columns; the three view keys; the `lead`/else
  limit; the once hash and the hold; the four masks; the hold and its release. No earlier line is lost. `appointment_move`,
  `appointment_cancel` and `calendar_slots_for` are reused from their newest bodies, not re-created.
- **SQL mutants: 24. 21 killed, 3 survived** (see m2):

  | Group | Mutants | Result |
  |---|---|---|
  | `booking_change_state` (expiry, window, status, cancel switch) | S01–S03, S05 | killed |
  | `booking_change_state`: the reschedule check without `booking_page_open` | S04 | **survived** |
  | `booking_change_of` without its Deleted-client filter | S06 | **survived** |
  | `booking_change_view` without its Deleted-client filter | S07 | killed |
  | `booking_change_issue` without its client check | S08 | **survived** |
  | State checks of slots, take, cancel and move | S09–S12 | killed (S09, S11, S12 abort the file) |
  | `booking_once_make` member check | S13 | killed |
  | `booking_once_view`: used, and calendar turned off | S14–S15 | killed |
  | `booking_page_book` once checks: calendar, spend, expiry, used | S16–S19 | killed |
  | `client_booking_path` access | S20 | killed |
  | The `appointment.changed` hold | S21 | killed |
  | The `change` per-IP limit | S22 | killed |
  | The booker's zone in the view | S23 | killed |
  | `booking_once_make` on a calendar the page does not book | S24 | killed |

- **Embed-scope mutants, run through a scratch vitest alias** (no repo file edited). All three were killed by `next-config.test.ts`:
  - E1: the source without its look-ahead (2 tests fail);
  - E2: the embed rule moved before `/b/:path*` (the full rule list is pinned in order);
  - E3: the token pages given `EMBEDDED_BOOKING`.
- **TypeScript token-check mutants, run with the int file through an alias:**
  - T1 (`cancelOnPage` without `sameOrigin`): **killed** at line 144.
  - T2 (`moveOnPage` without the `reschedule === "open"` check) and T3 (`onceBookingView` ignoring `state`): survived. Both are
    redundant guards, because the database refuses anyway (`booking_change_move` answers `closed`; `booking_page_book` raises BK025).
- **Rolled-back probe of the hold** (fixtures from `booking_after.test.sql`). A held booking that is never confirmed:
  - emits no `appointment.booked` (0);
  - the customer cancels it: `appointment.cancelled` is emitted (**1**);
  - a second held booking is marked no-show: `appointment.no_show` is emitted (**1**);
  - `held` is still true. See m1.

## Strengths

- **Change links:**
  - The token is an HMAC with its own label (`b.<client>.<appointment>`), separate from `i.`, `e.`, `pay.`, `u`/`r` and
    `booking-load|`. The database keeps only the sha256.
  - Every action re-checks its own switch and window in SQL, with the appointment row locked.
  - The GET pages change nothing.
  - The cancel is a server-action POST with Next's Origin check plus the app's `sameOrigin` check (pinned by int).
  - Token pages keep `frame-ancestors 'none'`, DENY, `no-store` and `noindex`.
- **The move is safe:**
  - It goes through `appointment_move`, under the person's advisory lock (and the calendar-day lock when the calendar has a cap).
  - It re-checks with `calendar_slots_for`: availability, notice, the latest day, the cap, Google busy times.
  - `busyBeforeBooking` reads Google first, after the per-IP count. `admin-client-guard` pins that order.
  - The appointment's length and `timezone` are kept (pgTAP 26).
  - The lock order (row, then advisory) matches the staff move, so the two cannot deadlock.
- **One-time links:**
  - Random 32 bytes; the database keeps the hash.
  - Locked `for update` and spent inside the booking's own transaction. A failed booking leaves the link unspent.
  - The calendar comes from the link, whatever link parts are posted (int proves this).
- **No oracle:**
  - Unknown, used, expired, cancelled and Deleted-client links all give one page (e2e: identical text across t, confirm, cancel,
    reschedule and a short token).
  - Call shows only for a link the business made, which the spec allows.
  - The booking answer has the same shape for a honeypot bot (a random token whose links read expired).
- **The embed rule is narrow and pinned.** The full rule list is pinned in order, and Next's own path-to-regexp proves which paths each
  rule takes. The e2e books inside a cross-origin https frame with no cookie.
- **`{{business.booking_link}}` comes from one definer** (`client_booking_path`, members' own clients only), which load, one-off and run
  all read. The fallback to `clients.booking_url` is kept.
- **Redaction:** the twins are in the same order in SQL and TypeScript, with scheme, bare and encoded forms. A calendar's own `/b/` link
  stays.
- **The hold:** the confirmation and reminders wait for the confirmation (int), and the release emits `booked` exactly once, then
  `confirmed`.
- **The e2e is real:**
  - The reschedule is opened from a Los Angeles context and asserts Eastern. It would fail if the page used the client's zone or
    detected the visitor's zone.
  - axe runs from `newContext` pages.
  - The embed is proven inside a real cross-origin frame.

## Issues

### Required (the controller's hint question)

**R1: `allowRescheduleHint` is false today** (`src/lib/calendars/words.ts:24`). It says "Their confirmation and reminders link to a
page with this calendar's open times". No pack template carries the change links, so an owner who reads it expects messages that never
go out.

**My recommendation: do both, in this order.**
1. **Now, in this fix round: reword the hint** to what is true. For example:

   > "After booking, the customer's confirmation page links to a page with this calendar's open times. Add Reschedule link to a workflow's message to send it too."

   It is one string, with no pack change and no clash with lane 2.
2. **Next, as a small follow-up task once lane 2 is off the packs:** put the links into the shared "Appointment reminders" emails
   (the confirmation and the 3-day reminder). Bump packs one past feat, and pass Task 100's template lint. Two conditions:
   - **A rule that drops the sentence.** Like M8's `dropPayLinkSentence`, the change-link sentence must be dropped when no change
     is open for that appointment. The template is shared by every source: Calendly, Google and staff appointments have no
     calendar, and a calendar may have both switches off. Without the rule they would get a link that only says "call us".
   - **Texts unchanged.** The 24-hour text already says "Reply R to reschedule". A URL lengthens the text and raises carrier
     filtering risk.

   Then restore the hint's promise for emails.

This is right for owners because GHL's confirmations carry these links (D18). A customer who can reschedule from the email
reschedules instead of not showing up. The hint must not promise it before then.

### Critical

None.

### Important

**I1: inside the embed, the booked step's Reschedule and Cancel links are blocked.**
- **Where:** `src/components/booking/booking-flow.tsx`, `AfterBooking`: `<a href={links.reschedule}>` and `<a href={links.cancel}>`
  have no target.
- **Effect:**
  - In the iframe the links navigate the frame to `/b/reschedule/<token>` or `/b/cancel/<token>`.
  - `TOKEN_PAGES` sends `frame-ancestors 'none'` and `X-Frame-Options: DENY` there (rightly), so the browser shows "refused to
    connect".
  - Brief item 5 requires that "the page inside an iframe works". The e2e books in the frame but never clicks these links.
- **Fix:**
  - Add `target="_blank" rel="noopener"` to the two change links (the token pages must stay unframeable).
  - Add one e2e step to the embed test: click Reschedule in the frame, expect a new page at `/b/reschedule/` with "Pick a new day
    and time".

### Minor

**m1: a booking held for confirmation still emits its other events.**
- **Effect:**
  - `engine_appointment_events` holds only `appointment.booked` and `.changed`.
  - `appointment.cancelled`, `.no_show` and `.completed` still emit for a booking nobody confirmed (probe P3 and P4: 1 each).
  - The pack's `no_show_rebook` then texts or emails the typed phone or email: "we missed you…". Confirm new bookers exists to
    stop exactly that (EN368 amendment 2).
- **Related:** a held booking moved through its reschedule link keeps `booking_confirms.expires_at` at the old start.
  - Moved later, its confirmation link dies before the new visit.
  - Moved earlier, the link outlives the visit.
- **Fix:**
  - While `held`, emit no `appointment.*` event. The release already emits `booked`, then the status it turns to.
  - Move `expires_at` with the move: `least(new start, created + 14 days)`.
  - Add pgTAP pins for both.

**m2: three SQL mutants survive.** Each one shows a test that does not test what its name says.
- **S04** (`booking_change_state`'s reschedule ignores `booking_page_open`):
  - No test turns the calendar off under a live change link.
  - The page and `moveOnPage` are saved only by `bookingView` returning null.
  - Add: calendar inactive → `reschedule = 'closed'`, `cancel` still open.
- **S06** (`booking_change_of` without `c.deleted_at is null`):
  - pgTAP 57 and 58 use `chg-past`, whose visit has already started, so "expired" comes from the time, not from Deleted.
  - `cancelOnPage` has no `changeView` before it, so this filter is the only thing that stops a cancel of a Deleted client's future
    booking.
  - Add the probe with a future appointment.
- **S08** (`booking_change_issue` without its client check):
  - pgTAP 22, "not an appointment of that client", passes the contact id `pat` as an appointment id. It tests "no such appointment",
    never "another client's appointment".
  - Add a client-C appointment.

**m3: brief item 2 says "a confirmation email, and a text only with the transactional consent box … (a text that would land in quiet
hours waits; the email may go)".**
- **Effect:** the template sends one channel. A booker who ticks the box gets only the text, held until morning, and no email at once.
  Deviation 1 discloses this.
- **Fix:** fold "email always, text when consented" into R1's follow-up pack task. Until then the booked step is the only immediate
  confirmation.

**m4: EN368 amendment 3 is cited by the brief, but alerts by email or text per person's setting are not built.**
- **Effect:** book, move and cancel alert in the app only. The pack's "New booking alert" template (off by default) does not exist
  either.
- **Fix:** carry it, by ruling.

**m5: `{{business.booking_link}}` switches a client from its saved Connections link to the app's page as soon as any personal
calendar's page takes bookings.**
- **Effect:**
  - Example: a Calendly user who tries a calendar here.
  - Owners cannot choose the saved link while a calendar is bookable.
  - The no-show and rebook texts change destination silently.
- **Fix:** none needed in code; this is what the brief asked for. It needs a ruling. I recommend the report's proposal 2: "the
  booking link in Settings, Connections" as an explicit Default choice, and the default when `booking_url` is set.

**m6: a new booker's contact gets no time zone.**
- **Effect:**
  - `appointment_book` stores the booker's zone on the appointment only.
  - The gate's quiet hours fall back to the common New York–Los Angeles daytime window for US numbers.
  - For phones that need a zone (Hawaii, Alaska, territories, non-US), the gate refuses with ZN001 "Set this contact's time zone"
    instead of sending the confirmation.
  - The int test "waits through the booker's quiet hours" sets `contacts.timezone` by hand, so it does not show this.
- **Fix:** give a **new** contact the booker's zone (never a matched contact's), with a pgTAP pin.

**m7: a moved booking's calendar file has the same UID with no `SEQUENCE`.**
- **Effect:** apps that apply updates by UID and SEQUENCE (RFC 5546) may keep the old time, or ask which copy to keep.
- **Fix:** add `SEQUENCE:<seconds since epoch of the move>` (0 for the first file), plus a unit assertion.

## Report: deviations and concerns, one verdict each

**Deviations:**
1. The existing "Appointment reminders" is the confirmation, with no links in templates: **accepted for now.** Then R1 now, and the
   follow-up (with m3) later.
2. The hold covers `booked` and `changed`: **accepted, but incomplete.** See m1.
3. One HMAC token per appointment for both links: **accepted.** Its label is separate from every other kind, each action checks its
   own switch, and only the hash is kept.
4. Appointments with no calendar read "can no longer be changed online" with Call: **accepted.**
5. DENY stays beside `frame-ancestors *`: **accepted.** Under CSP 3, `frame-ancestors` wins; old browsers fail closed. The e2e proves
   Chromium.
6. "Google Calendar" is named: **accepted.** It is the customer's own app, it sits outside `BOOKING_WORDS`, and the link carries no
   token.
7. The cancel's success is the action's answer: **accepted.** A later visitor sees the same expired page.
8. A reschedule's calendar file keeps "At your address": **accepted** (low value; the view keeps no address).

**Concerns:**
- Staff alerts by email or text: **a carry, by ruling** (m4).
- Unconfirmed bookings get no reminders: **accepted** (it follows from deviation 2). The "Waiting for the customer to confirm" chip
  proposal becomes more useful.
- A changed link part breaks earlier embeds: **accepted**, as Copy link does. A redirect can come later.
- The fixed `min-height: 760px`: **accepted** for now. A host page may scroll inside the frame; a resize message can come later.
- The row lock while a change try is counted: **accepted.** It lasts one short transaction and uses the same lock order as the move.
- The reschedule hint: **R1.**
- `method="post"` on `/b/confirm`: **accepted.** No warning was seen. Fold it into C198's form clean-up.
- The embed e2e depends on Playwright's `local-network-access` permission: **accepted** (documented; a live app is public).

## Assessment

**Task quality:** Needs fixes

**Reasoning:**
- The security core is sound. The tokens are hashed and each action has its own scope; the database decides every change under locks;
  the token pages are unframeable, not indexed and not cached; the embed rule is pinned; definers have an empty `search_path` and one
  signature each; every re-created body is the newest. 21/24 SQL mutants and every embed mutant die.
- The fix round needs:
  - I1: the change links break in the embed, which is a headline feature;
  - R1: the hint promises links no message carries;
  - m1: the hold leaks the cancel and no-show events;
  - m2, m6 and m7, which are small.
- m3, m4 and m5 need rulings.

Counts: Critical 0 · Important 1 · Minor 7 · Required 1 (the hint).

---

# Re-review 1: fix round 1 (fff03144..f4b61a30, 5 commits; `task-r5b-3-fix-1-package.diff`)

Rulings applied: EN408 (R1 wording now; the email links come in C200), EN409 (m4 carried to R5c, C201), EN410 (the saved link stays
until a calendar is picked). m3 is carried to C200.

**Verdict: Needs fixes.** One item: n1, m6 is not closed in the default flow. Everything else asked is fixed and proven.

## Evidence (lane 1 stack 553xx; every probe and mutant ran inside the pgTAP file's own `begin … rollback`; no Playwright)

- **pgTAP:** `booking_after` **117/117**, `booking_page` 99/99. Regression check: `appointment_book` 49/49, `appointments` 47/47,
  `calendar_page` 68/68, `engine_gaps` 33/33.
- **Unit:** **143/143** in 13 files: `booking`, `calendars`, `actions/calendars`, `next-config`, `redact`, `placeholders`,
  `admin-client-guard`.
- **Int:** `booking-after` and `booking-page`, **16/16**.
- **SQL mutants, rebuilt from the edited migration:**

  | Mutant | What it removes | Result |
  |---|---|---|
  | S04 | the reschedule check of the calendar's page | **killed** (aborts the file) |
  | S06 | `booking_change_of`'s Deleted-client filter | **killed** (2 tests) |
  | S08 | `booking_change_issue`'s client check | **killed** (1 test) |
  | F01 | the hold guard on status events | killed |
  | F02 | the move of the link's expiry | killed |
  | F03 | the release only from `booked` | killed |
  | F04 | `booked again` after a release | killed |
  | F07 | the saved-link condition | killed |
  | F08 | "a calendar picked" changed to "any calendar" | killed |
  | F09 | the new-contact check | killed |
  | F11 | the zone-name check | killed |
  | F12 | the hold on `appointment.changed` | killed |
  | F05 | the expiry counted from `now()` instead of `created_at` | survived: the same value inside one transaction; harmless |
  | F06 | `booked again` while held: a held, cancelled booking set back to booked by staff | survived: n2 |
  | F10 | the `timezone is null` guard | survived: only matters in a same-instant race (the implementer's M6b); accepted |

- **The in-place edit is legitimate.** origin feat (a628175d) does not contain 20261025001057, and its only new migration since 008157ff
  (`20261024225552_business_audit_contract`) re-creates none of this migration's functions.
- **Bodies and grants:**
  - Every line removed from `engine_appointment_events` (base 20261024031503) and `booking_page_book` (base 20261024223817) comes
    back wrapped in its new guard.
  - The revoke and grant lines are kept.
  - In the database: one `booking_page_book` signature, `search_path=""` on all three functions, and the ACLs unchanged.
- **Rolled-back probe of m6:** with Started leads on (the default [A]), `booking_page_lead` made the contact first. The booking in
  `Pacific/Honolulu` then left `contacts.timezone` **null** (1 contact, its tag cleared).

## The questions

1. **R1: true now.** Both hints describe what really happens:
   - The booked step shows Reschedule or Cancel only as the calendar allows.
   - "Reschedule link" and "Cancel link" are the placeholders' labels.
   - The cancel ends the pack's reminders (its goal exits on `appointment.cancelled`).

   No pack is touched, as EN408 asked.
2. **I1: fixed and proven.**
   - `target="_blank" rel="noopener"` is on both links, and the token pages stay unframeable.
   - The embed e2e clicks Reschedule inside the cross-origin frame, then waits for the new page, its `/b/reschedule/<token>` address
     and "Pick a new day and time". Without the fix the click would load inside the frame and no new page would open, so the test is
     real.
3. **m1: right.**
   - While held, no `appointment.*` event is emitted: changed, cancelled, no_show, completed, and "booked again" (killed by F01, F12;
     the "booked again" case is untested, see n2). The timeline lines stay.
   - The release is right: a team's `confirmed` from any other status emits `appointment.booked` once (a plain one, so lead scoring
     counts it once), then `appointment.confirmed`. The "booked again" event is not added on top (F03, F04).
   - `least(new start, created_at + 14 days)` is exactly the rule the link was made with. It touches only unused links, and staff moves
     too.
4. **m5: right, per EN410.**
   - With a saved link and nothing picked: null (the saved link).
   - With a calendar picked: that calendar while its page takes bookings, else the saved link (never another calendar).
   - With no saved link: as before.
   - Preferences shows "Your saved link (calendly.com)" (the host, made on the server) and leaves out "The first calendar…". The hint
     is true, and the e2e pins it.
   - `clients.booking_url` is null or an https URL, so the site always parses.
5. **m6: the rule holds; the int test is real.**
   - The zone goes only on a contact the booking made, and only when it has none. A matched contact's zone is never written
     (pgTAP 107, 110).
   - The int test is real: without the fix the two zones are null and its first assertion fails.
   - But see n1: it books through `bookOnPage` directly, without the lead capture the page does first.
6. **m2: S04, S06 and S08 are all killed now.**
7. **m7: acceptable.**
   - SEQUENCE is 0 when booked, then the seconds from 2026-01-01 UTC (at least 1). It rises with every move.
   - It stays below 2^31 until 2094, which fits RFC 5545's integer.
   - Two moves in one second share a value, but their DTSTAMPs differ. Negligible.
8. **The in-place edit: fine.** See Evidence.
9. **The implementer's concerns:**
   - **The quiet-hours check ignores the engine's injected clock:** accepted. The gate judges by the database's clock, and in
     production the engine's clock is the wall clock. The test proves the hold by its time (9 AM in her stored zone, noon on a
     Sunday), not by a second send.
   - **A capture-made contact counts as matched:** **not accepted.** See n1.
   - **Two moves in one second:** accepted.
   - **A new tab on the calendar's own page too:** accepted (one rule, and the booked step stays on screen). Optional: a visually
     hidden "(opens in a new tab)".
10. **Regressions: none found** in the runs above.

## Findings

**n1 (Minor, blocks closing m6): a contact the page's lead capture made is treated as matched, so it never gets the booker's zone.**
- **Effect:**
  - Started leads is on by default [A], and the page saves the lead 800 ms after the phone or email field is left. That is before
    Book in almost every real booking.
  - So the usual new booker's contact still ends up with no zone. The send gate falls back to the shared New York–Los Angeles window,
    and refuses Hawaii, Alaska and non-US phones with ZN001.
  - Probe above: the booking in Honolulu left the zone null.
- **Fix:**
  - In `booking_page_book`, treat a contact the lead made as new for the zone:
    `v_new := v_contact is null or private.booking_lead_made(c.client_id, v_contact)`. Keep the `timezone is null` guard. This is the
    same "gets what it lacked" rule the booking already applies to that contact's names, phone and email.
  - Add a pgTAP pin: lead first, then the booking, then the zone is set.
  - Better still, make the int quiet-hours test call `leadOnPage` before `bookOnPage`, as the browser does.

**n2 (Minor test gap, not blocking): F06 survives.** Nothing tests that a held, cancelled booking set back to `booked` by staff emits no
"booked again". The code is right. Add one pgTAP line.
