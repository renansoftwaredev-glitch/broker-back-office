# QA-1 phase B, area 4: agency level and the whole look

Saved by the controller from the reviewer's hand-back (the harness refused the reviewer's write).

1. 34 findings: **1 Broken, 17 Confusing, 6 Ugly, 10 Polish**. The app shell is one product: the same two fonts, title and header on 170 of 173 admin pages, every flow I drove worked, axe found nothing in this area.
2. The one Broken: a staff member who opens a client they are not assigned to gets a 404 page, and the sidebar still draws that client's whole menu: 12 links, every one a 404 (G1).
3. C488 reproduced and explained (G19): the menu's hidden screen-reader labels escape the menu's scroll box and stretch the page, so the dark column ends where the window ends and a light strip shows below it (84 px at 1440×900, 216 px at 1366×768). One class fixes it (`relative` on the nav, checked in the page: 984 px → 768 px).
4. Biggest ease problems: a new client lands on its empty Contacts page instead of its setup checklist (G4); the time zone list holds 420 raw names (G5); Find anything cannot find "invite", "prospect" or "audit" (G7); Prospecting's "To review 0" while 4 emails wait (G10); the pinned Settings and Agency HQ links scroll out of sight on a laptop (G3).
5. Rules: vendor names (Twilio, GoHighLevel, Resend, Calendly, "Text Search Pro") in words users read (G6), and a "State rules" page still in the agency menu after Renan's "forget state rules" (G15).

Method: release/r8 production build on http://localhost:3300 (release stack, demo data), as fresh members `e2e-qa1b-agency-admin`, `-owner`, `-invitee` and `-newowner@example.com` (all deleted at the end; `auth.users` has no `e2e-qa1b-agency-%` row). My own records: client "E2E qa1b-agency Test Bakery" (created, deleted in the app as an owner, then removed), agency "E2E qa1b-agency New Agency" (removed). Nothing was sent: the invite email went to the local mail catcher; no `messages` or `scheduled_messages` row is mine. Script: `release-1\tests\e2e\qa1b-agency.spec.ts` with `qa1b-agency.config.ts` (untracked, never committed). My screenshots: `shots\phase-b\agency\`; the click log: `shots\phase-b\agency\flows-log.jsonl`; the whole-look sweep (design signals measured on all 173 admin pages at 1440 and 390): `shots\phase-b\agency\whole-look-sweep.jsonl`. Skills: impeccable (critique and audit, run in one context because this task allows no sub-agents), accessibility, product-lens (journey audit).

## Clicks per task

