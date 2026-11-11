# QA-2 agent 5: scale (volume, other browsers, dark mode)

Saved by the controller from the agent's hand-back (the harness refused the agent's write). Screenshots: `shots/scale/` (680 files, 106 MB; local, not committed).

Tested: release/r8 (a5d1de2f), the production build on http://localhost:3300 from `release-1`, release stack 573xx, 2026-11-11. Brief: `LEDGER\qa-2-brief.md` (agent 5). Screenshots: `shots/scale/` (volume `vol-*`, browsers `browsers/<run>/`, dark mode `dark/`).

## Summary

At volume (10,000 contacts, 2,000 deals, 50,000 messages, a year of appointments, 1,000 invoices) nothing crashed and no page returned an error. The database stayed fast: every main read finished under 300 ms, most under 30 ms. What breaks at volume is what the pages choose to show:

- **Deals stops at 500 deals.** The board and the list read only the newest 500 deals of a pipeline. With 1,500 in one pipeline, 1,000 deals can't be reached from Deals, and every column says 62 deals where 186 to 192 are open (SC1).
- **Agency HQ undercounts once an agency has more than 1,000 open funding files.** With 1,157 open it says "963 funding files stuck"; Funding HQ, which counts in SQL, says 1,112 (SC2).
- **Big pages crawl on a phone.** On a throttled phone the deals list takes 9 to 10 s and the board up to 9.5 s. Calendar month and Payments take 3 to 6 s (SC3, SC5, SC6).
- **Contacts lists the oldest first, with no total and no last page.** Today's contacts sit on pages 201 to 239 (SC4).
- **What worked:**
  - A 2,000-row CSV import took 8.5 s and was correct: 1,900 created, 100 updated, no automation started.
  - Contact search, Find anything, conversation search and Load more all answered in 0.3 to 1.4 s.
  - The Payments CSV export of 1,000 invoices took 0.2 s.

**Other browsers.** Firefox draws every page like Chromium: same heights, under 4 % of pixels differ, all flows pass. It logs one CSP error per page from Zod's eval check (SC10). WebKit with the iPhone 14 profile passes every flow; it differs in font weight, native selects and noisy prefetch errors (SC12 to SC14), and the volume board is slow there (12.4 s to open it and move a deal, SC3).

**Dark mode.** The app ignores the OS colour setting; only its own theme cookie decides (SC15). With the app's dark theme on every page phase A captured (222 pages, 446 captures at 1440 and 390 px):
- no colour-contrast violation;
- no light area left on an app page;
- no white flash on any page that exists;
- axe finds the same 7 nodes as phase A's light run.

The one dark-mode fault is the framework 404, which follows the OS instead of the app (SC8). Public pages, the printed audit report and the proposal stay light by design.

**Counts by severity:** Broken 2, Slow 4, Ugly 3, Polish 6 (SC1 to SC15).

**How to read the timings.** The PC ran at 100 % CPU for much of the session (a game and other QA agents), so single loads swing by 10x. The volume cost is therefore measured two ways:
- volume against a control, interleaved: medians of 4 rounds, with a client that has little or none of that data loaded between each volume load;
- SQL timed as the signed-in owner.

## What was loaded (all in this agent's own agency, removed at the end)

Agency "E2E QA2 Scale" (id 4), owner `e2e-qa2-scale-owner@example.com`. Two clients:
- "E2E QA2 Scale HVAC" (id 9, HVAC pack v20, Complete plan);
- "E2E QA2 Scale Funding" (id 10, funding pack v18, own account).

How the rows went in:
- as `service_role` through SQL on the release database;
- in transactions of 500 to 5,000 rows with a 1 s pause between them;
- with `engine.bulk` on (as `import_contacts` does), so no automation started;
- every other trigger ran (conversations, inbound activity, invoice numbers, money audit, Google write-back check).

| What | Rows | Shape |
|---|---|---|
| Contacts | 10,000 (HVAC) + 1,000 (funding) | names from 30 x 50 lists, `qa2scale.N@example.com`, `+1555100NNNN`, 8 sources, tags on 1 in 5 and 1 in 7, created over the last 365 days, two thirds imported |
| Deals | 2,000 HVAC (1,500 in Service and install across its 8 stages, 500 in Job delivery); 500 funding (business funding, open and lost stages); later 800 more open funding files for SC2 | won and lost with `closed_at`, values $500 to $20,500 |
| Messages | 50,000 (HVAC): 20 per conversation on 2,500 contacts, texts and emails, in and out, spread over the year | outgoing ones with their timeline line, as the app writes them; 252 conversations left unread |
| Appointments | 3,443 (HVAC), Feb 14 2026 to Feb 14 2027, up to 12 a weekday | past: completed, no-show, cancelled; ahead: booked, confirmed |
| Invoices | 1,000 manual (HVAC) with 500 payments | paid, open, partly paid, draft, void, uncollectible |

