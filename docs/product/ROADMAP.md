# Trifecta Product Roadmap

Last updated: 2026-10-10 (row 4c: workflow builder later items); 2026-10-08 (agency side, Claude, audits, content, get found, demo)

Goal: be better than GoHighLevel for the niches we serve, starting with HVAC, plumbing, roofing and law firms. We win on focus, not breadth: built-in industry packs, AI at the center, clean data, built-in compliance, ROI proof, and predictable pricing.

Mission (Renan, 2026-10-07): **give business owners back their time and money.** Every feature is judged by two numbers: hours it saves the owner and staff, and dollars it recovers or saves. The client dashboard shows both every month ("time given back", "money recovered and saved"), using the business's own data, so the value is visible without a sales call.

Business model: a client stops paying for the separate tools they use today and pays Trifecta one monthly fee instead, lower than their current stack. Their setup is custom (industry pack plus their own fields, pipelines and automations), but it runs on one shared platform. One-off custom work is billed as setup or project fees. Anything reusable goes into the platform for every client.

## Sub-projects, in build order

Order from 2026-10-08 (Renan): design pass (1c), then Agency HQ (1d), then the Proposal Generator (2), then Team & roles (1a-T: GHL parity Tasks 19, 20 and 24 pulled forward — invite anyone by email from the dashboard, owner/admin/staff roles, per-client assignments, audit log; Renan 2026-10-09: "I should be able to create logins for anyone through my dash"), then the Funding and credit pack (F), then the automation engine with connectors (4; moved up again 2026-10-08 so working workflows show in demos — its message templates use placeholders filled from the client record until the 1b brand kit lands), then the Claude panel (2b), then the audit tool (2c), then the outbound engine (2e), then the content studio (2d), then brand kit + templates + guided onboarding (1b), then "Get found" (4b), then the GHL parity pack (1a), then #3 onward. The agency side comes first because it is how Trifecta runs and sells; the client side already works.

