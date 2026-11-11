# QA-1 phase B, area 2: CRM core (contacts, deals, conversations, calendar and booking, tasks, reviews)

Saved by the controller from the reviewer's hand-back (the harness refused the reviewer's write).

1. 31 findings: 6 Broken, 15 Confusing, 5 Ugly, 5 Polish. axe (WCAG 2.2 AA tags) is clean on every CRM screen I opened with its panels and dialogs open, at 1440 and 390, and no CRM screen scrolls sideways at 390 except the expired-link card.
2. Worst for a user: a reply by text to a customer who texted in is refused for lack of consent (C4), typed tags silently become different tags from the pack's (C1), Add contact makes duplicates (C2), and 3 of 4 demo clients (and every new client of those packs) have a calendar that cannot book anything, with a wrong "soon" message (C5).
3. Worst for a demo: every demo deal says "here today" / "Since today", even deals whose own history says they moved weeks ago (C3); only the HVAC client has conversations and appointments, and no client has reviews (C17, C18).
4. Fast and clear already: the public booking page (4 clicks, 3 steps), reschedule (4) and cancel (1) from a link, a deal's "Move to <next stage>" (1 click), the board's move menu (2 clicks, a keyboard path beside drag), live contact search by name, email or phone.
5. Biggest ease gaps: people are shown as email addresses everywhere (C7), no bulk actions, sort, export or saved segments on Contacts (C10), no way to log a call (C11), and two different message composers (C12).

## Clicks per task

Clicks are presses and choices (a select counts 1); typed means fields typed into. Driven with Playwright as an admin of the demo agency on Northside Heating & Air (Demo), and as a guest on its booking page.

| Task | Clicks | Typed | Screens | Verdict |
|---|---|---|---|---|
| Add a contact (Contacts → Add contact → Save contact) | 2 | 4 to 5 | 2 (form, then the contact) | Good; a duplicate email is not caught (C2) |
| Find a contact (Contacts search box) | 0 | 1 | 1 | Good: live, finds name, email or phone digits |
| Filter by tag or segment | 1 | 0 | 1 | Good; misses typed tags (C1) |
| Import a CSV (Import CSV → choose file → Import N rows) | 3 | 0 | 1 | OK; common headers are not matched (C20) |
| Add a tag to a contact (⋮ → Edit contact → Save) | 3 | 1, must type the stored key exactly | 1 | Poor (C1) |
| Log a call | 2 (Add note → Save note), no call log exists | 1 | 1 | Missing (C11) |
| Add a task (New task → Add task) | 2 | 2 (title, due) | 1 | Good |
| Complete a task (My tasks → Mark done) | 2 | 0 | 1 | Good; no undo (C19) |
| Text a contact from their page (Send a message → Send) | 2, then refused without consent; Record consent adds 3 more | 1 (+1) | 1 | Dead end until consent is recorded (C4) |
| Reply to a message (open thread → Send) | 2 | 1 | 1 | Refused for a texter with no consent (C4); held for quiet hours with no one-click "send at" (C13) |
| New deal (New deal → pick contact → Add deal) | 3 | 3 (search, name, value) | 1 dialog | Good |
| Move a deal on the board (⋮ → stage) | 2, or 1 drag | 0 | 1 | Good |
| Move a deal on its page | 1 to the next stage; 4 to any other (⋮ → Move to another stage → pick → Move) | 0 | 1 | Good |
| Mark a deal lost (⋮ → Lost) | 2 | 0 | 1 | Fast, but no reason is asked (C9) |
| Book an appointment, staff (Book appointment → day after ×2 → time → contact → "Book 9:00 AM") | 6 | 1 (contact search) | 1 dialog | OK on HVAC; impossible on plumbing, roofing, law (C5) |
| Book online, customer (day → time → "Continue with 9:00 AM" → "Book this time") | 4 | 4 to 5 | 3 steps | Very good |
| Reschedule from the link (day → time → Continue → Move my booking) | 4 | 0 | 2 | Good |
| Cancel from the link (Cancel my booking) | 1 | 0 | 1 | Good; the spent link's card overflows at 390 (C22) |

