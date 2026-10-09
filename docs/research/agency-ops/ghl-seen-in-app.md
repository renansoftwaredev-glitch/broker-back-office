# GoHighLevel: what was seen in a live sub-account (2026-10-09)

Source: Renan's own sub-account on a white-labelled HighLevel agency (app.creditrepairjunkies.com), viewed read-only in Chrome on 2026-10-09. Basis for every line below: **seen in app** (first-hand, this date). Only settings and feature screens were opened; customer records were not read or recorded. Browsing paused once on a permission check; Renan then gave permission (2026-10-09) and the tour continued. Detail per feature comes from GHL's public help center (`docs/research/ghl/`).

## Payments (sub-account)

Sub-menu: Invoices & Estimates · Documents & Contracts · Orders · Subscriptions · Payment Links · Transactions · Products · Coupons · Gift Cards · Settings · Integrations.

Payment integrations page ("Manage payment providers here"):
- One provider can be the **Default**; in this account Authorize.net is connected and default.
- Other providers offered: Stripe, PayPal, NMI, Manual Payment Methods (cash on delivery or any offline method, usable in forms, e-commerce and surveys), Square, Adyen, Mercado Pago.
- Each provider has a one-line description of where it is popular and which methods it supports (cards, wallets, ACH or bank debit, Venmo through PayPal).

Payment settings sections: Receipts · Taxes · Notifications · Shipping & delivery (Shipping, Pickup in store, Shipping origin) · Subscriptions · Miscellaneous Charges · Payment Link Customization.

## App Marketplace

- 1,709 apps listed for the sub-account, with filters: All Apps, Installed Apps, AI Agents, Collections, Categories, App Contains, Business Niche, Built By, Pricing.
- First-party apps are "By LeadConnector" (for example Slack, TikTok, Pinterest and LinkedIn auth connectors, Canva).
- Many third-party "for Workflows" apps add workflow actions for another service (Zoom, WooCommerce, ChatGPT, Twilio): marketplace apps extend the automation builder with new actions.
- Pricing labels: Free, Free to Install, Paid. Ratings shown per app.

## Sidebar of a white-labelled sub-account

Dashboard · Conversations · Calendars · Contacts · Opportunities · Payments · AI Agents · Marketing · Automation · Sites · Memberships · Media Storage · Reputation · Reporting · App Marketplace · Mobile App, then agency-added custom menu links (in this account: community, extra services, credits tracker and purchase, help, the agency's own credit-repair tools, two dialers), then Settings. The agency can add its own links and tools to the client's sidebar.

## AI Agents (sub-menu: Getting Started · Agent Studio · Voice AI · Conversation AI · Knowledge Base · Agent Templates · Content AI · Agent Logs)

- **Getting Started** sells with figures shown without sources (for example "62% of after-hours calls missed", "+$12k–$28k/mo"): vendor marketing claims, never to be reused as facts by Trifecta.
- **Agent Studio / Managed Agents**: prompt-based agents (prompt + knowledge + web search + integrations), run in chat or on triggers, organised in folders.
- **Voice AI**: "describe your business, we'll build the right agents", create from scratch or from templates, suggested tasks (book an appointment, qualify a lead, route after-hours calls, answer service questions, support), a talk-to-test button, industry templates ("go live in minutes").
- **Conversation AI**: several agents per business; a dashboard with unique contacts, actions triggered, appointments booked, time saved, messages, average messages per contact, each against last month; a list of AI conversations with a per-conversation summary.
- **Knowledge Base**: several knowledge bases per business (quota shown, 15 in this account), "AI search across your knowledge base", and a **"KB gaps"** count per knowledge base (questions the agent could not answer).
- **Agent Templates**: a marketplace of agents filterable by category, use case, business niche, pricing, actions; first-party and third-party templates (HVAC service booking, home-services lead qualifier, legal assistant, dental booking).
- **Content AI**: words generated, cost and words/day, split by where content was used (social planner, blog, funnel, website, email, conversation), text and image.

## Marketing (sub-menu)
Social Planner · Emails · Snippets · Countdown Timers · Trigger Links · Affiliate Manager · Brand Boards · Ad Manager.

## Automation
Workflows (list) and **Global Workflow Settings**: auto-save of draft workflows; **pause selected workflows for date ranges** (up to 15 ranges, each at most 15 days, optionally every year, ranges must not overlap) — for holidays and closures; **Workflow AI builder** ("describe what you want to automate and AI generates the workflow").

## Sites (sub-menu)
Funnels · Websites · Stores · Webinars · Analytics · Blogs · WordPress · Client Portal · Forms · Surveys · Quizzes · Chat Widget · QR Codes, plus settings. Funnels are listed in folders with step counts and last-updated dates.

## Memberships (sub-menu)
Client Portal · Courses · Communities · Credentials · a template marketplace; a branded mobile app offer ("Your brand. Your app.").

## Reputation (sub-menu)
Overview (My Stats, **Competitor Analysis**) · Requests · Reviews · **Video Testimonials** · Widgets · Settings, with a "Send Review Request" button.

## Reporting (sub-menu)
Custom reports · Google Ads · Meta Ads report · Attribution report · Call report · Agent report · Appointment report · **Local Marketing Audit**.

## Calendars (settings)
Calendars · Preferences · Availability · Connections; within Calendars: Calendars · Service menu · **Rooms** · **Equipment**; filters by status, type and owner.

## Settings menu
- My business: Business Profile · My Profile · Billing · Users · Opportunities & Pipelines.
- Business services: Calendars · Email Services · Phone System · WhatsApp.
- Other settings: Objects · Custom Fields · Custom Values · Import Data · **Manage Scoring** · Domains & URL Redirects · External Tracking · Integrations · Private Integrations · Conversation Providers · Tags · Labs · Audit Logs · Brand Boards.
- Business Profile holds: logo, friendly name, legal name (as on the EIN), business email and phone, branded domain, website, physical address, time zone, platform language — the fields Trifecta's brand kit (1b) needs.

## More worth taking (ideas, built Trifecta's own way, easier to use)

6. **Knowledge-base gaps**: count and list the questions the AI could not answer, so the owner fills the gap — for Trifecta's receptionist and Claude panel.
7. **Holiday pause for workflows** by date range, yearly — fold into the engine as a per-client "closed days" calendar the quiet-hours gate also reads.
8. **Describe-it AI builder** for workflows and agents — Trifecta's Claude panel can draft a workflow from a sentence, created switched off for review.
9. **AI agent dashboard** with time saved and bookings vs last month — feeds the monthly time-and-money report.
10. **Competitor analysis and video testimonials** in reputation; **local marketing audit** in reporting — matches the planned audit tool (2c).
11. **Lead scoring** (Manage Scoring) and **rooms/equipment** on calendars.
12. Never reuse GHL's unsourced marketing figures.

## Worth taking for Trifecta (ideas, not assets)

1. **Default payment provider per client** with several connectable providers and a manual or offline method, as in the engine spec's payment seam; add **Authorize.net and NMI** to the provider list (common in the US, both seen here) and keep Adyen and Mercado Pago out until a client needs them.
2. **Payments sub-areas** to plan for in #9 (billing): invoices and estimates, documents and contracts, orders, subscriptions, payment links, products, coupons, gift cards, receipts, taxes, payment-link customization.
3. **Agency custom menu links**: let the agency add its own links and tools to a client's sidebar.
4. **Marketplace apps that add workflow actions**: the engine's connector seam should let a connector register new actions and triggers, so later connectors plug into the builder the same way.
5. Do not copy: names, layout assets, copy, templates or the agency's credit-repair content.
