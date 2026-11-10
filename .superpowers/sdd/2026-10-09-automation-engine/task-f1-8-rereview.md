# Task F1-8 re-review 1 (fix round 1, EN756; same reviewer, 2026-11-10)

Lane 2, `feat/lane2-f1-8`, 1a0037aa..a782400c (5 commits, 5 files, +270 -55; lane 2 files only). Read: the report's "Fix round 1 (EN756)"
section, the whole diff, and lane 1's `link_portal_view` owner-name read, `funding-consents.ts` and `authorization_texts` for the new rows.
M2, M3 and C473 were not reopened (carries C479, C480, C477).

## Verdict

**Ready to merge.** I1, I2 and M1 are closed as the review asked. The fix adds no new contradiction a walk-through would show. One new
Minor (N1) covers the first three days of a year only; it can go with a later lane 2 task.

## Each finding

- **I1, closed.** `deskFundedOn` keeps the paid, clawed-back and not-due files in the client's current year at every date (spread over the
  days so far early in a year, at their November spacing from day 130 on). The e2e checks "$300 clawback" at any date and "$750 late" only
  when Salon chairs' `funded_on` is this year's (read from its row, New York's year). The docs' wrong From sentence is gone.
  - **The stated gap is acceptable and honestly documented.** A commission is late only 30 days and 5 business days after funding, so a
    this-year late row before about day 37 would need a false record. From Jan 1 until day 40 (Feb 10) the late file is last year's, so the
    table has no late row; the Needs you card still shows "$750 commission, late since …" all year (`funding_hq_route` reads late
    commissions with no year bound). `docs/demo.md` step 1 says the table holds this year's files only, names both exceptions (the late
    file until about 40 days in, Bakery ovens always 190 days back) and says the card shows the late one all year. I printed
    `deskFundedOn` at Jan 1-4, Feb 9 and Feb 10, 2027: Salon chairs moves into the year on Feb 10, as documented.
- **I2, closed.** Seasonal inventory's sends are dated one millisecond after the newest agreement as the database stamped it. That is
  always later: the truncated millisecond plus one is above the microsecond stamp. Its submissions list those agreements, and its offers
  publish after the send. Each history file now has a data-sharing and a credit-check grant naming Example Capital 14 days before funding,
  then the send (12), the answer (10), Mark funded, and the close and Funded move put on the funding day. Statement reads are stamped
  after their files, and the confirm's `p_seen_at` is the newest read as the database wrote it.
- **M1, closed.** The demo owner is "Morgan Avery" (`full_name`); the walk-through files, the history files and both online-application
  deals are theirs, so the portal's specialist card names them (`link_portal_view` reads the deal owner's `full_name`). Seasonal inventory
  and Equipment upgrade are term loans that both active lenders fit by the app's own `matchLenders` (unit-tested), and the history files
  open 21 days before they fund, with their contact on file 23 days before.

## The checks asked for

- **The new dates at any clock:** the unit plan check runs ten clocks (the seven `NOWS`, Jan 10 and Feb 20 2027, Nov 10 2026) over contact,
  deal, moves, permission, send, answer, funding, payment, clawback and texts consent; the pinned January and November dates match my own
  arithmetic. The e2e `ORDER_SQL` covers every pair the report lists. Neither checks for a record dated after now: N1.
- **No new contradiction:**
  - Morgan Avery: owner-only data; `mine` is still drawn first, so the other deals' random draws are unchanged.
  - Sample Funding's term-loan row: it uses real criteria columns and the seed passed in the gate. Sample Funding answering a term-loan
    request with an advance reads as a lender's counter-offer, not a false record.
  - Equipment upgrade at Lenders (Matching, not sent) matches "2 of 2 lenders you work with fit this file". Seasonal inventory's
    `FUNDED_DEAL` review fields are overwritten by the six confirmed numbers.
  - Fleet expansion: it stays a background deal.
- **Inside the demo agency and the guard:** every new `localSql` statement is scoped to the demo funding client (`client_id`) and runs only
  after the guard. The new rows (authorizations) cascade with the client and are in the e2e's zero count. `demo:reset` passed twice in the
  gate.
- **Nothing calls the model:** reads are still inserted as `read`; nothing is queued.

## New findings

### Critical

None.

### Important

None.

### Minor

**N1. In the first three days of a year a history file funds "today", and a seed run before 11:00 New York dates its close in the future.**
- Where: `scripts/demo-data.ts` `deskFundedOn` (days back round to 0 while `daysAgo × into / 130 < 0.5`); `scripts/seed-demo.ts`
  `fundedAt = ${fundedOn}T16:00:00Z`, written to `closed_at` and the Funded move.
- What is wrong: Jan 1 puts Delivery van, Second kitchen and Cold storage on today; Jan 2 puts Second kitchen and Cold storage; Jan 3 puts
  Cold storage (printed). Their close and "Moved to Funded" are then 16:00Z today. On Jan 1, Delivery van is funded, paid and clawed back
  ("paid the loan off early") on the same day.
- Failure: a reset at 09:00 New York on Jan 2 shows Second kitchen's file with a Funded move at 11:00 AM, two hours ahead of the clock.
  No unit clock falls on Jan 1-3, and `ORDER_SQL` has no "after now" check, so nothing catches it. Display only; no count or check reads
  the time.
- Fix: write `least('<fundedAt>'::timestamptz, now())` for the close and the move; add a Jan 1, 08:00 New York clock to the unit check and
  a "no record after now" line to `ORDER_SQL`. Optional: keep the clawed-back file at least a few days back so it is not paid and clawed
  back on the day it funded.

Note, not a finding: the history grants point to authorization text versions the seed published today, so they were agreed before their
text existed. No screen shows a text's date (the consent card shows its version only), so nothing reads false.

## Tests run here

Lane 2 at a782400c: demo-data, deal-band and portal unit files, **211/211 passed**. `deskFundedOn` printed at six early-2027 clocks with
`tsx` (pure, no database). No e2e run, as asked; I relied on the report's 47/47 and its seed and reset runs.
