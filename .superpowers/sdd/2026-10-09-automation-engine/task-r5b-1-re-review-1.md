1. **Spec Compliance:** ✅ (I1 and m2, m3, m5, m6 and m7 are fixed, each with a test that fails without it. m1 is fixed apart from two Health edge cases, R2. m4 is half fixed, R1. m8 carries as C191 per EN393.)

   ⚠️ What I could not verify:
   - The "fails without the fix" evidence for each fix. That is the implementer's claim. Here I checked that each test asserts exactly the fixed behaviour.
   - Google's live quota and range pages (no live calls). The quota figures below come from the repo: `task-22-verify.md` rows 18 and 19, verified against developers.google.com/workspace/calendar/api/guides/quota when Task 22 ran.
   - The full suites and e2e (not re-run).

   Re-run here on 553xx at acd60708 (the database is on the edited 20261024120147):
   - pgTAP google_busy (69), calendar_page, connection_disconnect, access and appointment_book: **242/242**.
   - Unit google-busy, calendar-wizard, calendars/busy, describe, google-calendar and admin-client-guard: **70/70**.
   - Int google-busy (11) and connectors-calendar (7, the regression check for the Calendar poll and the "Create a calendar event" step): **18/18**.

2. **Strengths.**
   - **I1:**
     - `readFreeBusy` marks a person "not seen" only when every error is `notFound`. Any other error, or a missing or unreadable entry, leaves that person out of the map, so `fetchBusy` skips them and their saved row stands.
     - A body with no `calendars` object, and an events.list page that is not an object with an array `items`, both raise `BUSY_ANSWER_INVALID`.
     - The int test covers the booking path (`internalError`, then an HTML 200) and the poll path. The unit test covers null, HTML, `[]`, `{}` and a bad `calendars`.
     - With m2's chunks each saved as it comes, a failure in a later chunk keeps every later window as saved. That is correct.
   - **m1:**
     - 403 `dailyLimitExceeded`, `quotaExceeded`, `rateLimitExceeded` and `userRateLimitExceeded` map to `CALENDAR_RATE_LIMIT`. `asSlowDown` turns that into a 429, which the engine treats as transient. A 5xx was already transient.
     - The int test drives each case through the real poll and checks that the scope and the saved hour are kept.
     - The shared `calendarError` is untouched, so the Calendar poll and the "Create a calendar event" step behave as before (connectors-calendar 7/7).
   - **m5:** `appointment_move` is re-created from its newest body (20261022200537; no later migration re-created it). The diff is only the BK023 block, the signature is the same, the grants are restated identically, and the no-overload and definer pins include it.
     - BK023 is gated to `role = authenticated`, to `google_busy_at`, to `not appointment_taken(..., p_id)` (the moved appointment is ignored), and to no broken calendar rule.
     - The service role still gets BK001 (tested).
     - `calendar_rule_broken` counts the moved appointment toward a daily cap, so a move on the same day at the cap falls back to BK001. That is conservative and harmless.
   - **m4 triggers:**
     - Both are definer functions with `search_path ''`, revoked from every role.
     - The connections trigger fires only on DELETE, or on an UPDATE that names `account_ref`, and acts only for google when the value actually changes. A status-only reconnect keeps the rows, as tested.
     - Members have no write grant on `connections`.
     - The person trigger deletes only the removed (client, user) pair, or that user across the agency's clients.
     - Neither trigger can be turned against another client's rows.
   - **m6:** `freshBusy` checks `client_powers.admin` or the caller's own `calendar_members` row, through the member's session, before any service-role or Google work. This is the same test `appointment_book` applies. The int test covers staff who are not on the calendar (CR007, no freeBusy request) and staff on their own calendar (the day is read first).
   - **m2/m3:**
     - The window is the longest `max_days_ahead` plus 1 day, read in back-to-back requests of at most 62 days. `engine_busy_save` accepts up to 63 days per request.
     - Events are read with `orderBy=startTime`, which the mock now enforces only together with `singleEvents`, as Google does.
     - The cap is logged by code only.
     - Each is int-tested at the boundary: two requests for 101 days, and the soonest event kept at the cap.
   - **m7:** each checkbox has `aria-describedby` pointing at its own line. A personal calendar's status is the select's hint. Both are pinned by a render test.

