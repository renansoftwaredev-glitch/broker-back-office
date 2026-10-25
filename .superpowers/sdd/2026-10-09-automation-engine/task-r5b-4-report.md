# Task R5b-4 report: app bookings written to Google Calendar

Lane 1, `feat/automation-engine`. Built from BASE d3e0ca93, then rebased (as the coordinator asked) onto origin 1a5195c6 (C200 + C198)
and then onto origin f2b08748 (a spike script and a `tsconfig.json` exclude only); both rebases were clean. Migration
`supabase/migrations/20261025172501_google_write_back.sql` (made with `npx supabase migration new google_write_back </dev/null`); it sorts
after C200's `20261025104843_booking_change_states.sql`. Not pushed.

Status: **DONE_WITH_CONCERNS** (concerns at the end; none blocks the merge).

## Commits (on f2b08748)

| Commit | What |
|---|---|
| c40cb863 | feat(db): the migration, pgTAP `google_write_back.test.sql` (48), generated types |
| f816bf3d | feat(engine): `googleWrites` in the engine tick, `writeAppointment` / `eventBody` / `writtenId` / `writeError` in the Calendar connector, the poll and busy times leaving our events out, `CALENDAR_WRITE_403` (carry 8b), the Calendar mock's `events.patch` and `events.delete`, unit and integration tests; Task 22's step int test counts the step's own events |
| e04d789a | feat(calendars): Settings → Calendars words and banner, the Preferences invite checkbox, the appointment's Google line, `?open=` on the Calendar, unit and e2e |
| c765bb5a | docs(go-live): the real-Google checks (section 12 (c)); the Google card's sentence |
| c1a4cf6b | fix(db): a visit recorded after it happened (`appointment_record`, completed) is never written (self-review; migration edited in place, unpushed); pgTAP 49 |
| ebfa4714 | test(engine): `polls.test.ts` pins `google_events_claim` among the tick's cross-client calls (found by the focused unit run) |

31 files, +1,392 / −42.

## Google's documentation (read 2026-10-25)

| What | URL | What it says (as used) |
|---|---|---|
| events.insert | https://developers.google.com/workspace/calendar/api/v3/reference/events/insert (last updated 2026-07-07) | POST `/calendar/v3/calendars/{calendarId}/events`. A client-supplied `id`: "characters allowed in the ID are those used in base32hex encoding, i.e. lowercase letters a-v and digits 0-9", 5 to 1024 characters, "unique per calendar"; Google "cannot guarantee that ID collisions will be detected at event creation time". `sendUpdates`: `all`, `externalOnly`, `none`. `start`/`end.dateTime` needs an offset unless `timeZone` is given. Scope `calendar.events` accepted. |
| events.patch | https://developers.google.com/workspace/calendar/api/v3/reference/events/patch (2026-07-01) | PATCH `.../events/{eventId}`; "Fields that you don't specify in the request remain unchanged"; "Array fields, if specified, overwrite the existing arrays". `sendUpdates` as insert. |
| events.delete | https://developers.google.com/workspace/calendar/api/v3/reference/events/delete (2026-05-12) | DELETE `.../events/{eventId}`, empty body on success. `sendUpdates` `all` / `externalOnly` / `none` decides which guests are notified of the deletion. |
| Event resource | https://developers.google.com/workspace/calendar/api/v3/reference/events (2026-07-07) | `status` `cancelled` = deleted; deleted events are only guaranteed to keep `id`; "On the organizer's calendar, cancelled events continue to expose event details" and can be undeleted. |
| Extended properties | https://developers.google.com/workspace/calendar/api/guides/extended-properties (2026-09-11) | `private` properties live on this calendar's copy only; keys up to 44 characters, values up to 1024; 300 properties, 32 kB. |
| Errors | https://developers.google.com/workspace/calendar/api/guides/errors (2026-09-11) | 401 invalid credentials; 403 `userRateLimitExceeded` / `rateLimitExceeded` (also as 429; back off) / `quotaExceeded`; 404 not found (never existed, or no access to the calendar); 409 `duplicate` "The requested identifier already exists"; 410 `deleted` "Resource has been deleted" when deleting an event already deleted ("No further action is needed"); 429; 500 (back off). `dailyLimitExceeded` and `insufficientPermissions` are not on the page (R5b-1 treats them already). |

