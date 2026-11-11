# QA-1: the whole system, ranked (2026-11-11)

What was tested: release/r8 (the code live on staging) as a production build with the full demo data. Phase A opened every page a user
can reach (223 pages, 448 screenshots at 1440 and 390 px). Phase B: four reviewers drove the main tasks end to end and judged each screen
on works, looks and ease. Details: `index.md`, `findings-funding.md`, `findings-crm.md`, `findings-automate.md`, `findings-agency.md`;
screenshots under `shots/` (kept on this PC, not committed).

**Totals: 144 findings: 13 Broken, 67 Confusing, 19 Ugly, 45 Polish** (some are the same problem seen from two areas; merged below).
**Healthy:** no page crashed, no script error on any working page, every page loads in under 0.8 s, accessibility checks almost all clean
(3 issues on 7 elements), nothing sideways-scrolls on a phone except one card, the client never saw a commission, lender names only after
the client's OK, nothing was sent anywhere. Scores where a reviewer gave one: Automate 25 of 40, CRM 23 of 40 (usability heuristics);
the shell is "one product" (same fonts, titles and header on 170 of 173 pages).

## 1. Broken (wrong data or a dead end) - fix first

| # | What | Where | Area |
|---|---|---|---|
| 1 | Staff opening a client they are not assigned to see that client's full menu: 12 links, all 404 | sidebar | G1 = C6 |
| 2 | A customer who texts in cannot be answered by text (no consent is recorded from their own text) | conversations | C4 (needs your decision) |
| 3 | Typed tags ("Do not contact", "New lead") are stored as different tags from the pack's, so filters, segments and workflows miss them | contacts | C1 |
| 4 | Add contact makes a duplicate of an existing email without a warning | contacts | C2 |
| 5 | Every demo deal says "here today", against its own history | demo seed | C3 |
| 6 | Plumbing, roofing, law (and funding) calendars cannot book anything, and the page says "class calendars come soon" | calendar | C5, C21, A18 |
| 7 | Send for signature (and Send the application) refuse only at the last click with "Connect an email account first", no link; dead end on every demo client | signing, funding | A1, F7 |
| 8 | A client who skips the identity numbers can never give them later, yet staff are offered "Remind" | funding portal | F1 |
| 9 | Funding HQ "2 new applications → Open the deals" opens an empty Sales board | Funding HQ | F2 |
| 10 | A deal closed early is drawn as if it went through every stage | stage rail (all deals) | F3 |
| 11 | Every lender's page lists all the client's lender agreements (Kapitus shows Example Capital's) | lenders | F4 |
| 12 | Mark funded refuses for a missing upload it never showed; amounts not prefilled | funding deal | F5 |

## 2. Confusing - the biggest ease problems

| # | What | Area |
|---|---|---|
| 13 | Packaging a signed online application needs a second link, an email written by hand, and two more client signatures (15 presses per first lender; about 52 presses from signed to funded) | F6, F11 |
| 14 | The deal's stage does not follow the file, so the header button, the headline and HQ disagree | F8, F13 |
| 15 | "Choose an email sender in the sending settings" names a page that does not exist; no setup line links to Connections; workflows show "2 to set up" on 24 of 26 rows for the same gap | A2, A6, A7 |
| 16 | People appear as email addresses everywhere (owners, calendar, pickers, team) | C7, A5, F16, G31 |
| 17 | The app's "page not found" is the framework's bare page (white even in dark mode) | G2, C16 |
| 18 | Contacts has no bulk actions, sort, export or saved segments; no way to log a call made from your own phone | C10, C11 |
| 19 | Estimates are listed nowhere; Payments rows have no actions | A3, A10 |
| 20 | A new client lands on its empty Contacts page, not its setup checklist; the time zone list is 420 raw names | G4, G5 |
| 21 | Vendor and tool names in words users read (Twilio, GoHighLevel, Resend, Calendly, Stripe, "Text Search Pro") | G6, A38, C27 |
| 22 | Prospecting's "To review 0" while 4 emails wait | G10 |
| 23 | After choosing an offer the client is told "Lenders are reviewing your file"; a closed file's link says "expired" | F9, F10 |
| 24 | The offer form still asks the removed state-rule disclosure questions; 22 fields, several twice; the client's offer card is mostly "not stated" | F14, F15 |
| 25 | "Do not contact" tag stops nothing | C8 |
| 26 | Results counts money only from paid invoices ($0 while HQ shows $20,113 won) | G13 |
| 27 | The proposal cannot be sent until Plans and prices has a booking link and reply email, not linked; the demo proposal can never go out | A8 |
| 28 | Two different message composers; template code `{{contact.first_name}}` in words users read; run log shows `{{business.name}}` | C12, A4 |

The rest of the Confusing list (40 more) is in the four findings files.

## 3. Looks

| # | What | Area |
|---|---|---|
| 29 | C488: the dark sidebar stops short with a white strip below, and the menu shows the browser's own scrollbar. Cause found: hidden menu labels escape the menu's scroll box; one class fixes it | G19 |
| 30 | The pinned Settings and Agency HQ links scroll out of sight on a laptop | G3 |
| 31 | On phones, the pinned buttons cover the end of the page (the CSS rule meant to stop it never applies) | G20 |
| 32 | Headings and cards drift from the design system on Funding HQ, audits, the proposal editor, workflows, calendar, approvals (16 heading styles where the system has one) | G21 |
| 33 | Money and dates in two styles ($50,000.00 and $50,000; 2019-03-01 and Nov 7, 2026) | F25, G27, C26 |
| 34 | The expired-link card's call button runs past the card on phones | C22 |
| 35 | Vault log unreadable on a phone and its table not reachable by keyboard | A20, F36 |

## 4. Your decisions (each changes what gets built)

1. **Texts from a customer (C4):** treat a customer's own text as their OK for one-to-one replies about their request (as a missed call
   already does)? Recommended yes, with the wording added to the lawyer packet. Until then, replies to a texter go by email only.
2. **State rules and registrations (G15, A19, F37):** the agency menu still has "State rules" and the funding client still has Settings →
   State registrations. Remove both from the menus (data kept)? Recommended yes, matching "forget state rules".
3. **Guarantee wording (G14):** Plans and prices shows "Calls answered 98% · texts sent in time 95% within 60 seconds" under Guarantee.
   Keep it as a service promise, or reword so it promises no result?
4. **One link per funding file (F6, F11):** the client signs once and every later ask (lender authorization, fee terms, stips) goes on the
   same link through the Send dialog, instead of a second link emailed by hand. Recommended yes (it is what the spec says).
5. **Demo sending (A1, F7):** in a demo workspace, let signing and "Send the application" go through the demo sender (nothing leaves) so
   the demo can be shown end to end. Recommended yes.

## 5. Fix plan

- **Round 1 (started 2026-11-11 night, no decision needed):** lane 2 fixes the shell and the looks (items 1, 17, 20, 29 to 31, 34, 35,
  and the settings page titles); lane 1 fixes the Broken data items that need no decision (3, 4, 5, 9 to 12) after Release 8.1.
- **Round 2:** the funding flow (13, 14, 23, 24), email setup words (7, 15), people's names (16), and the rest of the Confusing list, plus
  your decisions above.
- **Round 3:** the design-system drift (32, 33) and the Polish list.
- Each round: tests first, a fresh review, the merge test run, then Release 9 to staging (each database push still asks you).
