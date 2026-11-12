# QA-3 phase B, area 6: public pages

Run 2026-11-12 on release-1 at `137a094c`, with `next start` on http://localhost:3300 and every vendor at a dead port. Every page was run signed out, in a fresh browser context.

**How it was driven:**
- Real input only: mouse clicks, taps (touch contexts at 390), `page.keyboard.type` and `press`, real mouse drags, CDP touch events for the finger signature, `setInputFiles`.
- No `fill`, no values or HTML set by `evaluate`, no server action called directly.
- Exceptions:
  - Native `<select>`s were focused, then answered with keys.
  - `window.print` was replaced by a counter, since headless browsers cannot print. So "Print" and "Download PDF" are proven to call print, not to print.

**Records:**
- Own clients in the demo agency: QA3 public HVAC, QA3 public Funding, QA3 public Links and QA3 public Partners.
- Bookings by "QA3 public …" visitors on Northside's pages.
- A QA3 deal and proposal in Trifecta (Demo).
- For PUB-031, a short-lived non-demo agency (QA3 public Agency), made and deleted inside the test.
- PUB-030 added a token to each of the demo's four document links (`link_token_add`, as setup.md says).
- Everything else of the demo was only read.

**How links were made:**
- **The way staff make them, where the app has a control:**
  - Settings → Calendars: Copy one-time link and Copy embed code.
  - The deal's Request documents → Make the link.
  - Invoice ⋮ → Copy link.
  - The deal's Proposal → New link.
  - Partners → Add a partner.
- **By SQL, where the app only emails a hash or cannot make one here:**
  - The booking confirmation link and the application's continue link.
  - Signer links (`seedSigningRequest`).
  - Partner sign-in and owner-confirmation links.
  - Unsubscribe and review links, signed as `links.ts` signs them.
  - The Authorize.net pay link.
  - Offers.
  - The connect invite: a demo client may not make one (EN004), and `connect_invite_resolve` never opens a demo agency's invite.

## 1. Results
C is Chromium, F is Firefox, W is WebKit. 1440 runs used the mouse, 390 runs used touch.

