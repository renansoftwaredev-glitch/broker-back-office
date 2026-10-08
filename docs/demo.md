# Demo workspace

A local workspace to show prospects: five sample businesses filled with realistic, clearly fictional data, including an example of a custom build. It runs on your own machine against the local Supabase. It is never created in a hosted database.

## The rule

**The demo shows only features that are built.** Nothing in it promises something the app cannot do today. When a feature ships, its example is added to the seed in the same change:

1. Add the sample records to `scripts/demo-data.ts` (pure functions of a seed and "now"; if the feature needs a table the seed does not write yet, also `scripts/seed-demo.ts`).
2. Add a check to `tests/unit/scripts/demo-data.test.ts`.
3. Add a line to "What each client shows today" below.

Not in the demo because it is not built or cannot be shown honestly: sending or receiving texts, calls and email, the AI agents themselves, forms and websites, and the GoHighLevel sync (it needs a real GHL account, so no connection or sync job is faked).

## Seed, reset, sign in

Needs the local Supabase (`npx supabase start`) and `.env.local` (see the README).

| Command | Does |
| --- | --- |
| `npm run demo:seed` | Builds the workspace "Trifecta Demo". Stops with a message if it already exists. |
| `npm run demo:reset` | Deletes the demo workspace (its clients and everything under them) and builds it again, with fresh dates, a new password and a new authenticator. |

Both stop before touching anything unless `NEXT_PUBLIC_SUPABASE_URL` is `localhost`, `127.0.0.1` or `[::1]`.

To sign in, run `npm run dev` and open http://localhost:3000/login. The demo owner is `demo-owner@trifecta.test`. The password and the authenticator (TOTP) link are in **`.demo/login.md`**, which the seed writes and git ignores. The seed prints only that file's path, never the password. Add the link to an authenticator app, then use its 6-digit code after the password.

Every date is computed from the moment you run the seed, in each client's own time zone, so a reset always looks fresh: leads this week, deals won this month, tasks due today, tasks overdue by a few days, billing dates around today. Run `npm run demo:reset` before a demo if the data has gone stale.

A "Demo data" badge sits in the top bar on every page whenever the signed-in user's agency is flagged `agencies.is_demo`. Only the service role can set that flag (the demo seed does); members cannot.

The demo agency can stay in your local database while you work: `npm run test:e2e` and `npm run add-member` ignore agencies with `is_demo`.

## Sample data conventions

- Every client name ends in "(Demo)".
- People are made up. Emails are `@example.com`. Phone numbers are in the reserved fictional range 555-0100 to 555-0199 under real area codes (for example +1 312 555 0123). libphonenumber accepts them as valid, so they pass the app's phone check.
- Every price and value is sample data, picked near the pack's own ROI inputs (average repair, replacement system, plan price, fee per retained client) or the sales kit's tiers (Starter $497 + $1,500, Growth $1,497 + $2,500, Complete $2,997 + $5,000). The comments in `scripts/demo-data.ts` say where each came from. They are not real contracts.
- The packs hold no list of lead sources, so each client's sources (Google Ads, Referral, Storm canvassing, Cold email, and so on) are defined in `scripts/demo-data.ts`.
- Each client is created through the same database function as the new-client form (`create_client_with_pack`, pack version 1), called as the signed-in demo owner, so the pack's pipelines, fields, tags, segments and checklists are exactly what a real client gets.

## What each client shows today

All five have 24 to 30 contacts (some created this week by hand, some imported earlier, spread over several sources), deals in every open stage of the main pipeline plus deals won this month and one or more lost, tasks due today, overdue and done, timeline notes with the stage changes that led to each deal's stage, email and SMS marketing consents (one contact has opted out), and the pack's custom fields filled in.

| Client | Pack, time zone | Shows |
| --- | --- | --- |
| Northside Heating & Air (Demo) | HVAC, Chicago | **A healthy, live client.** Billing active, live for 188 days, term ends in 165 days, so HQ lists no flags. 28 contacts, 28 deals across all six stages of "Service and install", plus Job delivery, Maintenance memberships and Unsold estimates. Equipment and property fields on contacts, service address and financing status on deals. |
| Clearflow Plumbing (Demo) | Plumbing, Chicago | **A payment problem.** Billing past due and a task six days overdue, so HQ shows "Payment problem" and "Overdue work". 24 contacts, 24 deals across Service calls, Large-ticket jobs (camera inspection, repipe, financing), Job delivery and Maintenance memberships. |
| Summit Roofing (Demo) | Roofing, Denver | **A custom build on top of the pack: "we build your CRM around you".** An extra pipeline "Insurance supplements" (Supplement needed, Photos and measurements sent, Adjuster reviewing, Approved, Denied) with eight deals, three extra fields (Supplement claim number, Carrier as a dropdown, Approved supplement amount in dollars) and two extra tags (supplement in progress, supplement approved), next to the pack's own Retail sales, Production and Insurance claim pipelines. Also **a renewal coming up**: the billing term ends in 20 days, so HQ shows "Renewal due". 30 contacts, 32 deals. |
| Hartley & Cole Law (Demo) | Law firm, New York | **A client still onboarding.** Billing started 15 business days ago and there is no go-live date, so HQ shows "Onboarding slow". 24 contacts, 22 deals: all nine open stages of Intake (conflict check, consultation, engagement letter), plus Long-cycle nurture, Past client / referral and Referral partners. Practice area, fee type, conflict status and statute-of-limitations dates. |
| Trifecta (Demo) | AI agency, Chicago | **The agency's own pipeline.** 26 contacts (prospects and the owners of the four demo clients), 29 deals: every open stage of Sales (Sourced to Contract out) and of Onboarding (Paid to Soft launch), won and lost deals, and the other four demo clients again (Hartley & Cole in Build, the three live ones as Live, with a renewal and support tickets for two of them). Stage checklists added to three deals as the "add checklist" button does. Proposal, pricing and A2P fields. No billing record: HQ shows "No billing record" and no flags. |

On the Agency HQ page this adds up to one client with a payment problem, one renewal in the next 30 days, three clients needing attention, a monthly recurring revenue tile (sample fees), new leads this week and deals won this month.
