# Independent consultant + small consultancy industry pack

Archetype: B2B services + coaching (base pack: [_shared.md](_shared.md)). Build priority: **#16 of 23**. Compliance: **Low** (CAN-SPAM, bulk-sender rules, California B2B privacy). Integration: **Medium** (HoneyBook and Dubsado have no public API and no bulk export; HubSpot / Pipedrive APIs believed public but not verified).

This pack is also the reusable **B2B base pack**. Accounts, multi-contact deals, proposals, contracts and retainers transfer directly to IT / MSP, accounting, legal and staffing verticals (inference).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US consultants | 1,077,100 management-analyst jobs in 2025, ~14% self-employed (~150K); 10% projected growth 2025–2035. Broader: 74.9M Americans earn independent income; ~6M independent professionals earn $100K+; ~12M "Independent Service Professionals" | BLS OOH; MBO Partners 2026 |
| Profile | 64% of Consulting Success respondents are in North America; largest age group 50–59 (37%) | Consulting Success |
| Typical revenue | 38% earn $10K+ a month. BLS median for management analysts $101,860 (2025) | Consulting Success; BLS |
| Average ticket | Projects most often $5K–$15K or $15K–$50K; 33% average $15K–$50K; 6% exceed $100K. Median fee $190/hour globally, $290 in North America (preliminary 2026 survey, search summary) | Consulting Success; Chief Reinvention Officer |
| Pricing models | **Two Consulting Success pages conflict:** project 30%, hourly 29%, monthly retainer 16%, value-based 15%, daily 10% (fees study, ~1,000 respondents) **vs** project 36%, value-based 26%, hourly 23% (statistics page; probably a different survey wave). 37% have some retainer work; 17% get most income from retainers; **41% want retainers but lack them** | Consulting Success |
| Client lifetime value | Not in the notes | — |
| Selling motion | 60% got their first client by referral; for over half, 60%+ of business comes from referrals. 70% generate 8 or fewer sales calls a month; 58% work with 6 or fewer clients a year | Consulting Success |

## 2. What they need and why

| Module | Fit | Pain it solves for a consultant |
|---|---|---|
| 1 Core CRM | Core | Companies, several contacts per deal with roles, and proposal status in one place. |
| 2 Conversations inbox | Core | Email first, SMS second. Every client thread in one inbox. |
| 3 AI agents | Core (back-office) | Drafts proposals from call notes, writes pre-call research briefs and logs call notes. A text agent is optional; voice is rarely needed. |
| 4 Campaigns | Core | Pipeline depends on referrals and is inconsistent. Referral-partner nurture and careful outbound email keep it full. |
| 5 Attribution | Optional | Low volume; source tracking is enough. |
| 6 Website + forms | Optional to core | A simple site and a scoping form. |
| 7 Calendar | Core | Discovery-call booking. |
| 8 Billing | Core | Deposits, milestone invoices and retainers on Stripe. No memberships. |
| 9 Integrations | Optional | QuickBooks, e-signature, Zoom / notetaker. |

## 3. Money it saves or earns

One independent consultant or 2–5 person consultancy, mostly referral-led, 8 or fewer sales calls a month.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Extra engagements per year (proposal follow-up, outbound, referral nurture) | 1 | 2 | assumption |
| Engagement value | $10,000 | $15,000 | assumption (Consulting Success: projects most often $5K–$15K or $15K–$50K) |
| Extra retainer conversions per year | 0.5 | 1 | assumption (41% want retainers but lack them) |
| Monthly retainer | $2,000 | $3,000 | assumption |
| Owner admin hours saved per month | 5 | 5 | assumption |
| Value of an owner hour | $49 | $190 | BLS median $101,860 ÷ 2,080 h ≈ $49; 2026 survey median fee $190/h globally, $290 North America (search summary) |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| New engagements | engagements per year × value ÷ 12 | $830 | $2,500 |
| Retainer conversion | conversions per year × retainer × 12 ÷ 12 | $1,000 | $3,000 |
| Owner time saved | hours × hourly value | $240 | $950 |
| **Total per month** | | **$2,070** | **$6,450** |
| Suggested Growth tier price (inference, see §4) | | $697 | $697 |
| **Net gain per month** | | **$1,373** | **$5,753** |
| Return on Growth price | | 3.0x | 9.3x |

Sanity check: 38% of consultants earn $10K+ a month (Consulting Success).

- Owner time only turns into money if the hours are billed. Software consolidation is not counted (HoneyBook/Dubsado prices are not in the notes).

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price (inference) |
|---|---|---|
| Starter | CRM with accounts and roles, booking with reminders, inbox, **done-for-you migration from HoneyBook / Dubsado** | $297/mo + $1,000 setup |
| Growth | Starter + proposals with view tracking and AI nudges, contracts / deposits / invoices on Stripe, referral-partner nurture, back-office proposal and research agent | $697/mo + $2,000 setup |
| Complete | Growth + deliverability-safe outbound, retainer-conversion and renewal pipeline, engagement-delivery pipeline, QuickBooks / e-sign integrations | $1,497/mo + $3,500 setup |

Benchmarks:

- The notes' inference: consultants **$500–$1,500/mo + $2K–$5K setup** (low volume, high deal value).
- Generic SMB AI agency: $1,500–$5,000 setup + $500–$1,500/mo.
- Buyers are older, referral-driven and tool-averse. They value migration help and simplicity.

## 5. Pipelines