The test flows added 5 contacts and 5 deals through the UI, and the CSV import added 1,900 contacts.

One thing the load could not copy: the trigger sets `opportunities.stage_entered_at` to the insert time. So the board says "here today" for loaded deals, while Funding HQ counts from the deal's age. This is a data artefact, not a fault of the app.

## Findings

### SC1 Broken: Deals reaches only the newest 500 deals of a pipeline, and its counts and values are wrong past that

- **Steps:** use a pipeline with 1,500 deals (HVAC, Service and install). Open Deals, then List.
- **What it shows:**
  - Every board column says 62 deals. New Lead says "62 deals, $675,456.00 open value".
  - SQL says New Lead holds 186 open deals worth $1,927,632, and every open stage holds 186 to 192.
  - The only hint is "Totals cover the newest 500 deals."
  - The list says "Showing the newest 500 deals." and has no next page. Deals 1 to 1,000 of that pipeline never show on Deals; they are reachable only through a contact or Find anything.
  - Screenshots: `shots/scale/vol-deals-board-1440.png`, `vol-deals-board-390.png`, `vol-deals-list-1440.png`.
- **Fix:**
  - Take stage counts and open values from one SQL `group by stage_id`, not from the loaded cards.
  - Per column, show the newest N cards and a "Show N more" button (keyset on id).
  - Page the list like Contacts (`?page=`) or by keyset.
  - The code calls this a known shortcut ("parity Tasks 28-29 pass server totals").
- **Where:** `src/app/(app)/clients/[clientId]/pipelines/page.tsx:25` (DEAL_LIMIT 500), `:54`, `:91`, `:158`, `:192-197`.

### SC2 Broken: Agency HQ undercounts stuck funding files once an agency has more than 1,000 open ones

- **Steps:** a funding client with 1,157 open files, all past 7 days in their stage. Open Agency HQ, then the client's Funding HQ.
- **What it shows:**
  - Agency HQ: "963 funding files stuck".
  - Funding HQ: "1157 files are open. 1112 are stuck."
  - SQL as the owner: `funding_files()` gives 1,157 open and 1,112 stuck by the 7-day stage rule.
  - The HQ call goes through PostgREST, which returns at most 1,000 rows (`max_rows`). 157 files are never seen and nothing on the page says so.
  - Screenshots: `shots/scale/vol-cap-hq-1440.png`, `vol-cap-funding-hq-1440.png`.
- **Fix:**
  - Count stuck files in SQL, with a per-client function or `count(*)` using the same rules.
  - Read only the few files the "Needs you" list names, or page the call.
  - The same cap hits any agency with more than 1,000 clients (`agency_hq_summary`), as the code comment says.
- **Where:** `src/lib/hq/load.ts:28` (shortcut comment at `:19-21`); rules in `src/lib/funding/hq.ts:82`.

### SC3 Slow: the deals board and list are heavy at volume and crawl on a phone and in Safari

- **Steps:** volume client, Deals (board, then List). Chromium at 390 px with the CPU slowed 4x and Lighthouse's mobile network (1.6 Mbps, 150 ms). Also the move flow in each browser.
- **What it shows:**
  - HTML size: 1,263 KB for the board and 1,110 KB for the list, against 82 KB for an empty pipeline (about 2.4 KB per card).
  - DOM size: 7,383 and 7,174 nodes.
  - Throttled phone, time until shown: list 9.4 s and 10.3 s (control 0.6 and 2.0 s); board 9.5 s and 1.2 s (control 1.8 and 0.8 s).
  - Opening the board and moving a deal from its menu: Chromium 1.4 s, Firefox 5.2 s, Chromium iPhone 2.4 s, WebKit iPhone 12.4 s.
  - Desktop medians are fine: board 786 ms and list 800 ms, against 367 and 451 ms for the control.
  - Screenshots: `shots/scale/vol-phone-deals-list-390.png`, `vol-phone-deals-board-390.png`.