| # | Sub-project | Status |
|---|---|---|
| 1 | Core CRM + industry pack engine + GHL import/export | Done, merged to main (plan `docs/superpowers/plans/2026-10-07-core-crm.md`) |
| 1d | Agency OS: Agency HQ dashboard across all clients (new leads, open pipeline, won this month, overdue tasks, GHL sync health; flags clients that need attention), an "AI agency" industry pack so Trifecta runs on its own CRM (sales, onboarding, client-success pipelines), the map of every agency workflow, and the ranked connector list | Done, merged to main 2026-10-08 (spec `docs/superpowers/specs/2026-10-08-agency-os-design.md`, plan `docs/superpowers/plans/2026-10-08-agency-os.md`) |
| 1e | CRM depth (parity pack 2): the contact, company, deal and admin depth from `docs/product/GHL-PARITY.md` that 1a leaves out (11 phones and emails per contact, field types and folders, tag rename that updates contacts, full export, companies, task depth, extra people on a deal, teams, agency links in a client's sidebar, session timeout) | Approved 2026-10-09 (Renan, GHL list); after 1a |
| 11 | Client access: client logins with job roles (own appointments only, followers) and an installable mobile app with push alerts and calls | Approved 2026-10-09 (Renan, GHL list); after #3 |
| 2 | Business Breakdown & Proposal Generator | Approved 2026-10-08 to follow Agency HQ, before the parity pack; requirements below |
| 2b | Claude panel: Claude inside the app (top-bar button opens a side panel that knows the current page). v1: answers questions on the data the user may see (RLS-scoped), summarizes contacts/deals/timelines, drafts texts, emails and notes for a human to send, writes proposal prose (numbers stay from the calculator), and takes actions (create task, move deal, start workflow) only after the user confirms. Per-agency usage and cost caps; no contact data in logs; healthcare excluded until the HIPAA cell. Renan supplies the Anthropic API key himself | Approved 2026-10-08 (Renan): after the automation engine (order changed 2026-10-08); spec not started |
| 2c | Audit tool: scan a prospect's Google Business Profile, reviews, website and missed-call response before the sales call; findings feed the Proposal Generator ("what we found"). **Added 2026-10-09 (Renan):** start from any website URL (e.g. a med spa) and produce a one-page "what you lack / what you need / what you could save / what you could gain" report — lacks are observed facts with evidence (page, date), savings come from detected tools priced in the catalog, gains are labelled estimates from the industry pack; public pages only, robots.txt respected, reviews via Google's official API. "Plus more" (Renan): site speed and mobile, SEO and AI-answer visibility, online booking and after-hours capture, test call and test text response time, reviews (rating, recency, reply rate), Google profile completeness, ads running (official ad libraries), social activity, nearby competitors side by side, pricing/financing/membership offers, tools detected on the site (priced from the catalog), accessibility and security basics, industry checks from the pack (e.g. med spa: before/after gallery, provider credentials, consult booking). Needs a med-spa pack (research: docs/research/industries/*/med-spa.md) | Approved 2026-10-08 (Renan): after the Claude panel |
| 2e | Outbound engine (learned from trygtm.com, 2026-10-09): Trifecta's own prospecting and clients' reactivation runs — find (licensed lead data or Google's official API, terms checked first), qualify on evidence with a visible reason (audit-tool findings: unanswered test call, unreplied reviews), write in the sender's voice under rules that cannot be edited away (no invented claims, no implied prior contact, facts only), send email from warmed domains with send windows, ramp and the compliance gate, a reply stops the sequence and lands classified with a drafted answer, booked calls go to the calendar and CRM. Email first; no LinkedIn automation (check its user agreement); no cold texts or AI voice calls to owners' cells (TCPA). **Scope widened 2026-10-09 (Renan: "everything this has we will create our own"):** every capability on trygtm.com/product (Find, Qualify, Write, Send, Book, Run, Integrations, Runtime — 59 rows) gets a Trifecta version; LinkedIn becomes assisted (drafts + tasks a person sends). Map and open questions: `docs/research/agency-ops/outbound-trygtm-product.md` | Approved 2026-10-09 (Renan): after the audit tool; spec not started |
| 2d | Content studio: Claude drafts posts, emails and blogs in the client's brand voice (uses the 1b brand kit); scheduling later | Approved 2026-10-08 (Renan): after the audit tool |
| 4b | Get found (AEO + ads): AI-search visibility checks and fixes (site structure, FAQ content, Google Business Profile), ad lead capture (Meta/Google via #4), ad spend vs results per client | Approved 2026-10-08 (Renan): after the automation engine |
| — | Demo workspace: seeded "(Demo)" agency with five sample clients (incl. a custom roofing build), HQ flags, "Demo data" badge, `npm run demo:seed` / `demo:reset` (`docs/demo.md`); every shipped feature adds its example | Done, merged to main 2026-10-08 |
| F | Funding and credit pack (Renan 2026-10-09: Dave Burgio runs Trifecta Funding on this CRM; Trifecta Credit Solutions is credit repair): industry packs for business funding brokerage, personal funding, credit repair and business credit building — pipelines (application to funded, dispute rounds, credit-building steps), lender records with matching criteria, one deal submitted to several lenders, secure document vault (no SSNs in normal fields), funding-readiness checklist (a CRM convention, not a lender score), fee tracking (10% client fee and lender commissions, 100% Trifecta — Ashley removed 2026-10-09; Dave Burgio is Renan's business partner and an owner), direct lender relationships (Renan 2026-10-09: move away from Ashley and keep 100% — lender directory and relationship records, lender-agreement onboarding pipeline, criteria matching, submission packager with consent record, per-lender submission tracking, offer comparison, commission and clawback tracking, lender scorecards), Lender Program Hub (Renan 2026-10-09: make applying to lender broker programs easier — broker profile and documents entered once (sensitive items in the vault), program directory seeded from docs/research/funding/direct-lender-relationships.md and ranked by fit, a per-program application pack of copy-ready answers plus a document bundle (Renan submits on the lender's own site; no auto-submission to third-party forms), an application tracker pipeline with follow-up reminders, signed agreements stored with commission, clawback and renewal terms, active lenders flowing into the lender directory for matching; Renan 2026-10-09: "make the lender side from A to Z" — find programs, apply, approval and agreement terms, active criteria box, deal matching, submission packaging per lender method, decision tracking (approve / counter / stips / decline), stip checklists with client requests, offer comparison, closing docs and funding date, funded → automatic fee invoice and expected commission, commission reconciliation and late-payout alerts, clawback-window watch, renewal and upsell eligibility, lender scorecards, relationship upkeep with volume-minimum alerts, pause or offboard a lender with history kept), SmartCredit report import (Trifecta Credit Solutions already uses SmartCredit; ConsumerDirect's partner page lists API access — file import first, direct connector once Renan gets partner API terms), renewals, compliance gates (credit repair fee timing, state commercial-financing disclosures, consent) — all per sourced research in docs/research/funding/ and counsel review; Dave's brief: C:/Users/Renan/Desktop/Funding/docs/PRODUCT-BRIEF.md | Approved 2026-10-09 (Renan): research now, build right after the Proposal Generator, before the automation engine |
| 1a | GHL parity pack (roles, trash, smart lists, search, deal views, bulk actions, CSV export, merge, deal import) | Approved; plan `docs/superpowers/plans/2026-10-08-ghl-parity-pack.md` (Tasks 19–39); runs after the Proposal Generator (Renan, 2026-10-08) |
| 1b | Brand kit + templates + guided onboarding: one brand kit per client (name, logo, colors, phone, address, hours, service area, owner, booking and review links, tone) that every template fills through placeholders (texts, emails, workflows, forms, proposals, receptionist script); pick an industry pack and a workflow set; "save as template" from any client; paste the client's website and Claude drafts the brand kit for a person to check; everything is created switched off until reviewed | Approved 2026-10-08 (Renan): after the content studio (order changed 2026-10-08); spec not started |
| 1c | Design pass: premium Trifecta look (GHL-familiar layout, own branding, brass accent) | Done, merged to main 2026-10-08 (plan `docs/superpowers/plans/2026-10-08-design-pass.md`) |
| 3 | Conversations inbox + AI receptionist + instant text-back | Not started |
| 3b | Hiring pack (gap G1): applicant pipeline, application form, AI screening texts, interview booking | Approved to follow #3 (Renan, 2026-10-08); employment-law review first |
| 3c | Industry demos (Renan, 2026-10-09: "add a demo for each industry so they know how it works — but let's finish creating this fully first"): one ready-made demo client per industry pack (HVAC, plumbing, roofing, law firm, med spa, funding, credit repair, …) with realistic sample contacts, deals in every stage, checklists, a sent proposal, and a short guided walkthrough ("click here to see …") so a prospect or new client learns the CRM by using it; built on the existing demo workspace (`npm run demo:seed`); every number labelled sample data | Approved 2026-10-09 (Renan): after the build is complete (last item) |
| 4 | Automation engine (workflows) + integrations hub (connectors) + custom objects | Spec approved 2026-10-09 (`docs/superpowers/specs/2026-10-09-automation-engine-design.md`), connectors widened the same day to every group (E1–E10, see the spec's scope addition); builds right after the Proposal Generator |
| 4c | Workflow builder, later items (automation plan `docs/superpowers/plans/2026-10-09-automation-engine.md`, Amendments 2026-10-10 B4, B7, B14): a custom-request webhook step (GET, PUT and DELETE, custom auth headers, the response saved for later steps; needs a change to engine spec §11, which stores the status only); "mark as read" from a workflow, once the inbox exists (#3); adding deals to a workflow in bulk, with the deal bulk bar (1a Task 34) | Later (ruled 2026-10-10) |
| 5 | Campaigns: reminders, reactivation, reviews, AI campaign builder (built on #4) | Not started |
| 6 | Reporting and attribution dashboard | Not started |
| 7 | Website and intake forms | Not started |
| 8 | Calendar and booking | Not started |
| 9 | Memberships and billing (Stripe) | Not started |
| 10 | Vendor integrations (field service, POS, payroll, access control): connect, don't replace | Not started |
| — | Onboarding Phase 2: self-serve client intake link (public form, own security design) | Later |
| — | HIPAA "healthcare cell" (separate infrastructure) before dental, med spa, chiro/PT | Later |

## Flagships (Renan 2026-10-09: "solve a problem better than others, solve problems nobody knew existed, solve a problem everyone knows about but is hard")

1. **Money left on the table scan** (problem nobody knew existed) — on day one with a new client, scan their own data (GHL import, CSV, field-service connector) and show leaks in dollars from their records: estimates never followed up and their value, lapsed maintenance plans, unreturned after-hours calls, customers gone 18+ months, duplicate and dead contacts, texting contacts with no consent on file, overlapping software. Facts from their own data only. Owner: audit tool (2c); also the sales-call opener and a recurring monthly check.
2. **Marketing-to-revenue tracking** (hard, known problem) — follow every lead from call or form to booked job to paid invoice, so owners see which source and which ad actually pays. Owner: reporting (#6), built on CallRail, ads, field-service and QuickBooks connectors from #4.
3. **AI receptionist that fixes GHL's top complaints** (better than others) — recognizes returning callers (GHL ideas board 290 votes), sends a summary after every call (138), sounds human (310). Owner: #3; headline feature.
4. **Fast funding flow** (better than others) — application to funded speed is the funding pack's headline metric: no document chasing, lender fit with reasons, offers side by side. Owner: F.
5. **Proposals that close** (better than others) — receipts on every number, prospect what-if sliders, promise becomes the client dashboard. Owner: #2 (building).

## GHL parity (2026-10-09)

`docs/product/GHL-PARITY.md` (295 rows) was approved in full by Renan on 2026-10-09: every TAKE row is in scope for the sub-project it names, every SKIP stays skipped with its reason. Each TAKE row carries a "same or better" acceptance test and an ease-of-use line that the owning spec must copy.

## Gaps found by the pain-point research (2026-10-08)

Source: `docs/research/pain-points/README.md` §3 (counts, evidence and label map), built from the 12 deep dives and `new-industries.md`. Pains owners raise that no sub-project fully solves yet, ranked by total source count (assumption-only mentions not counted):
1. **G1 Hiring and retention** (43 sources, 18 industries; EGIA 2025/2026 rank it #1 for HVAC). Would extend #1, #4, #7, #8: hiring pack with applicant pipeline, application form, AI screening texts, interview booking. Employment-law review first; healthcare variants wait for the HIPAA cell.
2. **G4 Rising costs** (17). Outside a CRM; kept for context. No feature; at most estimate-expiry reminders.
3. **G2 Options-based estimates, price-only buyers** (9). Would extend #2 and #7: good / better / best, financing links, view tracking, e-sign.
4. **G3 One-off invoice collection** (9). Would extend #9: invoice chaser, milestone and draw invoices. Law trust accounts need counsel first.
5. **G7 Capacity, waitlists and cancellation backfill** (5). Would extend #8: waitlist and ASAP auto-offer, shift broadcast.
6. **G5 Customer document collection** (5; includes the roofing supplement tracker). Would extend #7 with custom objects (#4).
7. **G9 Payer admin for dental and PT** (4). Eligibility and pre-authorization assistant inside the HIPAA cell, through a clearinghouse (#10).
8. **G10 Capturing delivery-app customers** for restaurants (2). Would extend #7, #5, #6 plus the POS link (#10).
9. **G6 Referral-partner management** (1). Would extend #5 and #6 with custom objects (#4).
10. **G11 Social content creation and posting** (1). Would extend #5; no social planner is planned (GHL-PARITY.md U3).
11. **G8 Client, family or owner portal** (0 sourced; named for 6 industries). Lowest priority: connect (#10) first, then a read-only portal on #9 + G5.

Not on the roadmap yet but needed for some packs: a solar compliance engine, insurance and mortgage packs, and white-label sub-accounts for agencies.

Next industries to add: electricians, restoration, pest control, garage door, remodelers (from `docs/research/pain-points/new-industries.md`; remodelers wait for G2 and G3).

## 2. Business Breakdown & Proposal Generator — requirements collected so far

Purpose: take any business, show what it needs, why, how much money it saves or earns, and turn that into a proposal that is hard to refuse.

Inputs to collect: industry, number of locations, monthly call and lead volume, average ticket, no-show rate, staff hours on phones and follow-up, current tools and what each costs per month.

Sections of the output:
1. **What you need and why**: modules mapped to the business's pain points, from its industry pack.
2. **Money recovered or earned**: the ROI formulas from `reports/Industry packs for universal CRM.md` (missed calls, lead response, no-shows, reactivation, renewals, staff hours), using the business's own numbers. Conservative and base cases. Every benchmark labeled with its source or as an assumption.
3. **Software you can stop paying for** (added 2026-10-07): a table of every tool the business pays for today, its monthly cost, which Trifecta module replaces it, and the monthly and yearly savings. Tools Trifecta connects to rather than replaces (field service, payroll, POS) are listed separately as "stays, we connect to it". Total current stack vs Trifecta price, with the difference shown plainly.
4. **Time given back**: hours per month the business stops spending on answering phones, chasing leads, reminders, data entry and follow-up, with the staff cost of those hours (their own wage figures, or a labeled assumption).
5. **Your options**: an itemized Option A (Growth/Complete) next to Option B (Starter), priced per location, with setup fee, monthly fee and annual-prepay option.
6. **Guarantee**: operating metrics only (calls answered, response time). Never promise revenue (FTC Air AI case).
7. **Next steps**: pilot terms and onboarding timeline.

Rules: every number is either from the business itself, from a cited source, or labeled as an assumption (owner requirement: facts, not guesses).

## 4. Automation engine — "anything a business needs, we can build and automate"

Requirement (Renan, 2026-10-07): whatever a client business needs, Trifecta can create and automate it for them.

"Anything" is covered in layers, so no single feature has to do everything:
1. **Workflows**: triggers (new lead, form submitted, stage changed, missed call, date reached, tag added, payment failed) → conditions → actions (send text or email, create task, move deal, update field, wait, branch, call a webhook, hand to an AI agent).
2. **AI agent steps**: an AI action that reads context and decides or writes (qualify a lead, draft a reply, summarize a call, classify a request), with guardrails from the industry pack.
3. **Custom objects and fields**: any record type a business tracks (equipment, properties, vehicles, cases, pets), linked to contacts.
4. **Integrations hub**: inbound and outbound webhooks, a public API, and Zapier/Make connections, so thousands of other apps can be reached without custom code.
5. **Custom code steps**: for the rare need nothing above covers, a sandboxed code step written by the agency team.

Workflows ship as part of each industry pack (for example HVAC maintenance-plan renewals), so a new client gets working automations on day one.
