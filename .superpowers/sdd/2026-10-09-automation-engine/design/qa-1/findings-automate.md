# QA-1 phase B, area 3: Automate and get paid (findings)

Saved by the controller from the reviewer's hand-back (the harness refused the reviewer's write).

1. 41 findings: **1 Broken, 18 Confusing, 5 Ugly, 17 Polish.** No crash, no console error and no script error in any flow I drove; axe found only the two violations phase A saw (A20, A25).
2. The one Broken: **Send for signature dead-ends on every demo client** and, for any client, refuses only after the whole form is filled (A1). The same root shows up as A2: "Choose an email sender in the sending settings" names a page that does not exist for 5 of 6 clients, and nothing links to where email is set up.
3. Getting paid works end to end (invoice made and "sent" in 4 clicks, customer page clean at 1440 and 390, an estimate the customer accepts turns into an invoice), but **estimates are listed nowhere** (A3) and the Payments list has no actions, so every follow-up starts with a trip to the contact page (A10).
4. Workflows are the strongest area (template to published in 5 clicks, a clear publish dialog, good step picker), held back by raw `{{business.name}}` in the run log (A4), team members shown as email addresses in every picker (A5), and "2 to set up" repeated on 24 of 26 rows (A7).
5. Settings: 6 pages have no title, which at 390 leaves the user not knowing which page they are on (A12); the Plan page describes three plans in identical words (A13); the vault log is unreadable at 390 (A20). Phase A's "could not count the ready-made workflows" is explained: it is log noise from a 404 render, not a data failure (A41).

## Clicks per task (counted in my Playwright runs on the release build, admin of demo agency 1, 1440 px)