## Findings

Screenshots: `shots/phase-b/crm/<name>.png` are mine; `shots/<name>.png` are phase A's. File paths are under `release-1\src` unless they start with `scripts/` or `supabase/`.

### Broken

**C1. Broken: a tag typed as words becomes a different tag from the pack's own.**
Page: Add contact, Edit contact, Import CSV, Contacts filter. Shots: `shots/phase-b/crm/contact-added-1440.png`, `shots/phase-b/crm/contacts-tag-do-not-contact-1440.png`, `shots/phase-b/crm/import-done-1440.png`.
What a user meets: the tag field is free text "Tags (separated by commas)" with a hint listing raw keys ("new_lead, estimate_sent, ..., do_not_contact"). Everywhere else tags show as words ("New lead", "Do not contact"). I typed "Do not contact, VIP": stored as `["Do not contact","VIP"]`, shown as the same chip as the pack's `do_not_contact`, yet the Tag filter "Do not contact" did not list the contact. A CSV with "New lead;VIP" stored "New lead" next to another row's "new_lead": two tags that read the same.
Why it matters: filters, segments and workflow triggers keyed on the pack's tags miss these contacts, and nobody can see why. Adding one tag takes 3 clicks plus remembering a key.
Fix: a tag picker (chips from `client.tag_options`, type to filter, "Add new tag"). On the server, map a typed tag to an existing key when its words match (`humanize(key)` compared case-insensitively) and store new tags as keys. `components/contact-form.tsx:101-102`, `lib/actions/common.ts:506-510` (tagList), `app/(app)/clients/[clientId]/contacts/import/page.tsx` (splitList on tags).

**C2. Broken: Add contact makes a duplicate of an existing contact without a word.**
Page: Add contact. Shot: `shots/phase-b/crm/contact-new-duplicate-1440.png`.
What a user meets: I saved a second contact with an email already in the client; it opened a new contact page (ids 175 and 176, same email). Import and the booking page match on email or phone; Add contact does not.
Why it matters: two records split the timeline, the deals and the consent; one may be texted after the other opted out.
Fix: before insert, look up the email (email_key) and phone in the client; show "Qaone Crmtester already has this email. Open their page, or add anyway". `lib/actions/contacts.ts:38-52`.

**C3. Broken (wrong data in the demo): every demo deal is "here today" and "In this stage: Since today".**
Page: Deals board, a deal's page. Shots: `shots/hvac-pipelines-1440.png`, `shots/hvac-deal-1440.png`.
What a user meets: "Furnace replacement: Sutherland" shows "In this stage: Since today" while its History says "Moved from Financing Pending to Sold, Nov 3" and Closed "Nov 3". Every card on every demo board says "here today".
Why it matters: the demo contradicts itself in front of a prospect, and the "Deal has not moved" trigger and stale-deal views have nothing to show.
Fix: the seed inserts deals and back-dated stage moves but never runs the stage-clock backfill, so the insert trigger stamps now(). At the end of the deal seeding, run `select private.backfill_stage_entered_at()` as the seed's other superuser SQL does (`scripts/seed-demo.ts:300-345`, compare `:889`). The function is in `supabase/migrations/20261011191726_stale_deals.sql`.

