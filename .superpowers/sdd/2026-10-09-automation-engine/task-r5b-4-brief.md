### Task R5b-4: Google write-back for app bookings (LANE 1; Ruling EN392; spec R5b)

**Why.** GHL puts app bookings on the staff member's Google calendar, and the spec assumed it. Without it, staff who live in Google never see bookings made in the app (EN392).

**Builds on:**
- R5b-1, Google busy times: the per-CLIENT Google connection, tokens in Vault `conn_google_<client>`, `googleAccessToken`, the poll and its `events.list`, the scopes, and the carry-8b scope-loss rules. Read `task-r5b-1-report.md` (its "What exists" table) and its review.
- R5a-1/2/3 and R5b-2/3: appointments, `appointment_book`/`_move`/`_cancel`, the booking page, and change links.

**Model (today):** one Google connection per client (R5b-1). Per-person connections are R5c (EN392).
- So write-back writes to the client's connected Google account's **primary** calendar, and only when that connection has the `calendar.events` scope.
- When the person booked is the connected account's owner (`account_ref` email = the member's sign-in email), the event is theirs.
- For any other member, Ruling EN412: still write to the connected primary calendar, with the person's name in the title ("<service> — <person> — <contact first name>"), and add the member's sign-in email as an attendee **only if the owner turns that on** in Preferences ("Invite the person booked to the Google event", off by default). An attendee invite sends Google's own email to staff — cost: until R5c, every staff booking lands on one shared calendar.

**Do:**
1. **Create.** After an app booking commits (in-app Book, booking page, one-time link, reschedule-as-new if that path exists), insert the Google event through an engine job, never inside the booking transaction.
   - Use `events.insert` on `primary`: summary as above, start and end in the appointment's zone, the location when the service has one, and a description with the contact's first name, the service and a link back to the appointment in the app (`appUrl`). No contact phone, email or notes go to Google: privacy, and Google is outside our redaction.
   - Store `appointments.google_event_id` and `google_synced_at`.
   - Use an idempotency key so a retry never makes two events. Google supports a client-supplied event `id` (base32hex, 5–1024 characters). Check this on Google's docs first and record the URL. Derive the id from the appointment id with a fixed prefix.
2. **Move:** `events.patch` (start and end) on the stored id. **Cancel:** `events.delete`, or mark it cancelled. Use whichever Google's docs say keeps attendees informed, and say which.
3. **The poll must not re-import our own events.** R5b-1's `events.list` imports Google events as appointments, or as busy times. An event we wrote (by id prefix, or `extendedProperties.private.trifecta_appointment_id`) is skipped as an import and never counted as busy against its own appointment. Test both.
4. **Failure handling** (the engine's retry rules):
   - 401 or 403 take only the events write permission away, per carry 8b; they never disconnect the whole connection and never block the booking.
   - 404 on patch or delete means it is gone: clear the stored id.
   - 409 on insert (the id already exists) is success.
   - 429 and 5xx retry with backoff.
   - A booking never waits on Google, and never fails because of Google.
5. **No scope:** the connection lacks `calendar.events`, or the client has no Google connection. Write-back is off, and Settings → Calendars says so in words ("Bookings are not added to Google Calendar: connect Google with calendar access"), with the same Fix banner pattern as R5b-1.
6. **Demo agencies** never call Google; record "demo: not synced".
7. **The Preferences toggle** "Invite the person booked to the Google event" (EN412), off by default.

**Data:** one migration (`npx supabase migration new google_write_back </dev/null`):
- `appointments.google_event_id text`, `google_synced_at timestamptz`, and a sync status of `pending`, `synced`, `failed` or `off`, plus the job's queue in the engine's existing pattern;
- the client preference column;
- re-create any function you change from its NEWEST body, with grants restated (`appointment_book`/`_move`/`_cancel` only if needed; prefer an AFTER trigger that enqueues);
- no overloads.

**Rules:**
- Google calls only through the existing Calendar connector code and the Calendar mock (extend the mock with `events.insert`, `patch` and `delete`, real paths and bodies, and 404 for anything else).
- Every address through `appUrl`. Tokens are read for one call and never logged.
- The admin-client guard pins any new service-role use.
- No AI or tool names in client-facing words; "Google Calendar" is a product name, as R5b-1 uses it.
- Use TDD. Verify-first: check Google's Calendar API docs for insert (client-supplied `id` rules), patch, delete, `extendedProperties`, `sendUpdates`, and the error codes. Record the URLs.
- EN292: every full suite and every Playwright run takes `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`.
- Never `git add -A`. Never stage `.superpowers/` or `client-audits/`.

**Tests:**
- Unit: the event body (no contact PII, the zone, the title words) and the id derivation.
- pgTAP: the enqueue trigger on book, move and cancel; no enqueue for demo agencies or without the scope; RLS on any new table.
- Integration against the Calendar mock:
  - book → one insert with our id; a retry → still one;
  - move → patch; cancel → delete;
  - a 409 on insert is success; a 404 on patch clears the id; a 403 removes only the write permission;
  - the poll skips our own event as an import and as busy time.
- e2e: Settings → Calendars shows the write-back status words; a booking in the app shows "Added to Google Calendar" on the appointment after the job runs (mock).

**Gate, run each once:**
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int (verbose to a file)
- typecheck
- lint
- build
- gen:types
- the e2e specs for google-busy, booking-page, booking-after, calendar-settings and calendar
- demo:reset

**Report:** LEDGER\task-r5b-4-report.md, with the Google doc URLs, the commits, the counts, and what still needs a real-Google check (go-live §12).