- **New Engagement:** Lead (Referral / Inbound Content / LinkedIn / Cold Outbound / Speaking-Event) → Discovery Call Booked → Discovery Held (problem and budget confirmed) → Scoping / Diagnostic (sometimes paid) → Proposal Drafting → Proposal Sent → Proposal Reviewed (opened / viewed) → Negotiation / Revisions → Contract (SOW / MSA) Sent → Signed, Deposit Paid (Won) / Lost / No Decision.
- **Engagement Delivery:** Kickoff → Discovery / Research → Recommendations → Implementation → Final Report → Close-out → Case Study.
- **Retainer / Renewal & Expansion:** Engagement Ending (60 days) → Expansion Proposed → Retainer Converted → Renewed / Churned.
- **Referral Partner:** Partner Identified → Intro Meeting → Active Referrer → Referral Fee Owed.

## 6. Custom fields

Base fields are in `_shared.md`. Consultant adds:

| Field | Record | Type |
|---|---|---|
| Industry (NAICS) | Company | Picklist |
| Employee Count | Company | Number / band |
| Annual Revenue Band | Company | Picklist |
| Website | Company | URL |
| Parent Account | Company | Lookup |
| Account Tier | Company | Picklist |
| Role on Deal | Contact (deal association) | Picklist: economic buyer, champion, user, procurement, legal |
| Decision Maker | Contact | Boolean |
| Engagement Type | Deal | Picklist: diagnostic, project, retainer, advisory, workshop, speaking |
| Pricing Model | Deal | Picklist: fixed / hourly / daily / retainer / value |
| Retainer Amount | Deal | Currency / month |
| Hourly / Day Rate | Deal | Currency |
| Deposit % / Deposit Paid | Deal | Number / boolean |
| Probability | Deal | Percent |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| HoneyBook | Client-flow incumbent: 100,000+ small businesses, ~55,000 paying, $74.2M revenue (2024), $12B+ lifetime payments | **No public API, webhooks or SDK.** Zapier only (Essentials / Premium), 6 triggers and 2 actions, no custom fields. **No bulk export** | Manual CSV export or Zapier backfill. "We migrate you" is the sales angle |
| Dubsado | 120,000+ creative entrepreneurs; 3M+ contracts; ~$4B processed | **No public API.** Zapier / Make / n8n on Premier only; CSV export through the UI; no programmatic bulk export | CSV export + rebuild |
| HubSpot Free / Starter, Pipedrive | General CRMs | Public REST APIs believed to exist; **not verified this session** | Verify, then API import |
| PandaDoc | Proposals | Not verified | Verify |
| Calendly | Booking | Public REST API + webhooks | API import |
| QuickBooks | Accounting | Not researched | Verify |
| LinkedIn Sales Navigator | Prospecting | SNAP API closed to new partners (May 2025); CRM Sync only for approved CRMs | Not a sync target; manual-assist tasks |

No reliable CRM market share for consultants was found.

## 8. KPIs for the dashboard

- Pipeline value (weighted).
- Proposals sent per month.
- Proposal win rate.
- Average engagement value.
- Sales-cycle days.
- Effective hourly rate.
- Utilization %.
- % of revenue from retainers.
- Referrals per month.
- Revenue per client.
- Renewal / expansion rate.

## 9. AI agent scripts

**Consultant-specific jobs:**

- Book discovery calls.
- Write a pre-call research brief on the prospect company.
- Turn call notes into a proposal draft for the consultant to edit.
- Track proposal views and send timed nudges.
- Send the contract, deposit and invoice links.
- Propose a retainer or expansion 60 days before the engagement ends.
- Nurture referral partners.
- Draft LinkedIn messages for the consultant to send by hand.

**Must never:**

- Send a proposal, price or contract without the consultant's approval.
- Automate any LinkedIn action.
- Send cold email without CAN-SPAM elements or from the primary domain.
- Claim credentials or results the consultant has not provided (inference).

## 10. Compliance flags

- **CAN-SPAM** applies to B2B email with no exception. Physical address, opt-out honored within 10 business days, up to $53,088 per violating email.
- **Bulk-sender rules** (Gmail / Yahoo / Microsoft): SPF + DKIM + DMARC, one-click unsubscribe, spam rate <0.3%.
- **Outbound:** separate cold-sending domain, warm-up and throttles, bounce rate <2%.
- **LinkedIn:** manual-assist only.
- **California contacts:** CCPA covers B2B contact data since Jan 1, 2023. Flag CA contacts for notice and deletion workflows.

## 11. Gaps

- The pricing-model split conflicts between two Consulting Success pages.
- No consulting client-LTV or sales-cycle data.
- No data on how many consultants run a formal "proposal viewed" stage.
- HubSpot, Pipedrive, Close, Keap, PandaDoc and QuickBooks APIs were not verified.
- No agency pricing specific to consultants.
- No survey on admin time spent on proposals and onboarding.
- The $190 / $290 hourly fee comes from a search summary.

## 12. Sources

- https://www.bls.gov/ooh/business-and-financial/management-analysts.htm
- https://www.mbopartners.com/state-of-independence/
- https://consultingsuccess.com/consulting-statistics
- https://www.consultingsuccess.com/consulting-fees-study
- https://chiefreinventionofficer.com/blog-page/what-are-consultants-charging-in-2026
- https://supergood.ai/api-report-card/honeybook
- https://help.honeybook.com/en/articles/9778703-zapier-integration-faqs
- https://supergood.ai/api-report-card/dubsado
- https://developer.calendly.com/
- https://learn.microsoft.com/en-us/linkedin/sales/
- https://www.linkedin.com/help/linkedin/answer/a1341387
- https://taskip.net/ai-agency-pricing/
- https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business
- https://support.google.com/a/answer/81126
- https://katten.com/california-consumer-privacy-acts-employee-and-b2b-exemptions-to-expire-on-january-1-2023
- https://instantly.ai/blog/email-sequence-benchmarks-2026-whats-a-good-open-rate-reply-rate-and-cost-per-meeting/?lng=en