**Cancel: delete or mark cancelled?** The delete page documents `sendUpdates` for the deletion itself ("Notifications are sent to all guests"),
so `events.delete` with `sendUpdates` keeps a guest informed. The app deletes (`sendUpdates=all` only when the person booked is a guest).

## What was built

### The design in one paragraph

An AFTER trigger on `appointments` queues the app's own appointment (source `manual`) when it is booked (booked or confirmed), moved, given
another person, cancelled or set on again; the booking transaction only writes a queue row, so a booking never waits on Google and never
fails because of it. The engine tick (pg_cron, every 30 s) claims the queue (`google_events_claim`, a 120 s lease each, across clients) and
brings Google to the appointment's current state through the client's own scoped client: insert, patch or delete on the connected account's
`primary` calendar. `google_event_done` records the outcome under the lease. No booking function was re-created.

### Database (`20261025172501_google_write_back.sql`; pgTAP `supabase/tests/google_write_back.test.sql`, 49)

- `appointments.google_event_id` (base32hex, 5 to 1024), `google_synced_at`, `google_sync` (`pending`, `synced`, `failed`, `off`; null for an
  appointment that is not the app's own, such as one from Google or Calendly), `google_sync_code` (why it failed or is off). Members read
  them (appointments' select policy); members have no write grant on appointments (R5a-3), so they cannot set an event id.
- `clients.calendar_google_invite boolean not null default false` (EN412), written through clients' update policy (owners and admins).
- `private.google_event_jobs` (appointment_id PK → appointments on delete cascade, due_at, locked_until, tries, gen), RLS on, revoked from
  every role. `gen` counts the changes queued: a done for an older gen keeps the job (unlocked) so the change runs once more.
- `private.google_write_off(client)`: `DEMO` (a demo agency's client: never Google), `NO_GOOGLE` (no connected Google), `NO_SCOPE` (no
  `calendar.events`), or null (on).
- `private.google_write_enqueue()` and the triggers `google_write_back_booked` (after insert; source manual; booked or confirmed) and
  `google_write_back_changed` (after update of starts_at, ends_at, status, assigned_user_id, when one of those changed or the status crossed
  cancelled). Off: the appointment is marked `off` with its code and nothing is queued. A cancel with no event in Google and nothing queued
  does nothing.
- `public.google_events_claim(p_limit)` (service role): due jobs of clients not in Deleted, `for update skip locked`; a job whose client's
  write-back went off since is marked off and dropped; returns the event's facts: the service (the appointment's title), the contact's
  **first name only**, the person booked (their `full_name`, else their sign-in address), `own` (their sign-in address equals `account_ref`,
  ignoring case) and their sign-in address **only** when the invite is on and they are not the account's own.
- `public.google_event_done(...)` (service role, through scopedDb): `synced` / `failed` (with a code) / `retry` (with a code and a time),
  under the lease; refuses a bad outcome, code or event id (22023). Every new function: security definer, `search_path = ''`, one
  signature, grants as stated (pgTAP pins them).

### Engine and the Calendar connector

- `src/lib/connectors/google/calendar.ts` (the existing Calendar connector):
  - `writtenId(client, appointment)` = `trb<client>a<appointment>`: base32hex from the ids alone, a prefix of its own (the "Create a calendar
    event" step keeps EN105's `trc…`), so a retry finds its own event (409) and the poll knows it from the id alone, even cancelled.
  - `eventBody(job)`: summary "<service> — <person> — <contact first name>" (EN412), or "<service> — <contact first name>" when the person
    booked is the connected account's own; `start`/`end` `{dateTime, timeZone}` in the appointment's zone (else the client's); the location
    when there is one; a description "Customer: <first name>" / "Service: <service>" / "Open the appointment: <appUrl(/clients/<id>/calendar
    ?view=day&date=<the client's day>&open=<id>)>"; `attendees` (the person booked only when the claim gave their address);
    `status: confirmed`; `extendedProperties.private.trifecta_appointment_id`. No phone, email, notes or last name of the contact.
  - `writeAppointment(db, job, held)`: cancelled → `events.delete` (404 or 410: gone, done); with a stored id → `events.patch` (404 or 410:
    gone, so the id is cleared and the event written again); else `events.insert` with our id, and a 409 (our id already there: a lost
    answer, or an appointment set on again after its event was deleted) → `events.patch` on that id. `sendUpdates=all` only when the person
    booked is a guest, else `none`. `held.eventId` follows what Google holds call by call, so a failure half-way records the truth.
  - `writeError`: 403 slow-down reasons (`rateLimitExceeded`, `userRateLimitExceeded`, `quotaExceeded`, `dailyLimitExceeded`) → 429;
    403 `insufficientPermissions` → `CALENDAR_SCOPE_MISSING`; any other 403 → `CALENDAR_WRITE_403`; 409 → `CALENDAR_EXISTS`. `SLOW_DOWN`
    moved here from `busy.ts`, which imports it.
  - `mapCalendarEvent` returns null for a `trb…` id (never an import: not as a booking, not as a cancel); `ownEvent` covers `trb…` too, so
    busy times (`eventBusy`) never count our event against its own appointment.
- `spec.ts`: `CALENDAR_WRITE_403` takes only `calendar.events` away (`SCOPE_FAILURES`, carry 8b), with its card words; the Google card adds
  "Bookings made in the app are added to the connected Google Calendar, with only the contact's first name."
- `run.ts` `googleWrites` (after Auto-pilot, before the alerts; 20 a tick, 1 s each [A]), by `classify(error, "idempotent_key")`: a rate
  limit, a 5xx, a timeout or a lost answer → `retry` on the engine's ladder (`retryDelayMs`: 1 min, 5 min, 30 min, 2 h, 8 h, 24 h), `failed`
  past it; `auth` with a code in `SCOPE_FAILURES` (`CALENDAR_HTTP_401`, `CALENDAR_SCOPE_MISSING`, `CALENDAR_WRITE_403`) → `connectionFailed`
  takes only `calendar.events` away, never the connection; anything else (a 4xx, a token Google stopped) → `failed` with its code, the
  connection untouched (the Google poll marks a stopped token, as before). Logs: codes and ids only.
- `describe.ts`: words for `CALENDAR_WRITE_403`, `NO_GOOGLE`, `NO_SCOPE` (`DEMO` had words already).

### Screens

- **Settings → Calendars** (every tab), beside R5b-1's busy times notice and in its pattern (`GoogleWriteNotice` in `google-busy.tsx`):
  - on: "Bookings made in the app are added to the Google Calendar of <account>, with the name of the person booked when it is someone
    else." (+ "The person booked is invited by Google too." while the invite is on);
  - no Google, Google stopped, or connected without calendar access: "Bookings are not added to Google Calendar: connect Google with
    calendar access." (the brief's words) with the fix that fits: a Connections link, a **Fix this** banner, or a **Reconnect Google**
    banner (region "Google Calendar bookings"). When the busy times notice already offers the same fix (the same state), this is the line
    alone, so the page never shows the same button twice (e2e pins one "Fix this").
- **Preferences**: "Invite the person booked to the Google event" (off by default), with the hint "Bookings go on the connected Google
  account's calendar, with the person's name in the title. On: the person booked is added as a guest, and Google emails them its invitation
  and any change." `saveCalendarPreferences` writes `calendar_google_invite` only when sent.
- **The opened appointment** (Calendar panel): "Added to Google Calendar", "Being added to Google Calendar", "Being updated in Google
  Calendar", "Removed from Google Calendar", "Not in Google Calendar: Google refused it. Connect Google again with calendar access." or "Not
  in Google Calendar: Google did not take it."; nothing while write-back is off.
- **The Calendar** opens `?open=<appointment id>` (the event's link back) on the day the link names.

## TDD and mutation evidence

- pgTAP: written first and run against the empty migration (it failed on the missing queue), then 48/48; the recorded-visit test (49)
  failed before the trigger's status condition. Mutations applied to the database and restored: (M1) `google_write_off` without the demo
  rule: tests 6, 7, 10 and 13 failed; (M2) `google_event_done` ignoring `gen`: tests 29, 30, 31 and 33 failed.
- Unit `tests/unit/connectors/google-write-back.test.ts` (9): all failed before `writtenId`, `eventBody`, `writeError` and the poll skip
  existed. `tests/unit/calendars/busy.test.ts` (+3) failed before `writeOf`, `clientWriteWords` and `googleSyncWords`. The invite assertion in
  `tests/unit/actions/calendars.test.ts` failed with the action's line removed; the card sentence assertion failed before the sentence.
- Integration `tests/integration/google-write-back.test.ts` (6): 5 failed before `googleWrites` existed. The poll test was then
  mutation-checked: without the `trb` skip in `mapCalendarEvent` the poll imported our event as a second appointment; without `trb` in
  `ownEvent` the owner's busy times held our event. Both restored.

## Gate (lane 1 stack, under `Worktrees\e2e.lock`: taken 14:43 after lane 2's C200 gate released it, released 15:19)

| Step | Result |
|---|---|
| db reset → seed:packs → demo:seed | done on 1a5195c6 + this task (14 packs; demo as before) |
| test:db | **PASS, 165 files, 8,012 tests** |
| unit | **6,383 / 6,383 (299 files)** |
| int (verbose: LEDGER `task-r5b-4-int.log`) | **923 / 923 (89 files)**, 1,276 s |
| typecheck | clean (on 1a5195c6 and again on f2b08748) |
| lint | 0 errors, 2 warnings (the old `.superpowers/.../mock-src` ones), both bases |
| build | OK (Next 16.4.2), both bases |
| gen:types | no diff |
| e2e google-busy, booking-page, booking-after, calendar-settings, calendar | **29 / 29** (4 + 5 + 6 + 5 + 9), 4.6 min, on f2b08748 |
| demo:reset | done |

The coordinator's second move (1a5195c6 → f2b08748) arrived after test:db, unit and int had run on 1a5195c6. f2b08748 adds only
`scripts/spikes/overture-probe.ts` and a `tsconfig.json` exclude, so typecheck, lint and build ran again and the e2e specs ran on f2b08748;
test:db, unit and int were not re-run (no migration, `src` or test file changed between the two).

Focused runs while building: pgTAP schema, rls, access, appointments, calendar_page, appointment_book, booking_page, booking_after,
calendars, google_busy, sensitive_guard, engine_gaps, monthly_results, calendar_settings and calendar_slots (all PASS); int google-busy,
connectors-calendar, booking-page, booking-after, calendars, templates-e2, connectors-gmail, connectors-google and connect-invites (91/91
after the step test's change); unit calendars, connectors, actions, automation and admin-client-guard.

## Deviations (with reasons)

1. **A prefix of its own, `trb…`, not EN105's `trc…`.** The poll imports `trc…` events by design (Task 22: a step's event moved or deleted
   in Google moves or cancels its appointment, row 3b). Sharing that id would have let a write-back event's title overwrite the
   appointment's, let a delete in Google cancel the appointment (and a later full sync cancel one set on again), and made a patch with
   `sendUpdates=all` email the contact whom the step added as a guest (against EN106). The brief's "by id prefix" skip needs a prefix of
   its own. Cost: concern 1.
2. **A move patches the whole event**, not only start and end: the person may change, and `attendees` must be restated (arrays overwrite)
   so a guest the invite no longer wants goes. The brief's "events.patch (start and end)" is a subset of it.
3. **A 404 on a patch** clears the id, then the same job writes the event again (a booked appointment belongs in Google; the usual cause is
   another Google account connected since). If that insert fails, the cleared id is what is recorded (int: a 404 then a 503).
4. **A recorded past visit (`appointment_record`) is not written**: it is not a booking (completed, no calendar). Found in self-review.
5. **Refusals from the token exchange** (`GOOGLE_AUTH_REVOKED`, `GOOGLE_NOT_CONNECTED`, `GOOGLE_ADMIN_BLOCKED`) mark the appointment failed
   and leave the connection alone: a write never disconnects the connection (the brief), and the Google poll already marks a stopped token.
6. **The off words are the brief's one sentence for all three causes** (no Google, no calendar access, Google stopped), each with its fix.

## What still needs a real-Google check (go-live §12 (c), "Google Calendar bookings", added by this task)

(a) Google takes our `trb…` id, and the titles, zone, location and link are right; (b) a move moves the event and a cancel deletes it;
(c) a cancelled appointment set on again: the insert answers 409 and the patch with `status: confirmed` brings the deleted event back (the
documentation says the organizer's cancelled events can be undeleted; not proven on Google); (d) the invite's emails (`sendUpdates=all`)
and the Workspace busy-time side effect (concern 3); (e) a 403 on a calendar without write access takes only "add events to Google Calendar"
away; (f) a second delete answers 410 `deleted`.

## Concerns for later tasks

1. **Two events when a workflow also uses "Create a calendar event"**: the step adds `trc…` (with the contact as guest, no invite) and
   write-back adds `trb…` for the same booking. No pack template uses the step. Proposal: the step becomes a no-op success while the
   client's write-back is on, or the step is retired. The step's int test now counts its own events by prefix.
2. **No backfill**: bookings made before Google was connected (or while write-back was off, or failed after a refused write) are not
   written until they change again. Proposal: on a (re)connect with `calendar.events`, queue the client's future booked and confirmed
   appointments (and the failed ones).
3. **Invite on, same Workspace**: the person booked's own calendar holds the event, so freeBusy counts it as busy, and moving that
   appointment onto an overlapping time can read busy (BK023) until the event has moved. freeBusy cannot tell our event apart (R5b-1 reads
   only the connected account's own calendar event by event).
4. **An appointment deleted with its contact** (cascade) leaves its Google event (the queue row goes with the appointment). Proposal: an
   AFTER DELETE trigger that queues a delete by the stored id.
5. **Write-back off after an event was written** (the permission taken away, Google stopped): a later move or cancel cannot reach Google, so
   the old event stays until a reconnect and the next change.

## Fix round 1 (task-r5b-4-review.md; Ruling EN433)

`20261025172501_google_write_back.sql` was edited in place (unpushed, on no shared database) and re-applied locally (undo, then
`migration up`; the merge gate's `db reset` applies it from scratch). Concern 3 is carried as C209 and was not built.

### Commits

| Commit | Fixes |
|---|---|
| 1ca270b3 | fix(db): M1, M2, concern 4, concern 2; M3's pgTAP rows (pgTAP 49 → 63) |
| ce417881 | fix(engine): I1, I2, M4, concern 1; int tests for I1, M3 (delete 404/410), concern 4, concern 2 and M4; the Calendar mock's canned failures carry headers |
| 3e205a20 | fix(calendars): M5; go-live §12 (c) items (g) and (h) |

### What changed

- **I1.** A cancel deletes `held.eventId ?? writtenId(client, appointment)`: the id is ours and fixed, so an insert whose answer was lost (or
  a 5xx after Google stored it) is removed too. A 404 or 410 is still done. The extra DELETE happens only when a job existed (the trigger
  skips a cancel with no event and no job), so "Removed from Google Calendar" is now always true.
- **I2.** `eventBody` sets `transparency: own ? "opaque" : "transparent"`: someone else's booking shows as free on the connected owner's
  calendar, so freeBusy and the owner's booking times never count it; the owner's own booking is busy. A patch restates it. The guest's
  copy (invite on) is go-live §12 (c) (g).
- **M1.** One lock order, the appointment before its job:
  - `google_event_done` locks the appointment (`for update`) before the job row;
  - the backfill takes the appointments (`for update`) before it writes their jobs;
  - the claim holds jobs `skip locked`, and its off path takes the appointment with `for update skip locked` (one a move holds is left
    for the next claim), so it never waits while holding a job.
  The booking functions lock the appointment and then queue the job through the trigger, the same order.
- **M2.** On an update, an appointment with no stored event and no job is written only while it is a booking ahead (booked or confirmed,
  not over). The insert trigger also needs `ends_at > now()`.
- **M3.** pgTAP: an appointment from Google moved by the poll is not written; set on again after a cancel and a change of person each mark
  the job again. Integration: a delete answered 404 or 410 is done; I1's cancel after an unknown insert.
- **M4.** The retry waits at least Google's `Retry-After` (`Math.max(ladder, retryAfterMs)`, as a step's retry). `googleWrites` keeps one
  `ScopedDb` per client for the tick, so the per-`ScopedDb` access token is fetched once a client.
- **M5.** `googleSyncWords(a, admin)`: staff read "Not in Google Calendar: Google refused it. Ask an owner or admin to connect Google
  again."; owners and admins keep "Connect Google again with calendar access.". The Calendar's data loader passes the member's admin flag.
- **Concern 1.** "Create a calendar event": for the app's own appointment (source manual), not in a demo agency, while the client's Google
  connection is connected with `calendar.events` (`writeBackOn`), the step is done with nothing added and the run log reads "Skipped:
  bookings made here go to Google Calendar already, so a second event was not added" (`BOOKINGS_IN_CALENDAR`, a done-skipped code). A
  booking tool's appointment still gets the step's event.
- **Concern 4.** The queue has no foreign key to appointments any more. It gains `client_id`, `gone` and `gone_event_id`. An AFTER DELETE
  trigger on the app's own appointments (`google_write_gone`) leaves a tombstone when `old.google_event_id` is set or a job existed:
  - the claim gives a tombstone as a cancel of `gone_event_id` (else our id);
  - the tick deletes it, and a 404 or 410 counts as done;
  - a client that is itself being deleted leaves none, and a tombstone whose client is gone is dropped at the claim (`google_write_off`
    now says `NO_GOOGLE` for a missing client).
- **Concern 2.** An AFTER INSERT or UPDATE of status, scopes trigger on `connections` (`google_write_backfill`) fires when Google becomes
  connected with `calendar.events` and was not before (not a demo agency's client). It queues the client's own bookings ahead that have no
  event, and the ones that failed, and marks them pending. The trigger runs in the database, so the callback and invite links both
  reach it. With it, Settings' "Bookings made in the app are added to the Google Calendar of …" is true for every booking ahead, not only
  those made after the connection.

### Tests first (EN413): the failing output on the code before each fix

- **pgTAP**, `google_write_back.test.sql` with the new rows, against the migration before the fix:
  ```
  psql: google_write_back.test.sql:273: ERROR:  column j.gone does not exist        (concern 4: the tombstone)
  # Failed test 11: "fix round 1 (M2): a booking already over is not written"      have: pending/(1,t)  want: /
  # Failed test 12: "fix round 1 (M2): nor when its person is taken off it"         have: pending/(2,t)  want: /
  # Failed test 13: "the claim takes both of A's jobs"                              have: 3  want: 2
  Files=1, Tests=46 (planned 63)
  ```
  M3's three pgTAP rows guard behaviour the code already had, so the review's own mutations were applied to the new migration and
  restored, and each was killed:
  - M3a, no `source = 'manual'` on the update trigger: test 10 ("an appointment from Google moved by the poll is not written back") and
    test 13 failed;
  - M3b, "only when it becomes cancelled": tests 28 (set on again) and 29 failed;
  - M3c, no change of person: test 29 failed.
  The same was done for the new triggers: without the delete trigger, tests 47 and 48 failed (concern 4); without the connections
  trigger, test 52 failed (concern 2).
- **Unit**, `google-write-back.test.ts` and `calendars/busy.test.ts`, before the fix:
  ```
  × eventBody carries nothing else of the contact: these keys only        (I2: no transparency key)
  × eventBody: transparent for someone else's booking, opaque for the connected account's own   expected undefined to be 'transparent'
  × an appointment's Google line: … (M5)    expected 'Not in Google Calendar: Google refuse…' to be 'Not in Google Calendar: Google refuse…'
  Tests  3 failed | 14 passed (17)
  ```
- **Integration**, `google-write-back.test.ts` and `connectors-calendar.test.ts`, before the TypeScript fixes:
  ```
  × fix round 1 (I1): cancelled after an insert whose answer was lost, …   expected [] to deeply equal [ { id: 'trb1700a426', … } ]
  × fix round 1 (M4): Google's Retry-After is honoured, …                   expected 1792957367709 to be greater than 1792960890311
  × while bookings go to Google Calendar, Create a calendar event adds nothing for a booking made here
        - "error_code": "BOOKINGS_IN_CALENDAR", "provider_ref": null
        + "error_code": null, "provider_ref": "trc1708a437"
  × fix round 1 (concern 2): … (see below)
  Tests  4 failed | 15 passed (19)
  ```
  Notes:
  - The concern 2 failure was the test's own setup. The Google mock keeps what the account allowed earlier (include_granted_scopes), so the
    first connect still held calendar access. With `calendar.newAccount()` the test passes, because the database part had already landed
    (its red is the pgTAP mutation above).
  - The delete 404/410 test and the contact-delete test passed at once, for the same reason. The 404/410 test was then mutation-checked: a
    DELETE without the 404/410 "gone" rule fails it, with the appointment left pending. The contact-delete test's red is the pgTAP mutation
    above (concern 4).
- **M1** has no automated test: a deadlock needs two sessions interleaved mid-transaction, which neither pgTAP (one transaction) nor the
  integration helpers (PostgREST and the CLI, no open transactions) can drive. It was checked by reading every path that locks both rows.

### Focused runs after the fixes

pgTAP `google_write_back` 63/63; unit connectors, calendars, automation, admin-client-guard, actions: 2,538/2,538 (111 files); int
google-write-back 11/11 and connectors-calendar 8/8; typecheck clean; eslint clean on the changed files.

Merge gate (`merge-r5b-4-report.md`), once on 3e205a20 under the lock: test:db 165 files / 8,026 PASS; unit 6,384/6,384; int 929/929;
typecheck, lint (0 errors), build, gen:types (no diff); the whole e2e 479/479 first run; audit 0; demo:reset. Pushed f2b08748..3e205a20
as a fast-forward.

### Concerns after this round

- C209 (concern 3, the invite's busy copy in a Workspace) is carried, not built.
- I2's guest copy: if Google copies the organizer's `transparency` to the invited person's copy, the person booked would read free in
  Google at their own appointment. Go-live §12 (c) (g) checks it; the fix would then be to keep the event opaque when the person booked
  is a guest.
- The backfill queues every booking ahead of a client at once. The tick drains 20 a tick, so a client with thousands of future bookings
  takes a while to fill; nothing is lost.
