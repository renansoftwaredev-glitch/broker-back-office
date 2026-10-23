# R5 Calendars and booking pages — design (draft for Renan, 2026-10-22; Ruling EN359)

**Ask.**
- Renan, 2026-10-22: calendars and booking pages are "extremely important".
- Renan, 2026-10-19: his GHL Calendars screenshot shows the calendar types (personal, round robin, class booking, service menu), groups, rooms and equipment, preferences, availability and connections.
- GHL-PARITY §D (rows D1–D27, on `origin/docs/ghl-research`) gives GHL's behaviour and our "Better" test for each row. Where a row says Better, we build the better one.
- D3 (class booking) was SKIP in the parity study. Renan's checklist names it, so it is TAKE now.

**Today's code** (map of 2026-10-22):
- **The table:** `appointments` (client, contact, deal, title, start and end, status booked/confirmed/cancelled/no_show/completed, source, external_id). It has no calendar, staff, service, location or notes column.
- **Writers:** the manual "Book an appointment" form on the contact and deal pages; the Google poll (primary calendar only, `calendar.events` scope, no free/busy); the Calendly webhook; and SMS replies C and R.
- **The engine already has:**
  - triggers: booked, changed, no_show, completed, and cancelled (with late);
  - waits relative to `appointment.starts_at`, which move when the appointment moves;
  - conditions;
  - `{{appointment.when}}` and `{{business.booking_link}}` (`clients.booking_url`);
  - templates: `appointment_reminders`, `no_show_rebook`, `second_visit_rebook`, `late_cancel_refill`.
- **Missing:** no calendar page, no availability, no slots, no services (no pack lists them), and no public booking page.
- **Reused:**
  - business hours (`client_business_hours`), closed days and time zones (client, location, contact);
  - consents with evidence (the partner-referral pattern);
  - the public-link pattern (hashed 43-character tokens, the proxy exclusion, PRIVATE_LINK headers, `perMinute`, POST-only changes);
  - deposits (`deposit_percent_bp`, state caps, `payment.create_link`).

## Phases (each ships on its own)

| Phase | What | GHL rows |
|---|---|---|
| **R5a** | Calendars, availability, services, the slot engine, the in-app Calendar page, and booking from the record | D1, D2 (data), D5, D9, D10, D13, D23 |
| **R5b** | Public booking page and embed: one-time links, intake form with partial lead, two consent boxes, cancel/reschedule links, confirmations | D12, D14, D15, D17, D18 |
| **R5c** | Round robin, groups, class booking, Google busy blocking, and video links | D2, D3, D7, D20, D22 |
| **R5d** | Paid bookings and deposits, recurring series, rooms and equipment, collective calendars, custom statuses | D4, D6, D11, D19, D23 |
| Later | Outlook, Calendly cancel sync, booking from Google/ads, guests | D16, D20 (Outlook), D21, D27 |

## R5a — calendars, availability, services, slots

