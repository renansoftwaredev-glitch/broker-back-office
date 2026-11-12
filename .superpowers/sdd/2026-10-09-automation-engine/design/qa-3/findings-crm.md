# QA-3 phase B, area 2: CRM core

Run 2026-11-12 on release-1 at `137a094c`, with `next start` on http://localhost:3300 and every vendor at a dead port.

Signed in as two fresh members of the demo agency, made with the e2e helpers as `signin.spec.ts.txt` does, and deleted at the end:
- `qa3-crm-admin@example.com`, admin;
- `qa3-crm-staff@example.com`, staff on Trifecta Funding (Demo), Trifecta (Demo) and QA3 crm HVAC.

**How it was driven:**
- Real input only: mouse clicks, `page.keyboard.type` and `press`, real `page.mouse` drags, `setInputFiles` for the CSV picker.
- No `fill`, no values or HTML set by `evaluate`, no server action called directly.
- Native `<select>`s were focused and answered with the arrow keys. The contact filters apply as soon as they change, so they got type-ahead letters.
- Date fields were typed from the month segment: a click on the month, the digits, then ArrowRight to the hour where the field has no `max` (Chromium's year segment takes six digits there).
- Chromium at 1440 and 390 for every item. The 13 EDITOR items also in Firefox and WebKit at 1440.
- Each page's console was read. Chromium was clean everywhere except the voicemail 409 (F09) and the WebKit crash (F04).

**Why most sends say "Demo: not sent":**
- QA3 crm HVAC is a client of the demo agency, so texts, emails and calls are recorded as "Demo: not sent" / "Demo: not called" and never reach the dead port.
- To see the real refusals, `qa3-crm-vendor.spec.ts` made a short-lived non-demo agency, "QA3 crm Vendor Agency", with its own owner and an HVAC client. Its Twilio and Resend connections were marked connected on the dead port. Text, email, call and review reply were sent from the same screens, and the agency was deleted after.

**Records:**
- **QA3 crm HVAC** (client 46, HVAC pack, demo agency), made with `create_client_with_pack` as the admin. Kept for phase C.
- Made in client 46 by the UI: contacts QA3 crm Ada Wide/Phone (and Firefox and WebKit copies), duplicates, import rows, deals `QA3 crm nd …`, tasks, notes, consent, Do not disturb, scheduled texts and thread notes.
- Made in client 46 by SQL, as preconditions the UI cannot make:
  - the e2e helpers' team inbox (Ann, Ben, Cy, Dot) and composer people (Dex, Cara), with Twilio and Resend marked connected and one number;
  - 55 "Bulk" threads for Load more;
  - a finished call with a transcript, a voicemail, and inbound texts (as the Twilio hooks store them);
  - three reviews and a location (as the Google fetch stores them);
  - 56 `QA3 crm vol NN` deals (Show more, list pages);
  - a money field "QA3 crm Budget" on deals (Settings, Fields belongs to area 5);
  - three `QA3 crm mytasks` tasks, one with the receptionist-gaps key;
  - the AI add-on, for the Suggest reply check (switched off again at cleanup).
- My own records in demo clients:
  - Northside (1): QA3 crm Cal contacts and their visits, made in the Book dialog;
  - Trifecta (Demo) (5): `QA3 crm checklist` deals made with New deal.
  - All of them are removed.
- **Demo records changed and put back:**
  - Northside's service "Maintenance tune-up" had `deposit_cents` set to 2500 for CRM-086 only, then set back to null.
  - CRM-102 needs the agency owner: the QA3 admin's own membership row was set to `owner` for that test, then back to `admin`.

## 1. Results

C is Chromium, F is Firefox, W is WebKit. 1440 and 390 are the widths.

| ID | Result | Run | Note |
|---|---|---|---|
| CRM-001 | PASS | C 1440, C 390 | Typed "ada wid", the last name, an email part in capitals, phone digits: all find Ada. The text never reaches the address. "No contacts match your search." Clearing the box brings the list back |
| CRM-002 | PASS | C 1440, C 390 | Tag (type-ahead "Maint") applies at once and finds the typed pack tag; Owner "Mine" gives "No contacts match these filters"; Clear filters; Segment "Maintenance plan members" holds Ada. **Saving a segment is not possible: F08** |
| CRM-003 | PASS | C 1440, C 390 | 74+ contacts: Next page, Previous page |
| CRM-004 | PASS | C 1440, C 390; F, W 1440 | Every field typed and shown after reload; an invalid phone is named at the field and focused. Clicks: 5. F13 (ISO dates). W: the date fields are plain text boxes and answer "Use a date" (see F04) |
| CRM-005 | PASS | C 1440, C 390 | The same email in capitals asks "… already has this email. Open their page, or add anyway."; Add anyway makes the second |
| CRM-006 | PASS | C 1440, C 390; F, W 1440 | "Maint" + ArrowDown + Enter stores `maintenance_member`; typed "QA3 crm vip" + Enter adds a chip and does not send the form. F14 (words rewritten) |
| CRM-007 | PASS | C 1440, C 390; F, W 1440 | Dropdown (arrows), multi-select (clicks), date, number (1850 stored as a number), text, yes/no; money on the deal form: F05 |
| CRM-008 | PASS | C 1440; F, W 1440 | Picker, mapping by keys, the Preview leaves the unmapped column out, "Import 4 rows" gives "3 created, 1 updated, 0 skipped." with "Row 2: Phone not valid, left empty". F10, F12 |
| CRM-009 | PASS | C 1440, C 390 | Phone and plan retyped, a chip removed; after reload |
| CRM-010 | PASS | C 1440, C 390 | Focus lands in Note; the note is on the timeline |
| CRM-011 | PASS | C 1440, C 390 | Due typed: "Due Dec 1, 2026, 9:00 AM CST"; listed in My tasks |
| CRM-012 | PASS | C 1440, C 390 | Title and due edited ("Dec 3, 2026, 8:30 AM CST"); Mark done holds after reload |
| CRM-013 | PASS (demo), VENDOR half | C 1440, C 390 | Demo: a text with no consent gets "This contact has not agreed to texts. Send it by email instead?"; the email is "Demo: not sent." on the timeline. Non-demo: "Texts wait until the texting registration is approved. Send it by email instead?" |
| CRM-014 | PASS | C 1440, C 390 | Saved and shown. F15 (raw zone names) |
| CRM-015 | PASS | C 1440, C 390 | Asks first; Cancel keeps; Delete removes it from the list |
| CRM-016 | PASS | C 1440, C 390 | Saves when chosen; "Owner changed to …" on the timeline; the list shows it |
| CRM-017 | PASS | C 1440, C 390 | Texts on and off, held after reload. All channels on shows "Turned on by … on …"; off shows "Do not disturb is off for all channels." |
| CRM-018 | PASS | C 1440, C 390 | Email consent with typed source and evidence; "Consent in force" after reload |
| CRM-019 | PASS | C 1440, C 390 | Show and Hide empty fields. "Show N earlier entries" was not reached: no test timeline grew past one page |
| CRM-020 | PASS | C 1440, C 390 | $1,250.50 deal on the contact and in the Diagnostic Complete column |
| CRM-021 | PASS | C 1440, C 390 | "Set up scoring" opens Settings, Scoring. A score after a paid invoice is area 4 and the payment vendor |
| CRM-022 | VENDOR | C 1440, C 390 | The player and "Open the voicemail" get 409 "Connect Twilio again to play this voicemail." on a bare text page: F09 |
| CRM-023 | PASS | C 1440, C 390 | A text stored as the hook stores it shows "QA3 crm: yes, Tuesday works · Received" |
| CRM-030 | PASS | C 1440, C 390 | Pipeline tabs; Board and List; `?mine=1` with "Show every deal" |
| CRM-031 | PASS (W DEFERRED) | C 1440, C 390; F 1440; W 1440 | Mouse drag gives "Moved … to Dispatched / Diagnostic Booked."; saved after reload. At 390, dropped on the next column's visible edge. **W: the drag did not move the card**: native HTML5 drag, which Playwright's WebKit on Windows did not start. The keyboard path works in W. Touch drag not tried |
| CRM-032 | PASS | C 1440, C 390; F, W 1440 | Enter opens Move; focus inside; the column's own stage is not offered; ArrowDown, Enter: moved, focus back on the card, saved |
| CRM-033 | PASS | C 1440, C 390 | 20 cards, then 40 after Show more; the column says 56 deals |
| CRM-034 | PASS | C 1440, C 390 | 50, then 6 on page 2 (the oldest); Previous returns |
| CRM-035 | FAIL | C 1440, C 390; F, W 1440 | Found contact, A new contact and No contact all work. A new contact whose phone is on file is a dead end: **F03** |
| CRM-036 | PASS | C 1440, C 390 | Name, value, text, dropdown, date, money ($1,999.99), yes/no saved. A value with a comma is refused: **F05** |
| CRM-037 | PASS | C 1440, C 390 | Move to Lost works; no reason asked: F07 |
| CRM-038 | PASS | C 1440, C 390 | "Move to Dispatched / Diagnostic Booked" moves on one press |
| CRM-039 | PASS | C 1440, C 390 | "Add the 5 tasks for this stage"; a second press says "These tasks were added before. Nothing new to add."; 5 tasks |
| CRM-040 | PASS | C 1440, C 390 | Owner saved ("Owner saved: …"), shown on the board card; a task added on the deal |
| CRM-041 | FAIL | C 1440 | There is no Delete deal anywhere (funded deal 149's ⋮: Move to another stage, Edit deal): **F06** |
| CRM-045 | PASS | C 1440, C 390 | Client by keys, Apply (`?client=`), Clear filter |
| CRM-046 | PASS | C 1440, C 390 | Mark done holds after reload; "Answer them on Knowledge" opens `settings/receptionist-knowledge#knowledge-gaps`. "Write it on Replies" was not reached: it needs a prospecting reply-wait task (area 5) |
| CRM-050 | PASS | C 1440, C 390 | Tabs by click; arrows move focus and Enter opens (manual tabs); End; Mine's empty state in words; Show archived |
| CRM-051 | PASS | C 1440, C 390 | "rattl" finds Ann with the word marked; status line |
| CRM-052 | PASS | C 1440, C 390 | Unread (`?unread=1`), Channel Emails, Tag New lead |
| CRM-053 | PASS | C 1440, C 390 | Opening clears unread (0 after reload); the menu count drops 6 → 5; at 390 the thread has the screen, with Back to Conversations |
| CRM-054 | PASS | C 1440, C 390 | 3 chosen → "3 marked read."; Star; "2 assigned to …"; "1 assigned to nobody."; Archive to Archived and back |
| CRM-055 | PASS | C 1440, C 390 | 50 rows, then 65 or 66 |
| CRM-056 | PASS | C 1440, C 390 | Star held after reload; "Marked unread."; Archive and Bring back; Open contact |
| CRM-057 | BLOCKED (AI off in demo) | C 1440, C 390 | The ⋮ menu has only "Export conversation (CSV)": Auto-pilot is off in a demo agency |
| CRM-058 | PASS (demo), VENDOR half | C 1440, C 390; F, W 1440 | Email: subject, a bad CC named at the field, BCC; "Demo: not sent." with CC and BCC in the thread. Text by Ctrl+Enter: "This contact has not agreed to texts.", words kept. Non-demo email: "The account that sends this needs to be connected again. An owner can do it in Settings, Connections." (words kept; the message is marked failed) |
| CRM-059 | PASS | C 1440, C 390; F, W 1440 | "Hi /on" lists On our way; Enter inserts; Escape closes; "1 text · 20 left (includes the business name and STOP line)"; the draft comes back after leaving and reload, with "Your unsent draft is back." |
| CRM-060 | PASS | C 1440, C 390; F, W 1440 | Note tab, "@qa3-crm-st" lists the staff member, Enter inserts "@qa3-crm-staff@example.com "; "Note added."; the staff member's bell says "Alerts, 1 unread" with the mention. F11 |
| CRM-061 | PASS | C 1440, C 390 | Edit shows "· edited" after reload; Delete asks, then "Note deleted" |
| CRM-062 | PASS (UI); sending BLOCKED (engine tick) | C 1440, C 390 | "Goes Today 6:00 AM, Chicago time"; Ctrl+Enter in the message schedules ("Scheduled."); the "Scheduled for Today 6:00 AM, Chicago time" row is there after reload |
| CRM-063 | PASS (UI); sending BLOCKED (engine tick) | C 1440, C 390 | Words and a typed time edited and saved; Cancel removes the row |
| CRM-064 | BLOCKED (AI off in demo) | C 1440, C 390 | There is no Suggest reply in a demo agency (`conversations/page.tsx:78` passes `demo`), even with the AI add-on on. The model is a dead port anyway |
| CRM-065 | PASS | C 1440, C 390 | `conversation-2026-11-12.csv` with the header and Dot's email |
| CRM-066 | PASS | C 1440 | A text stored as the hook stores it appears in the open thread and the list preview without a reload |
| CRM-067 | PASS (demo), VENDOR half | C 1440, C 390 | Demo: "Call Dex" → "Demo: not called.", with a Demo call row. No phone: Call is disabled in the thread and absent in the contact header. Non-demo: "To call by your phone, we ring your cell first. Add your cell in Settings, My calls" |
| CRM-068 | PASS (demo) | C 1440, C 390; F, W 1440 | Search "Dex" finds him. Keypad 4-8-4, typed 5550129, Delete the last digit, 8. "Call (484) 555-0128" asks "Add … as a new contact and call?"; Add and call; "We don't know this contact's time zone. Call anyway?"; "Demo: not called."; the contact is saved with source Dialer |
| CRM-069 | BLOCKED (vendor) | none | An incoming call needs Twilio Voice to ring the browser; the dead port cannot |
| CRM-070 | PASS | C 1440, C 390 | Six outcome buttons; Connected → "Outcome saved: Connected."; Do not call asks "Never call this number again from this business? This cannot be undone." (Cancel) |
| CRM-071 | PASS | C 1440, C 390 | Summary in three labelled lines; Transcript; Copy → "Transcript copied." |
| CRM-072 | BLOCKED (vendor) | C 1440 | The demo never asks for the microphone, and the non-demo owner has phone mode with no cell, so a browser call never starts here |
| CRM-080 | PASS | C 1440, C 390 | Day, Week, Month, List each marked current; Next and Previous; Month counts; at 390 an agenda |
| CRM-081 | PASS | C 1440, C 390 | 1440: unticking the Install estimate chip hides its visits. 390: selects. List: Status filter by keys |
| CRM-082 | PASS | C 1440; F, W 1440 (C 390 has no grid) | ArrowDown and Up move by slot, Right and Left by day, End and Home. Enter on a free time opens Book at that time; Escape gives focus back. 390 shows an agenda list, so it has no grid keys |
| CRM-083 | FAIL | C 1440, C 390; F 1440; W 1440 | Booking works: a free time click, typed day, time chips, a new contact typed, notes. But **F01** (the name is split at the first space), **F02** (a phone on file books the other contact silently), and **W: typing in the Day field crashes the page (F04)** |
| CRM-084 | PASS (W: F04) | C 1440, C 390; F 1440; W 1440 | "That time is outside Maintenance's booking hours. Book anyway?" Book anyway books 7:00 PM; the typed day, The day after, and "0700P" typed into Another time give 19:00. W crashes on the Day field (F04) |
| CRM-085 | PASS | C 1440, C 390 | Repeats, "After a number of visits" 3 → "Booked … and 2 more visits so far. Every week on Thursday at 8:00 AM, 3 visits." |
| CRM-086 | VENDOR | C 1440, C 390 | Deposit offered on a service that takes one; booked; "The deposit link did not go: To take a deposit when people book, connect Stripe or Authorize.net on the Connections page and choose it in Settings, Payments." The demo service was put back |
| CRM-087 | PASS (demo) | C 1440, C 390 | "Sent QA3 crm Cal Wide a one-time link by email. It books one time within 7 days." The message is stored with status `demo`: F16 |
| CRM-088 | PASS | C 1440, C 390 | Status Confirmed by keys → "QA3 crm Cal Wide: confirmed." and "marked confirmed" on the timeline |
| CRM-089 | PASS | C 1440, C 390 | Move to the last free time: "Moved … at 4:00 PM" |
| CRM-090 | PASS | C 1440 | On the Nov 26 visit of a three-visit series, "This and the following visits" → "Moved 2 visits of QA3 crm Cal Wide."; Nov 26 and Dec 3 moved, Nov 19 kept |
| CRM-091 | PASS | C 1440, C 390 | Round robin: "Give it to" by keys and Reassign → "QA3 crm Cal Wide: given to marcus.bell@trifecta.test." (no "Assign anyway?": nobody had left) |
| CRM-092 | PASS | C 1440, C 390 | Cancel with a typed reason → "…: cancelled."; status `cancelled` with the reason |
| CRM-093 | PASS | C 1440, C 390 | "note saved"; the note is there after reload |
| CRM-094 | PASS | C 1440, C 390 | Save this list with a typed name; it reopens with its Status filter; Remove |
| CRM-095 | PASS | C 1440, C 390 | Mark completed and Mark no-show change the statuses; activity lines |
| CRM-096 | PASS | C 1440, C 390 | Record a past visit with a typed name, a typed time, a length by keys and notes → "Visit recorded: "QA3 crm past tune-up", Thu Nov 5, 10:00 AM" |
| CRM-100 | PASS | C 1440, C 390 | "New reviews (last 30 days): 3 · Google rating 4.6 from 31 reviews"; newest first; the locations link opens Connections; staff see the list without Post reply |
| CRM-101 | VENDOR | C 1440, C 390 | Typed reply → "Connect Business Profile again in Connection settings, then try again. Nothing was posted."; words kept; nothing stored. The same in the non-demo client |
| CRM-102 | PASS | C 1440 | Admin: "Only the owner can change this." Owner: Turn on → after reload "Turn off" and "Turned on by you on …"; put back |
| JOB-CRM-1 | BLOCKED (vendor); display PASS | C 1440, C 390 | An inbound text stored as the hook stores it shows in the thread, the list and the timeline. Twilio's signed webhooks and delivery status were not run |
| JOB-CRM-2 | BLOCKED (vendor) | none | Calls, recordings and transcripts need Twilio. A stored transcript displays (CRM-071) |
| JOB-CRM-3 | BLOCKED (engine tick, AI) | none | Auto-pilot is off in the demo agency and the engine tick does not run |
| JOB-CRM-4 | BLOCKED (engine tick, vendor) | none | Google Calendar writes |
| JOB-CRM-5 | BLOCKED (engine tick, vendor) | none | Staff alerts by email and text |
| JOB-CRM-6 | BLOCKED (vendor) | none | The Resend inbound webhook is signed by the vendor |
| JOB-CRM-7 | BLOCKED (engine tick, vendor) | none | Review fetch. Stored reviews display (CRM-100) |

## 2. Findings

Shots are under `LEDGER\design\qa-3\shots\crm\`; Firefox and WebKit shots start with `firefox-` or `webkit-`. File:line is from release-1 at `137a094c`. "QA-1 Cn" marks a QA-1 finding that is still open, checked again here.

### Broken

**CRM-F01. Broken: the Book dialog's "A new contact" splits the name at the first space.**
- Items: CRM-083; it also affects CRM-084 to CRM-086, which use the same contacts.
- Page: `/clients/1/calendar` (any calendar's Book appointment).
- Steps:
  1. Book appointment.
  2. Choose a Calendar with the arrows and a time.
  3. Click "A new contact".
  4. First name: type `QA3 crm Cal`. Last name: type `Wide`. Type a phone and an email.
  5. Press Book.
- What happened: "Booked QA3 crm Cal Wide: …". The contact is stored as first name `QA3`, last name `crm Cal Wide` (contacts 392, 394, 395). Everything that uses the first name ({{contact.first_name}}, "Hi …") now says "QA3". A "Mary Ann" + "Lee" becomes "Mary" + "Ann Lee".
- Should: keep the two fields as typed, as Add contact and New deal do.
- Shot: `book-dialog-1440.png` (the typed fields).
- Console: clean.
- Code:
  - `src/components/calendars/book-dialog.tsx:143` joins first and last into one `name`;
  - `supabase/migrations/20261025213333_round_robin_groups.sql:477-478` (`appointment_book`) splits it with `split_part(v_name, ' ', 1)`.
- Fix: send `first_name` and `last_name` in `p_new` and insert them as given; keep `name` only for the public page's single field.

**CRM-F02. Broken: "A new contact" with a phone or email already on file books that other contact, and the screen names the typed person.**
- Items: CRM-083.
- Page: `/clients/1/calendar`, Book appointment.
- Steps:
  1. Have "QA3 crm Cal Wide" on file at (312) 555-0471.
  2. Book appointment → a time → "A new contact".
  3. Type `QA3 crm Cal` / `Dup` and phone `312 555 0471`.
  4. Press Book.
- What happened:
  - The dialog closes with no question. The visit goes to QA3 crm Cal Wide and no "Dup" contact is made. Only Wide's timeline says "Booked with details that differ: name QA3 crm Cal Dup".
  - In the other order (Dup on file, Wide typed) the line read "Booked QA3 crm Cal Wide: Thursday, November 19 at 12:00 PM.", while the visit was Dup's.
- Should: ask first, as Add contact does ("… already has this phone number. Open their page, or add anyway."): book for the person on file, or add the new one.
- Shot: `book-dialog-dup-phone-grid.png`.
- Console: clean.
- Code: `supabase/migrations/20261025213333_round_robin_groups.sql:463-474`. The team dialog uses the same silent match on phone or email as the public booking page.
- Fix: return the match to the team dialog and ask; keep the silent match for the public page.

**CRM-F03. Broken: in New deal, "A new contact" whose phone or email is on file is a dead end.**
- Items: CRM-035 (C 1440, C 390, F, W).
- Page: `/clients/46/pipelines`, New deal.
- Steps:
  1. New deal → type a deal name.
  2. Click "A new contact".
  3. Type a name and a phone that a contact already has.
  4. Press Add deal.
- What happened: the dialog stays open with "The new contact was not saved. QA3 crm New 1440 already has this phone number. Open their page, or add anyway." There is no "Open their page" link and no "Add anyway" button. Pressing Add deal again repeats the message. The only way on is to scroll up and pick the existing person.
- Should: offer what the words name.
- Shots: `new-deal-dup-phone-390.png`, `firefox-firefox-new-deal-newcontact-after-1440.png`.
- Console: clean.
- Code: `src/components/new-deal-dialog.tsx:39-44` shows `createContact`'s duplicate message (`src/lib/actions/contacts.ts:68`), which is written for the Add contact page's two buttons (`src/components/contact-form.tsx:121-131`).
- Fix: in the dialog, offer "Use <name>" (chooses them in the list) and "Add anyway" (calls `createContact` with `anyway: true`).

**CRM-F04. Broken (browsers without a date picker): typing in the Book dialog's Day field crashes the calendar to "Something went wrong".**
- Items: CRM-083, CRM-084 (W).
- Page: `/clients/1/calendar`, Book appointment.
- Steps (WebKit 1440, where `<input type="date">` is a plain text box):
  1. Book appointment.
  2. Click the Day field and type `11152026`.
- What happened: on the first key the page error "RangeError: Not a YYYY-MM-DD date: "12026-11-12"" fires, then "date value is not finite in DateTimeFormat format()". The calendar page is replaced by "Something went wrong" and what was chosen is lost.
- Context:
  - Chromium and Firefox only ever hand a full date or nothing to the field, so they are safe.
  - Playwright's WebKit on Windows has no date picker. Older Safari and some embedded browsers are the same.
  - On the same browser, Add contact's date fields answer "Use a date" at the field, which names no format.
- Should: ignore a partial day and keep the last good one; say the format if the field takes typing.
- Shot: none (the page crashed). The error context is in the run folder.
- Console: `[pageerror] RangeError: Not a YYYY-MM-DD date: "12026-11-12"` and `"112026-11-12"`; `[error] RangeError: date value is not finite in DateTimeFormat format()`.
- Code:
  - `src/components/calendars/book-dialog.tsx:279` sets the day state to any non-empty value;
  - `src/lib/time.ts:72-74` (`dateMs`) throws on it.
- Fix: `onChange` sets the day only when `/^\d{4}-\d{2}-\d{2}$/` matches and `isDay` passes. "Use a date" becomes "Use a date like 2026-11-15" (`src/lib/actions/common.ts:473`).

### Confusing

**CRM-F05. Confusing: a deal's value and money fields refuse "4,200.75".**
- Items: CRM-036, CRM-007.
- Page: a deal → ⋮ Edit deal.
- Steps: in Value (USD), type `4,200.75` → Save changes.
- What happened: "Enter an amount like 1250.50" at the field. The funding money fields take "1,450" and "$1,450".
- Should: take the thousands comma and a leading $, as funding does.
- Shot: `deal-edit-comma-1440.png`.
- Console: clean.
- Code: `src/components/opportunity-form.tsx:57-60` and `src/lib/fields/validate.ts:46` call `toCents` (`src/lib/money.ts:13`) on the raw text. Funding strips "$" and "," first (`src/lib/actions/common.ts:491`).
- Fix: strip `$` and `,` inside `toCents`, so every money field agrees.

**CRM-F06. Confusing: a deal cannot be deleted anywhere.**
- Items: CRM-041.
- Page: any deal's ⋮ (funded deal 149, and the HVAC deals).
- Steps: open the deal → ⋮.
- What happened: the only items are "Move to another stage" and "Edit deal". A deal made by mistake stays for good. The funded-deal guard (CR034) has nothing to guard.
- Should: offer Delete deal (asks first; a funded deal refused in the guard's words).
- Shot: `deal-funded-menu.png`.
- Console: clean.
- Code: the menu is built in `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/(deal)/page.tsx:566-570`. No `deleteOpportunity` action exists.
- Fix: a `deleteOpportunity` action and a destructive ⋮ item with the shared ask-first dialog.

**CRM-F07. Confusing: a deal goes to Lost with no reason asked (QA-1 C9, still open).**
- Items: CRM-037, CRM-035.
- Page: a deal → ⋮ Move to another stage.
- Steps: choose Lost → Move.
- What happened: "Moved to Lost." with no reason asked. "Lost reason" is a field on New deal instead.
- Shots: `deal-move-lost-1440.png`, `new-deal-found-390.png`.
- Fix: as QA-1 C9: ask the reason on the move to a lost stage; leave it off New deal.

**CRM-F08. Confusing: a contact segment cannot be saved (QA-1 C10, still open).**
- Items: CRM-002.
- Steps: filter Contacts by a tag. Then look on Contacts, Settings, the pack page and Find anything.
- What happened:
  - Contacts offers only "Clear filters".
  - Settings mentions no segment or saved list.
  - The pack page's "Saved lists" is read-only.
  - Find anything "segment" finds nothing.
  - `saveSegment` (`src/lib/actions/segments.ts:31`) has no caller.
- Shots: `segments-contacts-filtered.png`, `segments-pack-saved-lists.png`, `segments-find-anything.png`.
- Fix: "Save as a segment" beside Clear filters when a filter applies, calling `saveSegment`.

**CRM-F09. Confusing: a voicemail that cannot play opens a bare text page naming Twilio.**
- Items: CRM-022.
- Page: a contact's timeline, Missed call with voicemail.
- Steps: click "Open the voicemail".
- What happened:
  - A new tab with only "Connect Twilio again to play this voicemail.": no app frame, no way back, and a vendor name in the words.
  - The inline player shows nothing.
- Should: say it in the timeline, in the app's words ("This voicemail can't play until calls are connected again in Settings, Connections."), with a link.
- Shot: `contact-voicemail-open-1440.png`.
- Console: `Failed to load resource: the server responded with a status of 409 (Conflict) @ /clients/46/calls/10/voicemail`.
- Code: `src/app/(app)/clients/[clientId]/calls/[callId]/voicemail/route.ts:40-41` (also "Play it in your Twilio Console").
- Fix: check playability when the timeline loads and show the words there. Drop the vendor name.

**CRM-F10. Confusing: a CSV row with a new email but a phone on file is merged into that other contact, and its email is dropped.**
- Items: CRM-008.
- Page: `/clients/46/contacts/import`.
- Steps:
  1. Import a CSV in which `qa3-crm-imp-fi1@example.test` has phone (312) 555-0431. That phone belongs to "QA3 crm Imp One ch" (another email).
  2. Map the columns, then Import.
- What happened:
  - "2 created, 2 updated, 0 skipped." Rows 1 and 3 updated the "ch" contacts (by phone).
  - Their own emails and names were not kept anywhere.
  - The report does not say which contacts were updated or that an email was left out.
- Should: match by phone only when the row has no email (or the match has none). Otherwise make a new contact, or list "Row 2: phone matches One ch, who has another email" in the report.
- Shot: `firefox-firefox-import-finished.png`.
- Console: clean.
- Code: `src/lib/actions/import.ts:15-17` (`import_contacts`: email, then phone).
- Fix: as above, in `import_contacts`.

**CRM-F11. Confusing: people are email addresses everywhere (QA-1 C7, still open).**
- Items: CRM-016, CRM-040, CRM-060, CRM-080, CRM-091.
- What a user meets:
  - Owner lists show `qa3-crm-admin@example.com`.
  - The calendar says "With dana.reyes@trifecta.test".
  - "Give it to marcus.bell@trifecta.test".
  - The @mention puts "@qa3-crm-staff@example.com " into the note.
  - The Owner filter lists every agency member's email, including the other tester's.
- Shots: `calendar-week-1440.png`, `composer-mention-1440.png`.
- Fix: as QA-1 C7: a display name per member, with the email as the fallback.

**CRM-F12. Confusing: Import CSV matches only exact column names (QA-1 C20, still open).**
- Items: CRM-008.
- What happened: "First", "Last", "Mobile" and "Labels" start as "Do not import". Only "E-mail" was matched.
- Shot: `import-mapping.png`.
- Fix: as QA-1 C20 (a synonym list per field).

### Ugly

**CRM-F13. Ugly: custom date fields show ISO dates (QA-1 C26, still open).**
- Items: CRM-004, CRM-007, CRM-036.
- What happened:
  - Contact: "Last service 2026-10-05" beside "Date of birth Mar 14, 1980".
  - Deal: "Estimate sent on 2026-11-10".
  - Booking contacts show Source "booking" in lower case.
- Shots: `contact-after-save-1440.png`, `deal-edit-comma-1440.png`.
- Code: `src/lib/contacts/phone.ts:48-55` (`formatCustomValue` has no date case).
- Fix: a `date` case using the app's date format.

### Polish

**CRM-F14. Polish: a typed tag's words are rewritten.**
- Items: CRM-006.
- Steps: Add contact → Tags → type `QA3 crm vip` → Enter.
- What happened: the chip, and the tag everywhere after, reads "Qa3 crm VIP". The tag is stored as the key `qa3_crm_vip` and turned back into words by `humanize`.
- Shot: `contact-new-tags-1440.png`.
- Code: `src/lib/contacts/tags.ts:9` (`tagKey` lower-cases), shown through `src/lib/format.ts:23` (`humanize`).
- Fix: keep the words as typed for a new tag (a label beside the key), and show those.

**CRM-F15. Polish: a contact's time zone shows as a zone id ("America/Denver").**
- Items: CRM-014.
- What happened: Details says "Time zone America/Denver", and Change time zone lists "America/New York"-style names. New client already shows "Denver (Mountain)".
- Shots: `contact-timezone-1440.png`, `contact-page-390.png`.
- Code: `src/components/contact-forms.tsx:234-238`.
- Fix: reuse New client's zone words and grouping.

**CRM-F16. Polish: in the demo, the one-time link says "Sent".**
- Items: CRM-087.
- What happened: "Sent QA3 crm Cal Wide a one-time link by email." The message is stored with status `demo`, and the composer says "Demo: not sent." for the same case.
- Shot: `book-once-link-1440.png`.
- Code: `src/components/calendars/book-dialog.tsx:430`.
- Fix: in a demo agency, say "Demo: not sent. In a live account this sends …".

## 3. Counts

- **Items run:** 87 (CRM-001 to CRM-102 and JOB-CRM-1 to 7).
  - PASS 70: this includes "PASS (demo)" and "PASS (UI)" rows CRM-013, 058, 062, 063, 067, 068 and 087. CRM-013, 058 and 067 also had their vendor half checked in the non-demo agency.
  - FAIL 3: CRM-035, CRM-041, CRM-083.
  - VENDOR 3: CRM-022, CRM-086, CRM-101.
  - BLOCKED 11: CRM-057, CRM-064, CRM-069, CRM-072, JOB-CRM-1 to 7. The sending half of CRM-062 and CRM-063 is also blocked by the engine tick.
  - DEFERRED 0 whole items. CRM-031's WebKit drag is a tool limit.
- **Findings:** 16.
  - Broken 4: F01, F02, F03, F04.
  - Confusing 8: F05, F06, F07, F08, F09, F10, F11, F12. F07, F08, F11 and F12 are QA-1 C9, C10, C7 and C20, still open.
  - Ugly 1: F13 (QA-1 C26).
  - Polish 3: F14, F15, F16.
- **EDITOR items in Firefox and WebKit:**
  - CRM-006, 007, 008, 032, 035, 058, 059, 060, 068 and 082 work in both. CRM-035's dead end (F03) is the same in both.
  - CRM-031: drag works in Firefox; deferred in WebKit.
  - CRM-083 and 084: work in Firefox; WebKit crashes (F04).
  - CRM-064 is blocked in every browser.