3. **Issues**

   **Critical:** none.

   **Important:** none.

   **Minor**

   - **R1. m4 is half fixed: the next poll restores what the person trigger deletes.**
     - Where: `supabase/migrations/20261024120147_google_busy.sql:505-506` (`engine_busy_people`), and `:542` (the `engine_busy_save` guard).
     - Who Google is asked about, and who may be saved, is anyone in the client's `calendar_members` or with a schedule there. Nothing checks that the person still reaches the client.
     - Nothing removes `calendar_members` or schedules when staff are unassigned or a member leaves the agency: there is no such trigger in any migration.
     - So within 5 minutes the poll asks Google about the removed person again and re-saves their row, readable by that client's members. The pgTAP test runs no poll, so it cannot see this.
     - Fix (one condition each, in the still-editable migration): add `and p_client_id in (select private.client_ids_of(p.user_id))` to `engine_busy_people`, and the same reach test to the `engine_busy_save` guard. Add one pgTAP test: after the unassignment, `engine_busy_people` omits the person and `engine_busy_save` skips them.
     - The root cause, staff who were unassigned staying on the client's calendars and still being offered for booking, is R5a's. It is worth a carry.
   - **R2. The m1 Health condition misses two cases.**
     - Where: migration `:85-87` (`google_busy_broken`).
     - (a) The busy scope is stripped by carry 8b, then the refresh token is revoked. The connection becomes `invalid` without the busy scope, so neither branch matches. The open problem resolves exactly when things got worse. Settings still shows "Fix this", because `busyOf` treats `invalid` as broken.
     - (b) An owner reconnects the same account and deliberately unticks busy times on Google's page. `account_ref` is unchanged, so the rows stay, and the client gets the Health problem and the daily email until busy times are granted again or Google is disconnected. The words are true, but the email cannot be stopped short of granting.
     - Fix for (a): use `(k.status = 'invalid' and (k.scopes @> busy or exists rows)) or (k.status = 'connected' and not k.scopes @> busy and exists rows)`.
     - Fix for (b): delete the client's rows when a reconnect grants fewer scopes than busy times need (in the callback, or in the connections trigger when `busy` leaves `scopes` through a callback write rather than through carry 8b), or accept it as rare.

   **Polling cost** (the coordinator's question). This is not a finding against the fix. My judgement: **it can be a carry, with a trigger.**
   - **The unit is per Google connection, not per person.** freeBusy batches up to 50 people per request. events.list runs only for the connected account's own calendar.
   - **Requests per poll** (every 5 minutes plus up to 1 minute of jitter, so at most 288 a day):
     - The existing Calendar sync: 1.
     - Busy times: for each 62-day chunk, ceil(people ÷ 50) freeBusy requests (usually 1), plus 1 to 10 events.list pages.
     - Booking and moving add 2 requests each.
   - **Requests per day per client:**
     - A default 60-day calendar is 61 days, so 1 chunk: about 2 requests per poll, plus the sync. That is about **864 a day per client**.
     - A 365-day calendar is 6 chunks: at least 12 requests per poll, plus the sync. That is about **3,744 a day per client**, and up to about 19,000 with a full own calendar.
   - **Quotas** (repo, `task-22-verify.md` rows 18 and 19; unverified today):
     - **600 per minute per user per project:** a worst-case poll bursts about 67 requests, so this is fine.
     - **10,000 per minute per project:** this binds only past about 3,800 connections at 13 requests per poll.
     - **1,000,000 per day per project:** Google calls this a "billing threshold" that cannot be raised, with billing details due later in 2026. **This is the binding limit:** about 1,150 clients if every calendar uses 60 days, about 270 if every calendar uses 365.
   - **Why it can wait:** Trifecta is at its first 5 to 10 clients, and 60 days is the default (one chunk).
   - **The carry:** before about 150 Google-connected clients, or when Google publishes the billing details, whichever comes first:
     - poll days 63 and later hourly instead of every 5 minutes (the booking-time read already re-reads the day before any booking);
     - reuse a sync token for the account's own calendar;
     - count Google Calendar requests per day, with a Health problem at 70 % of the daily threshold.

4. **Assessment**

   **Task quality:** Approved

   **Reasoning:** I1 is fixed properly on both paths, with real tests, and m1 to m7 hold, with no regression in the Calendar poll or the "Create a calendar event" step. `appointment_move` is a clean re-creation from its newest body. R1 (m4's person half, undone by the next poll) is a one-condition change in the still-editable migration, and I recommend it before merge. R2 and the polling cost can be carries.