| Task | Clicks | Screens | Typing | Result |
|---|---|---|---|---|
| Build a workflow from a ready-made template (one not yet added: "Book the next visit", from other industries) and publish it | 5 (New workflow, open "From other industries", Use this, Publish, Publish only / Publish and switch on); 6 with Preview | 2 + 1 dialog | none | Works. On a client whose own pack still has the template: 4 |
| Build your own workflow (trigger "You start it", add one step) | 4 to the first step's panel (New workflow, trigger, +, step), then fill, Publish, confirm: 6 | 2 + panel + dialog | step fields | Works; a draft is saved the moment a trigger is clicked (A15) |
| Approve a message | 2 (sidebar Approvals, Approve and send) | 1 | optional edit | Works ("goes out within a minute") |
| Send an invoice from Payments | 4 (New invoice, pick contact, Continue, Save and send) | 1 + 2 dialogs | search, line, price | Works ("INV-0001 was sent by email"; demo provider, nothing left the machine) |
| Give the customer the invoice's link | 3 from Payments (customer name, actions menu on the contact page, Copy link) | 2 | none | Works, but only from the contact page (A10) |
| Send an estimate | 2 from a contact (New estimate, Send as estimate); 5 from Payments (New invoice, contact, Continue, Estimate, Send as estimate) | 1 + dialog(s) | line, price | Works; the estimate then appears in no list (A3) |
| Customer accepts the estimate | 1 (Accept the estimate) then 1 link to the invoice | 1 public page | none | Works; invoice INV-0002 made |
| Send a document for signature | 6 (Contacts, contact, open "Send for signature" at the page bottom, Write the text, tick the exclusions box, Send for signature) | 2 | title, text | **Refused at the last click: "Connect an email account first"** (A1) |
| Change a setting (My appointment alerts) | 4 (Settings, My appointment alerts, tick, Save alerts) | 2 | none | Works ("Saved.") |
| Start a win-back | 3 to Start (Win-back, audience, Start) + its question | 1 | none | Not started (it would enroll demo contacts); 20 of 24 demo audiences count 0 (A16) |
| Send a proposal (Trifecta (Demo), deal 140) | 1 (Edit proposal), then scroll 5,246 px (14,835 px at 390) to Send proposal | 1 | figures | **Send stays off** until Plans and prices has a booking link and reply email; not linked (A8) |
| Retry a failed workflow run (Clearflow, Speed to lead) | 4 (Workflows, the banner's workflow link to its failed runs, tick, Retry) | 2 | none | Reached the Retry control; not pressed (a demo run) |

## Findings, by severity

### Broken

**A1. Send for signature dead-ends on every demo client, and refuses only after the form is filled.** Broken.
- Page: any contact or deal, "Documents for signature" → Send for signature (client 1, my test contact 174). Shot: `shots/phase-b/automate/sign-3-sent.png` (form: `sign-1-form.png`).
- What a user meets: they scroll to the bottom of the contact page, open the form, type a title and the text, tick the long exclusions box, press Send for signature, and only then read "Connect an email account first", in red, with no link and no word on where that is. No demo client has an email sender (`messaging_settings.email_provider` is null on clients 1 to 6), so this is the end of the road on every demo client, while invoices and estimates "send" in demo mode on the same clients.
- Why it matters: signing is a "get paid" step (contracts before work, funding applications); a broker or owner shown the demo hits a wall at the moment of the sale, and a real user loses the typed document when they leave to fix it.
- Fix: (1) check the sender when the form opens and say it at the top, with a link to Settings → Connections ("Email is not set up: connect Google or your own domain's email in Connections"), and keep Send off until then; (2) in a demo agency, let signing go through the demo provider as invoices do, so the flow can be shown; (3) keep the typed text if the user leaves to fix it.
- Code: `src/lib/actions/signing.ts:35` and `:117` (the check, also `:205`, `:267`, `:594`, `:639`), `src/lib/signing/mail.ts:21-32` (`businessEmail`), `src/components/send-for-signature-form.tsx` (the form); the same refusal for online applications in `src/lib/actions/applications.ts:23`.

### Confusing

**A2. "Choose an email sender in the sending settings" points at a page that does not exist, and no setup line links anywhere.** Confusing.
- Pages: workflows list banner, Needs attention, the publish dialog, the step picker (clients 1 to 6). Shots: `shots/hvac-workflows-1440.png` (banner), `shots/phase-b/automate/tpl-3-published.png` (publish dialog), `build-3-step-picker.png`.
- What a user meets: "Speed to lead is on, but still needs 2 things: Choose an email sender in the sending settings; Set up texting for this client." Settings has no "sending settings" for 5 of 6 clients (only Trifecta (Demo) has Settings → Sending, and that is prospecting email). Email is set up under Settings → Connections ("Google: Sends workflow emails from the client's own Gmail", "Resend email"). Signing says it a third way: "Connect an email account first". None of these lines is a link.
- Why it matters: this one gap stops every email step, invoice reminder, signing request and receipt; the user is told what to do in words that lead nowhere.
- Fix: one sentence and one link everywhere: "Email is not set up for this client. Set it up in Connections." linking `/clients/<id>/settings/connections#email`; same for texting ("Texting is not set up. Set it up in Connections."). Use it in the list banner, the publish dialog, the step picker and the signing form.
- Code: `src/lib/automation/needs.ts:117-123`, `src/lib/automation/step-picker.ts:74`, `src/lib/actions/signing.ts:35`.

**A3. Estimates are listed nowhere at the client level.** Confusing.
- Page: Payments (`/clients/1/invoices`). Shots: `shots/phase-b/automate/invoice-3-after-send.png`; the estimate only on the contact: `estimate-2-after-send.png`.
- What a user meets: after "Send as estimate", EST-0001 shows on the contact's card only. Payments lists invoices and pay links, its status filter has no estimate states, and no other page lists open, accepted or expired estimates.
- Why it matters: open estimates are the money the business is about to make ("make you more money"); an owner cannot see which quotes are waiting, which were opened, which expire this week, or follow them up in bulk.
- Fix: an Estimates view on Payments (a tab or a "Kind" filter: Invoices, Estimates, Pay links) with Open, Accepted, Declined, Expired counts and the same row actions as the contact card.
- Code: `src/lib/data/invoices.ts:49` (`.in("kind", ["invoice", "payment_link"])`).

**A4. The run log shows raw template code: `«{{business.name}} got your request»`.** Confusing.
- Page: a workflow's Run log (`/clients/2/workflows/48/runs`, "Step now"). Shot: `shots/plumbing-workflow-failing-runs-1440.png`.
- What a user meets: the builder shows that step as a chip ("Business name got your request"), the run log as `{{business.name}}` with double braces.
- Why it matters: owners read the run log when something failed; code syntax there reads as a fault.
- Fix: in `stepName`, swap each `{{key}}` for the same label the builder's chips use ("Business name").
- Code: `src/lib/automation/describe.ts:547-556` (`stepName`, "as written, before any value is filled in").

**A5. Team members appear as email addresses in every picker, though the demo users have names.** Confusing.
- Pages: Send for signature ("Team member: demo-owner@trifecta.test"), Wait for approval ("Who approves"), document templates (signers), Settings → Calendars ("Type" column). Shots: `shots/phase-b/automate/sign-1-form.png`, `shots/hvac-settings-calendars-1440.png`.
- What a user meets: a list of addresses (and in the demo, other reviewers' test addresses); "demo-owner@trifecta.test" is Morgan Avery, but nothing says so.
- Why it matters: choosing who signs or who approves is a decision about a person; addresses slow it down and invite the wrong pick.
- Fix: show the member's name with the role ("Morgan Avery, owner"), the address only as a second line or when there is no name. The names are in `auth.users.raw_user_meta_data.full_name`.
- Code: `src/lib/data/team.ts:17-29` (`getClientTeam` reads emails only).

**A6. The builder of a switched-on workflow does not say that its email and text steps cannot send.** Confusing.
- Page: `/clients/1/workflows/23` (Speed to lead, On). Shots: `shots/hvac-workflow-builder-1440.png`, `shots/phase-b/automate/x-_clients_1_workflows_23-390.png`.
- What a user meets: the list says "2 to set up" and a banner; the builder of the same workflow shows "On, version 1", its email and text steps with "3 reached", and no warning anywhere. The publish dialog lists the gaps only when there is something to publish.
- Why it matters: the builder is where people look to see what their follow-up does; it reads as healthy while every message is held.
- Fix: the same "Still to set up" box as the publish dialog, under the header, whenever the workflow has needs; and a small mark on each step that cannot send.

**A7. "2 to set up" is repeated on 24 of 26 workflow rows, for the same two client-level gaps.** Confusing.
- Page: `/clients/1/workflows` (also 2 to 6). Shot: `shots/hvac-workflows-1440.png`.
- What a user meets: an orange "2 to set up" or "3 to set up" on almost every row, and a separate Status pill and On or off switch per row.
- Why it matters: when every row is orange nothing stands out; the rows whose own settings are missing (a stage, a template) are hidden among rows that only wait for email and texting.
- Fix: say the client-level gaps once at the top ("Email and texting are not set up: 24 workflows cannot send yet. Set up in Connections."), and in the Setup column count only each workflow's own gaps.

**A8. A proposal cannot be sent until Plans and prices has a booking link and reply email, which the editor does not link to; in the demo it can never be sent.** Confusing.
- Page: `/clients/5/opportunities/140/proposal`. Shots: `shots/trifecta-proposal-editor-1440.png` (5,246 px tall), `shots/trifecta-proposal-editor-390.png` (14,835 px).
- What a user meets: one long form (figures, benchmarks, assumptions, tools picked from a 150-item list, missed-call test, options, note), then "Save proposal", then a Send card whose first line is "Fix: Set the booking link and reply email on Plans and prices first." in plain text, and "Send proposal" disabled. The preview's At a glance shows "Not counted yet" three times for the demo's own proposal.
- Why it matters: the proposal is how the agency sells; the agency's demo shows a proposal that leads with three blanks and cannot go out.
- Fix: make "Plans and prices" a link (owners and admins) or say who sets it (staff); put the blockers at the top of the editor, not after 5,000 px; give the demo agency a booking link and reply email; seed the demo proposal with the prospect's figures so At a glance shows numbers.
- Code: `src/lib/proposals/build.ts:193`.

**A9. An approval shows the draft but not the channel, the subject, or the message it answers.** Confusing.
- Page: `/clients/1/approvals` (my test run). Shot: `shots/phase-b/automate/approve-1-list.png`.
- What a user meets: "Message for QA1B Auto Payer", a box with the draft, Approve and send, Reject. Whether it goes as a text or an email, under what subject, and (for a reply to a customer's text or email) what the customer wrote are not on the card; a review's line is shown for review runs only.
- Why it matters: the approver is the last check before a customer reads it; approving without the question it answers is guessing.
- Fix: a line "Email · subject: Thanks" or "Text", and the customer's last message (or the review) quoted above the draft.
- Code: `src/components/approval-card.tsx:18-29` (the `Approval` type has `review` only).

**A10. The Payments list has no actions; the invoice's link, Record a payment, Send again and Void live only on the contact page.** Confusing.
- Page: `/clients/1/invoices`. Shots: `shots/phase-b/automate/invoice-3-after-send.png`, `invoice-4-menu.png`.
- What a user meets: INV-0001 and its customer are both links to the contact's page; to copy the customer's link or record a cash payment they leave Payments, scroll to the Invoices card and open its menu.
- Why it matters: collecting money is a list job (go down the overdue list, send again, record what came in); one extra page per invoice.
- Fix: the contact card's Record a payment and actions menu on each Payments row; the number opens the invoice itself.

**A11. Documents has no way to send a document from its own page.** Confusing.
- Page: `/clients/1/documents`. Shot: `shots/hvac-documents-1440.png`.
- What a user meets: Templates and Send to many, and an empty state "Open a contact or a deal and choose Send for signature". Payments has "New invoice" with a contact picker; Documents has no "Send for signature" button.
- Fix: a "Send for signature" button that opens the same contact picker as New invoice, then the form.
- Code: `src/app/(app)/clients/[clientId]/documents/(list)/page.tsx:76`.

**A12. Six Settings pages have no title; at 390 the user cannot tell which page they are on.** Confusing.
- Pages: Plan, Access, Billing, Authorizations, Vault log, State registrations (Payment providers is titled "Default payment provider"). Shots: `shots/phase-b/automate/x-_clients_6_settings_vault_log-390.png`, `x-_clients_1_settings_plan-390.png`.
- What a user meets: at 390 the side menu folds into "All settings", so these pages open on "Settings" and a sentence (Plan opens on "Written replies and drafts: 1,275 of 1,500 used this month."). Business hours, Connections, Calendars and Data sources do have a title.
- Fix: every settings page starts with its menu name as its heading, then its one-line purpose.

**A13. The Plan page describes Starter, Growth and Complete in identical words.** Confusing.
- Page: `/clients/1/settings/plan`. Shot: `shots/hvac-settings-plan-1440.png`.
- What a user meets: $497, $997 and $2,297 a month, each "Includes the CRM and automations, Affiliate manager, Lead-source tracking and reports, ..." word for word; only the AI tier differs (Plus or Pro). Under "On now", 11 of 18 modules read "In the plan, coming soon", and "AI receptionist minutes 0 of 300" sits under a receptionist that is "coming soon".
- Why it matters: whoever picks the plan cannot see what the extra $1,800 buys; the client's bill is decided here.
- Fix: list what each plan adds over the one below it ("Everything in Starter, plus ..."); in the demo, give the three plans different modules (Plans and prices, area 4).
- Code: `src/components/client-plan-form.tsx:81-85` (`includesText` lists every module).

**A14. Personal settings sit inside one client's Settings.** Confusing.
- Page: `/clients/1/settings`. Shot: `shots/hvac-settings-1440.png`.
- What a user meets: My availability, My appointment alerts, My calendar and My calls among the business's settings; two of them say "Yours alone, on every client".
- Why it matters: a member with ten clients looks for "my" settings once, not inside a client; an owner reading a client's Settings sees items that are not the client's.
- Fix: a "My settings" page under the account menu (top right), with a link from each client's Settings.

**A15. Clicking a trigger saves a draft at once, and the builder then asks to choose the trigger that was just chosen.** Confusing.
- Page: `/clients/1/workflows/new` → "You start it". Shot: `shots/phase-b/automate/build-3-step-picker.png`.
- What a user meets: one click on "You start it" makes a workflow named "Started by hand", and the builder's first card says "Choose what starts this workflow · For now you start it yourself". Browsing triggers leaves a draft per click.
- Fix: for "You start it" show "You start it from a contact's page or for a list" as the chosen trigger; name the draft after the trigger the user picked; or save only once a step is added.
- Code: `src/components/flow.tsx:43-50`, `src/lib/automation/trigger-picker.ts:94`.

**A16. Win-back shows counts but not the people, and most demo audiences are empty.** Confusing.
- Page: `/clients/2/win-back?audience=no_reply`. Shot: `shots/phase-b/automate/x-_clients_2_win_back_audience_no_reply-1440.png`.
- What a user meets: "2 match. 1 can be emailed. 1 can be called (call list). 0 can't be reached..." followed by four cards with the same four numbers, then Start win-back. Who the 2 are, and who is on the call list, is not shown before Start. In the demo, 20 of the 24 client-audience pairs count 0 (all four on HVAC), so the page cannot be shown with numbers on the main demo client.
- Fix: a "See who" list under the cards (name, last contact, emailed or call list); drop the sentence that repeats the cards ("2 match" also reads wrong: "2 customers match"); seed lapsed customers on the HVAC demo client.

**A17. On a phone, the invoice editor's first box has no visible label.** Confusing.
- Page: New invoice / New estimate at 390. Shot: `shots/phase-b/automate/editor-390-a.png`.
- What a user meets: the column headings (What it is, Qty, Price) are hidden at 390, so the first field is an empty box with a focus ring and nothing saying what to type; Quantity and Price have labels under it.
- Fix: show "What it is" above the box on phones as the other two fields do.

**A18. A service-menu calendar says "Booking page coming soon", but it never gets one.** Confusing.
- Page: Settings → Calendars (client 1 "Book a visit", client 6's only calendar). Shot: `shots/hvac-settings-calendars-1440.png`.
- What a user meets: "Booking page coming soon" under a calendar that, by design (phase A note 5), has no booking page.
- Why it matters: a promise the product does not plan to keep; a funding broker whose only calendar is a service menu waits for a page.
- Fix: say what it is: "No booking page: a service menu is booked through the calendars it lists" (and link them).
- Code: `src/lib/calendars/words.ts:16`, used in `src/components/calendars/calendar-list.tsx:83-92`.

**A19. The funding client still has Settings → State registrations; Ruling EN640 (Renan 2026-11-07) dropped the registrations register.** Confusing (a question for Renan).
- Page: `/clients/6/settings/registrations` ("The states where this business is registered, with each registration's number, renewal date and bond", "Add a registration"). Shot: `shots/funding-settings-registrations-1440.png`.
- What a user meets: a register Renan said to forget ("just forget state rules"; "Drop new work, keep check"). Whether this older page is the "check" he kept or part of what he dropped is not clear from the ruling.
- Fix: ask Renan; if dropped, hide the page and its menu line.
- Code: `src/lib/nav.ts:180`.

### Ugly

**A20. The vault log is unreadable at 390 and its table cannot be scrolled from the keyboard.** Ugly (and a WCAG failure).
- Page: `/clients/6/settings/vault-log` at 390. Shot: `shots/phase-b/automate/x-_clients_6_settings_vault_log-390.png`.
- What a user meets: the "Who" column is about 40 px wide, so "Client link" and "demo-owner@trifecta.test" break letter by letter down the row; the other columns are off to the right in a scroller that a keyboard cannot reach (axe `scrollable-region-focusable`, serious, as phase A found).
- Fix: use the app's phone rows (`data-list` with `data-phone` titles, as Payments does) instead of a 6-column table; until then give the scroller `role="region"`, `aria-label="Vault access log"` and `tabIndex={0}` as `src/components/business-audit/audit-report.tsx:185` does.
- Code: `src/app/(app)/clients/[clientId]/settings/vault-log/page.tsx:46`.

**A21. The Calendars table breaks team addresses mid-word at 1440.** Ugly.
- Page: Settings → Calendars. Shot: `shots/hvac-settings-calendars-1440.png`.
- What a user meets: the Type column reads "marcus.bell@trifecta.te / st," and "dana.reyes@trifecta.tes / t and 1 more", four lines per row.
- Fix: names instead of addresses (A5) and "3 people" with the names on hover or in the row's details.

**A22. The workflows list is cramped at 390.** Ugly.
- Page: `/clients/1/workflows` at 390. Shot: `shots/phase-b/automate/x-_clients_1_workflows-390.png`.
- What a user meets: each row squeezes the name to two lines ("Answer a missed / call") with the icon dropped under the checkbox; the view tabs run off the right edge with "Deleted" hidden and no sign that they scroll; a dashed hint box ("Tick workflows to move them to a folder") takes a row of the first screen.
- Fix: on phones, name on its own line across the row, the switch on the second line with the status; tabs that wrap or a select; the hint only after the first tick.
- Code: `src/components/workflow-list.tsx:842-843` (hint).

**A23. A workflow's tabs change the header under the user.** Ugly.
- Pages: Build vs Run log of the same workflow. Shots: `shots/hvac-workflow-builder-1440.png`, `shots/plumbing-workflow-failing-runs-1440.png`.
- What a user meets: on Build, a compact title with the status pill, Saved, Test with a contact, Publish and the On switch; on Run log, a large heading with an intro sentence and none of those controls, then three rows of navigation (Runs | Steps, All | Active | ..., and filters with Apply).
- Fix: one workflow header on every tab (title, status, switch); the run filters in one row.

**A24. The Settings index leaves a large hole under the middle column.** Ugly.
- Page: `/clients/1/settings` at 1440. Shot: `shots/hvac-settings-1440.png`.
- What a user meets: three columns of unequal height (Business has 7 items, Sales setup 4), so about 380 px of empty space sits under Sales setup before the next row of groups starts.
- Fix: a masonry or two-column flow, or put the shorter groups together in the middle column.

### Polish

**A25. Calendar rows' name buttons are 20 px tall (axe target-size).** Polish (WCAG 2.2 AA rule; the row itself is clickable, so the real target is larger).
- Page: Settings → Calendars, 1440 and 390 (3 elements). Shot: `shots/hvac-settings-calendars-390.png`.
- Fix: `min-h-6` on the button as `src/components/calendars/groups.tsx:66` already has. Code: `src/components/calendars/calendar-list.tsx:131` (same in `services.tsx:84`).

**A26. Each workflow row says its state three times.** Polish.
- Page: workflows list. Shot: `shots/hvac-workflows-1440.png`.
- What a user meets: a Status pill ("Off"), "Version 1" under it on every row, and the On or off switch.
- Fix: keep the switch and its word; show the version only when a newer draft waits.

**A27. Ready-made cards: the "Added" badge jumps between lines, and "+6" is unexplained.** Polish.
- Page: `/clients/1/workflows/new`. Shot: `shots/phase-b/automate/x-_clients_1_workflows_new-1440.png`.
- What a user meets: on a card with a short icon strip the "Added · Off" badge sits at the strip's right; on others it drops under the strip; "+6" after the icons does not say "6 more steps".
- Fix: badge always in the same corner; "+6 steps" or the step count only.

**A28. "Ready-made workflows for Law firm businesses" (and "AI agency businesses", "Funding brokerage businesses").** Polish.
- Page: workflows list footer, clients 4, 5, 6. Code: `src/app/(app)/clients/[clientId]/workflows/(list)/page.tsx:77`.
- Fix: "for law firms" / "for your industry", or the pack's own plural.

**A29. "Taxed" is ticked on every new line while the business has no tax rates.** Polish.
- Page: invoice and estimate editor. Shot: `shots/phase-b/automate/invoice-2-editor-full.png`.
- Fix: untick and disable it until a tax rate exists ("No tax rates yet" is already said below). Code: `src/components/invoice-editor.tsx:280`, `:340`.

**A30. After sending, Payments says "INV-0001 was sent by email." in the header's corner, and it was not.** Polish.
- Page: `/clients/1/invoices`. Shot: `shots/phase-b/automate/invoice-3-after-send.png`.
- What a user meets: the line appears under New invoice and pushes the header buttons up; the contact's activity says "Demo: not sent" for the same email.
- Fix: a toast or a line under the header, and in a demo agency "INV-0001 is ready (demo: nothing was sent)". Code: `src/components/invoice-editor.tsx:637`.

**A31. Payments' empty state says "Make one from a contact's or a deal's page" next to a New invoice button.** Polish.
- Code: `src/app/(app)/clients/[clientId]/invoices/page.tsx:161`. Fix: "No invoices yet. Choose New invoice, or make one from a contact or a deal."

**A32. One settings page, four names.** Polish.
- What a user meets: "Payment settings" (Payments header link), "Payment providers" (Settings menu), "Settings → Payments" (invoice editor's tax line), "Default payment provider" (the page's first heading).
- Fix: "Payment settings" everywhere, including the page title.

**A33. The customer's invoice page: "Open" where the app says "Due", the phone is not tappable, the amount due is small.** Polish.
- Page: `/i/<token>` (my INV-0001). Shots: `shots/phase-b/automate/public-invoice-1440.png`, `public-invoice-390.png`.
- What a user meets: a clean page (no axe issue, no sideways scroll); "Status: Open"; "To pay, contact Northside Heating & Air (Demo) at (312) 555-0196." as plain text on a phone; "Amount due $189.00" is the last line of a small totals block.
- Fix: "Due Dec 10, 2026" in the app's word; a `tel:` link; the amount due large near the top. Code: `src/app/(public)/i/[token]/page.tsx:44`, `:76`.

**A34. The estimate page says "You can see and pay it on the next page", but stays on the same page with a link.** Polish.
- Page: `/e/<token>` after Accept. Shot: `shots/phase-b/automate/public-estimate-accept-390.png`. Code: `src/app/(public)/e/[token]/page.tsx:265-266`.
- Fix: "Accepting makes your invoice, with a link to see and pay it." or go to the invoice after accepting.

**A35. The signer does not see the document on the signing page.** Polish.
- Page: `/s/<token>` (a test request in a throwaway agency, removed after). Shot: `shots/phase-b/automate/public-signing-390.png`.
- What a user meets: "Open the document" (a separate PDF), then six numbered legal points, then the agree box and "Type your name". On a phone, reading means leaving the page.
- Fix: the first page of the document (or all pages) shown inline above "Before you sign", with "Open the full document" for the PDF.

**A36. Dead-link pages use three titles, and the pay link's speaks about bookings.** Polish.
- Pages: `/i/`, `/e/`, `/p/` "Link not active"; `/s/`, `/c/` "This link is no longer active"; `/b/pay` "This link has expired · To change or confirm a booking, contact the business." Shots: `shots/public-invoice-dead-link-390.png`, `shots/public-booking-pay-dead-link-390.png`.
- Fix: one title ("This link is no longer active") and words per kind ("To pay, contact the business"). Code: `src/lib/booking/words.ts:83`.

**A37. Approvals: an empty gap above the first card, and the card's title repeated as its box label.** Polish.
- Page: `/clients/1/approvals`. Shot: `shots/phase-b/automate/approve-1-list.png`.
- What a user meets: about 60 px of nothing between "1 message waiting for you." and the card (where a visually hidden "Messages waiting" heading sits); "Message for QA1B Auto Payer" twice.
- Fix: close the gap; label the box "Draft" or with the channel (A9). Code: `src/components/approval-card.tsx:35`.

**A38. Vendor names and jargon in words a user reads.** Polish (product rule).
- Where: step picker "Charge the saved card again (Stripe)" (`src/lib/automation/step-picker.ts:52`); Connections "Twilio texting", "Resend email"; "Waiting for Google's API approval" (`src/lib/actions/connections.ts:448`); Settings → Sending (Trifecta (Demo)) "pilot gates", "seed test", "holds", "cap".
- Fix: say what it does ("Charge the saved card again, or send the pay link again"; "Texting with your own account"); keep a vendor's name only on the card where the user signs in to it; "pilot gates" and "seed test" in plain words ("the checks a mailbox must pass before it sends more").

**A39. Settings → Calendars shows two Google warnings that ask for the same thing.** Polish.
- Shot: `shots/hvac-settings-calendars-1440.png` ("Booking times come from each person's hours in the app only. Connect Google ..." and "Bookings are not added to Google Calendar: connect Google with calendar access."). Fix: one line with one link.

**A40. A strip of page background sits between the top bar and the workflow builder's header.** Polish.
- Shots: `shots/phase-b/automate/build-3-step-picker.png` (1440), `x-_clients_1_workflows_23-390.png` (390): about 28 px of a different background above the builder's white header, which other pages do not have.
- Fix: start the builder header flush under the top bar.

**A41. Phase A's "could not count the ready-made workflows" is log noise from a 404, not a failed count.** Polish.
- Reproduced: as a staff member assigned to clients 1 and 6, opening `/clients/3/workflows` (not assigned) adds two lines `could not count the ready-made workflows { code: 'Error' }` to `app-logs\err.log`; 36 list loads as admin across all 6 clients added none. The page renders beside the layout's 404; `getClient` throws Next's not-found error inside `countNotAdded`'s try, which logs it as a failure (phase A's one line came from its staff menu-link check of `/clients/3/workflows`). No user sees a difference (every demo client has added all its pack's templates, so the sentence carries no number anyway).
- Why it matters: an error line on every unauthorised visit makes real failures harder to see, and the catch-all would swallow a redirect the same way.
- Fix: call `unstable_rethrow(error)` (from `next/navigation`) first in the catch, or read the client before the try; log which read failed instead of `error.name`.
- Code: `src/lib/automation/load.ts:269-287`.

## What was not reached

- `/p/<token>` (a sent proposal as the prospect sees it): Send is off in the demo (A8), and seeding a sent proposal needs a full proposal body; judged from the editor's preview instead.
- `/b/pay/<token>` with a real paid booking: needs a calendar that takes a card payment through a payment provider; only the dead-link page (A36).
- Win-back started, and a workflow switched on: both would run on demo contacts. The template workflow was published with "Publish only".
- Whether an approved message actually goes out: the run stayed at its approval step (`next_run_at` passed, status active); this stack runs no engine worker, so it is not a finding.

## How this was judged

- Method: impeccable critique, single context (the brief allows no subagents), so the design review and the detector were run one after the other. The detector (`impeccable detect`) over the area's source (workflows, settings, invoices, documents, approvals, win-back routes; public `/i`, `/e`, `/s`, `/p`; the invoice editor and list, approval card, template gallery, workflow list, signing form, trigger picker) found nothing. Plus `accessibility` (axe with the suite's WCAG 2.2 AA tags on every page I opened, at 1440 and 390) and `product-lens` (user-journey audit: the clicks table).
- Design health (Nielsen, 0 to 4): status 3, real-world words 2, control and freedom 3, consistency 2, error prevention 2, recognition 3, efficiency 3, minimalism 2, error recovery 2, help 3: **25 of 40, Acceptable** (the late, unlinked setup errors and the naming drift between pages pull it down; the builder, publish dialog and public pages hold it up).
- Drove the release build on 3300 with my own untracked Playwright scripts (`qa1b-auto-*`, since moved out of `release-1`), as `e2e-qa1b-auto-admin@example.com` (admin) and `e2e-qa1b-auto-staff@example.com` (staff on clients 1 and 6), both deleted at the end. Screenshots: `shots\phase-b\automate\`.
- My own records, all removed at the end and checked by SQL: contact 174 "QA1B Auto Payer" (client 1) with INV-0001, EST-0001, INV-0002, two demo-provider messages, their activities and event rows, and client 1's invoice and estimate counters (client 1 had no other invoices); workflows 175 ("Started by hand", draft) and 177 ("Book the next visit", published, off); the seeded "Reply with approval" workflow and its run; a throwaway agency "QA1B Auto Test Agency" with client "QA1B Auto Signing" and its signing request (removed in the same run). The A41 reproduction left four "could not count" lines in `app-logs\err.log`.
