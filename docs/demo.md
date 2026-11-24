# Demo workspace

A local workspace to show prospects: six sample businesses filled with realistic, clearly fictional data, including an example of a custom build and a funding brokerage with its lenders, document link, vault and money. It runs on your own machine against the local Supabase. The seed enforces that with two checks before it makes any request: `NEXT_PUBLIC_SUPABASE_URL` must be `http` on `localhost`, `127.0.0.1` or `[::1]` at the API port in `supabase/config.toml` (54321), and the running local stack (`npx supabase status`) must print the same service-role key as your environment. A hosted project is therefore refused, and so is a hosted key behind a local-looking address. What the checks cannot see is a tunnel or port forward that sends that exact address, with the local key, on to another database: never set one up while you seed.

## The rule

**The demo shows only features that are built.** Nothing in it promises something the app cannot do today. When a feature ships, its example is added to the seed in the same change:

1. Add the sample records to `scripts/demo-data.ts` (pure functions of a seed and "now"; if the feature needs a table the seed does not write yet, also `scripts/seed-demo.ts`).
2. Add a check to `tests/unit/scripts/demo-data.test.ts`.
3. Add a line to "What each client shows today" below.

Not in the demo because it is not built or cannot be shown honestly: playing a call's recording or voicemail, the AI agents themselves, forms and websites, and the GoHighLevel sync (it needs a real GHL account, so no connection or sync job is faked). Replies to email into Conversations (Resend, Task R6d-3) are built but not shown in the demo: they need a real Resend account and its DNS record, so none is faked. Nothing leaves the demo either: its workflows run like any client's, but every email, text or webhook a step would send is recorded instead, shown in the run log as "Demo: not sent" (see "Workflows" below).

## Seed, reset, sign in

Needs the local Supabase (`npx supabase start`) and `.env.local` (see the README), with `VAULT_KEK_V1` in it: the funding client's vault documents are sealed with that local key. Without it the seed stops, before it changes anything, with "Set VAULT_KEK_V1 in .env.local to seed vault documents" (For Renan 6 in the funding plan says how to add it; the value is never printed).

| Command | Does |
| --- | --- |
| `npm run demo:seed` | Builds the workspace "Trifecta Demo". Stops with a message if it already exists. |
| `npm run demo:reset` | Deletes the demo workspace (its clients, everything under them and their vault files in Storage) and builds it again, with fresh dates, a new password and a new authenticator. The demo agency is exempt from the 5-year authorization hold (only the service role can flag an agency as demo), and the seed sets no legal hold, so a reset always goes through. |

Both stop before touching anything unless the two checks above pass (they need `npx supabase start` to be running). A refusal names the host or says to start local Supabase; it never prints a key.

To sign in, run `npm run dev` and open http://localhost:3000/login. The demo owner is `demo-owner@trifecta.test`; the demo staff member is `demo-staff@trifecta.test` (see "The team" below). Their passwords and authenticator (TOTP) links are in **`.demo/login.md`**, which the seed writes and git ignores. The seed prints only that file's path, never the password. Add the link to an authenticator app, then use its 6-digit code after the password. The same file lists the funding client's four portal links (see "The funding walk-through"): a client opens those with no login, so treat them like the passwords.

Every date is computed from the moment you run the seed, in each client's own time zone, so a reset always looks fresh: leads this week, deals won this month, tasks due today, tasks overdue by a few days, billing dates around today. Run `npm run demo:reset` before a demo if the data has gone stale.

A "Demo data" badge sits in the top bar when the page shows demo data: on a client's pages when that client's agency is flagged `agencies.is_demo`, and on HQ, All clients, My tasks and Industry packs only when every client in the list is a demo client. Only the service role can set that flag (the demo seed does); members cannot.

**Never add real users to the demo agency, and never put real clients in it.** The demo owner and the fictional demo staff member are the only members. Anyone else who reaches the agency sees the sample data as if it were real, and a person who belongs to both a demo and a real agency sees pages (HQ, All clients, My tasks) that mix the two, with no badge. Add real team members to the real agency only (`npm run add-member` skips the demo agency).

The demo agency can stay in your local database while you work: `npm run test:e2e` and `npm run add-member` ignore agencies with `is_demo`.

## Sample data conventions