| ID | Result | Run | Note |
|---|---|---|---|
| PUB-001 | PASS | C 1440, C 390; F, W 1440 (EDITOR) | Zone change (keys on the list, then Show times); Next and Previous month; grid keys in all 3 browsers (ArrowDown a week, Up back, End, Home, 40× ArrowRight stops on Nov 30); a keyboard-only booking in F and W. 9 presses for the main task. Tap targets: F10 |
| PUB-002 | PASS | C 1440, C 390 | "You're booked"; `booked_via=booking_page`; consent row from the texts box; shows under Appointments on the team's contact page. Timeline wording: F02 |
| PUB-003 | PASS | C 1440, C 390 | Phone typed and field left: contact tagged "Started a booking", with a follow-up task for the calendar's person; seen by staff |
| PUB-004 | PASS | C 1440, C 390 | Google Calendar link; `booking.ics` downloads; Reschedule and Cancel links. Inside the change window: F01 |
| PUB-005 | PASS | C 1440, C 390 | Group page names personal calendars' people only; round robin booked, "With Marcus" shown only after booking |
| PUB-006 | PASS | C 1440, C 390 | One-time links from Settings book once; the second open reads "This link has expired" |
| PUB-007 | PASS | C 1440, C 390 | Own calendar with Confirm new bookers; hash replaced by SQL. Opening leaves the booking `booked`; "Confirm my booking" → `confirmed`, kept after reload |
| PUB-008 | PASS | C 1440, C 390 | New day, time, Continue, "Move my booking to …" → moved; zone kept |
| PUB-009 | PASS | C 1440, C 390 | Cancelled, reason "Cancelled by the customer"; the link then expired |
| PUB-010 | VENDOR | C 1440, C 390; F, W 1440 (EDITOR) | Due now, the rest and the refund rule shown before paying; Pending payment page; Pay → "The payment page did not open. Please try again." in all 3 browsers. Stripe connection and deposit by SQL |
| PUB-011 | PASS | C 1440, C 390 | All five dead token links read "This link has expired" (noindex, frame-ancestors 'none'); unknown pages read "This booking page is not available" (404). book-a-visit is by design (`supabase/migrations/20261025213333_round_robin_groups.sql:709-716`; `src/lib/calendars/words.ts:146-147`); Settings says "Booking page coming soon" and Copy link copies nothing |
| PUB-012 | PASS | C 1280 | Embed code from Settings, booked inside a frame on another origin |
| PUB-013 | PASS | C 1440, C 390 | Receptionist row by SQL; plain words; unknown slug 404. No demo client has the receptionist |
| PUB-020 | PASS | C 1440, C 390 | Empty Continue names each field; typed → "Check your email"; deal and link made; continue email queued. 8 presses. Demo `/apply` page viewed (axe clean) |
| PUB-021 | FAIL | C 1440, C 390 | Steps 2 and 3 typed and saved; Save and finish later answers in words. F03 (Back loses input), F07 |
| PUB-022 | PASS | C 1440 (C 390 partly) | "Saved, ending 6789." for SSN and EIN; the number is never in the page's HTML. At 390 the date of birth could not be typed under touch emulation (tool limit) |
| PUB-023 | PASS | C 1440, C 390 | Signed → "We have your application"; What you signed → View shows the kept text; `signing_requests` signed; kept after reload |
| PUB-024 | PASS | C 1440, C 390; F, W 1440 (EDITOR) | Link made by staff; GIF refused in words with focus on the field; PDF and HEIC sealed and stored in all 3 browsers; staff see "Received". F08 |
| PUB-025 | PASS | C 1440, C 390; F, W 1440 | No tick → "Tick each box you agree to, then confirm."; one tick → one authorization row |
| PUB-026 | PASS | C 1440, C 390; F, W 1440 | Half answer refused; saved; consent rows |
| PUB-027 | FAIL | C 1440, C 390 | Choices recorded, heading redraws, kept after reload; no disclosure attached, so its button was not shown. F04 |
| PUB-028 | PASS | C 1440, C 390 | Escape and Keep my file open close the dialog; Yes → closed; deal lost/changed_mind; link then 404 |
| PUB-029 | PASS | C 1440, C 390 | Expired and unknown links read the same; same answer from "Email me a new link"; a `link_new` message only for the real file |
| PUB-030 | PASS | C 1440, C 390 | The demo's four files: words per phase, no commission, axe clean |
| PUB-031 | VENDOR | C 1440, C 390 | Staff side refused for a demo client in words (correct). Page: one button, plain words; Continue to Google → "Google cannot be connected right now. … The link you were sent still works." |
| PUB-032 | PASS | C 1440, C 390 touch | Estimates typed, sent, Copy link; Accept makes INV-0001; decline reason reaches the owner. F05 |
| PUB-033 | PASS (Paid not run) | C 1440, C 390 | Manual invoice: no Pay, Print calls print, open lands on the timeline, voided shows only that. Stripe invoice (SQL) Pay goes to Stripe (blocked off-machine) |
| PUB-034 | VENDOR | C 1440, C 390 | No card field; Pay → 503 "Payment is not available right now…". F06 |
| PUB-035 | PASS | C 1440, C 390; F, W 1440 (EDITOR) | Sliders by real mouse drag, ArrowRight and tap in all browsers, lines recompute, "Back to the sent figures" works; Download PDF calls print; visit and task recorded. The editor would not send ("Choose an industry with an ROI block… Plans and prices first"), so content was built from the e2e fixture |
| PUB-036 | PASS | C 1440, C 390, no JavaScript | "Open the document" opens a new tab; events viewed, opened, consented, signed |
| PUB-037 | PASS | C 1440, C 390, no JavaScript | Typed name signs; Download signed copy; works without JavaScript |
| PUB-038 | PASS | C 1440, C 390 (finger); F, W 1440 (EDITOR) | Drawn stroke → "Drawing ready." → 4-page signed PDF; method `drawn` in every browser |
| PUB-039 | PASS | C 1440, C 390 | Hand-off; the old link stops; the new person's link signs |
| PUB-040 | PASS | C 1440, C 390 | Request becomes `paper_requested`. F11 |
| PUB-041 | PASS | C 1440, C 390 | Decline with a reason; request `declined` |
| PUB-042 | PASS | C 1440, C 390, no JavaScript | One button; "You are unsubscribed."; answered in place; consent revoked, source unsubscribe_link |
| PUB-043 | PASS | C | 302 to the review site, noindex; one click recorded for two the same day; tampered token → 404 "This link is no longer active." |
| PUB-050 | PASS | C 1440, C 390 | "Check your email" for any address; the address is never in the URL. Staff: "Partner added. No email went: connect an email account…" |
| PUB-051 | PASS | C 1440, C 390 | Sign in → "Welcome, Dana"; the same link used again is refused in words |
| PUB-052 | PASS | C 1440, C 390 | Home; "Copy your referral link" → "Link copied." |
| PUB-053 | PASS | C 1440, C 390 | Without the owner's tick: "Tick this box to say they agreed to hear from us"; sent → My referrals "Received" |
| PUB-054 | PASS | C 1440, C 390 | Public referral link → "Thank you"; referral credited to the partner (source link) |
| PUB-055 | PASS | C 1440, C 390 | Search finds the referral; a miss says "No referrals match that search"; nothing in the URL |
| PUB-056 | PASS (amounts not shown) | C 1440, C 390 | Totals, month filter (`?month=2026-11`), CSV download, never a rate; $0 because no commission rule was set |
| PUB-057 | VENDOR | C 1440, C 390 | Staff "Send the agreement" and "Send the W-9" → "Connect an email account first". The portal says "Not sent yet"; the tax-ID and signing steps could not run |
| PUB-058 | PASS | C 1440, C 390 | "Yes, contact me" → "Thank you"; a second use reads expired |
| PUB-059 | PASS | C 1440, C 390 | Sign out → "You are signed out."; the portal then goes to sign-in |