**C4. Broken: a customer who texts in cannot be answered by text.**
Page: Conversations reply box, a contact's Send a message. Shots: `shots/phase-b/crm/contact-message-sent-1440.png`, `shots/phase-b/crm/conversation-thread-1440.png`.
What a user meets: my test contact texted "Hi, can someone come look at my AC this week?". Send on a text reply answered "This contact has not agreed to texts. Send it by email instead?" and nothing was queued. Only after Record consent (open it, set Purpose to "Transactional", Record: 3 clicks plus knowing the word "Transactional") did the reply go through to the next gate. Nothing records consent when someone texts in (`lib/connectors/sms-inbound.ts` writes none), and the send gate needs a consent row for every text, transactional too (gate 3 in `supabase/migrations/20261107075035_funding_f1_texts.sql`, about lines 298-320). In the demo, the people who texted (Dashiell Lovett, Anton Sutherland, Tomas Brandt) have at most a marketing consent, so no demo thread can be answered by text. I did not send on a demo thread, to leave the demo unchanged; this follows from the gate and the consent rows.
Why it matters: answering a customer's text is the inbox's first job, and the time-to-reply is the speed-to-lead promise. A contact with no email is a dead end.
Fix: product and counsel decision first (it belongs in the lawyer packet): treat a contact's own inbound text as consent for one-to-one transactional replies (a consent row with source `inbound_text`, as `missed_call` already does). In the UI, when a text is refused for consent, offer "They texted you first: record their OK to text" in one click beside "Send it by email". Words in `lib/automation/one-off.ts:366-372`.

