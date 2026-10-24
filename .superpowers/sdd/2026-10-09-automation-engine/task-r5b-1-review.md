1. **Spec Compliance:** ✅ (every Build item, rule and test row of the brief is met, with the EN391-accepted deviations; one fallback hole below)
   ⚠️ Not verified:
   - Google's docs (the `calendar.events.freebusy` scope text, freeBusy's request/answer shape, any freeBusy range limit, the scope's class on the consent screen): no live Google calls.
   - The full-gate counts (test:db 7,642, unit 6,149, int 881, e2e 453/453, build, audit): not re-run (no full suites).
   - The EXPLAIN timing (42 vs 38 ms on the 50k seed): not re-run. The plan shape is plausible: one primary-key probe and a multirange overlap per start, `google_busy_on` once per call.
   - Re-run here, on 553xx: pgTAP `google_busy.test.sql` **58/58**; unit `google-busy`, `calendars/busy`, `google-calendar`, `admin-client-guard`, `describe` **67/67**; int `google-busy.test.ts` **6/6**.

2. **Strengths.**
   - The re-created bodies are clean. Diffed against the previous newest bodies: `calendar_slots_for` (20261022200537) adds only `v_busy`, the `busy` flag, the `free`/`all_busy` changes and the role-gated reason. `appointment_book` (20261024031503) adds only the `google_busy_at` skip and BK023. `health_check` (20261024010300) adds only the `google_busy:` union, and every earlier problem is kept. Grants are restated identically, nothing is overloaded (a test pins this), every function has `search_path=''`, and the private helpers are revoked from every role.
   - There is no oracle on the public path. The service role and anon get BK001 and "Fully booked". Only `role = authenticated` reads "Busy in Google Calendar". Book anyway never books over a Google busy time, because the busy check runs before the rule check, so `v_anyone` is never a busy person. All of this is tested in pgTAP and int.
   - Privacy holds:
     - `calendar_busy` holds ranges and flags only.
     - The own-calendar read limits `fields` to id/status/transparency/start/end/`attendees(self,responseStatus)`, and the int test asserts this.
     - Logs carry codes and ids only, and the int `afterEach` asserts that no token or address reaches a log.
     - The token is read only through `connection_secret_read`.
   - RLS: members can only SELECT their client's rows (through `accessible_client_ids`, which requires aal2), and only the service role writes. Staff isolation per client is covered by `access.test.sql`'s generic per-table sweep (one `calendar_busy` row per client). aal1 and cross-agency reads are tested.
   - The booking-time read holds up. It has a hard 4 s race plus a provider deadline, it never fails a booking, and the member's own session reads the calendar first. The guard allow-list entry is justified and minimal. The Book dialog reloads its free times on any refusal, so BK023 is followed by the next free times.
   - The own-event exclusion through the EN105 id is client-scoped: another client's app events still block, which is correct. It also covers a moved or cancelled appointment whose Google event stays behind. The int test kills the "not excluded" mutation.
   - DST is handled correctly on both sides: the SQL uses tstz ranges, and all-day events start at local midnight in the calendar's zone. Buffers are applied exactly as for an appointment. The broken connection gives a Health problem, one claimed email a day in the client's zone, banners for owners and admins, and wording for staff. The problem clears itself on reconnect (tested).
   - The go-live step names the scope, the order (scope before the deploy) and the per-client Reconnect, with a check.