**On every page:**
- **Console:** only the browser's own "Failed to load resource 404" on pages that answer 404 by design.
- **Accessibility:** axe at WCAG 2.2 AA found no violation on any page run. The no-JavaScript and PDF-frame scans were skipped, since axe cannot run there.
- **Phone width:** no sideways scroll at 390.
- **Product rules:** no needless tool or vendor names, no promised results, no commission. Google, Gmail and Stripe appear only where the person connects or pays through them.

## 2. Findings

### PUBLIC-F01 · Confusing · PUB-004, PUB-008
- **Page:** `/b/northside-heating-air-demo/maintenance` at 390.
- **Steps:** tap today's first time, Continue, type the details, Book this time.
- **What happens:** the visit is 4 hours away and the calendar allows online changes only until 24 hours before. The booked step still says "You can reschedule or cancel online until 24 hours before." and shows Reschedule and Cancel booking. Both lead to "This booking can no longer be changed online".
- **Should:** inside the window, show the Call line and no dead links.
- **Shots:** `shots/public/pub004-inside-window-booked-chromium-390.png`, `shots/public/pub008-inside-window-chromium-390.png`. Console: none.
- **Code:** `src/components/booking/booking-flow.tsx:664-672`; the wording is `src/lib/booking/words.ts:58`.
- **Fix:** when the visit starts inside the change window, replace the links with the calendar's message and Call.

### PUBLIC-F02 · Confusing · PUB-002, PUB-003
- **Page:** the staff contact page after a public booking.
- **Steps:** book on `/b/northside-heating-air-demo/install-estimate`. Leaving the phone field saves a lead first. Then open the contact as staff.
- **What happens:** Activity holds only "Started a booking on Install estimate and has not chosen a time yet." Nothing says the person booked, while the Appointments card shows the booking.
- **Should:** a "Booked Install estimate for <day, time>" line, and the started line worded in the past.
- **Shot:** `shots/public/pub002-team-contact-chromium-1440.png`.
- **Code:** the line is written at `supabase/migrations/20261024223817_booking_page.sql:380`. `booking_page_book` (`supabase/migrations/20261102011643_appointment_series.sql:1186`) closes the task and removes the tag but writes no line.
- **Fix:** write a system activity in `booking_page_book`.

### PUBLIC-F03 · Broken (lost input) · PUB-021
- **Page:** `/d/<token>`, application step 3.
- **Steps:** type Amount 60000 and "What the money is for", choose Kind of funding, tick the box; press Back; press Continue.
- **What happens:** Amount and "What the money is for" are empty again, at 1440 and at 390.
- **Should:** Back keeps what was typed.
- **Shot:** `shots/public/pub021-step3-chromium-1440.png`.
- **Code:** `src/components/funding/apply/application-steps.tsx:125` (`go` unmounts the form) and `:302` (step 3 starts from saved answers only).
- **Fix:** keep the step's form values in state on Back, or save valid answers on Back.