| Task | Path | Clicks | Screens | Notes |
|---|---|---|---|---|
| Add a client (from HQ) | HQ → New client → name, time zone, location name, industry pack (plan preset) → Create client | 2, plus 4 fields | 3 (HQ, New client, the new client's empty Contacts) | Time zone is picked from 420 raw names (G5); lands on Contacts, not on the setup checklist (G4) |
| Find a client's deal from HQ, client switcher | Switcher → Northside → Deals → the deal card | 4 | 4 | |
| Same, from HQ's client table | Client name → Deals → the deal card | 3 | 4 | |
| Same, with Find anything | Ctrl K → "Sutherland" → arrow down to the deal → Enter | 0 (keys) | 2 | The deal is the 9th of 10 hits; contacts come first. Enter on the first hit opens a contact |
| Invite a team member | Team → Invite member → email (Staff preset) → tick one client → Send invite | 4, plus the email | 1 page and a dialog | "Invite sent to …" shown. Find anything has no "invite" (G7) |
| A new member's first sign-in | Email link → Choose a password → Set up your authenticator → Agency HQ | 2 buttons, a password and a code | 3 | No word of who invited them or to which agency (G17) |
| Start an audit (from HQ) | Switcher → Trifecta (Demo) → Audits → New audit → website → Start audit | 5 (Start not pressed: it reads a website) | 4 | Find anything's "audit" finds only Audit log (G7) |
| Approve the 4 waiting prospecting emails (from HQ) | HQ "Open the runs" → the run → Leads → Show every email in full → Approve all shown → confirm | about 6 (read from the pages, not pressed: it would change demo records) | 4 | The "To review" tab says 0 (G10) |
| Delete a client (owner) | Clients → ⋮ → Delete client → type the name → Delete client | 4, plus the name | 1 page and a dialog | "You can restore it from Deleted for 30 days." Good |
| A brand-new agency's first client | HQ checklist → New client → form → Create client | 2, plus the form | 3 | The checklist puts "Save your plans and prices (about 10 minutes)" first (G30) |

## One product?

Yes, at the shell, and mostly yes inside. Measured on every admin page phase A opened (173, at 1440): two fonts only (Geist and Petrona) on all 173; the h1 in Petrona 30 px at the same place (x 288, y 92, or y 124 under a back link) on 170; the shared page header on 167; the shared card on 148; one table header style; buttons in two heights; no sideways scroll at 390. Sidebar, top bar, switcher and Find anything behave the same everywhere, and the dark theme holds. The screens that do not match are a short list: **Funding HQ and the funding deal pages** (a 52 px hero line, 28 and 22 px headings, cards with a larger corner radius), **the business audit pages and the printed report** (the same larger cards, bold 13 px table headers), **the proposal editor** (its own 32 to 40 px type), **the workflows list and builder** (h1 24 px, pill buttons, 22, 16 and 12 px headings), **the calendar** (20 px headings), **Approvals and the workflow run log** (plain 16 px headings), and **the 404 page** (the framework's bare page, white even in the dark theme). Section headings come in 16 styles across the app while the design system defines one. Details in G21 and G2.

## Broken

### G1. A staff member on a client they are not assigned to gets a whole menu of 404s
- **Page:** `/clients/3` as staff assigned to clients 1 and 6 (an old link, a typed address, a link shared by a colleague).
- **Shot:** `shots/staff-roofing-not-assigned-1440.png`, `shots/phase-b/agency/sheet-404-staff-and-admin.png`.
- **What a user meets:** a bare "404 | This page could not be found." while the sidebar draws Roofing's full client menu (Home, Results, Contacts, Deals, Calendar, Conversations, Reviews, Workflows, Approvals, Payments, Documents, Settings), with Home marked as the current page and the switcher saying "Choose a client". Every one of those 12 links is another 404 (phase A's "Menu links that failed"). The Demo data badge also disappears.
- **Why it matters:** a menu whose every link is a dead end; the person cannot tell whether they lost access or the app is broken.
- **Fix:** in `SidebarContent`, when the address names a client that is not in the user's list (after the one refresh it already asks for), draw the agency menu instead of `clientMenu(id)`; the 404 page (G2) then says "You do not have access to this client. Ask an owner or admin." `src/components/app-sidebar.tsx:84`, `:91-95`, `:106-111`.

## Confusing

### G2. The app's 404 is the framework's bare page, white even in the dark theme
- **Page:** any unknown address inside the app (`/agency/incidents` as an admin, G1's page, an old link), and `/partners/<unknown>` (no shell at all).
- **Shot:** `shots/agency-incidents-as-admin-1440.png`, `shots/phase-b/agency/dark-404-1440.png` (the content area is pure white, 255/255/255, beside the dark shell).
- **What a user meets:** "404 | This page could not be found." in small type in the middle of an empty area, no words of the app, no way back but the menu.
- **Why it matters:** it is the only screen that looks like another product, and it gives no reason or next step.
- **Fix:** add `src/app/(app)/not-found.tsx` (page header "We could not find that page", one sentence, buttons to Agency HQ and Clients) and a root `src/app/not-found.tsx` with the logo for pages outside the shell. Neither file exists today (only public token pages have their own).

### G3. The "pinned" Settings and Agency HQ links scroll out of sight
- **Page:** any client page when the menu is taller than the window: the funding client at 1440×900 (menu 919 px in a 750 px space), any client at 1366×768 (689 px in 618 px).
- **Shot:** `shots/phase-b/agency/c488-funding-win-back-1366x768-top.png`, `shots/funding-win-back-1440.png` (the menu is cut at Payments).
- **What a user meets:** at 1366×768 on the funding client, Payments, Documents, Settings (top 979 px) and Agency HQ (top 1017 px) are below the window. The only way back to the agency from a client is hidden until the user finds the menu's own scrollbar.
- **Why it matters:** the code calls them pinned; on the most common laptop size they are not. With C488 (G19) the menu also shows the light default scrollbar.
- **Fix:** move the Settings and Agency HQ list out of the scrolling `<nav>` into a `shrink-0` block after it (`src/components/app-sidebar.tsx:117-128`), so only the groups scroll; consider folding the funding client's five Funding items behind Funding HQ.

### G4. A new client opens on its empty Contacts page, not on its setup checklist
- **Page:** New client → Create client.
- **Shot:** `shots/phase-b/agency/new-client-landed-1440.png` (lands on `/clients/7/contacts`), `shots/phase-b/agency/new-client-home-1440.png` (the Home it skips).
- **What a user meets:** an empty contacts table. The client's Home holds "Get E2E qa1b-agency Test Bakery ready to run on its own: 0 of 5 done" with each step, its time and its button; the user is never sent there.
- **Why it matters:** time to first win. The checklist is the best first-run screen in the app, and the create flow walks past it.
- **Fix:** `router.push(`/clients/${created.clientId}`)` instead of `/contacts` (`src/components/new-client-form.tsx:51`).

### G5. The time zone list is 420 raw names, starting with Africa/Abidjan
- **Page:** `/clients/new`.
- **Shot:** `shots/phase-b/agency/new-client-empty-submit-1440.png`.
- **What a user meets:** "Choose a time zone" with 420 entries in `Area/City` form, nothing preselected; the Clients list shows the same zones as "Chicago (Central)". With nothing chosen the error says "Choose a valid time zone".
- **Why it matters:** the slowest field on the form, for a choice that is almost always one of four US zones.
- **Fix:** preselect the agency's (or the browser's) zone; list the US zones first by the names the Clients list uses, the rest below; error "Choose a time zone". `src/components/new-client-form.tsx:57-67`, `src/app/(app)/clients/new/page.tsx:44`.

### G6. Vendor and tool names in words users read
- **Page and shot:** every client's Home checklist (`shots/phase-b/agency/new-client-home-1440.png`; `hvac-home`, `plumbing-home`, `law-home`, `roofing-home`, `trifecta-home`, `funding-home`): "Connect a Twilio account or texting through GoHighLevel. Until then, texts go out as emails." and "Connect Google or Resend so emails come from your business." Audits' cost panel (`shots/trifecta-audits-1440.png`): "Finding the listing (Text Search Pro)", "Listing details (Place Details Enterprise)", "Nearby places (Text Search Enterprise)", "Google's Maps pricing page". Results (`shots/hvac-results-1440.png`): "Booked through Calendly or Cal.com". The printed audit report: "following its robots.txt".
- **Why it matters:** product rule: no AI, tool or vendor names in words a user reads. A client owner does not know what Resend or Text Search Pro is.
- **Fix:** "Connect your business texting number" and "Choose the email address your messages come from"; name the providers only on the Connections screen where one is picked. Cost panel: "Finding the business on Google", "Business details", "Nearby businesses". Results: "Booked online". `src/lib/home/checklist.ts:58`, `:66`; `src/lib/business-audit/costs.ts:12-14`; `src/components/results-panels.tsx:206`; `src/components/sending-rules-form.tsx:40`.

### G7. Find anything misses whole tasks and ranks the client below its deals
- **Page:** Find anything (Ctrl K) from HQ.
- **Shot:** `shots/phase-b/agency/palette-open-empty-1440.png`, `palette-sutherland-1440.png`.
- **What a user meets:** opened empty, it lists one thing, "New client" (no recent records, no pages). "invite" and "prospect" find nothing but "New client"; "audit" finds only "Audit log", not business audits. "Northside" lists three Trifecta (Demo) deals before the client Northside Heating & Air itself, which reads "Chicago · HVAC pack v20".
- **Why it matters:** it is the app's fastest way around and the "Where things are" card sends people to it; a new user's first three searches come back empty.
- **Fix:** when empty, show recent records and the current menu's pages; index actions (Invite member, New audit, New run, Prospecting) and every client's pages; rank an exact client-name match first; drop "pack v20". `src/components/command-palette.tsx` and its search.

### G8. The Clients page shows less than HQ, and its status disagrees with HQ
- **Page:** `/clients` (HQ's "All clients" link goes here).
- **Shot:** `shots/agency-clients-1440.png` beside `shots/agency-hq-1440.png`.
- **What a user meets:** Client, Industry pack, Time zone, Status. Every client reads "Active", including Clearflow (HQ: "Past due", "Workflow failing") and Hartley & Cole (HQ: "Onboarding is slow, not live yet"). No search, no sort, no billing, leads or deals; HQ's own table has all of those.
- **Why it matters:** "All clients" is the list an agency comes back to; the fuller table is on another page, and the two answer "is this client fine" differently.
- **Fix:** one client table: HQ's columns on `/clients` with search and sort; HQ keeps its top rows and links to it. Status words that match HQ's flags.

### G9. "0 of 6 set up" beside clients HQ calls "All good"
- **Page:** `/hq` header line.
- **Shot:** `shots/agency-hq-1440.png`; the invited staff member sees "0 of 1 set up" (`shots/phase-b/agency/invitee-first-page-1440.png`).
- **What a user meets:** "6 active clients · 0 of 6 set up", while Northside (10 leads, $20,113 won) and Trifecta (Demo) read "All good" in the table below.
- **Why it matters:** two answers to the same question on one screen; "set up" reads like "not working".
- **Fix:** say what it counts ("0 of 6 finished their setup list") and show it per client in the table, or drop it once a client is live. `src/app/(app)/hq/page.tsx:56-67`.

### G10. Prospecting: "To review 0" while 4 emails wait for approval
- **Page:** `/clients/5/prospecting`, `/prospecting/review`, `/prospecting/runs/1/leads`.
- **Shot:** `shots/trifecta-prospecting-1440.png`, `shots/trifecta-prospecting-review-1440.png`, `shots/trifecta-prospecting-run-leads-1440.png`.
- **What a user meets:** the sidebar badge says 4 waiting, HQ says "4 leads ready to approve", the Today tile says "Ready to approve 4", and the tab named "To review" says 0 and "Nothing to review". The 4 are in the run's Leads, where "Approve all shown (0)" sits above 4 waiting leads (it counts only emails opened in full).
- **Why it matters:** the job of this page is approving emails; the obvious place to do it is empty and the button counts zero.
- **Fix:** one queue: "To review" lists and counts every email waiting for a person (ready and flagged); "Approve all shown" counts what is on screen, or reads "Open all 4 to approve". `src/components/prospecting/prospecting-tabs.tsx:11`, `src/components/prospecting/ready-list.tsx:102`.

### G11. The printed audit report leads with what it cannot show
- **Page:** `/clients/5/business-audits/1/report` (what a prospect receives as the PDF).
- **Shot:** `shots/phase-b/agency/audit-1-report-1440.png`.
- **What a user meets:** three headline tiles: "12 gaps we saw", "No savings counted", "No gain shown". The gap list ends "6 more gaps on the audit.", a page the prospect cannot see. L4 and L5 of "What you need" say nearly the same ("A way to book a consult or treatment online, any hour" / "A way to book a consult online, any hour"), as do the matching gaps.
- **Why it matters:** this is a sales document; two of its three headline numbers say "nothing". Renan's goal "make you more money" needs the report to lead with what was found.
- **Fix:** drop a tile that has no number; "6 more gaps are listed on the next page" with the list, or "Ask us for the full list"; merge needs that point at the same fix. `src/components/business-audit/audit-report.tsx:147`, `:153`, `:170`.

### G12. The audit's report is a link at the bottom of the side column
- **Page:** `/clients/5/business-audits/1`.
- **Shot:** `shots/trifecta-audit-done-1440.png`, `shots/phase-b/agency/audit-1-1440.png`.
- **What a user meets:** the header has only a ⋮; "The report · Open the printed report" sits under 14 checks and the Google panel at the bottom of the right column.
- **Why it matters:** the report is what the audit is for; a user who reviewed the gaps has to hunt for it.
- **Fix:** "Open the report" as the page header's primary action. `src/app/(app)/clients/[clientId]/business-audits/[auditId]/page.tsx:219`.

### G13. Results counts revenue only from paid invoices
- **Page:** `/clients/1/results` (and every client's Results).
- **Shot:** `shots/hvac-results-1440.png`.
- **What a user meets:** Northside's October: "Revenue from paid invoices $0.00", "Money recovered $0.00", "Time given back 0 min", every "Done for you" row 0, while HQ shows $20,113 won for Northside this month and the board holds won deals.
- **Why it matters:** this page is where a client sees Renan's three goals (time back, more money, money saved). A business that does not invoice through the app will always see $0 for "more money".
- **Fix:** show won deals' value beside paid invoices ("Won $20,113 · paid through invoices $0"); keep the honest zeros but say what would fill them ("Turn on Missed-call text back to start counting"). `src/components/results-panels.tsx`.

### G14. Plans and prices speaks in internal terms
- **Page:** `/agency/offer`.
- **Shot:** `shots/agency-offer-1440.png`.
- **What a user meets:** "Option B on every proposal", "Option A when you pick it", "Lines match the monthly fee" (with a green tick), "14 modules · AI Plus included", "Outside software connection … Connection to a gated system". Under Guarantee: "Calls answered 98% · texts sent in time 95% within 60 seconds".
- **Why it matters:** an owner setting prices cannot tell what Option A/B or "lines" are. The guarantee line reads as a promised result; check it against the no-promised-results rule.
- **Fix:** "Shown as the lower-price choice on every proposal", "Shown as the main choice when you pick it", "Itemized prices add up to the monthly fee"; ask Renan about the guarantee wording. `src/components/offer-form.tsx:352`, `:361`.

### G15. "State rules" is still in the agency menu
- **Page:** `/agency/state-rules` (menu: Records and compliance → State rules).
- **Shot:** `shots/agency-state-rules-1440.png`.
- **What a user meets:** "The state commercial financing disclosure laws from the compliance research, each with its source and the day it was last verified. Load the rules from the research. No state rules loaded yet."
- **Why it matters:** Renan, 2026-11-07: "just forget state rules" (EN640 to EN642; EN757 removed the HQ deadline cards). An empty compliance page in the menu says the opposite. Settings → State registrations (funding) is the same case (areas 1 and 3).
- **Fix:** remove the menu item and the page; the data can stay. `src/lib/nav.ts:131` (and `:180` for State registrations). Still present on feat/automation-engine.

### G16. The audit log does not say what changed
- **Page:** `/agency/audit`.
- **Shot:** `shots/agency-audit-1440.png`, `shots/agency-audit-390.png`.
- **What a user meets:** rows like "Another change · demo-owner@trifecta.test · Trifecta Funding (Demo) · Opportunity #152" (four in a row), "Invited a member · System · None · Former member"; "Opportunity" where the rest of the app says Deal; "None" for no client; times and date filters only in UTC.
- **Why it matters:** an audit log is read when something went wrong; "Another change" to "#152" answers nothing.
- **Fix:** name the change and the record ("Moved Working capital: Verhoeven to Submitted"), say Deal, a dash for no client, times in the viewer's zone with UTC on hover.

### G17. An invited member starts with no context
- **Page:** the invite email link → `/set-password` → `/mfa/enroll` → `/hq`.
- **Shot:** `shots/phase-b/agency/invitee-landing-1440.png`, `invitee-after-password-1440.png`, `invitee-first-page-1440.png`.
- **What a user meets:** "Choose a password. Use at least 12 characters." with no word of who invited them, to which agency, or as what. Then the authenticator. Then Agency HQ, even as staff with one client ("1 active client · 0 of 1 set up").
- **Why it matters:** the first three screens a new team member sees; Renan's clients' staff will meet this.
- **Fix:** "Welcome to Trifecta Demo. You were invited as staff for Northside Heating & Air." above the password; staff with one client land on that client's Home.

### G18. Internal reasoning shown as page copy on Prospecting
- **Page:** `/clients/5/prospecting`, `/prospecting/review`.
- **Shot:** `shots/trifecta-prospecting-1440.png`, `shots/trifecta-prospecting-review-1440.png`.
- **What a user meets:** "Every sentence is a phrase from the library or a sentence tied to facts. There is no free-text box, so nothing can say more than the facts." as the intro of To review; columns "Area now", "Free sources: Keeping up", "Supply: 6 weeks left"; "Texas areas wait for Trifecta's Texas registration or counsel's written confirmation."; "State licence records".
- **Why it matters:** these explain the build, not the task. A user wants "what do I do here".
- **Fix:** intros that name the task ("Emails a check flagged or you edited wait here for you"); columns "Searching in", "Leads left in this area"; spelling "license". `src/app/(app)/clients/[clientId]/prospecting/review/page.tsx:31`.

## Ugly

### G19. C488: the dark sidebar stops short and shows the browser's own scrollbar
- **Page:** short pages on a client whose menu is taller than the window. Reproduced on `/clients/6/win-back` at 1440×900, 1366×768, 1280×720 and 1024×768 (rail).
- **Shot:** `shots/phase-b/agency/c488-funding-win-back-1366x768-scrolled-to-bottom.png` (216 px light strip, top bar and logo scrolled away), `c488-funding-win-back-1440x900-scrolled-to-bottom.png` (84 px), phase A's `shots/funding-win-back-1440.png`.
- **What a user meets:** the page scrolls although its content fits; at the bottom the ink column ends and a light strip runs under it; the menu shows Windows' light scrollbar with arrows on the dark ink.
- **Cause (measured):** the document is 984 px tall at every window height (the content ends near 690 px). The extra height comes from the menu's visually hidden labels: `NavGroupList` draws the "Settings and agency" heading as `sr-only` (`app-sidebar.tsx:231`; in the 768 to 1279 px rail every item label too, `:231` and `:256`), and `sr-only` is `position: absolute`. Its containing block is the nearest positioned ancestor, the `sticky top-0 h-dvh` div (`:27`), which sits outside the scrolling `<nav>` (`:117`, `overflow-y-auto`, not positioned). So the nav neither clips nor scrolls those labels: they stay at their place in the overflowing list (y ≈ 978 px) and stretch the page to 984 px. The row that holds the aside is only as tall as the window (`body min-h-full flex flex-col`, `src/app/layout.tsx:37`; row `flex flex-1`, `(app)/layout.tsx`), so the aside's ink (`self-stretch`, `:26`) ends at the window's bottom and the body's light background shows below it when the page scrolls. The scrollbar: the nav has no scrollbar styling (computed `scrollbar-width: auto`, `scrollbar-color: auto`), so Windows draws its default one whenever the menu overflows (funding client at 1440×900: 919 px of menu in 750 px; any client at 1366×768: 689 in 618).
- **Fix:** add `relative` to the nav (`app-sidebar.tsx:117`); tried in the page at 1366×768, the document drops from 984 px to 768 px and the strip is gone. Style the scrollbar for the ink: `[scrollbar-width:thin] [scrollbar-color:var(--sidebar-border)_transparent]` on the same nav. With G3 (footer out of the scroller) the menu overflows less often.

### G20. On a phone, a pinned button covers the end of the page; the rule meant to prevent it never applies
- **Page:** every phone page with a pinned primary: HQ and Clients ("New client"), Workflows, Deals ("New deal"), Payments ("New invoice"), a deal ("Move to next").
- **Shot:** `shots/phase-b/agency/phone-hq-scrolled-to-bottom-390.png` (the last client's "All good" sits under "New client" at the very bottom of the page).
- **What a user meets:** scrolled to the end, the last line or row is under the button.
- **Cause:** `main:has([data-pinned-bar]) { padding-bottom: 6rem }` (Task 98-1) is in `@layer components` (`src/app/globals.css:423`), and `<main>` carries the utility `pb-10` (`src/app/(app)/layout.tsx:61`); utilities win over components, so the padding stays 40 px (measured on `/hq`, `/clients`, `/clients/1/workflows` at 390).
- **Fix:** put the rule in `@layer utilities`, or give main `max-md:has-[[data-pinned-bar]]:pb-24`.

### G21. Headings and cards drift from the design system on a short list of screens
- **Page and shot:** measured on all 173 admin pages (`whole-look-sweep.jsonl`). The system has one section heading (`.section-title`, Petrona 18/600, on 88 pages) and one card (`.card`, 8 px corners, on 148 pages). Off the system:
  - Funding HQ and the funding deal pages (`shots/funding-funding-hq-1440.png`, `funding-deal-open-1440.png`): a 52 px hero line ("$50,000 funded so far in November.", "Application started. Priya signs next."), 28 and 22 px headings, cards with 11.2 px corners.
  - Business audits, an audit and the printed report (`trifecta-audit-done-1440.png`): 11.2 px cards, bold 13 px table headers, 15 and 17 px headings, h1 26 px on the report.
  - The proposal editor (`trifecta-proposal-editor-1440.png`): its own 32, 34, 36 and 40 px type.
  - Workflows list and builder (`hvac-workflows-1440.png`, `hvac-workflow-builder-1440.png`): h1 24 px, pill buttons, 22, 16 and 12 px headings.
  - Calendar (`hvac-calendar-1440.png`): 20 px headings and its own event chip colours.
  - Approvals and the workflow run log: plain Geist 16 px headings.
  - In all, 16 different h2 styles.
- **Why it matters:** each screen on its own is tidy; moving between them, the type scale jumps, which is what makes an app feel assembled rather than designed.
- **Fix:** map headings to `.page-title` / `.section-title` and boxes to `.card`; keep one deliberate hero style for Funding if Renan wants it and reuse it on HQ, or drop it. A lint that refuses raw `text-[NNpx]` on `h2`.

### G22. HQ's loudest button is "Stop all prospecting email"
- **Page:** `/hq` (and Settings → Sending).
- **Shot:** `shots/agency-hq-1440.png`, `shots/agency-hq-390.png`.
- **What a user meets:** a filled red button in the middle of the agency home, the only filled red button anywhere in the app on load, under the line "Holds every prospecting email in every run at once. Finding, drafting and replies go on. A run held 5 business days ends, so a follow-up never goes out late."
- **Why it matters:** an emergency switch styled as the page's call to action reads as an alarm on a normal day and competes with "New client".
- **Fix:** an outline destructive button with the state in words ("Prospecting email: sending · Stop all"), or keep it on Prospecting and Settings only. `src/components/hq-outreach.tsx:34`, `src/components/prospecting/sending-controls.tsx:98`.

### G23. Prospecting's tabs wrap to two rows on a phone
- **Page:** `/clients/5/prospecting` at 390.
- **Shot:** `shots/trifecta-prospecting-390.png`.
- **What a user meets:** "Runs · To review 0 · Sending today" on one row and "Replies · Results" on a second, under the same underline.
- **Fix:** a sideways-scrolling tab row or a select at phone width.

### G24. The client switcher shows pack versions and broken monograms on every client page
- **Page:** the switcher and Find anything, on every client page (162 of them carry "pack v").
- **Shot:** `shots/phase-b/agency/switcher-open-settled-1440.png`, `shots/trifecta-prospecting-1440.png` (tile "T(").
- **What a user meets:** "Chicago · HVAC pack v20", "New York · Law firm pack v17"; tiles "T(" for Trifecta (Demo) and "H&" for Hartley & Cole Law.
- **Fix:** show the industry only ("Chicago · HVAC"), as the Clients list does (`src/lib/shell.ts:43`); skip words that do not start with a letter in `monogram` (`src/lib/shell.ts:77-83`).

## Polish

### G25. Every client's Home has "Good evening" as its page title
- **Shot:** `shots/hvac-home-1440.png`, `shots/phase-b/agency/new-client-home-1440.png`.
- The h1 does not name the client or the page (screen readers and the heading list hear "Good evening" on six different homes). Fix: the client's name as the h1, the greeting as the line under it. `src/app/(app)/clients/[clientId]/(home)/page.tsx:44`.

### G26. Client Home repeats itself
- **Shot:** `shots/phase-b/agency/new-client-home-1440.png`.
- Find anything appears three times on one screen (top bar, a header button, the "Where things are" card); "New leads this week" and tasks due appear in the Today card and again in the tiles, and tasks a third time in "Due today". Fix: drop the header button (`page.tsx:55-58`) and the Today card's duplicates.

### G27. Money shows cents on dashboards
- Client Home tiles "$0.00", stage rows "$0.00 · 0 deals", palette "$6,950.00", while HQ shows "$2,988". Fix: whole dollars on dashboards and lists; cents on invoices.

### G28. HQ's tiles carry an "opens elsewhere" arrow but jump down the same page
- **Shot:** `shots/agency-hq-1440.png`. "Monthly recurring revenue ↗" and the others link to `/hq#clients` or `/hq?show=…#clients`. Fix: a down chevron or no icon, or link to a real page. `src/components/hq-panels.tsx:28-73`.

### G29. New client form details
- **Shot:** `shots/phase-b/agency/new-client-empty-submit-1440.png`.
- The phone must be "+14155550123" ("(312) 555-0142" is refused) while the contact form takes "(312) 456-7890"; pack names "Funding brokerage (internal)", "Job / estimate business", "Visit / transaction business (restaurant, retail)"; plan names with no price beside them; "Location name (required)" for a one-location business (could default to the client's name). `src/components/new-client-form.tsx`, `src/lib/actions/clients.ts:19`.

### G30. A new agency's checklist starts with the slowest, least rewarding step
- **Shot:** `shots/phase-b/agency/new-agency-hq-1440.png`.
- "Save your plans and prices (about 10 minutes)" comes before "Create your first client" (third of four); the last step, "Choose where agency alerts come from", needs a client with a connected email first. Fix: first client first, then team, then prices, then alerts.

### G31. Names: Team shows emails only; "HQ" and "Agency HQ"
- **Shot:** `shots/agency-team-1440.png`. Members are listed by email ("dana.reyes@trifecta.test"); the agency menu says "HQ", the page and the client menu say "Agency HQ"; audits say "Started … by demo-owner@trifecta.test". Fix: a name per member (asked on Choose a password); one label, "Agency HQ".

### G32. Sign-in details
- **Shot:** `shots/phase-b/agency/login-empty-submit-1440.png`, `shots/auth-mfa-enroll-1440.png`.
- An empty Sign in shows the browser's own bubble "Please fill out this field." where every other form shows the app's inline errors; the authenticator setup key is 32 letters in one run with no grouping or copy button. Wrong password and wrong code messages are clear.

### G33. Report and audit jargon
- **Shot:** `shots/trifecta-audit-report-print-1440.png`. "Not checked: … Assistant answers: not checked", "following its robots.txt", "$20 (assumption) … not verified on the vendor page". Fix: "AI search answers", "we read only the pages the site allows", drop unverified tool prices from a client-facing report.

### G34. Filters that need an extra press
- My tasks' Client filter needs "Apply"; Results' Month needs "Show". Fix: apply on change.

## Accessibility notes (no separate finding)
axe (WCAG 2.2 AA tags) found nothing on this area's pages in phase A. Keyboard: Find anything is a proper combobox and listbox with a status line; the client switcher and the phone sheet trap and return focus; focus rings are visible (2 px) on HQ's links and buttons. G1 (a menu of dead links), G3 (pinned links out of reach without scrolling the menu), G20 (content under the pinned button) and G25 (an h1 that does not name the page) are the accessibility-relevant ones above.