3. **Issues**

   **Critical:** none.

   **Important**

   - **I1. An unreadable or per-calendar-error freeBusy answer deletes the person's saved busy times instead of keeping them. This is fail-open, and it contradicts the brief's "book on the last known blocks".**
     - Where: `src/lib/connectors/google/busy.ts:71-72`, `:170`, `:144-145`.
     - What: `readFreeBusy` maps every per-calendar `errors[]` entry, of any reason, to `null`. `fetchBusy` turns `null` into `seen: false, busy: []`. `engine_busy_save` then empties that person's window (pgTAP: "a calendar Google no longer shows keeps nothing inside the window").
     - The report itself lists `internalError` among freeBusy's per-calendar reasons. A transient Google computation failure therefore:
       - wipes 62 days of the person's blocks on a poll, or the ±24 h on a booking read just before `appointment_book`;
       - flips the person to "not connected".
       A booking at that moment lands on a real busy time.
     - The same happens when the 200 body does not parse as JSON. `readFreeBusy(null)` returns all-null, and the unit test "a broken answer sees nobody" enshrines it. `ownBusy` does the same: an unparsable body becomes `{}`, then `items ?? []`, then an empty window for the connected account. Yet `ownBusy` already throws `BUSY_ANSWER_INVALID` for a non-array `items`.
     - Fix:
       - Treat a calendar as not seen only when every error reason is `notFound`.
       - For any other per-calendar error, leave that person out of the answers, so their saved row stands untouched.
       - Throw `BUSY_ANSWER_INVALID` when the freeBusy body has no `calendars` object, or when the events.list body is not an object with an array `items`.
       - Tests:
         - Unit: `internalError` keeps the person out, and a null body throws.
         - Int: `freeBusyFail` returns a 200 with `internalError` for the owner, and the saved busy hour still refuses the booking (BK023).

   **Minor**

   - **m1. Busy times stop silently when the busy permission is taken away.**
     - Where: `src/lib/connectors/google/spec.ts:103` (`BUSY_HTTP_403`), and `busy.ts:46`.
     - When `BUSY_HTTP_401`, `BUSY_HTTP_403` or `BUSY_SCOPE_MISSING` takes the busy permission away (carry 8b), the client drops to "Reconnect Google to block busy times". `google_busy_broken` needs the scope, so there is no Health problem and no email. The owner learns only from the Settings page.
     - Separately, a 403 `dailyLimitExceeded` (Google's documented project daily limit, which is Trifecta's own condition) is not mapped by `calendarError`. It therefore strips the busy permission from every polled client, and each one then needs a manual Reconnect.
     - The Calendar part has the same pre-existing gap, and there the 403 is worse: the whole connection goes invalid.
     - Fix: map `dailyLimitExceeded` to `CALENDAR_QUOTA_EXCEEDED` in the shared `calendarError`. Consider making Health also count "connected, busy scope removed by a failure" (`last_error_code like 'BUSY_%'`).
   - **m2. The poll's window ends exactly at `now + days × 24 h`, and calendars may look further ahead.**
     - Where: `busy.ts:195-196`, and migration `:464`.
     - A start near the end of the booking window can reach a busy range that was never fetched (start + length + buffers).
     - `max_days_ahead` allows up to 365. Days 63 and later are offered with no Google blocking. Only the booking-time read catches them, and its saved ±24 h there is never refreshed by the poll afterwards.
     - Fix: add one day of margin (the save already allows 63 days). Say in the "on" line that busy times cover the next 62 days, or cap that line's claim.
   - **m3. Over 2,500 events, the cut is arbitrary and silent.**
     - Where: `busy.ts:135-141`, `:150`.
     - events.list is read without `orderBy=startTime`, so the 2,500-event cap drops arbitrary events across the window, including near-term ones, rather than the far end. Nothing logs that the cap was hit.
     - Fix: add `orderBy: "startTime"` (allowed with `singleEvents=true`), and log a code when page 10 still has a `nextPageToken`.
   - **m4. Saved busy times outlive the connection that produced them.**
     - Where: migration `:24` (no clean-up path).
     - `calendar_busy` rows survive removing Google, connecting a different Google account, and a person leaving the client.
     - After a reconnect, rows from before the break count again until the next poll.
     - Fix: delete the client's rows when its Google connection is removed or its `account_ref` changes (a trigger on connections). Optionally ignore rows whose `fetched_at` is older than the connection's last connect.
   - **m5. Moving onto a Google-busy time gives the wrong reason.**
     - Where: `supabase/migrations/20261022200537_calendars.sql:936` (move), versus BK023 on book.
     - A member gets BK001 "That time was just taken", while Book says BK023 "busy in Google Calendar". The words are inconsistent for staff, and it is rare because the Move dialog shows free times only.
     - Fix: in a later re-creation of `appointment_move`, raise BK023 for members when `google_busy_at` is the only blocker.
   - **m6. The Google fetch runs before the permission check.**
     - Where: `src/lib/actions/calendars.ts:401-403`, `:416`.
     - The fetch runs for any member who can read the calendar, before `appointment_book`'s CR007 check. A staff member who is not on that calendar can make the client's Google account spend requests on every attempt.
     - Fix: check bookability (an admin, or a member of `calendar_members`) in `freshBusy`, or accept this as trusted-user cost. R5b-2 must rate-limit before calling it, as the report already says.
   - **m7. Screen readers miss each person's Google status on the people step.**
     - Where: `src/components/calendars/calendar-wizard.tsx:307` (and the personal-calendar line).
     - The "Google busy times: …" line is not tied to the person's checkbox, so a screen-reader user tabbing through the checkboxes hears only the address.
     - Fix: give each status line an id and add `aria-describedby` on the checkbox.
   - **m8. The new Health problem names a client to every agency's owners. This is a pre-existing pattern, noted for the controller.**
     - `health_problems` is readable by the owners of any agency, and `notification_add` notifies the owners of every agency. The new `google_busy:` problem names the client, as `webhook_failing` already does. Demo agencies' clients are excluded from the problem, but demo agencies' owners still read real clients' names.
     - Not this task's to fix. It is worth a carry if non-Trifecta agencies go live.
   - **Accepted deviation 6:** `appointment_status_set` (setting a cancelled appointment on again) does not check Google busy times. It also checks only `appointment_taken`, not the calendar rules, so it is consistent with what it checks today.

4. **Assessment**

   **Task quality:** Needs fixes

   **Reasoning:** The build is sound and well tested. Privacy, RLS, grants, definer hygiene, the re-created bodies and the no-oracle public path all hold. The fallback has one hole: I1 lets a per-calendar Google error, or an unreadable answer, erase the last-known busy times exactly when booking depends on them. I1 is a small, contained fix in `busy.ts` with two tests.
