# Task C154 review: the composer pgTAP file on any day (lane 2)

**Verdict: Approved.** Commit df2525fd on cee30189 (`feat/lane2v`). It changes one test file, `supabase/tests/conversation_composer.test.sql` (+26/-23), and nothing else. This was a read-only review: I did not run the file myself. I checked it against the product functions it depends on.

## The product rule the fixture relies on

For a text, quiet hours are read in the contact's own time zone:
- `scheduled_message_add` and the claim call `private.scheduled_quiet_until` (migration `20261017065032_conversation_composer.sql`), and the claim also does this in `20261017085503_composer_fixes.sql:151`.
- That calls `private.quiet_until`. When the contact's zone is valid, it uses that zone directly (`20261011050738_send_gate_zone_names.sql:39-48`).
- It then calls `private.sms_open_at` (`20261011050735_send_gate.sql:292`). A text may go when local time is from the start time up to (not including) 20:00. The start time is 09:00, or 12:00 on a Sunday. These are the column defaults for `quiet_start`, `quiet_end` and `sunday_start`.
- The file inserts `messaging_settings (client_id)` with the defaults only (:28) and never changes them.

## The fixture now holds at every moment of the week

- **The open zone (:35-37).**
  - 13:00–18:00 local is inside the allowed hours on every weekday, Sunday included, so the old `isodow < 7` filter was never needed, and dropping it changes nothing for the product rule. The zone names that pass the fixture's regex also pass `private.is_zone_name`, so the contact's own zone is always used.
  - The zones in America/Europe/Asia/Africa/Australia/Pacific cover UTC-11 to UTC+14 with no gap bigger than about 2 hours. A 5-hour window therefore always finds a zone.
  - The report's simulation agrees: 672 quarter-hours, 0 with no zone, 0 where the zone is quiet.
- **Everything reads one clock.** All the checks in the transaction use the same `now()`: `pg_temp.due` sets `send_at = now() - 1 minute`, and the claim checks quiet hours at `now()`. So Fay, Eli and Dee are open at every check that reads them (:196-198, :352-353).
- **The Send later times (:67-69, 13 at 14:30, 6 at 15:00).**
  - Every contact that gets a scheduled text is in `America/Chicago`: Ann (:40), and Gil, Hana and Ivo (:284). 14:30 and 15:00 local are open on every day.
  - They are also never on a daylight-saving change: those happen at 02:00.
  - Two days ahead is never in the past and never more than a year out.
  - No `10:30` or `11:00` is left. The only other `chicago(…)` times are the deliberate 03:00 quiet cases.

## No quiet-hours check was weakened

These checks are byte-for-byte unchanged:
- :125: an email at 03:00 is fine (no quiet hours).
- :136-139: a text at 03:00 answers 09:00, or 12:00 on a Sunday, worked out from the actual day.
- :259-261: Bo's text, due during his night, moves to 09:00 or 12:00 with QUIET_HOURS.

The 10:30 and 11:00 times were never quiet-hours checks. They were happy-path Send later times that happened to depend on the weekday. The Sunday-noon rule is still pinned at fixed moments in `supabase/tests/send_gate.test.sql:160-162`, including both daylight-saving changes.

## The new "no open zone" check (:60) is sound

`isnt((select open from zones), null, …)` mirrors the night-zone check at :59, and `plan` goes to 93. Without it, a null zone shows up only as 7 confusing later failures. With it, the cause fails first and by name.

## Findings

None blocking.

- **n1 (nit).** :60 checks that a zone exists, not that the product calls it open. If someone later lowers the default `quiet_end` below 18:00, the zone would still be chosen, and the later rows would fail with QUIET_HOURS, a less clear message.
  - A stronger version: `is(private.sms_open_at((select open from zones), now(), '09:00', '20:00', '12:00'), null, …)` (the file runs as the owner before `set local role`), or read the defaults from `messaging_settings`.
  - Optional.
- **Process (concern 1).** The one-file run at 15:57:45 UTC started while lane 1 held the e2e lock (its test:db from 15:57:04). Checking the lock and running in the same command is not taking the lock.
  - It lasted about 1 s on lane 2's own database, so it can only have competed for CPU.
  - Lane 1 should look at its 15:57 test:db result for a timing-only failure. If there is one, re-run it rather than chase it.
  - For next time: wait for the lock, take it, run, then delete it (EN268/EN292).
- **Concern 2.** Accepted. `business_calendar.test.sql` and `calls_outbound.test.sql` treat weekends on purpose, and I found no other weekday filter in a fixture.

Approved to cherry-pick.