- Every client name ends in "(Demo)".
- People are made up. Emails are `@example.com`. Phone numbers are in the reserved fictional range 555-0100 to 555-0199 under real area codes (for example +1 312 555 0123). libphonenumber accepts them as valid, so they pass the app's phone check.
- Every price and value is sample data, picked near the pack's own ROI inputs (average repair, replacement system, plan price, fee per retained client) or the plan prices. Those are the launch prices the demo agency saves (FR72: Starter $497 + a $497 setup fee, Growth $997 + $1,497, Complete $2,297 + $2,997): the clients' billing fees and the deal values in Trifecta (Demo)'s own pipeline (a plan's first year, the setup fee plus 12 months, or a renewal's 12 months) are computed from them, so the demo never shows two prices for one plan (see "Plans"). The comments in `scripts/demo-data.ts` say where each came from. They are not real contracts.
- The packs hold no list of lead sources, so each client's sources (Google Ads, Referral, Storm canvassing, Cold email, and so on) are defined in `scripts/demo-data.ts`.
- Each client is created through the same database function as the new-client form (`create_client_with_pack`, with the loaded pack's version, 1), called as the signed-in demo owner, so the pack's pipelines, fields, tags, segments and checklists are exactly what a real client gets.
- The funding client's lenders are fictional and end in "(Demo)"; every criterion says "Demo data, not a real lender". Its people, businesses, amounts, offers, fees and commissions are made up too. The authorization texts are titled "(demo text)" and carry no counsel-reviewed date: they are not reviewed legal wording. Every vault document is the same one-page PDF reading "Demo placeholder", sealed with your local `VAULT_KEK_V1` as the app seals an upload. Nothing in it promises funding or approval.

## What each client shows today

All six have 24 to 31 contacts (some created this week by hand, some imported earlier, spread over several sources), deals in every open stage of the main pipeline plus deals won this month and one or more lost, tasks due today, overdue and done, timeline notes with the stage changes that led to each deal's stage, email and SMS marketing consents (one contact has opted out), and the pack's custom fields filled in.

| Client | Pack, time zone | Shows |
| --- | --- | --- |
| Northside Heating & Air (Demo) | HVAC, Chicago | **A healthy, live client.** Billing active, live for 188 days, term ends in 165 days, so HQ lists no flags. 31 contacts (three of them web leads that came in through its lead webhook), 31 deals across all six stages of "Service and install" (three of them made by Speed to lead), plus Job delivery, Maintenance memberships and Unsold estimates. Equipment and property fields on contacts, service address and financing status on deals. **Speed to lead is on**, with three runs still following their leads up (see "Workflows"). **Conversations** opens with five customers who texted or called: three unread (a question about a furnace, a reply to the owner's booking text, a missed call) and two read (a thank-you the owner answered, an answered call); two of the five are the owner's own contacts, so Mine shows one. The owner's texts are recorded, never sent ("Demo: not sent"). The reply box offers Text (from "Demo number") and Email, with saved replies on "/" and Send later; whatever it sends is recorded "Demo: not sent". |
| Clearflow Plumbing (Demo) | Plumbing, Chicago | **A payment problem and a failing workflow.** Billing past due and a task six days overdue, so HQ shows "Payment problem" and "Overdue work"; Speed to lead is on, the owner set its first message to stop the run when it cannot go out, and one run stopped that way, so HQ also shows "Workflow failing". 25 contacts (one a web lead who came in through its lead webhook with only a phone number), 25 deals across Service calls (one made by that run), Large-ticket jobs (camera inspection, repipe, financing), Job delivery and Maintenance memberships. |
| Summit Roofing (Demo) | Roofing, Denver | **A custom build on top of the pack: "we build your CRM around you".** An extra pipeline "Insurance supplements" (Supplement needed, Photos and measurements sent, Adjuster reviewing, Approved, Denied) with eight deals, three extra fields (Supplement claim number, Carrier as a dropdown, Approved supplement amount in dollars) and two extra tags (supplement in progress, supplement approved), next to the pack's own Retail sales, Production and Insurance claim pipelines. Also **a renewal coming up**: the billing term ends in 20 days, so HQ shows "Renewal due". 30 contacts, 32 deals. |
| Hartley & Cole Law (Demo) | Law firm, New York | **A client still onboarding.** Billing started 15 business days ago and there is no go-live date, so HQ shows "Onboarding slow". 24 contacts, 22 deals: all nine open stages of Intake (conflict check, consultation, engagement letter), plus Long-cycle nurture, Past client / referral and Referral partners. Practice area, fee type, conflict status and statute-of-limitations dates. |
| Trifecta (Demo) | AI agency, Chicago | **The agency's own pipeline.** 26 contacts (prospects and the owners of the four demo clients), 29 deals: every open stage of Sales (Sourced to Contract out) and of Onboarding (Paid to Soft launch), won and lost deals, and the other four demo clients again (Hartley & Cole in Build, the three live ones as Live, with a renewal and support tickets for two of them). Stage checklists on four deals (Discovery held, Proposal sent and Contract out in Sales, and Hartley & Cole's onboarding in Build), added by its two stage-checklist workflows, which are on, when each deal entered its stage. Proposal, pricing and A2P fields. No billing record: HQ shows "No billing record" and no flags. Plus **two audited prospects**: Lumen Aesthetics (Demo) (a contact and a deal at Discovery held, with a reviewed audit and a proposal draft that uses it) and Quillwhistle Air & Heat (Demo) (a contact and a deal at Discovery held, with a finished owner interview and a two-page report, page 2 "Your time-back plan"); see "Audit". |
| Trifecta Funding (Demo) | Funding, New York | **The funding brokerage, end to end.** See "The funding client" and "The funding walk-through" below. 31 contacts and 34 deals (two of each from its online application, three from the 10/10 walk-through set). No billing record (Trifecta's own business), so HQ shows "No billing record" and two flags: "Funding files stuck" and "Overdue work" (among the overdue tasks, the walk-through's own: check the late commission arrived, the renewal check on Bakery ovens, and on Roaster expansion the lender's balance and the clawback window). |

On the Agency HQ page this adds up to one client with a payment problem, one renewal in the next 30 days, one workflow failing (Clearflow), four clients needing attention, a monthly recurring revenue tile (sample fees), new leads this week and deals won this month.

## Workflows

Every client's pack installs its workflow templates switched off (Speed to lead for all six; the AI agency pack adds Sales stage checklists and Onboarding stage checklists). The seed switches some on as the owner does on the Workflows page, and writes sample runs the way the engine records a run: the run, its steps, its history in the run log and what the steps did (the deal, the tag, the tasks, the messages on the contact's timeline). Their dates are relative to when you seed. The demo owner can open each run from the workflow's Run log.

Northside and Clearflow also open with workflow folders, made by the owner as the Workflows page does: Leads (Speed to lead) with a subfolder Missed calls (Answer a missed call), Appointments (Appointment reminders, No-show rebook) and Billing (Invoice chaser, Payment receipt). Review request and the daily summary stay in no folder.

Speed to lead starts from "New lead", which only a lead sent to one of the client's webhooks starts. So where it is on (Northside and Clearflow), the demo owner first makes the client's lead webhook, an inbound webhook named "Website form" whose deliveries are leads (as Settings → Connections makes one), and the seed delivers each sample lead to it the way the inbound address does after checking the sender (`webhook_delivery`). That makes the contact (source "Website form", no owner) and the "New lead" event its run starts from. Settings → Connections shows the webhook with its last delivery, and the Workflows list asks for no webhook; the seed checks the second by the list's own rule and stops otherwise.

A demo client's workflows run for real whenever the engine runs. Locally nothing runs it on a schedule: it runs when `/api/engine` is called, or right after a webhook delivers a lead (a hosted app runs it every 30 seconds, `docs/go-live.md`). Then the send gate still checks consent, Do not disturb, STOP, quiet hours, closed days and the texting registration, so a message can be held or blocked as for any client, and a message the gate lets through, or a webhook, is recorded instead of sent. Each demo client's texting registration is recorded as approved (Ruling EN284; the funding client's through GoHighLevel, its texts still status updates only), though no account is connected and Settings, Connections says so: a text is held or blocked only by the contact's own consent, Do not disturb, STOP or quiet hours, never by registration. Its message status is "demo", shown as "Demo: not sent"; no provider is called and nothing leaves the app (`tests/integration/demo.test.ts` proves it for emails, texts, a text's email fallback, webhooks and every connector step).

| Client | On | Sample runs |
| --- | --- | --- |
| Northside Heating & Air (Demo) | Speed to lead | Three runs, each for a lead who came in through the website form and did not reply (76, 50 and 12 hours before you seed): the run made the lead's deal ("<first name> web lead" in New lead), tagged them `web_lead`, told the owner in the app ("New lead: <first name>. Call them within 5 minutes."), made the task "Call <first name> about their request. Once you reach them, move the deal on and the follow-ups stop" due at once, emailed "<business> got your request", and tried a text, refused because a web lead never agreed to texts ("Blocked: no SMS consent", and the run goes on). Then, with no reply and the deal still in New lead (each follow-up checks it first, Task 100 fix round 1), a call task after 30 minutes and after 2 hours, a text the next day (refused, so its email "Still want help with your request?" goes), an email on day 3 and call tasks with each, up to 6 calls by day 7. Each run is still active at the next of those waits (Task 100b). One lead's emails are recorded "Demo: not sent" through day 3, the newest lead's first email too. The lead with no email address has its emails blocked ("Blocked: they have no email address → task created"), each block making the task "Email not sent: they have no email address. Contact them another way." Tasks due more than a day before you seed are done; the newest ones may still be open. |
| Clearflow Plumbing (Demo) | Speed to lead, version 2 | The owner changed Speed to lead's first message, "What if it fails", from "Create a task" to "Stop the run", and published it as version 2 (the seed does this as the demo owner, through the builder's save and publish). One run, for a lead who came in through the website form with only a phone number: it made the lead's deal and tag, told the owner in the app and made the call task, then the first email was blocked because there is no email address to send it to, and the run stopped, failed ("Failed: they have no email address", "Blocked: they have no email address → the run stopped"). It waits in the run log for Retry, Skip or Remove; the Workflows page lists it under "Workflow problems", and Agency HQ shows "Workflow failing". The seed reads Agency HQ as the demo owner and stops unless Clearflow, and only Clearflow, has that flag. |
| Trifecta (Demo) | Sales stage checklists, Onboarding stage checklists | Four completed runs, one for each deal whose checklist they added (above). The checklist tasks are due from the moment the deal entered its stage; those already due when you seed are done. |
| Summit Roofing, Hartley & Cole Law (Demo) | Nothing | Speed to lead is installed and off. |
| Trifecta Funding (Demo) | Nothing | Speed to lead is installed and off, and the seed switches nothing on: funding texts are status-only, and the funding offer policy keeps funding talk out of marketing automations. |

The seed writes these runs, but each is what the engine itself records for a demo client in that situation (checked against real engine runs): an email to a contact with no email address is blocked, with the step's task or, where the owner chose "Stop the run", a failed run.

## Plans

The seed saves the launch offer for the demo agency (`docs/offers/pricing.md`, FR72: Starter $497, Growth $997 and Complete $2,297 a month; AI Plus and AI Pro with their monthly caps) and puts each client on a plan through the Plan tab's own functions, so Plans and prices, the Plan tab and Billing show the launch prices. Each billed client's monthly fee on Billing is its plan's price. Open **Settings, Plan** as the owner (staff do not see that tab).

| Client | Plan | Shows |
| --- | --- | --- |
| Northside Heating & Air (Demo) | Starter, with AI Plus | **The usage notice.** 1,275 of its 1,500 monthly AI messages are counted (85%), so its pages open with "Written replies and drafts: 1,275 of 1,500 used this month." Staff see it too (Northside is one of their two clients); Billing and the Plan tab show the figures to owners and admins. The count is a seeded meter reading, made in the month the demo is seeded: no AI feature runs in the demo, and the notice shows only in that month, so run `npm run demo:reset` before a demo after the 1st. |
| Clearflow Plumbing (Demo) | Starter | A plain Starter client: AI Plus included, nothing counted yet, no notice. |
| Summit Roofing (Demo) | Growth, no add-on | **The custom build on a plan**, with AI Pro. No add-on: the only live add-on today is the lender hub, which a roofer would not buy. |
| Hartley & Cole Law (Demo) | Growth | A client still onboarding, on a plan from the start. |
| Trifecta (Demo) | Own account | **The agency's own account, marked by the demo owner** (the go-live step of `docs/go-live.md`, done in the demo, PL14): the AI agency pack alone never makes an own account (PL6), so the seed marks it as the owner does on the Plan tab. Every module, no caps, no fee, and no billing record, so Agency HQ leaves it out of recurring revenue. |
| Trifecta Funding (Demo) | Own account | **Trifecta's own business**: every module and no caps, no fee. Its lender pages are open because the lender hub is a module an own account has. |

## The funding client

Trifecta Funding (Demo) is built with the app's own functions, in the order a broker works a file (the same path as `tests/e2e/funding-hq.spec.ts`), so every gate the app enforces was passed, not skipped:

- **Lenders.** Four fictional lenders: Example Capital (Demo), active, with its signed agreement in the vault and a 3% commission rule on term loans; Sample Funding (Demo), active, which bans double funding and takes advances and short term loans; Fictional Lending (Demo), active, with its signed agreement and a 2.5% commission rule on term loans, so a term loan fits three lenders you work with; Placeholder Bank (Demo), paused, so matching leaves it out. Each has criteria per product, every one sourced "Demo data, not a real lender", and an agreement whose other terms read "not stated". Next to them, the **program directory**: the 19 real, public lender programs from the research, loaded as the Programs page's reload loads them, each shown as "Not applied yet". They are real programs Trifecta has not applied to, not demo lenders: their criteria and gates are the research's published figures, each with its source, and matching and the lender pages show them. No deal, offer, fee or commission in the demo involves them.
- **No state rules.** The demo loads none for its agency (Renan, 2026-11-07: no state rules or warnings); every offer in it is published with the lender's disclosure, which needs none.
- **A deal in every open stage of Business funding**, three lost ones, two personal funding deals and six business credit deals. Three of them sit at Fundable to show finished files; they carry no tradeline records (on a real file the Tier 2 checklist waits for two verified tradelines, as "Tier 2 accounts" below shows). Plus the five files funded on earlier days and the two online applications described under "The funding walk-through".
- **One funded deal, "Expansion term loan" ($50,000 term loan, Example Capital).** A document link asked for the bank statements and the five authorizations (electronic records, sharing with the lender, a soft credit check, the application and the fee terms), each naming Example Capital (Demo); the client agreed to each and uploaded the statements, which staff accepted; the package passed its check and was marked sent; the lender's offer was recorded with its disclosure, the client opened the disclosure on the link and accepted the offer, staff recorded the lender's acceptance, moved the deal to Closing, stored the funding confirmation and marked it funded today. Mark funded made the $5,000 fee line (10% of the $50,000 disbursed, status "to invoice") and the expected $1,500 commission due in 30 days. Funding HQ shows $50,000 funded this month and this year, fees outstanding $5,000 (owners and admins), the documents tile at 1 of 1 and Example Capital's scorecard.
- **One stuck file**: "Inventory for the busy season", 8 days in Docs Needed, listed under Funding HQ's "Stuck files". Every other open funding file entered its stage within the last week.
- **The funded deal's document link**, which asked for the statements and the five authorizations; the client has since stopped sharing with lenders. Its portal page is in `.demo/login.md`.
- **Vault documents**, all "Demo placeholder" PDFs, sealed with your local `VAULT_KEK_V1`: the two signed lender agreements, the funded deal's statements, disclosure and funding confirmation, and the walk-through's statements, disclosures, funding confirmations and signed application.
- **The 10/10 walk-through set** (funding F-2 spec §16, Task C581): three more contacts, each with their own business and deal, for the walk-through's steps 9 to 11. Each contact agreed to share the file with the lenders it went to and to a soft credit check, and the first two signed the Fee Agreement. The dates count back from the day you seed.
  - **Roaster expansion: Calloway** (Rosa Calloway, Calloway Coffee Roasters LLC (Demo)): a $40,000 advance from Sample Funding (Demo), funded 70 business days back on a daily-payment offer ($400 each business day, $52,000 payback). Rosa chose the offer on a call; the fee line was billed and paid. Rosa agreed to marketing email, so the file can email her about a renewal: its renewal check fell due at 50% paid down, and Funding HQ's Needs you shows it next to Bakery ovens'.
  - **Landscape trucks: Wren** (Tobias Wren, Wren Landscape Supply LLC (Demo)): a $55,000 term loan sent to Example Capital and Fictional Lending, which never answered; it closed at Changed Mind 60 days back, so its 120-day watch is open with the midway check due on the day you seed (Funding HQ's 120-day watch row).
  - **Wide-format printer: Farraday** (Ines Farraday, Farraday Print Shop LLC (Demo)): a $35,000 term loan every lender you work with declined (two for time in business, one for cash flow); it closed at Declined by All 9 days back, with no watch. Its deal page shows the growth steps, and Ines agreed to marketing email, so they can be emailed.
- **Readiness**: the personal funding deal "Debt consolidation" has its contact's readiness inputs, so its checklist shows real counts; the business credit deal "Tier 2 accounts" has the business inputs and **two tradelines, each verified on a dated, sourced report**, so its Tier 2 checklist is open.

The demo staff member is not assigned to this client.

## The funding walk-through

Task F1-8 gives every F-1 screen real-looking records, so a client can be walked through the funding desk. Every person, business, lender, amount and date is sample data (names end in "(Demo)", emails are `@example.com`, phones are 555-01xx, lenders' figures say "demo figure"), and nothing in it claims a real result. The statements are read as rows the way the reader saves them: the seed never calls the model and never queues a read a worker could take. Everything belongs to the demo agency's funding client, so `npm run demo:reset` deletes all of it, rows and vault files (`tests/e2e/demo-funding.spec.ts` checks that nothing of the old run is left).

Every record is dated after what it rests on: a file is opened before it moves, the client agrees to share it before it goes to a lender, the lender answers after it is sent, and files funded on earlier days were opened, agreed, sent and answered before then (`tests/e2e/demo-funding.spec.ts` checks the rows).

Sign in as the demo owner, open Trifecta Funding (Demo), then go in this order:

| # | Open | What it shows |
| --- | --- | --- |
| 1 | **Funding HQ** (Funding, Funding HQ) | The headline with the month's funded total and the files open by phase. Needs you: the stuck file (Inventory for the busy season, 8 days in Docs Needed), Example Capital's $750 commission late since its date (Salon chairs), two renewal checks, Bakery ovens' (180 days after it funded) and Roaster expansion's (at 50% paid down), "2 new applications" from the online application, and "6 numbers wait to be confirmed" on Payroll bridge. Commissions, promised and paid (this year's files only): three paid in full, one of them with a $300 clawback (Delivery van), the late one (Salon chairs), one not due yet (Cold storage), and this month's Expansion term loan; in a November demo they spread from May to October. Early in a year these files are spread over the year's first days instead, so the table always shows them, except two: a commission is late only 30 days and 5 business days after funding, so until about 40 days into the year the late file funded last year (its Needs you card shows it all year), and Bakery ovens always funded 190 days back (its renewal check is due 180 days after funding). The lender scorecard. The 120-day watch: Wren Landscape Supply LLC (Demo), its midway check due the day you seed. |
| 2 | **Raman Floral Studio LLC (Demo)** (Deals, New Application) | The deal page at **Apply**: "Application started. Priya signs next." Priya applied on the online application and stopped after step 2. |
| 3 | **Bell & Daughters Bakery LLC (Demo)** | Apply is **done**: Marcus signed the application in the portal; open Apply to see "Marcus signed the application on …". The file is at Documents. |
| 4 | **Inventory for the busy season** | **Documents**, 8 days in Docs Needed (the stuck file). |
| 5 | **Payroll bridge** | **Review**: three months of statements read (the 3 months before this one), "6 to check · 0 of 6 confirmed", each number with the pages it came from and Confirm or Correct, and one flag under Check this ("Possible lender payment not read on page 3"). |
| 6 | **Equipment upgrade** | **Lenders**: a term loan; each lender's stated rules checked against the file's fields, "3 of 3 lenders you work with fit this file"; not sent yet. |
| 7 | **Seasonal inventory** | **Offers**: a term loan both lenders fit; the client agreed to share it with both, then it went to them, and two offers came back: Example Capital's term loan and Sample Funding's advance, each with the lender's figures as stated (factor, APR, holdback, fees, term) beside its own words, and the commission rows for the money grant only. Its statements are read with all six numbers confirmed and one flag. The contact agreed to texts on the form the file was opened with, so status updates may go by text. |
| 8 | **Expansion term loan** | **Funded**: the $50,000 funded today, the fee line and the commission. The contact page's consent card shows "Sharing with lenders" revoked today. |
| 9 | **Broker profile** (Funding, Broker profile) | The legal name, the business address and phone every footer and the portal's disclosure read: Trifecta Funding (Demo) LLC, 500 Meridian Avenue, Suite 900, New York, NY 10001, (212) 555-0142. |
| 10 | **The online application**, `/apply/trifecta-funding-demo` (no login) | Step 1 of the application as a new client sees it, with the broker's footer. |
| 11 | **Seasonal inventory's portal** (the first link for it in `.demo/login.md`, no login) | The client's file at Offers: "Two offers are ready for you", the specialist card with the demo owner (Morgan Avery, who owns the walk-through's files), the two offers as cheques with what reaches the bank and, under each, our fee: "No fee from us on this offer: there is no fee agreement between us." (this file has no fee consent; with one, the card says the fee as agreed and the day), Still needed (a photo ID, and Sample Funding's voided business check, due in 5 days), What you signed, and the closing line: "We read your bank statements for … to …; our team confirmed the figures on …". No commission figure reaches the page. |
| 12 | **Priya's portal** | The application at step 3, "What you need". |
| 13 | **Marcus's portal** | His file: What you signed, with View on the exact application text he signed, each permission with its scope in words. |
| 14 | **Expansion term loan's portal** | What you signed: sharing with lenders says when it stopped. |

Each portal link works on its own token; a demo reset makes new ones (and new deals), so open them from the newest `.demo/login.md`. A choice, an upload or an agreement made on a portal page is saved like a real client's: reset the demo after the walk-through.

## The 12 steps

Funding F-2 spec §16's walk-through: a new file from Funding HQ to its paid fee, then the walk-through set's three files and a credit score. `tests/e2e/funding-walkthrough.spec.ts` walks it at 1440 and 390 px using only the screen, and saves a screenshot of each step in `docs/walkthrough/funding-f2/1440/` and `docs/walkthrough/funding-f2/390/`. The screenshots are not in git (the folder is ignored): to see them, run the spec (`npx playwright test tests/e2e/funding-walkthrough.spec.ts --workers=1`), then open those folders. Files named `NN-...` belong to step NN; the client's and Luis's pages are among them. To walk it by hand, run `npm run demo:reset`, sign in as the demo owner and open Trifecta Funding (Demo). This client belongs to the demo workspace, so every ask shows its link with Copy link (EN938), and an email it approves never leaves the app: when the engine runs, it records the email "Demo: not sent". Open each copied link in a private window.

| # | Do | Screenshot |
| --- | --- | --- |
| 1 | Funding HQ, **New deal**: the staff form (Dana Copperline, 60% owner of Copperline Bakery LLC, a $60,000 term loan); **Save the application**. | `01-new-file.png` |
| 2 | Apply, **Get the link**, **Copy link**. As Dana: the rest of the business questions, Luis Ortega as a 40% owner, one current advance, the statements and her own photo ID, the home address and the secure numbers, the 7 initials, **Sign and send**. | `02-client-*.png`, `02-client-application.png` |
| 3 | Apply, Owners who sign, **Ask Luis**, **Copy link**. As Luis: his address, his numbers and his own photo ID, **Sign and send**. | `03-owner-*.png`, `03-owner-signs.png` |
| 4 | Documents: **Accept** each upload. Review: **Read statements**, then **Confirm all**. Current advances: **Add to the list** on an advance found in the statements. The headline now leads with the lenders that fit. | `04-review.png` |
| 5 | Lenders: tick **Send to** on the three, **Package for 3 lenders**. The dialog first says Dana has not allowed these lenders yet: **Ask Dana to allow these lenders**, **Copy link**, and Dana ticks **I agree** and presses **Confirm my choices**. **Done**, press again, **Package**, then **Mark submitted** on each package. | `05-*.png` |
| 6 | Lenders: **Record an offer** on Example Capital's and Fictional Lending's rows (amount, cash received, payback, payment and how often; it records the lender's answer too). Offers: **Publish** each, **Record the client's choice** (Example Capital, from a call). | `06-*.png` |
| 7 | The headline's **Move to Closing**. On Example Capital's row, **Add a condition**: the headline asks to clear it and Funded lists it under Conditions to fund. Change it to **Cleared**. **Mark funded**: the lender's funding confirmation, and Funded on 10 business days back. | `07-*.png` |
| 8 | Money: **Record the bill you sent**; **Mark paid** (Paid on starts at today) shows the late-fee warning; **Add the late fee first**; a part payment, then **Mark paid** again for the rest. | `08-*.png` |
| 9 | Funding HQ, the renewal check on Calloway Coffee Roasters: **Confirm the balance**, **Email Rosa about a renewal**, **Start the renewal**. | `09-*.png` |
| 10 | Funding HQ, the 120-day watch on Wren Landscape Supply: **Record what you found**, **Nothing found**. The watch stays open until its last day, and the headline names that last check and its day. | `10-watch.png` |
| 11 | Contacts, Ines Farraday, Wide-format printer: **Email Ines the growth steps**, then **Recheck on** a day. | `11-growth.png` |
| 12 | Contacts, Dana Copperline, Readiness checklist, **Update the checklist inputs**: a score. The card shows it under Score on file. Matching still reads only the range Dana stated. | `12-*.png` |

Two things only the test does, because a local stack cannot. **Read statements** queues the read for the reader's scheduled job, which a hosted app runs every minute; locally nothing calls it, so by hand the statement stays "Waiting to be read". The test runs that job itself, as the scheduler would, and stands in for the model with a fixture's answer (`tests/fixtures/statements/three-months.pdf`). The test also counts the funded day on the database's business calendar, as you would count it on a calendar. Run `npm run demo:reset` after walking it by hand.

## Calendars

Northside Heating & Air opens with the calendars of the R5 mockups (Task R5a-1; there is no Calendar page yet, R5a-3 adds it). Its three
booking people, Marcus Bell, Dana Reyes and Luis Ortega (`marcus.bell@`, `dana.reyes@` and `luis.ortega@trifecta.test`, staff assigned to
Northside with no sign-in), each have a week (weekdays 8 to 5 in Chicago; Marcus and Luis also Saturdays 9 to 1). The HVAC pack's services
carry example prices (Diagnostic visit $89, Maintenance tune-up $129, Install estimate free; the pack itself ships none), and Northside added
a service of its own, Emergency call (60 minutes, $149), which only the service menu offers. Three calendars
take bookings: Diagnostic visit (round robin, Marcus and Luis), Install estimate (Dana) and Maintenance (Luis); the pack's own "Book a
visit" (a service menu) has all three people and is turned off. Twelve visits fill the next two weeks' weekdays, the first four confirmed.
The three calendars have their public booking pages (Tasks R5b-2 and R5c-1), with no sign-in: `/b/northside-heating-air-demo/diagnostic-visit`
(round robin: Marcus and Luis by priority, the confirmation says who took it), `/b/northside-heating-air-demo/install-estimate` and
`/b/northside-heating-air-demo/maintenance` (Settings → Calendars shows and copies each link). The group "Book with Northside" puts the three
behind one link, `/b/northside-heating-air-demo/g/book` (Settings → Calendars → Groups). Service menu calendars get their page later.

## Audit

Trifecta (Demo), the agency's own account, has two audited prospects: Lumen Aesthetics (Demo) below, and Quillwhistle Air & Heat (Demo)
with its owner interview (see "The owner interview and page 2").

The first (Audit Task 16) is **Lumen Aesthetics (Demo)**, a fictional med spa in
Austin at `lumen-aesthetics.example`, with its contact Maya Lin and the deal "Lumen Aesthetics (Demo): Growth plan" at Discovery held
(industry Med spa). The business, its site, its people, its reviews and every figure are made up; no outside service is called to build it.

- **The audit** (Audits, or the deal's Audit section) is reviewed, so its report is frozen and Print report opens the one-page report. It
  was built from a fixture (`scripts/demo-audit.json`) by the app's own rules: the site checks read the fixture's three pages (home,
  services, about) and found the gaps there (no online booking or consultation booking, no contact form, no financing or membership
  shown, no privacy policy, and more) and two tools on the site (a CRM script and a chat widget; the report prices them from the catalog and counts neither, because their prices were not read on
  the vendors' pages). A person "logged" two test calls from an ordinary phone, one that rang out and was not called back within 48
  hours, one answered by the front desk, and the Google reviews (38 reviews, 2 of the 10 newest with a reply). The first call's
  screenshot is a placeholder picture, and its note says "Demo placeholder". The ads check still waits on a person.
- **Not checked, on purpose:** the speed test and the assistant answers read "Demo prospects call no outside service", and the Google
  listing is chosen but never read: a demo agency never calls Google's speed test, Google Maps or the AI, so "On Google Maps now" reads
  "Demo: Google data is not fetched for demo prospects".
- **The proposal draft** on the deal (Proposal) already uses the audit: its gaps lead as "What we found", each labelled Seen with the day
  it was seen and its source, and both tools sit in Current tools, each reading "Price not checked" and asking for the prospect's own
  figure, as any catalog tool without a price we can cite does. Nothing is sent.
- The audits list shows the owner this month's **costs** (audits against the 200 limit, the answer sample's cost, Google calls against the
  free amounts); the demo spends nothing on Google or the AI, so those read zero.

### The owner interview and page 2

**Quillwhistle Air & Heat (Demo)** (Task AR-6) is a fictional heating and air conditioning company in Fort Myers, Florida, at
`quillwhistle-air.example`, with its contact Renee Castillo and the deal "Quillwhistle Air & Heat (Demo): Growth plan" at Discovery held
(industry HVAC). The business, its site, its people, its phone (239 555 0147) and every figure are made up. Its audit is built the same way as
Lumen's, from its own fixture (`scripts/demo-audit-hvac.json`), so page 1 shows its gaps (an after-hours call that rang out and was not
called back, few review replies, no online booking, no contact form and more). Lumen cannot take the interview because it is a health
business, so this prospect shows it.

- **The owner interview** was finished on a phone call. The seed saves it as the demo owner through the app's own save, after the same
  checks Save and finish runs, so the deal page reads "Owner interview: finished {date}". The answers were picked so page 2 shows every part.
- **The report** is reviewed and frozen, with **Show hours and money back (Assumption)** switched on and the evidence page off. The seed
  freezes it the way Freeze report does, including the check that the interview did not change while the report was frozen.
- **Page 2, "Your time-back plan"**, prints after page 1: the lead line; the tiles, with "By day 90: about … hours a month back
  (Assumption)" and what that time is worth at the wage the owner gave; the five areas, each with its level; Before we start, with its
  "and … more setup steps we go through with you" line; the three windows (First 30 days, with its Start here lines; Days 31–60; Days
  61–90); "Once the groundwork is done" (bookkeeping waits for someone named to approve payments); the texting note and the books line; How
  we worked it out, with the formula; and the sources. The hours and dollars come from the owner's own answers and our assumed share, and
  are labelled Assumption. The seed prints page 2's hours tile when it runs.

To show it: sign in as the demo owner, open **Trifecta (Demo)**, then **Deals**, the Sales pipeline, and the deal "Quillwhistle Air & Heat
(Demo): Growth plan" in Discovery held. Its **Audit** section says the interview is finished. Click **Print report**: page 1 and then
page 2 open on screen. Click **Download PDF** to print it or save it as a PDF; it prints on two Letter pages, page 2 on one. (Or open
**Audits**, then the prospect, then **Open the printed report**.)

## Prospecting

Trifecta (Demo) is the platform owner's own account locally (the seed names its agency), so it has **Prospecting** under Find customers
and Settings → Data sources (Task R6a-7); no other account has either. It holds one fictional run, **Tampa Bay HVAC and plumbing**
(running, strength 3 and up, email by hand), as one weekday of finding would leave it. Every business, website (`.example`), phone
(555-01xx) and licence number is made up; no open map data is imported, no site is read, no model is called and nothing is sent.

- **Ready to approve:** four finished leads (Kestrel Air & Heat, Osprey Ridge Mechanical, Pelican Point Plumbing, Marlowe Cooling Co.,
  each "(Demo)"), each with its light check's findings (no online booking; for "only a phone after hours" no form or chat either), its
  contact (source Prospecting, as the finder makes it) and its first email, written by the demo's own draft and checked by the real Rules
  check with the demo's Fact check. Open one with Read email to see Approve; "Approve all shown" approves only the opened ones.
- **Approved, waiting to go:** Sawgrass Comfort Systems (Demo), approved by the owner. It waits for Send, which needs an outreach mailbox
  (Settings → Sending); the demo has none.
- **Check these:** Redfern Rooter & Drain (Demo), flagged as a possible lead-generation site: Keep, "I checked the licence, keep" or Skip.
- **Didn't make it today:** six businesses with their reasons (no website of its own twice, a dead site, no email on their own site, a
  notice against sharing addresses, below the evidence bar), with samples.
- **The lead drawer** (Open the lead) lists each fact with where it came from and its credit ("Open map data · Data from Meta,
  Microsoft"; Kestrel's licence from the state record). Test call works as any demo call (recorded, never made); Show on Google says Google
  is not asked in the demo.
- **New run** works on the demo's account, but its preview finds nothing: the demo imports no open map data, so it reads "Free steps ran on
  0 of today's businesses".
- **Results** (Task R6e-1) shows the run as its first days look: the finding numbers (12 businesses pulled, 7 that fit the run, 5 with an
  email on their own site, 5 finished leads, and why the rest didn't make it), "No emails sent yet" with the one approved lead, this month's
  costs (the seats $28, domains $3 and seed inboxes $9 entered on Settings → Sending, and the AI use and light checks measured), no cost per
  booked call yet, the budgets, and the by-source rows reading "Too few to judge (0 of 100)". The demo sends nothing, so no pilot gate or
  weekly suggestion shows.

## The team

Two fictional people who sign in, both re-created with a new password and authenticator on every seed or reset, and Northside's three
booking people (see "Calendars"), who never sign in:

| Login | Role | Shows |
| --- | --- | --- |
| `demo-owner@trifecta.test` | Owner | Everything: every client, settings, billing, Plans and prices, Team and Audit log. The Team page lists all five people; the Audit log has the staff member's invite under Team and the custom build's settings under Settings. |
| `demo-staff@trifecta.test` | Staff | The app as staff see it: only Northside Heating & Air and Summit Roofing (never the Trifecta client, ruling TR3), settings shown read-only, no billing, no Team or Audit log. Added through the same database call as the Team page's Invite member (`add_agency_member`), invited by the owner. |