**C5. Broken: plumbing, roofing and law cannot book anything; the calendar says class calendars come "soon".**
Page: Calendar for clients 2, 3, 4 (and the funding client). Shot: `shots/law-calendar-1440.png`.
What a user meets: no "Book appointment" button, and the line "Class calendars take bookings here soon." These clients have one calendar, the pack's "Book a visit", which is a service menu: it has no public page and the staff board cannot book on it. Northside works only because the demo seed gave it three extra calendars.
Why it matters: a new client made from these packs starts with a calendar that takes no bookings, and the page blames a feature they do not have while promising a future one (Renan's rule: show only what we can do).
Fix: when no calendar can book, say so and give the way out: "No calendar takes bookings yet." with a "Set up a calendar" button for owners and admins (Settings, Calendars). Remove the "soon" sentence. Give each pack a bookable personal calendar by default, and seed one per demo client. `components/calendars/calendar-board.tsx:104,133`, `lib/calendars/board.ts:41`. I did not check the contact page's Book appointment on these clients.

**C6. Broken: a staff member on a client they are not assigned to gets that client's whole menu, 12 links that all answer 404 (phase A note 3).**
Page: `/clients/3/...` as staff assigned to client 1 only. Shots: `shots/phase-b/crm/staff-unassigned-contacts-1440.png`, `shots/phase-b/crm/staff-unassigned-contacts-390.png`, `shots/staff-roofing-not-assigned-1440.png`.
What a user meets: the switcher says "Choose a client" while the sidebar draws Home, Results, Contacts, Deals, Calendar, Conversations, Reviews, Workflows, Approvals, Payments, Documents, Settings for client 3, with Contacts highlighted. Each one is the bare 404.
Why it matters: an old link or a typed address leaves a staff member in a menu of dead ends with no reason given.
Fix: the sidebar draws the client menu for any client id in the address (`components/app-sidebar.tsx:83-107`, `clientIdIn(pathname)`). When the id is not in the member's client list after the one refresh, draw the agency menu instead, and show the not-found page of C16 with "You don't have access to this client".

### Confusing

**C7. Confusing: people are email addresses everywhere.**
Page: owner selects (contact, deal, conversation), Contacts list, Deals list, Calendar, appointment panel. Shots: `shots/phase-b/crm/calendar-appointment-open-1440.png`, `shots/hvac-contacts-1440.png`, `shots/hvac-calendar-1440.png`.
What a user meets: "Owner: demo-owner@trifecta.test", calendar People chips "dana.reyes@trifecta.test", tiles "8:00 · marcus.bell@tri…" cut off, "With luis.ortega@trifecta.test", owner initials "DO" taken from an email. The public booking page says "With Luis".
Why it matters: an office manager assigns work by name; truncated emails on the calendar are unreadable.
Fix: a display name on each member (Team page, set at invite), shown everywhere, email as the fallback. `lib/data/team.ts` (getClientTeam returns emails only).

**C8. Confusing: the "Do not contact" tag stops nothing.**
Page: a contact, Contacts list. Shots: `shots/hvac-contacts-1440.png` (Tasha Pemberton), `shots/phase-b/crm/contact-added-1440.png`.
What a user meets: demo contact Tasha Pemberton is tagged "Do not contact" but has no Do not disturb switch on and no revoked consent; a workflow or a one-off text would still go to her. My contact showed the "Do not contact" chip above four switches all off.
Why it matters: a user who tags someone "Do not contact" expects the system to stop contacting them; this is a complaint and compliance risk.
Fix: tagging `do_not_contact` turns on Do not disturb for all channels (and removing it asks before turning them off), or drop the tag from the packs. Until then, warn on the contact page when the tag and the switches disagree. Switch words in `lib/contacts/dnd.ts`.

**C9. Confusing: a deal is marked Lost without a reason; "Lost reason" is asked when the deal is created instead.**
Page: Deals board menu, a deal's page, New deal. Shots: `shots/phase-b/crm/deal-lost-from-board-1440.png`, `shots/phase-b/crm/explore-new-deal.png`.
What a user meets: ⋮ → Lost moves the deal at once ("Moved QA tune-up: Crmtester to Lost."); its Lost reason stays empty. The HVAC pack's "Lost reason" field (Price, Timing, Went with competitor, ...) appears on the New deal form, where no deal is lost yet.
Why it matters: win-back and Results cannot say why deals are lost, which is where "make you more money" starts.
Fix: moving to the lost stage (board menu, drag, deal page) opens a one-question picker from the pack's lost reasons, skippable. Hide the lost-reason field on New deal. `components/board-card.tsx`, `components/move-stage-form.tsx`, `components/opportunity-form.tsx`.

**C10. Confusing: Contacts has no bulk actions, no sorting, no export, and segments cannot be made.**
Page: Contacts. Shots: `shots/hvac-contacts-1440.png`, `shots/phase-b/crm/contacts-segment-1440.png`.
What a user meets: no row checkboxes, no column sort, no export; the Segment filter lists only the pack's segments. `saveSegment` exists (`lib/actions/segments.ts:31`) but nothing in the UI calls it. Tagging 20 contacts is 60 clicks.
Why it matters: routine list work (tag everyone from an event, hand leads to a new owner, pull a list for a mailer) costs the time the product promises to buy back; GHL has all four.
Fix: checkbox column with a bulk bar (Add tag, Set owner, Add to workflow, Delete), sortable Name/Added/Last activity, "Save these filters as a segment", Export CSV. `components/contact-table.tsx`, `components/contact-list.tsx`.

**C11. Confusing: there is no way to log a call.**
Page: a contact's page. Shot: `shots/phase-b/crm/contact-note-saved-1440.png`.
What a user meets: Call dials through the app; a call made from the owner's own phone can only be written as a note (2 clicks plus typing). The note does not count as a call on the timeline or in Results.
Why it matters: most small-business calls happen on a cell phone; without a call log the history and the follow-up are incomplete.
Fix: "Log a call" in the header (beside Add note): outcome (Reached, Left voicemail, No answer), notes, optional follow-up task. `components/contact-header.tsx`.

**C12. Confusing: two different composers for the same job, both showing template code.**
Page: a contact's Send a message; Conversations reply box. Shots: `shots/phase-b/crm/contact-own-390-message.png`, `shots/phase-b/crm/contact-message-sent-1440.png`, `shots/phase-b/crm/conversation-thread-1440.png`.
What a user meets: the contact page has radio buttons Text/Email, no From, no saved replies, no length counter and no Send later. The inbox has a Text | Email | Note switch, From, "/" saved replies, a counter and Send later. Both say "Placeholders such as {{contact.first_name}} are filled in."
Why it matters: a user learns two tools for one task, and template syntax is developer language.
Fix: use the inbox composer on the contact page. Replace the syntax hint with an "Insert first name" button (and the saved-reply menu). `components/request-payment.tsx` (SendMessageForm), `components/conversations/composer.tsx`.

**C13. Confusing: when a text must wait for quiet hours, the only button offered is email.**
Page: Conversations reply. Shot: `shots/phase-b/crm/conversation-replied-1440.png`.
What a user meets: "Quiet hours, so it cannot go now. It can go Nov 11, 2026, 11:00 AM CST. Send it by email instead?" with one button, "Write it as an email". The app knows the next allowed time, but the user has to find Send later and pick that time again.
Why it matters: an extra screen and a chance to give up on the reply.
Fix: a primary "Send at 11:00 AM" button in that message, email as the second choice. `lib/automation/one-off.ts:366-372`, `components/conversations/composer.tsx`.

**C14. Confusing: an unknown contact time zone reads "Not set: texts go only 12:00–8:00 PM Eastern".**
Page: a contact's Details; the Call button. Shot: `shots/phase-b/crm/contact-added-1440.png`.
What a user meets: on a Chicago business, a contact with an Illinois (217) number gets an Eastern window; the Call button asks "We don't know Qaone's time zone. Call anyway?". Setting it is ⋮ → Change time zone.
Why it matters: the owner does not know the rule behind "12:00–8:00 PM Eastern" or why their own time zone is not used.
Fix: guess from the area code (fall back to the business's zone) and offer it in one click ("Central, from the area code: Use it"). Plain words: "Time zone not set. Until it is, texts go out only 11 AM–7 PM your time." `lib/time.ts:116`.

**C15. Confusing: the staff booking dialog opens on today with "No free times: Too soon to book".**
Page: Calendar → Book appointment. Shot: `shots/phase-b/crm/explore-book-dialog.png`.
What a user meets: the online minimum notice applies to staff too, so a same-day "no heat" visit needs "Another time"; nothing says that is the way.
Why it matters: same-day jobs are the urgent ones for HVAC and plumbing.
Fix: for staff, open on the first day with free times, and under "Too soon to book" say "Booking for today? Choose Another time." `components/calendars/book-dialog.tsx`.

**C16. Confusing: the app's 404 is the framework's bare page (phase A note 2).**
Page: any unknown record or route inside the app, `/partners/<unknown>`. Shots: `shots/phase-b/crm/404-contact-1440.png`, `shots/phase-b/crm/404-contact-390.png`.
What a user meets: "404 | This page could not be found." in a different typeface, no reason, no way back but the menu. A deleted contact's old link lands here.
Why it matters: users hit it from old emails, tasks and alerts.
Fix: add `src/app/(app)/not-found.tsx` (and a root `not-found.tsx`) using the app's EmptyState: "This page isn't here. It may have been deleted, or you may not have access to this client." with "Back to Clients" and "Agency HQ". None exists today (`src/app/(app)` has only `error.tsx`).

**C17. Confusing: Reviews is empty for every demo client, with no button to fix it.**
Page: Reviews. Shot: `shots/hvac-reviews-1440.png`.
What a user meets: "No Business Profile locations chosen. Connect Business Profile and choose its locations in Connection settings." as plain text; the only way on is a small "Business Profile locations" link at the top right. No way to ask a customer for a review from this page.
Why it matters: reviews are a selling point for every local business, and the demo shows nothing.
Fix: an empty-state button "Connect your Google reviews"; seed demo reviews (with a reply or two); add "Ask for reviews" linking to the review-request workflow template. `app/(app)/clients/[clientId]/reviews/page.tsx` (empty state).

**C18. Confusing (demo depth): only the HVAC client has conversations and appointments.**
Page: Conversations and Calendar of Clearflow Plumbing, Summit Roofing, Hartley & Cole Law. Shots: `shots/plumbing-conversations-1440.png`, `shots/law-calendar-1440.png`.
What a user meets: three of four industry demos show an empty inbox and an empty calendar that cannot book (C5).
Why it matters: a law firm or plumber watching the demo sees an empty product.
Fix: seed each demo client 3 to 5 threads (one awaiting reply), a week of appointments and one bookable calendar. `scripts/seed-demo.ts` (seedConversations, the calendars block).

**C19. Confusing: My tasks covers only the signed-in person's open tasks.**
Page: `/tasks`. Shots: `shots/phase-b/crm/tasks-mine-1440.png`, `shots/phase-b/crm/tasks-done-1440.png`, `shots/agency-tasks-1440.png`.
What a user meets: no team view for an owner, no done list, no undo after Mark done (the task vanishes), the Client filter needs "Apply" while Contacts filters apply at once, and the empty state does not say where tasks are made.
Why it matters: an owner cannot see what their staff left overdue.
Fix: tabs Mine / Team (owners and admins) / Done, auto-apply the filter, a "Done. Undo" status line, empty state "Add tasks from a contact or a deal with New task". `app/(app)/tasks/page.tsx`.

**C20. Confusing: Import CSV matches only exact column names.**
Page: Import contacts from CSV. Shots: `shots/phase-b/crm/import-mapped-1440.png`, `shots/phase-b/crm/import-done-1440.png`.
What a user meets: "Lead Source" stayed "Do not import"; "Phone Number", "E-mail", "Mobile" and "Full Name" would too (headers are matched by squashed equality to the field label). There is no full-name split, no back link or intro (a raw h1 at line 138 instead of PageHeader), the file input is the browser's unstyled "Choose File", and "Import finished: 2 created" has no link to the new contacts. No sample file to download.
Why it matters: a switching business's first job is importing its list.
Fix: a synonym list per field (source: lead source, source, origin; phone: phone number, mobile, cell; email: e-mail, email address), a "Full name" target split into first and last, PageHeader with "← Contacts", a styled file button, "View imported contacts" after the result, a template CSV. `app/(app)/clients/[clientId]/contacts/import/page.tsx:18-28,138`.

**C21. Confusing: the funding client has no public booking page (phase A note 5), area 1 to confirm.**
Page: `/b/trifecta-funding-demo/...`. Shot: `shots/public-booking-funding-book-a-visit-1440.png`.
What a user meets: its only calendar is the pack's service-menu "Book a visit", which has no page. A broker gets no "book a call with us" link to send.
Why it matters: a funding consult call is how a broker's applicants start.
Fix: same as C5: the funding pack ships a bookable "Funding consult call" personal calendar. Area 1 decides the name and length.

### Ugly

**C22. Ugly: the expired-link card scrolls 36 px sideways at 390 and cuts off the phone number (phase A note 1).**
Page: `/b/cancel/<token>` and `/b/reschedule/<token>` after use (and `/b/t/` on a switched-off calendar). Shots: `shots/phase-b/crm/public-cancel-spent-390.png`, `shots/phase-b/crm/public-reschedule-spent-390.png`, `shots/public-booking-once-link-switched-off-calendar-390.png`.
What a user meets: "Call Northside Heating & Air (Demo), (312) 555-0" runs past the card and the screen; measured 36 px of sideways scroll on both links.
Why it matters: this is the customer's only way forward on that page, and it is the one thing cut off.
Fix: the button inherits `whitespace-nowrap` (`components/ui/button.tsx:7`). In `components/booking/link-state.tsx:19-26` give the CallButton `h-auto whitespace-normal text-left` or shorten it to "Call (312) 555-0196" with the business name above.

**C23. Ugly: the reply box takes half the thread at 1440×900; an error pushes Send off the pane.**
Page: Conversations. Shots: `shots/phase-b/crm/conversation-thread-1440.png`, `shots/phase-b/crm/conversation-replied-1440.png`.
What a user meets: Text/Email/Note, From, Message, two hint lines and the buttons take about 350 of the pane's 650 px, leaving about 180 px for the conversation. With the quiet-hours message shown, Send sits half below the pane's edge.
Fix: From as a compact chip beside the channel switch, one hint line, a 2-row textarea that grows, the alert above the textarea in one line. `components/conversations/composer.tsx`.

**C24. Ugly: at 390 the Contacts filters stack four fields with ragged widths before the first contact.**
Page: Contacts @390. Shot: `shots/phase-b/crm/contacts-390.png`.
What a user meets: Search 288 px, Tag 198, Owner 305, Segment 285 wide; the first contact starts about 300 px down.
Fix: full-width fields, or Search plus a "Filters" button opening a sheet on phones. `components/filter-form.tsx`, `components/contact-list.tsx`.

**C25. Ugly: New deal scrolls a contact list inside a scrolling dialog.**
Page: Deals → New deal, @1440 and @390. Shots: `shots/phase-b/crm/explore-new-deal.png`, `shots/phase-b/crm/deal-new-390.png`.
What a user meets: eight contact radios in their own scroll box with half rows cut at both edges; "Add deal" is below the fold at 1440×900. The Book dialog uses the same picker.
Fix: a combobox (type to search, show 5 matches, "New contact" as the last option) and a sticky footer with Add deal. `components/contact-picker.tsx`, `components/new-deal-dialog.tsx`.

**C26. Ugly: raw values next to formatted ones.**
Page: a deal's Custom fields, Contacts Source, New task. Shots: `shots/hvac-deal-1440.png` (Estimate sent on "2026-11-04" under "Nov 3, 2026" dates), `shots/phase-b/crm/contact-task-panel-1440.png`.
What a user meets: date custom fields show ISO dates; contacts from the booking page have Source "booking" in lower case beside "Website form"; the task due label reads "Due (optional, America/Chicago time)".
Fix: a date case in `lib/contacts/phone.ts:48-55` (formatCustomValue) using the app's date format; Source "Online booking"; "Chicago time" or "Central Time" (as the calendar says) in `components/contact-forms.tsx:78,128`.

### Polish

**C27. Polish: wording.**
"here today" on cards reads oddly; "New today" or "3 days in stage" (`components/board-card.tsx:23`). "Colour shows the calendar" is the only UK spelling in the app (`lib/calendars/board.ts:28`). "No workflow can be started by hand. One can when it is on and starts from a contact." becomes "To start a workflow from here, turn on one that starts from a contact." (`components/contact-automations.tsx:95`). "Step 3 of 3" sits above "You're booked", which is not a step (`components/booking/booking-flow.tsx:683`). The appointment panel's "Give it to" is pre-filled with someone other than the current person; label it "Hand it to someone else". "From GoHighLevel import" names a vendor on a contact's Do not disturb line (`lib/contacts/dnd.ts:29`); "From your old CRM's import". Shots: `shots/hvac-pipelines-1440.png`, `shots/phase-b/crm/calendar-appointment-open-1440.png`, `shots/phase-b/crm/public-booked-1440.png`.

**C28. Polish: calendar details.**
The hover slot's "Book 9:30 AM" text runs over its 30-minute box, and the "Booked Qaone Crmtester: ..." line appears above the grid and pushes it down. Shot: `shots/phase-b/crm/calendar-appointment-open-1440.png`. Fix: smaller text or "+ 9:30" in the slot; show the booked line as a toast or in the header row. `components/calendars/calendar-grid.tsx`, `components/calendars/calendar-board.tsx:134`.

**C29. Polish: a spent booking link offers only Call.**
After cancelling, the customer's links say "This link has expired" with a Call button. Adding "Book a new time" to the business's booking page reveals nothing about the booking. Shot: `shots/phase-b/crm/public-cancel-spent-390.png`. `components/booking/link-state.tsx` (LinkExpired).

**C30. Polish: at 390 the sticky "Send a message" bar stays while the Send a message panel is open.**
Two buttons with the same label on screen. Shot: `shots/phase-b/crm/contact-own-390-message.png`. Hide the bar while the panel is open (`components/record-header.tsx`).

**C31. Polish: an unknown contact answers HTTP 200 with the 404 text.**
`/clients/1/contacts/999999` streams the not-found page after a 200 (the loading boundary has already started); an unknown route answers 404. Link checkers and monitors cannot see dead record links. Low priority; fixable by checking the id before the Suspense boundary or accepting it.

## Design review notes (impeccable critique, accessibility, product lens)

Method: single context, no sub-agents (the task's rules forbid them), so the critique's two assessments ran one after the other; the deterministic detector ran on the CRM sources (contacts, opportunities, pipelines, conversations, calendar, reviews, tasks, `/b`, and the contact, board, booking and conversation components). It found one item, `side-tab` (border-l-4) at `app/(public)/b/[client]/texts/page.tsx:34`, a blockquote of the consent line: a quote's left rule, so a false positive. No snapshot was written to `.impeccable/` (writes are limited to this folder).

Heuristic scores for the CRM core: visibility of status 3 (clear "Moved X to Y", "Booked ..." lines; wrong stage clock in the demo), match with the real world 2 (emails for people, tag keys, "Transactional", template code, IANA zone names), user control 2 (no undo on Mark done, Lost without a reason), consistency 2 (two composers, Apply vs instant filters, import page without the shared header, one UK spelling), error prevention 2 (duplicates, free-text tags, a do-not-contact tag that does nothing), recognition over recall 2 (tag keys, re-entering the quiet-hours time), flexibility 2 (no bulk, sort, export or saved segments; Ctrl K search and the board's move menu help), aesthetics 3 (calm, consistent cards and type; the reply box and nested scrolls are heavy), error recovery 3 (refusals in plain words with an alternative; bare 404), help 2 (page intros everywhere; empty states without a button). Total 23/40.

Cognitive load: the contact page shows 11 cards at once; Add contact shows all 14 HVAC custom fields expanded; the contact page already hides empty custom fields behind "Show 14 empty fields", and the add form could do the same.

Accessibility: axe clean (0 violations) on the contact page with its message and edit panels open, the conversation thread, the deal page, the New deal dialog, the Book dialog, Import, Add contact, and the public booking page's times and details steps, each at 1440 and 390. The board has a menu path beside drag (WCAG 2.5.7), switches for Do not disturb carry names, the thread's icon buttons have labels.

Personas. Office manager on day one: stuck at C4 replying to a customer who texted; types "VIP" as a tag and later cannot filter it (C1). Owner checking from a phone at 390: the filters push the list down (C24), the calendar list view and the thread work well. Power user cleaning up a list: no bulk, sort, export or saved segments (C10).

## Phase A notes judged

1. Expired-link card at 390: confirmed on `/b/cancel` and `/b/reschedule` after use, 36 px (C22).
2. Bare 404: confirmed for unknown records and routes, at both widths (C16).
3. Staff sidebar on an unassigned client: confirmed, cause found (C6).
5. Funding client booking page: should exist (C21; area 1 to confirm).

## How this was tested, and what was cleaned up

Untracked scripts in `release-1\tests\e2e\`: `qa-1b-crm-lib.ts`, `qa-1b-crm.config.ts`, `qa-1b-crm-explore.spec.ts`, `qa-1b-crm-flows.spec.ts` to `qa-1b-crm-flows5.spec.ts`, `qa-1b-crm-axe.spec.ts`, `qa-1b-crm-cleanup.spec.ts`. Run against the release build on 3300 (not stopped, not rebuilt). Members `e2e-qa1b-crm-admin@example.com` (admin) and `e2e-qa1b-crm-staff@example.com` (staff on client 1), both deleted at the end (`auth.users` holds no `e2e-qa1b-crm-%`), their saved sign-in files removed.

My own records, all removed at the end: 6 contacts with `e2e-qa1b-crm-*@example.com` emails (one manual, its duplicate, 2 imported, 2 booked online), my deal "QA tune-up: Crmtester", 3 appointments (one booked by staff, two online, one of them rescheduled and cancelled), 3 tasks, one inbound text I inserted for my contact (and its conversation), one consent, one booking change token, and the 5 staff alerts my bookings created for the demo's calendar people. No demo record was changed: I opened no demo thread and sent nothing on one. Nothing was sent: no outbound message row was written (texts were refused by the gates, the booking emails were not queued for the demo agency), `scheduled_messages`, `ai_reply_queue` and `google_event_jobs` are empty. The app's error log gained nothing from these runs. The real model was never called (no suggested reply was asked for; none is offered in the reply box).

Not checked: drag and drop on the board (Playwright's drag did not move the card; the e2e suite covers it, and the menu path works), the contact page's Book appointment on plumbing, roofing and law, Reviews with real reviews (the demo has none), email replies (the vendor addresses are dead by design), the call dialer beyond its first screen.