- **Fix:**
  - Follows from SC1: page the list at 50 rows and cap each column at about 20 cards with "Show more".
  - Send only the fields each card shows (the contact's email and phone come along now).
  - On a phone, draw the open column only.
- **Where:** `src/app/(app)/clients/[clientId]/pipelines/page.tsx:45-55` (the board select), `src/components/pipeline-board.tsx`, `src/components/board-card.tsx`.

### SC4 Ugly: Contacts lists the oldest contact first, with no total and no way to the last page

- **Steps:** volume client (11,905 contacts by the end). Open Contacts.
- **What it shows:**
  - Page 1 holds contacts 1 to 50 by id.
  - The footer is only "Page 1 · Next page"; nothing says how many contacts there are.
  - The 1,933 contacts added today sit on pages 201 to 239. There is no sort and no last-page link.
  - Screenshot: `shots/scale/vol-contacts-1440.png`.
- **Fix:**
  - Show the newest first (`order by created_at desc, id desc`, with an index on `(client_id, created_at desc, id desc)`).
  - Show a count, such as "11,905 contacts" (an estimate is fine past 10,000).
  - Use keyset paging so a deep page does not cost an offset of thousands.
- **Where:** `public.search_contacts` (`order by c.id … offset p_page * 50`), last defined in `supabase/migrations/20261015130447_contacts_leads_filter.sql`; caller `src/lib/actions/contacts.ts:115`.

### SC5 Slow: calendar month and list views send every appointment's whole row

- **Steps:** volume client (about 300 appointments a month). Open Calendar → Month, then List (the next 30 days).
- **What it shows:**
  - Month: 669 KB of HTML and 3,712 nodes (control 115 KB); server median 670 ms (control 238 ms).
  - List: 771 KB and 7,045 nodes.
  - Throttled phone, month: 2.7 and 5.9 s (control 2.0 and 2.4 s).
  - The month grid shows 3 appointments a day and "N more", yet each appointment's notes, Google fields, series ids and deal ids come along.
  - Screenshot: `shots/scale/vol-calendar-month-1440.png`.
- **Fix:** for Month, select only id, start, title, status and the contact's name; load a day's details when it is opened.
- **Where:** `src/lib/data/calendar-board.ts:129-137`.

### SC6 Slow: Payments sends 551 KB for 50 invoices and 50 payments

- **Steps:** volume client, Payments.
- **What it shows:**
  - 551 KB of HTML and 2,855 nodes; the same page with no invoices is 104 KB. That is about 4.6 KB per row.
  - Server median 451 ms (control 165 ms). Throttled phone: 1.5 and 5.8 s (control 0.7 and 3.0 s).
  - The data is already slim: totals come from `invoice_totals` and the list select has no line items. The weight is the markup of each row: long class strings on every cell, sent twice (once in the HTML, once in the React Server Components payload).
- **Fix:** one table-cell style instead of long class lists repeated on every cell; draw each row's menu only when it is opened; or show 25 rows a page.
- **Where:** `src/app/(app)/clients/[clientId]/invoices/page.tsx` (the invoice and transaction tables); select at `src/lib/data/invoices.ts:47`.

### SC7 Slow: every name search scans the client's (or the agency's) whole contact list

- **Steps:** as the owner, run `search_contacts(9, 'Garcia', '', 0)`, a phone search and a search with no match; then `palette_search('Garcia')`.
- **What it shows:**
  - 70 to 140 ms in the database at 11,000 contacts, the same for a miss.
  - Find anything searches every client the member can reach.
  - End to end it feels like 0.7 to 1.4 s (with the 180 ms debounce and the server action).
  - Fine at this size, but it grows with the row count and passes 1 s around 100,000 contacts.
  - Conversation search by message words uses its own index and takes 17 to 20 ms.
- **Fix:** trigram (`pg_trgm` GIN) indexes on `first_name`, `last_name` and `email`, plus a digits-only phone column, for the `ilike '%…%'` terms.
- **Where:** `public.search_contacts`, `public.palette_search`, `public.conversation_list` (its name terms).

### SC8 Ugly: the 404 page follows the OS colour setting, not the app's theme

- **Steps:** signed in, open `/clients/999999/contacts` (or any unknown address) under two mixes: (a) app on Dark, OS on light; (b) app on Light, OS on dark.
- **What it shows:**
  - (a) a white 404 panel inside the dark shell; (b) a black one inside the light shell.
  - In the dark run, every framework 404 (5 pages at both widths) painted its first 1 to 2 frames with no background and no `.dark` class, then turned black.
  - The framework's default 404 brings its own `prefers-color-scheme` style, the only CSS in the app that reads the OS setting.
  - Screenshots: `shots/scale/dark/x-404-theme-dark-os-light-1440.png`, `x-404-theme-light-os-dark-1440.png`, `dark/agency-incidents-as-admin-390.png`.
- **Fix:** add `src/app/not-found.tsx` and `src/app/(app)/not-found.tsx` using the app's colours, words and a way back (QF-1 item 2 builds these).
- **Where:** there is no `not-found.tsx` at the root or in `(app)`; only the public token pages have their own.

### SC9 Ugly: the deals list on a phone breaks "No owner" mid-word and hides Status and Value

- **Steps:** Deals, List, at 390 px.
- **What it shows:** the Owner cell wraps as "No owne / r"; stage names wrap to 5 lines; Status and Value are off the right edge. Screenshot: `shots/scale/vol-phone-deals-list-390.png`.
- **Fix:** do what the contacts table does: make "No owner" `whitespace-nowrap max-md:sr-only`. On a phone, use a stacked row (name, stage, value).
- **Where:** `src/app/(app)/clients/[clientId]/pipelines/page.tsx:182` (`[overflow-wrap:anywhere]`); compare `src/components/contact-table.tsx:31`.

### SC10 Polish: Firefox logs a CSP error on every page

- **Steps:** Firefox, open any page. It also happens on `/login` with no test script running on the page.
- **What it shows:** `Content-Security-Policy: The page's settings blocked a JavaScript eval (script-src)…`, once per page (30 of 30 pages). Chromium and WebKit log nothing. The source is Zod 4's speed check `Function("")` in chunk `11rhfcsrd26tk.js`, which loads on every page and catches the refusal. Nothing breaks. The CSP has no report endpoint, so this is console noise only.
- **Fix:** call `z.config({ jitless: true })` once in client code (or move zod out of the client bundle, perf P7). This keeps `script-src` free of `unsafe-eval`.

### SC11 Polish: big counts lose their thousands separator

- **What it shows:** CSV import "Import 2000 rows" and "1900 created, 100 updated, 0 skipped."; Funding HQ "1157 files are open. 1112 are stuck." Money elsewhere is formatted ("$1,927,632.00"). Screenshots: `shots/scale/vol-csv-preview-1440.png`, `vol-csv-finished-1440.png`, `vol-cap-funding-hq-1440.png`.
- **Fix:** format counts with `toLocaleString("en-US")`.
- **Where:** `src/app/(app)/clients/[clientId]/contacts/import/page.tsx:220` and `:237-238`; `src/components/funding/hq/words.ts:103` and `:111`.

### SC12 Polish: WebKit reports cancelled prefetches as uncaught errors

- **Steps:** WebKit (iPhone 14 profile), open My tasks, then Settings → Calendars.
- **What it shows:** `pageerror: …/clients/new?_rsc=… due to access control checks.` 7 times on My tasks and 2 times on Settings → Calendars. These are link prefetches cancelled when the page moves on, surfacing as unhandled rejections. `app_errors` received none of them.
- **Fix:** none needed for users. If client errors are ever reported from Safari, drop `TypeError … access control checks` on `_rsc` fetches.

### SC13 Polish: WebKit draws Geist's bold weights as regular (check on a real iPhone)

- **What it shows:** in Playwright's WebKit (the Windows build), the phone top bar's page title, unread conversation names and their times render at regular weight. The computed weight is right (600), so the variable font's weight axis is not applied. Unread conversations lose their only visual cue besides the dot. Screenshots: `shots/scale/browsers/webkit/hvac-conversations.png` beside `browsers/chromium-phone/hvac-conversations.png`.
- **Fix:** confirm on an iPhone first. If Safari does the same, ship static Geist weights (500, 600, 700).

### SC14 Polish: WebKit's native select and wider date inputs reflow the Payments filters

- **What it shows:** in WebKit the Status select is the grey native button; the two date inputs no longer fit side by side, so the filter block is 74 px taller. Screenshots: `browsers/webkit/hvac-payments.png` beside `browsers/chromium-phone/hvac-payments.png`.
- **Fix:** style selects with `appearance: none` and the app's chevron; give the date inputs' row a minimum width.

### SC15 Polish: the OS dark setting does nothing

- **What it shows:** with `prefers-color-scheme: dark` and no theme cookie, every page is light (`.dark` absent, `color-scheme: light`), checked on `/hq`, Contacts and Deals at both widths. The built CSS has no `prefers-color-scheme` rule apart from the framework 404 (SC8). Dark is only the account menu's choice, kept in a cookie. Screenshots: `shots/scale/dark/os-dark-*.png`.
- **Fix (a product call):** when there is no cookie, follow the OS, either with a `prefers-color-scheme` block that applies the dark colours or with a "System" choice in the menu.

## Timings at volume

### Volume against control (Chromium 1440, interleaved, 4 rounds, medians)

"Server" is the time to receive the whole HTML through a plain request. "Shown" is the time until `load` fired and the loading state was gone. The control is the funding client (no messages, appointments or invoices; 1,000 contacts) or an empty HVAC pipeline.

| Page | Volume server | Volume shown | Volume HTML | Control server | Control shown | Control HTML |
|---|---|---|---|---|---|---|
| Contacts | 293 ms | 466 ms | 235 KB | 200 ms | 403 ms | 243 KB |
| Deals board | 268 ms | 786 ms | 1,263 KB | 166 ms | 367 ms | 82 KB |
| Deals list | 356 ms | 800 ms | 1,110 KB | 112 ms | 451 ms | 82 KB |
| Conversations | 239 ms | 395 ms | 170 KB | 556 ms | 490 ms | 95 KB |
| Conversation open | 474 ms | 722 ms | 242 KB | 209 ms | 394 ms | 95 KB |
| Calendar week | 210 ms | 426 ms | 261 KB | 212 ms | 382 ms | 102 KB |
| Calendar month | 670 ms | 731 ms | 669 KB | 238 ms | 397 ms | 115 KB |
| Payments | 451 ms | 439 ms | 551 KB | 165 ms | 367 ms | 104 KB |
| Results | 144 ms | 344 ms | 129 KB | 297 ms | 420 ms | 132 KB |
| Contact with 20 messages | 265 ms | 499 ms | 187 KB | 296 ms | 438 ms | 246 KB |
| Deal | 203 ms | 436 ms | 123 KB | 199 ms | 396 ms | 119 KB |
| Client home | 332 ms | 558 ms | 121 KB | 174 ms | 393 ms | 132 KB |

Agency HQ (both clients) was shown in 370 to 866 ms. Funding HQ with 1,300 deals took 601 ms. Once the PC's load is taken out, no desktop page passes 2 s.

### First pass, under the PC's load (Chromium 1440, two loads each)

| Page | Shown ms: load 1 / load 2 | Time to first byte, ms | HTML | DOM nodes |
|---|---|---|---|---|
| Agency HQ | 394 / 370 | 37 / 28 | 96 KB | 515 |
| Client home | 999 / 583 | 227 / 139 | 121 KB | 675 |
| Contacts | 1,019 / 1,826 | 275 / 159 | 235 KB | 1,296 |
| Contacts page 150 | 631 / 561 | 238 / 180 | 234 KB | 1,289 |
| Contacts, tag filter | 713 / 1,529 | 152 / 439 | 254 KB | 1,375 |
| Contact with 20 messages | 625 / 414 | 175 / 64 | 187 KB | 1,094 |
| Deals board | 683 / 924 | 28 / 256 | 1,263 KB | 7,383 |
| Deals list | 512 / 1,409 | 74 / 84 | 1,110 KB | 7,174 |
| Deal | 3,114 / 2,719 | 567 / 697 | 123 KB | 722 |
| Conversations | 5,988 / 3,628 | 1,046 / 1,392 | 170 KB | 1,120 |
| Conversation open | 3,778 / 9,881 | 678 / 1,698 | 242 KB | 1,477 |
| Calendar week | 4,349 / 3,265 | 654 / 755 | 261 KB | 1,551 |
| Calendar month | 18,967 / 3,931 | 7,902 / 1,025 | 669 KB | 3,712 |
| Calendar list (30 days) | 3,714 / 6,597 | 190 / 495 | 771 KB | 7,045 |
| Payments | 10,977 / 4,625 | 909 / 781 | 551 KB | 2,855 |
| Results | 1,114 / 631 | 100 / 206 | 129 KB | 761 |
| Funding HQ | 4,205 / 3,768 | 1,309 / 870 | 134 KB | 731 |
| Funding board (500 deals) | 4,722 / 4,042 | 882 / 424 | 1,297 KB | 7,738 |

These swing with the PC's load; the same pages took 0.4 to 0.8 s in the interleaved run. They are kept for the record, not as the measure. At 390 px in this pass: deals list 10.6 s, contacts 6.7 s, Funding HQ 5.9 s, board 5.1 s.

### Throttled phone (Chromium 390, CPU 4x, 1.6 Mbps and 150 ms, two rounds, ms shown)

| Page | Volume | Control | Compressed size over the network (volume / control) |
|---|---|---|---|
| Deals board | 9,498 · 1,224 | 1,780 · 804 | 52 / 16 KB |
| Deals list | 9,375 · 10,262 | 617 · 2,026 | 127 / 16 KB |
| Calendar month | 2,693 · 5,893 | 1,960 · 2,418 | 35 / 18 KB |
| Payments | 1,499 · 5,838 | 655 · 2,982 | 102 / 19 KB |
| Conversation open | 827 · 3,320 | 697 · 734 | 35 / 18 KB |
| Contacts | 1,403 · 1,244 | 656 · 751 | 52 / 48 KB |

### Interactions at volume (Chromium 1440)

| Step | Time | Result |
|---|---|---|
| Contact search "Garcia" (from typing until only matches show) | 711 ms | 50 rows |
| Contact search by email | 846 ms | 1 row |
| Contact search by phone digits "555 100 7777" | 1,428 ms | 1 row |
| Contact search, no match | 1,118 ms | 0 rows |
| Find anything "Garcia" | 598 ms | 15 results, contacts first |
| Find anything "Novak #14" (deals) | 647 ms | 9 results |
| Find anything "qa2scale.9999" | 1,225 ms | the contact first |
| Conversation search "duct cleaning" (message words) | 721 ms | "50 or more conversations match", matches highlighted |
| Conversation search by name, by number | 378 ms, 319 ms | matches |
| Conversations Load more, 3 times | 1,062, 529, 309 ms | 100, 150, 200 rows |
| Board move from the card menu (500 cards) | 1,708 ms | moved, timeline row written |
| CSV: 2,000 rows read, mapped, previewed | 109 ms | "First 20 of 2000 rows", all 6 columns matched |
| CSV: import 2,000 rows (4 chunks of 500) | 8,467 ms | 1,900 created, 100 updated, 0 skipped; progress shown; no automation events |
| Payments CSV export, 1,000 invoices | 202 ms | 1,001 lines, 96 KB |

Saved contact segments on 10,000 contacts answered in 48 to 104 ms each.

### Database, as the signed-in owner (row-level security on), warm

| Read | Time |
|---|---|
| `conversation_list` all, 51 rows (2,500 conversations, 50,000 messages) | 19 to 28 ms (297 ms cold) |
| `conversation_list` with a message search | 17 to 21 ms |
| `conversation_counts` | 4 ms |
| `search_contacts` page 1 / page 200 | 5 / 11 ms |
| `search_contacts` "Garcia" / no match / phone | 70 to 85 / 81 / 142 ms |
| Board read (`opportunities`, newest 501 of a pipeline) | 0.7 ms |
| Deal history (`activities` by deal, 50,000 rows in the client) | 9 ms (uses an index) |
| Calendar month (`appointments`, 270 rows) | 0.9 ms |
| Invoices list (top 51 of 1,000) | 28 ms (full table scan; no index on `created_at`) |
| `agency_hq_summary` / `funding_files` / `funding_hq_route` | 35 / 31 / 32 ms |

## Browser differences

Runs: the demo agency's key pages from phase A, read only, as this agent's own admin member of it; the main flows in this agent's own agency. Profiles: Chromium desktop 1440, Firefox desktop 1440, Chromium with the iPhone 14 profile, WebKit with the iPhone 14 profile. Every page returned 200 with the same h1 in all four, and nothing scrolled sideways. "N err" counts console errors: Firefox's are SC10, WebKit's are SC12. Screenshots: `shots/scale/browsers/<run>/`.

| Page | Chromium 1440 | Firefox 1440 | Chromium iPhone 14 | WebKit iPhone 14 | Same h1 |
|---|---|---|---|---|---|
| login | 200 · 121 ms | 200 · 1016 ms · 1 err | 200 · 443 ms | 200 · 355 ms | yes |
| hq | 200 · 377 ms | 200 · 159 ms · 1 err | 200 · 534 ms | 200 · 186 ms | yes |
| clients | 200 · 87 ms | 200 · 149 ms · 1 err | 200 · 311 ms | 200 · 2016 ms | yes |
| tasks | 200 · 116 ms | 200 · 152 ms · 1 err | 200 · 244 ms | 200 · 2607 ms · 7 err | yes |
| hvac-home | 200 · 409 ms | 200 · 324 ms · 1 err | 200 · 477 ms | 200 · 4667 ms | yes |
| hvac-contacts | 200 · 416 ms | 200 · 712 ms · 1 err | 200 · 1551 ms | 200 · 3602 ms | yes |
| hvac-contact | 200 · 545 ms | 200 · 461 ms · 1 err | 200 · 877 ms | 200 · 5242 ms | yes |
| hvac-board | 200 · 360 ms | 200 · 389 ms · 1 err | 200 · 523 ms | 200 · 418 ms | yes |
| hvac-deals-list | 200 · 367 ms | 200 · 403 ms · 1 err | 200 · 431 ms | 200 · 764 ms | yes |
| hvac-deal | 200 · 443 ms | 200 · 428 ms · 1 err | 200 · 517 ms | 200 · 548 ms | yes |
| hvac-conversations | 200 · 370 ms | 200 · 400 ms · 1 err | 200 · 464 ms | 200 · 2460 ms | yes |
| hvac-conversation-open | 200 · 396 ms | 200 · 641 ms · 1 err | 200 · 1010 ms | 200 · 773 ms | yes |
| hvac-calendar-week | 200 · 375 ms | 200 · 569 ms · 1 err | 200 · 682 ms | 200 · 903 ms | yes |
| hvac-calendar-month | 200 · 367 ms | 200 · 707 ms · 1 err | 200 · 1794 ms | 200 · 1416 ms | yes |
| hvac-payments | 200 · 94 ms | 200 · 172 ms · 1 err | 200 · 882 ms | 200 · 555 ms | yes |
| hvac-results | 200 · 103 ms | 200 · 223 ms · 1 err | 200 · 514 ms | 200 · 1360 ms | yes |
| hvac-workflows | 200 · 138 ms | 200 · 384 ms · 1 err | 200 · 798 ms | 200 · 666 ms | yes |
| hvac-workflow-builder | 200 · 368 ms | 200 · 706 ms · 1 err | 200 · 648 ms | 200 · 2674 ms | yes |
| hvac-settings | 200 · 92 ms | 200 · 178 ms · 1 err | 200 · 190 ms | 200 · 1745 ms | yes |
| hvac-settings-calendars | 200 · 357 ms | 200 · 784 ms · 1 err | 200 · 1332 ms | 200 · 832 ms · 2 err | yes |
| funding-hq | 200 · 377 ms | 200 · 419 ms · 1 err | 200 · 1174 ms | 200 · 547 ms | yes |
| funding-deal | 200 · 532 ms | 200 · 421 ms · 1 err | 200 · 1381 ms | 200 · 796 ms | yes |
| funding-lenders | 200 · 362 ms | 200 · 288 ms · 1 err | 200 · 437 ms | 200 · 285 ms | yes |
| audit | 200 · 198 ms | 200 · 268 ms · 1 err | 200 · 226 ms | 200 · 1020 ms | yes |
| proposal-editor | 200 · 162 ms | 200 · 321 ms · 1 err | 200 · 1407 ms | 200 · 1082 ms | yes |
| agency-team | 200 · 298 ms | 200 · 557 ms · 1 err | 200 · 1096 ms | 200 · 485 ms | yes |
| agency-offer | 200 · 146 ms | 200 · 151 ms · 1 err | 200 · 397 ms | 200 · 1495 ms | yes |
| public-apply | 200 · 125 ms | 200 · 234 ms · 1 err | 200 · 515 ms | 200 · 1731 ms | yes |
| public-booking | 200 · 378 ms | 200 · 162 ms · 1 err | 200 · 231 ms | 200 · 389 ms | yes |
| public-booking-group | 200 · 61 ms | 200 · 167 ms · 1 err | 200 · 90 ms | 200 · 186 ms | yes |

Flows (sign-in times left out: the test waits up to 30 s for a fresh authenticator code):

| Flow | Chromium | Firefox | Chromium iPhone | WebKit iPhone |
|---|---|---|---|---|
| Sign in with password and authenticator | ok | ok | ok | ok |
| Add a contact | ok 1.2 s | ok 1.3 s | ok 1.9 s | ok 3.7 s |
| Add a deal from the contact | ok 1.0 s | ok 0.7 s | ok 1.0 s | ok 4.2 s |
| Open the volume board and move a deal from its menu | ok 1.4 s | ok 5.2 s | ok 2.4 s | ok 12.4 s |
| Find anything, through to the new contact | ok 1.6 s | ok 6.3 s | ok 2.2 s | ok 4.3 s |
| Open a conversation and type a note (not added) | ok | ok | ok | ok |
| Theme: Dark, then Light (account menu; the drawer's foot on a phone) | ok | ok | ok | ok* |
| Public booking page: a time picked, Continue, details form shown (not sent) | ok | ok | ok | ok |

\* WebKit switches to Dark and back, but on `http://localhost` it does not send the theme cookie back (the cookie is marked Secure), so a reload shows light again. Local only; production is https. Not a finding.

In the theme switch, the `dark` class arrived 265 to 476 ms after clicking Dark, and no light frame was painted after it, in Chromium, Firefox and Chromium iPhone.

**Pixel comparison** (full pages, pixels that differ by more than 40 of 255): Firefox against Chromium: same height on every page (within 3 px); 0.1 to 3.9 % differ (font smoothing, one hover state). WebKit against Chromium iPhone: same height except Contacts (+43 px) and Payments (+74 px, SC14); 0.7 to 10 % differ, mostly the font weight of SC13. An early WebKit screenshot of Conversations and Calendar had no page title or Call button in the top bar; a recheck showed both appear once the page is interactive (0.7 to 1.0 s).

## Dark mode

**Method.** Phase A's capture spec copied with: every browser context `colorScheme: "dark"` plus the app's `theme=dark` cookie; an init script that samples the page background on every frame from the first one; a check for large opaque light areas (at least 4 % of the viewport, at least 120 px wide, filled buttons excluded); axe with phase A's WCAG 2.2 AA tags, colour contrast in detail; a full-page screenshot to `shots/scale/dark/`.

| Check | Result |
|---|---|
| Captures | 446 (222 pages × 2 widths); the same list as phase A except the HVAC deal page (deal 7 instead of 14) and the funding client's switched-off service-menu booking 404 |
| `.dark` on html | 446 of 446 |
| axe, WCAG 2.2 AA | 7 nodes on 3 captures, the same as phase A in light (target-size ×3 on Settings → Calendars, scrollable-region-focusable ×1 on Vault log at 390). Colour contrast: **0** |
| Light areas on app pages | 0 |
| Light by design | Public pages (`/apply`, `/b`, `/c`, `/d`, `/i`, `/e`, `/p`, `/s`, `/partners`), the printed audit report and the proposal preview stay light; their layouts say so. 52 of those 54 captures had a light body, as intended |
| White flash | None on any page that exists. On the framework 404s the first 1 to 2 frames had no background and no `.dark`, then turned black (SC8) |
| Console errors on pages that returned 200 | 0 |
| Slowest capture | 1,933 ms |
| OS dark only (no cookie) | `/hq`, Contacts and Deals at both widths stay light (SC15) |

## This run's own records and the clean-up

Made: agency 4 with clients 9 and 10, all the rows above, plus 1,900 imported contacts and 5 contacts and 5 deals from the browser flows; members `e2e-qa2-scale-owner` (agency 4), `e2e-qa2-scale-demo` (admin of the demo agency, read only), and `e2e-qa2-scale-dark-admin`, `-enroll`, `-owner`, `-staff` (demo agency, for the dark pass); the dark pass's demo token rows (a booking change for appointment 5, a booking confirm for appointment 6, a one-time booking link on calendar 2, portal tokens on document links 1 to 4). Nothing was written to a demo record; the booking and apply forms were not submitted.

Removed: the dark pass's own token rows (all 7); the loaded rows in batches of 10,000 (messages 50,000, activities 50,006, appointments 3,443, payments 500, invoices 1,000, deals 3,305, conversations 2,500, contacts 12,905); agency 4 itself; every `e2e-qa2-scale-*` user; the 8 "member.invited" audit rows in the demo agency that named this agent's members.

Proof by SQL after the clean-up:

| Check | Value |
|---|---|
| tables checked (every public/private table with `client_id` or `agency_id`) | 213 |
| tables with a row of clients 9/10 or agency 4 | 0 |
| rows of clients 9/10 or agency 4 in all of them | 0 (126,414 before) |
| agencies / clients named "E2E QA2 Scale%" | 0 / 0 |
| `auth.users` like `e2e-qa2-scale-%` | 0 |
| `agency_members` of those users | 0 |
| `audit_log` rows naming those users | 0 |
| contacts with `qa2scale.` / `qa2import.` / `e2e-qa2-scale-` emails | 0 |
| `private.automation_events` / `google_event_jobs` / `invoice_counters` of clients 9/10 | 0 / 0 / 0 |
| demo agency | 1 agency, 6 clients, unchanged |

Left in place: `app_errors` holds 3 browser rows from 06:36 to 06:57 UTC that could not be tied to this agent.

## How it was run (for a rerun)

Specs and SQL in this agent's scratchpad (not committed): `pw/scale.config.ts` with `BROWSER = chromium | firefox | webkit | chromium-phone`; specs `setup`, `volume`, `timing`, `interact`, `phone`, `hqcap`, `export`, `browsers`, `booking`, `theme`, `webkitdark`, `wkbar`, `csp`, `nf`, `dark`, `cleanup`; SQL batches `sql/01-contacts.sql` to `06-more-funding.sql`, and the proof `sql/90-proof.sql`. Run from `release-1` with `NODE_PATH=<release-1>\node_modules npx playwright test --config <scratchpad>\pw\scale.config.ts` and `SPEC=<name>`.

Not checked: the WebKit font weight (SC13) and the native select styling (SC14) on a real iPhone. Desktop timings were taken while the PC was busy; the interleaved medians are the figures to trust.