**Data** (one migration per task, each made with `npx supabase migration new … </dev/null`):
- **`calendars`:** client_id; name; slug, unique per client; type (`personal` | `round_robin` | `class` | `service_menu`; the type is set now, while round robin, class and service-menu booking ship in R5c); owner_user_id (personal); description; duration_min; slot_interval_min; buffer_before_min; buffer_after_min; min_notice_min; max_days_ahead; daily_cap; location_kind (`in_person` | `phone` | `video` | `customer_address`) and location_text; active; color; group_id (R5c).
- **`calendar_members`:** calendar_id, user_id, priority, daily_max. Used for round robin; a personal calendar has one member.
- **`availability_schedules`:** a reusable weekly schedule (D10), owned by a person or by the client, with time zone. Its rows are in **`availability_rules`** (weekday, start, end).
- **`availability_overrides`:** date, closed or custom hours, with an optional "every 2 weeks" and season ranges, which is the D9 Better. Client closed days block every calendar, and that is the same list the send gate reads (D10 Better).
- **`services`:** client_id, name, duration_min, price_cents (null means free), deposit rule, active, sort. The service menu (D5) and paid bookings (R5d) both use it. **Packs gain a `services` array**, seeded like snippets: HVAC "Diagnostic visit 60 min", law "Free consultation 30 min", and so on [A], each passing claimProblems.
- **`appointments` gains:** calendar_id, assigned_user_id, service_id, location_text, notes, timezone (the booker's), booked_via (`staff` | `booking_page` | `ai` | …), cancel_reason. Statuses stay; custom statuses come in R5d (D23).
- **RLS:** members read. Owners and admins manage calendars and services; staff manage their own personal calendar and availability (EN pattern "staff see My …").
- **Slot engine:** `calendar_slots(p_calendar, p_from, p_to, p_tz)` in SQL, security definer in `private` with a public invoker wrapper for members, and a service-role entry for the public page. It returns free start times:
  - inside each member's availability, minus overrides and client closed days;
  - minus existing non-cancelled appointments of that member, plus buffers;
  - honouring min notice, max days ahead and the daily cap;
  - stepping by the slot interval;
  - in the asked time zone.
  - It also returns why a day has no slots ("Ana is off Tuesdays", "Fully booked"), which is the D4 Better reused.
  - It is pure and deterministic, and tested heavily in pgTAP, including DST days.
- **Booking:** `appointment_book(p_calendar, p_start, p_contact | new contact fields, p_service, p_member?, p_source)`.
  - It locks the member's day (an advisory lock on member and date), re-checks the slot, and inserts. Two people booking the last slot get one booked and one "That time was just taken; here are the next ones".
  - It emits `appointment.booked` through the existing engine events, so the reminders templates work unchanged.

**In-app screens:**
- **Calendar** (client menu, under Customers, before Conversations):
  - Day, Week and Month views of appointments, filtered by calendar and by person, in the client's time zone.
  - Clicking a free time books it; clicking an appointment opens it (status, move, cancel, notes, the contact and deal).
  - A list view has filters, like GHL's appointment list.
  - It works at 390 px: an agenda list on a phone.
- **Settings → Calendars**, like GHL's list:
  - name with a copyable link, type, duration, status, updated date, and actions (Edit, Copy link, Copy embed, menu);
  - filters for status, type and owner, and search;
  - New calendar: pick a type, then 3 short steps (details, availability, booking rules).
  - Tabs: Calendars, Services, Availability (schedules), Preferences (default time zone, week start, slot interval default).
- **Booking from the record (D13):** the contact page, deal page and Conversations thread get "Book" (a calendar picker, then the slots), which replaces the free-time form. The appointment links to the deal.

## R5b — public booking page

- `/b/<client-slug>/<calendar-slug>` for a calendar's public link, plus `/b/t/<token>` for one-time links (D12) that expire after one booking or N days.
  - Both are in the (public) group with PRIVATE_LINK headers minus noindex, because booking pages may be indexed (a per-calendar switch, default noindex [A]).
  - Rate limit per IP.
  - A POST-only booking that re-checks the slot through `appointment_book`.
- **The page:**
  - business name and logo;
  - service and duration, with price if any;
  - a month picker with available days;
  - slots in the **visitor's** time zone, with the zone shown and changeable;
  - then the intake form: name, phone, email, plus calendar-specific questions from the pack's fields.
  - It meets WCAG 2.2 AA at 375 px (the D12 Better), and the keyboard picks dates and slots.
- **Partial lead (D14 Better):** once a valid phone or email is typed and the field is left, a debounced POST saves a contact marked "Started a booking", with no consent and no messages. The team sees it as a lead with a task, per the calendar's switch, default on [A].
- **Consent (D15):** two separate unticked boxes, transactional reminders and marketing, with the pack's wording. Each ticked box writes a `consents` row with evidence (wording sha256, IP, user agent, time), which the send gate reads. Reminders need the transactional box, or go by email only.
- **After booking:** a confirmation page with "Add to calendar" (.ics and a Google link), plus a confirmation email and text through the existing templates, honouring quiet hours.
  - **Cancel and reschedule links** (signed tokens) obey the calendar's policy: allowed until N hours before [A]. Past the window, the custom message and the business's Call button show (D18 Better).
- **Embed:** "Copy embed code" gives an iframe snippet, plus the CSP `frame-ancestors` for embeds on `/b/` only, any origin, because clients embed on their own sites. It never applies to the private links.
- `{{business.booking_link}}` points to the client's default calendar.

## R5c — team and connections

- **Round robin (D2):** availability mode (by priority) or equal mode (count per appointment, kept when a member joins, per-person daily max), plus a manual reassign.
- **Groups (D7):** one link where the visitor picks the service or person first.
- **Class booking (D3, Renan):** seats per slot; each attendee is their own appointment row linked to the session; individual cancel.
- **Google busy blocking (D20):**
  - add the `calendar.freebusy` scope (or `calendar.readonly`); Renan reconnects Google once;
  - busy external events block slots;
  - a broken connection shows a "Fix this" banner and emails the owner;
  - bookings already write to the primary calendar.
- **Video links (D22):** Google Meet via conferenceData when the location is video and Google is connected, included in every reminder.

## R5d — money and extras

- **Paid bookings (D19):**
  - a price or deposit per service;
  - the booking stays "Pending payment" until the Stripe or Authorize.net link is paid (existing providers), then confirms; unpaid ones release after N minutes [A];
  - the balance invoice goes out by itself after the appointment is completed (D19 Better);
  - state deposit caps apply;
  - never charge twice (EN230).
- **Recurring series (D11):** daily, weekly, every N weeks or months, open-ended allowed, with bulk cancel and reschedule, and reminders per occurrence.
- **Rooms and equipment (D6):** resources booked with the member, so neither is double-booked; they can be trucks for HVAC.
- **Collective (D4):** two or more people at once.
- **Custom statuses (D23).**

## Amendments after self-review (2026-10-22, Ruling EN368)

1. **Google busy blocking moves into R5b,** before the public page goes live. The freebusy scope and the reconnect come with it. Until a person's Google is connected, the page offers only their in-app availability, and Settings says so plainly. R5c keeps only round robin, groups, class and Meet links.
2. **Anti-spam on `/b/`:**
   - a honeypot field;
   - a minimum time from page load to submit (3 s [A]);
   - a per-IP limit and a per-calendar daily cap on bookings and on partial leads (50 a day [A]), counted in the database, not in memory, so every server shares them;
   - a booking from a contact with no other history gets a confirmation link by text or email when the calendar's "Confirm new bookers" switch is on (default off [A]);
   - Health raises a "Booking spike" problem when a calendar exceeds 5× its 7-day average [A].
3. **Staff alerts:** a new booking, cancel or reschedule notifies the assigned person, in-app always, and by email or text per person's setting (EN pattern "My calls"), through `notification_add` and the send gate. The pack templates also get "New booking alert" (switched off by default).
4. **Contact matching without leaks:**
   - a booking matches an existing contact by phone or email inside the client only;
   - the page never shows, prefills or confirms anything about an existing contact;
   - a match only adds the appointment and a timeline note, never overwrites name, phone or email (staff see "Booked with details that differ: …" and choose);
   - the consent boxes always write new rows;
   - unknown, matched and new bookers get the same responses (no oracle).
5. **Plan gating and speed:**
   - the `calendar` module turns live and core like Conversations (EN260 pattern; GHL has calendars on every plan);
   - indexes: `appointments (client_id, assigned_user_id, starts_at)` where status is not cancelled, `(calendar_id, starts_at)`, `availability_rules (schedule_id, weekday)`;
   - the slot function is bounded (at most 62 days per call [A]) and shown with EXPLAIN on a 50k-appointment seed;
   - the public page caches nothing that could leak and re-checks at booking.

## Rules

- Every message goes through the send gate and quiet hours.
- No AI or tool names in client text.
- Money is integer cents and gated.
- No oracle on public tokens: an unknown token, an expired token and another client's token all get the same "This link has expired" page with a Call button when known.
- Packs bump one past feat's version when services are added.
- Funding: no booking texts about offers.
- Credit repair stays on hold.
- Lawyer packet (not a gate): the consent wording, and recording the booker's IP.

## Testing

- pgTAP for the slot engine: hours, overrides, DST, buffers, notice, caps, closed days, and two bookings racing for the last slot. Also RLS on every table and the no-oracle token answers.
- Integration for booking through the public route, the partial lead, consent rows, and the engine `appointment.booked` firing the reminders.
- e2e for the Calendar views at 1440 and 390, Settings → Calendars, booking from a contact, and the public page booking (with axe, at 375, keyboard only).
- Mocks first for the Calendar page, Settings → Calendars and the public page.