### PUBLIC-F04 · Broken (product rule; state made by SQL) · PUB-027
- **Page:** `/d/<token>` at Decisions In, with two published offers.
- **What happens:** "Your offers" names Example Capital (Demo) and Sample Funding (Demo) while the data-sharing box is still unticked.
- **Should:** name a lender only when the client's authorization covers it, as the file's items already do.
- **Shot:** `shots/public/pub027-before-agree-chromium-1440.png`.
- **Code:** `src/lib/vault/link.ts:150` and `:173` read `lenders.name`. Items go through `private.link_lender_name` (`supabase/migrations/20261110142407_funding_f1_offer_fees.sql:126`).
- **Fix:** read the offer's lender through `link_lender_name`, else show "A lender".
- **Reach:** in normal use this shows after a revocation, or when the authorization never named that lender.

### PUBLIC-F05 · Confusing · PUB-032
- **Page:** `/e/<token>` for a business with no online payment (Manual).
- **What happens:** the estimate says "You can see and pay it on the next page." and then "View and pay invoice INV-0001". The invoice has no Pay and says "To pay, contact …".
- **Shots:** `shots/public/pub032-estimate-chromium-1440.png`, `shots/public/pub032-accepted-chromium-1440.png`.
- **Code:** `src/app/(public)/e/[token]/page.tsx:266` and `:78`.
- **Fix:** say "pay" only when the invoice will have a pay link.

### PUBLIC-F06 · Polish · PUB-034, PUB-043
- **What happens:**
  - The Authorize.net failure page ("Payment is not available right now. Please try again later, or contact …") has no phone and no way back.
  - It uses a plain system-font page, like the review link's text-only 404.
- **Shot:** `shots/public/pub034-after-pay-chromium-390.png`.
- **Code:** `src/app/(public)/pay/[token]/route.ts:178`.
- **Fix:** add the business's Call button and a Back link, and give it the public pages' look.

### PUBLIC-F07 · Polish · PUB-021, PUB-022
- **What happens:** the "Save and finish later" notice stays at the top of steps 3 to 5.
- **Shot:** `shots/public/pub022-secure-chromium-390.png`.
- **Code:** `src/components/funding/apply/application-steps.tsx:125`.
- **Fix:** `setNotice(null)` in `go`.

### PUBLIC-F08 · Polish · PUB-024
- **What happens:** the "We still need" heading sits over items that read "We received it".
- **Shot:** `shots/public/pub026-preferences-chromium-1440.png`.
- **Code:** `src/lib/funding/portal.ts:173`.
- **Fix:** retitle the group, or split out the received items.

### PUBLIC-F09 · Polish · PUB-032
- **What happens:** at 390 the business's phone number wraps mid-number: "(312) 555-" on one line, "0100" on the next.
- **Shot:** `shots/public/pub032-declined-chromium-390.png`.
- **Fix:** nowrap on phone numbers, and make them tel: links.

### PUBLIC-F10 · Polish · PUB-001
- **What happens:** at 390 the day cells are 40×40, the month arrows 36×36 and the "change" button 52×24. This meets the 24 px rule but is under the 44 px the funding pages use on phones.
- **Shot:** `shots/public/pub001-landing-chromium-390.png`.
- **Fix:** 44 px targets below 640 px.

### PUBLIC-F11 · Polish · PUB-040
- **What happens:** "Ask for paper instead" ends the signing link in one tap with no confirmation, just under Sign and agree. Close my file asks first.
- **Shot:** `shots/public/pub038-drawn-chromium-390.png`.
- **Code:** `src/app/(public)/s/[token]/page.tsx:189-195`.
- **Fix:** a confirm step.

## 3. Counts

| Result | Items |
|---|---|
| Items run | 47 |
| PASS | 41 |
| FAIL | 2 (PUB-021, PUB-027) |
| VENDOR | 4 (PUB-010, PUB-031, PUB-034, PUB-057) |
| BLOCKED | 0 |
| DEFERRED | 0 |

Findings by severity: Broken 2 (F03, F04), Confusing 3 (F01, F02, F05), Ugly 0, Polish 6 (F06 to F11).

## Clean-up
- **Deleted:** every QA3 public client, agency, deal, appointment, proposal and authorization, and the user `qa3-public-admin@example.com`. Verified by SQL.
- **Left in place:** the tokens added to demo links 1 to 4.
- **Cleared:** `private.booking_hits` rows (the booking rate limit) before each booking test.
- **Specs:** copied to `LEDGER\design\qa-3\scripts\public\` and deleted from `tests/e2e`. `qa3.config.ts` is kept for the other tester.
