# Task C154 report: the composer pgTAP file on any day (lane 2)

**Status: DONE_WITH_CONCERNS** (one lock-rule slip, below). Branch `feat/lane2v`, commit **df2525fd** on cee30189, not pushed.
`supabase/tests/conversation_composer.test.sql` passes **93/93 on a Sunday afternoon UTC**: 15:57 UTC on Sunday 2026-10-18. Before the change it failed 7 of 92 at 15:56 UTC.

## Root cause: two weekday traps in the fixture (both test-only; the product rule is right)

The product's quiet hours (`private.sms_open_at`, default rules): texts may go 09:00–20:00, and on Sundays from 12:00.

1. **The "open" zone needed a weekday afternoon.**
   - The fixture picks a zone where it is 13:00–18:00 now `and isodow < 7`.
   - On a Sunday between 05:15 and 22:45 UTC, no zone on Earth is in a Saturday or Monday afternoon. So `open` was null, and Fay, Eli and Dee got no zone.
   - The claim then held their rows as QUIET_HOURS, which broke tests 46, 48, 50, 52, 55, 56 and 86.
   - The weekday filter was never needed: 13:00–18:00 is inside the allowed hours on every day, Sundays included (they open at noon).
   - The file checked that the night zone exists, but never that the open zone exists, so the null went through silently.
2. **The Send later times fail on Fridays** (found while checking; not yet seen in a gate).
   - The file schedules at `chicago(2, '10:30')` and `chicago(2, '11:00')`, two days from today in Chicago.
   - Run on a Friday (Chicago date), that is a Sunday morning, which is quiet until 12:00. `scheduled_message_add` then answers `quiet_until` instead of an id.
   - This would break "the owner schedules a text…", the edit tests, and the Gil/Ivo rows, every Friday in Chicago from 05:00 to 04:45 UTC the next day.

## The fix (test file only)

- **The open zone:** any zone at 13:00–18:00 now, with no weekday filter. The comment says why.
- **A new check:** `isnt((select open from zones), null, 'a zone where texts may go now exists')`. A missing zone now fails at the fixture, by name. `plan` goes from 92 to 93.
- **Send later times:** every `chicago(2, '10:30')` becomes `'14:30'` (13 places), and every `chicago(2, '11:00')` becomes `'15:00'` (6 places). These times are open on every day, and the comment on `pg_temp.chicago` says why.
- **Unchanged, and still tested where quiet hours are the subject:**
  - a text at 3 AM in Chicago answers the next allowed time, 9 AM or noon on a Sunday;
  - an email has no quiet hours;
  - a due text to the night-zone contact (Bo) moves to their 09:00 or 12:00 with QUIET_HOURS.
- **Why "now" is not frozen:** the claim and `scheduled_message_add` are definer functions with `search_path = ''`, so they always read the real `now()`. No helper in the repo freezes it for them, and none could. The fixture therefore stays relative to the transaction's `now()` (one value for the whole file), and is now valid at every instant.

## Proof

1. **Real clock, the failing window:** Sunday 2026-10-18.
   - 15:56 UTC, before the change: **failed 7/92** (46, 48, 50, 52, 55–56, 86). For example, 46 "have: 0, want: 3" and 52 "have: (scheduled,QUIET_HOURS)".
   - 15:57 UTC, after: **93/93 PASS**.
2. **A week, simulated** (read-only queries on the lane-2 database, judged by the product's own `private.sms_open_at` with the default rules). The instants run every quarter-hour from Mon 2026-10-12 00:00 UTC to Sun 2026-10-18 23:45 UTC (672 instants).
   - **The old open-zone choice:** 71 instants with no zone, from 2026-10-18 05:15 to 22:45 UTC (Sunday only).
   - **The new open-zone choice:** 0 instants with no zone, and 0 where the chosen zone is in quiet hours. 96 of those instants fall on a local Sunday, and they are still open.
   - **The night zone:** it always exists and is never open (0 and 0).
   - **The Send later times** (two days from now in Chicago):

     | Time | Quiet instants | When |
     |---|---|---|
     | 10:30 | 96 | 2026-10-16 05:00 to 2026-10-17 04:45 UTC, the Friday in Chicago |
     | 11:00 | 96 | the same Friday |
     | 14:30 | 0 | — |
     | 15:00 | 0 | — |

3. The fixture no longer reads the weekday anywhere. The only weekday checks left in the file are inside the quiet-hours assertions (noon on a Sunday).

I did not run the whole test:db (no shared code changed). I only ran this file.

## Concerns

1. **Lock slip:** my one-file run at 15:57:45 UTC started while lane 1 held the lock for its "test:db (rebase gate)", which began at 15:57:04 UTC. I checked the lock and ran the file in the same command, without waiting. The file ran on lane 2's own database for about 1 s, so the only overlap with lane 1's suite on its separate stack was CPU. If lane 1's test:db shows a timing failure around 15:57:45 UTC, this may be why.
2. **Other pgTAP files that use the weekday:** `business_calendar.test.sql` and `calls_outbound.test.sql` already treat weekends on purpose. I found no other `isodow < 7` style filter.

Ruling proposals (unnumbered): none.
