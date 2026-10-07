# HVAC industry pack

Archetype: job / estimate (base pack: [_shared.md](_shared.md)). Build priority: **#1 of 23**. Compliance: **Medium** (license display, Reg Z financing copy, membership auto-renewal). Integration: **Medium** (Housecall Pro and Jobber APIs are plan-gated; ServiceTitan is partner-gated and paid).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US establishments | ~111,200 plumbing + HVAC contractor establishments (NAICS 238220), ~$392B revenue, 1.21M workers (CBP-based figures in a search summary; page not opened) | Vanta Insights; IBISWorld |
| Typical revenue | ~$3.5M average per establishment (computed $392B ÷ 111.2k; skewed by large firms). No SMB median found | Inference from notes |
| Job values | Replacement ~$7,500; repair ~$350; service call $100–$250; maintenance $175–$350 | HomeAdvisor via Search Sherpa |
| Work mix | ~88% of jobs are repairs. 58% of calls come from active failures and 47% from routine maintenance. Repair revenue share rose from 21.6% (Q4 2021) to 31.3% (Q4 2025) | Housecall Pro via WebTonic (secondary) |
| Customer lifetime value | Not in the notes. Repeat customers drove 58% of completed work and 39% of revenue (ServiceTitan, **2022 data**) | WebTonic |
| Lead costs | Google search-ad leads for AC installation and repair average $127.74 (LocaliQ, 3,211 campaigns, Apr 2024–Mar 2025, [LocaliQ](https://localiq.com/blog/home-services-search-advertising-benchmarks/)): $383 per booked job at a 1-in-3 close, $639 at 1-in-5. Shared leads ~$45–$85; LSA ~$51 | Search Sherpa; Clicks Geek |

## 2. What they need and why

| Module | Fit | Pain it solves for an HVAC company |
|---|---|---|
| 1 Core CRM | Core | Customer, equipment age and membership in one record, so the next replacement is visible before the system dies. |
| 2 Conversations inbox | Core | Calls and texts dominate. One inbox for office staff and techs' customer threads. |
| 3 AI agents | Core | Only ~52% of home-services callers reach a person (Invoca). HVAC's own rate may be ~34% (secondary reading). The AI receptionist answers the overflow and after-hours calls. The back-office agent chases unsold estimates. |
| 4 Campaigns | Core | Tune-up and renewal reminders, unsold-estimate drips with financing, reviews. |
| 5 Attribution | Core | At ~$128 a Google search-ad lead (AC install / repair), the owner needs cost per booked job by channel. |
| 6 Website / forms | Core | Service-request and replacement-quote forms. |
| 7 Calendar | Core | Books appointment windows; dispatch stays in the FSM. |
| 8 Billing | Core | Monthly or annual maintenance plans and deposits. A vendor quoted by Contracting Business puts retention at roughly 65% to 75% (vendor-biased). |
| 9 Integrations | Core | ServiceTitan / Housecall Pro / Jobber / FieldEdge sync; financing lender portals. |

## 3. Money it saves or earns

One residential HVAC contractor running Housecall Pro, Jobber or ServiceTitan, with paid search and LSA leads.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Inbound calls per month | 400 | 400 | assumption |
| Share of calls not reaching a person | 14% | 48% | CallRail Jan 2025: 14% missed (home services); Invoca 2026: only 52% reach a person |
| Share of calls that are leads | 38% | 38% | Invoca 2026: 38% of digital-marketing calls are leads |
| Unanswered callers who go elsewhere | 50% | 50% | assumption (no source measures callbacks; Invoca's "51% would stop after one bad experience" is a different measure, n = 134; [CallRail](https://www.callrail.com/blog/callrail-releases-benchmark-report), vendor, says up to 85%) |
| Leads that convert when answered | 45% | 45% | Invoca 2026: 45% convert on the call |
| Value of a recovered job | $250 | $350 | HomeAdvisor via Search Sherpa: service call $100–$250; average repair ~$350 |
| Extra replacement jobs closed per month from estimate follow-up | 0.25 | 0.5 | assumption |
| Replacement system value | $7,500 | $7,500 | HomeAdvisor via Search Sherpa (~$7,500) |
| Maintenance members | 300 | 300 | assumption |
| Extra annual renewal rate | 5% | 10% | assumption (a vendor quoted by Contracting Business puts retention at roughly 65% to 75%, vendor-biased; vendor blogs cite a 66% average) |
| Annual plan value | $175 | $262.50 | HomeAdvisor maintenance $175–$350 (via Search Sherpa); base = midpoint |
| Office hours saved per month | 20 | 40 | assumption |
| Cost per hour | $20 | $25 | assumption |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Missed calls recovered | calls × missed × lead share × lost share × conversion × job value | $1,200 | $5,750 |
| Unsold-estimate follow-up | extra replacements × system value | $1,880 | $3,750 |
| Membership renewals | members × extra renewal rate ÷ 12 × plan value | $220 | $660 |
| Staff hours saved | hours × hourly cost | $400 | $1,000 |
| **Total per month** | | **$3,700** | **$11,160** |
| Suggested Growth tier price (inference, see §4) | | $1,497 | $1,497 |
| **Net gain per month** | | **$2,203** | **$9,663** |
| Return on Growth price | | 2.5x | 7.5x |

Sanity check: NAICS 238220 averages about $3.5M revenue per establishment (computed, skewed by large firms). The base total is under 4% of that.

- Not counted: the HVAC-specific 34% answer rate (a secondary reading of Invoca; it would roughly add a third to the base missed-call line), membership pull-through ('$2 of work per $1 of plan', vendor blog), reviews.
- Method conflict: missed-call rates vary from 14% (CallRail) to 48% (Invoca) depending on how 'missed' is measured. Both are shown.

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price (inference) |
|---|---|---|
| Starter | Base Starter: AI receptionist with after-hours booking, missed-call text-back, review requests | $497/mo + $1,500 setup |
| Growth | Base Growth + unsold-estimate pipeline (24h / 3d / 7d / 30–90d), membership-renewal campaigns, FSM webhook sync, attribution | $1,497/mo + $2,500 setup |
| Complete | Base Complete + maintenance-plan billing on Stripe, financing pipeline, replacement-lead turnover from tech flags, back-office agent, done-for-you campaigns | $2,997/mo + $5,000 setup |

Benchmarks:

- HVAC retainers by company revenue: $1M–$3M → **$1,000–$2,500/mo**; $3M–$6M → $2,500–$5,000; $6M–$10M → $5,000–$8,000 (search summary).
- HVAC SEO: single market $1,000–$2,500/mo; multi-town $2,500–$4,500; metro $4,500–$7,500+; plus a $2,000 one-time roadmap.
- Field-service flat retainers by ad spend run $400 to $15,000+/mo.
- The notes' inference for an all-in CRM + AI + campaigns retainer is **$1,000–$3,000/mo** excluding ad spend.

## 5. Pipelines

- **Service & Install (main):** New Lead (call / web / chat) → Dispatched / Diagnostic Booked → Diagnostic Complete → Repair Quoted or Replacement Estimate (comfort-advisor visit) → Options Presented (good / better / best) → Financing Pending → Sold → Install Scheduled → Installed → Invoiced / Paid → Review Requested → Membership Offered.
- **Memberships:** Offered → Enrolled → Tune-up 1 Scheduled → Tune-up 1 Done → Tune-up 2 Scheduled → Tune-up 2 Done → Renewal Due (60 / 30 / 0 days) → Renewed / Lapsed → Win-back.
- **Unsold Estimates:** Estimate Open → Follow-up 1 (24h) → Follow-up 2 (3d) → Follow-up 3 (7d) → Nurture (30 / 60 / 90d) → Re-engaged → Sold / Lost.
- **Financing:** Application Sent → Approved / Declined / Counter → Funded.
- **Replacement-lead turnover:** tech flags aging equipment → comfort advisor.

## 6. Custom fields

Base fields are in `_shared.md`. HVAC adds:

| Field | Record | Type |
|---|---|---|
| Equipment Type | Contact (or Equipment object) | Multi-select: AC / heat pump / furnace / boiler / mini-split / water heater |
| Equipment Brand | Contact | Picklist: Carrier, Trane, Lennox, Goodman, Rheem, etc. |
| Model # / Serial # | Contact | Text |
| Install Year → System Age | Contact | Number → formula |
| Fuel Type | Contact | Picklist: gas / electric / oil / propane |
| Tonnage / BTU | Contact | Number |
| Refrigerant | Contact | Picklist: R-22 / R-410A / R-454B / R-32 |
| Filter Size | Contact | Text |
| Warranty Expiry | Contact | Date |
| Membership Plan | Contact | Picklist |
| Membership Start / Renewal Date | Contact | Date |
| Visits Remaining | Contact | Number |
| Home Sq Ft | Contact | Number |
| Comfort Issue | Deal | Multi-select |
| Emergency | Deal | Checkbox |
| Last Service Date | Contact | Date |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| ServiceTitan | ~9,000 customers. Holds 312 of the top 500 HVAC / plumbing firms (~62%); customers are 63% HVAC | Developer portal. Request form + admin-generated, environment-specific credentials. **Production behind a paid API add-on.** Marketplace partners pay annual dues + per-tenant fee or revenue share. Webhooks documented. Credentials revocable without notice. Bulk export endpoints exist. Graded D | Partner application; read sync only; do not try to replace |
| Housecall Pro | 45,000+ businesses, 180,000+ pros across 50+ industries. More total HVAC / plumbing customers than ServiceTitan (search summary of Orbital) | Static API key; webhooks; jobs, customers, estimates, invoices. Full Open API only on the **MAX plan** (custom pricing). Graded C | Webhooks + polling on MAX; CSV otherwise |
| Jobber | 400k+ service pros, 50+ industries | GraphQL only, OAuth 2.0 (marketplace apps): clients, jobs, quotes, scheduling, invoicing, payments; webhooks. Full access reportedly needs a ~$600+/mo tier. Graded C | Marketplace app + webhooks |
| Workiz | SMB | Public REST, static token; add-ons reportedly $200–$300/mo per module. Graded C | Direct API |
| FieldEdge, Successware | SMB / mid | Not verified | Verify; CSV |

API grades come from supergood.ai, which sells unofficial API access. The access-model facts are more reliable than the grades.

## 8. KPIs for the dashboard

- Call answer rate.
- Booking rate.
- Speed to lead.
- CPL and cost per booked job by source.
- Average ticket (tech target ≥$375; +6% YoY target).
- Close rate by lead type: marketing leads 25–35%, tech-generated 75–85%, service-agreement customers 70%.
- Closed calls (tech target ≥85%).
- Unsold-estimate value.
- Active memberships.
- Membership closing ratio: techs ≥30%; CSRs can exceed 60% on inbound.
- Renewal rate (no sourced "healthy" benchmark; a vendor quoted by Contracting Business cites roughly 65% to 75%, vendor-biased).
- Revenue per membership.
- Labor % of revenue.
- Lead turnover %.
- Callback / recall rate.
- Reviews.

## 9. AI agent scripts

**HVAC-specific jobs:**

- Answer peak-season and after-hours calls.
- Book diagnostics into dispatch windows.
- Offer the maintenance membership on inbound calls, the way a CSR would.
- Schedule spring and fall tune-ups.
- Follow up on replacement estimates with good / better / best options and a financing application link.
- Tell homeowners their tech's arrival window.

**Must never:**

- State a monthly payment or "as low as" price without Reg Z disclosures.
- Diagnose equipment or promise a repair price before the diagnostic.
- Handle a gas smell or carbon-monoxide alarm as routine. Tell the caller to leave the building and call 911 from outside, end the call, then text the on-call tech an alert. Never transfer the caller live: PHMSA lists using a phone near a gas leak as something to avoid ([PHMSA](https://primis.phmsa.dot.gov/stakeholder-comms/emergencyresponse/)). The exact script needs owner, counsel and insurer sign-off (inference; not in the notes).
- Make outbound AI calls without consent.

## 10. Compliance flags

- License number on all advertising (California B&P 7030.5; other states not confirmed).
- Reg Z trigger-term guardrail on AI-written financing copy.
- Membership auto-renewal disclosures and easy cancellation under state auto-renewal laws. The FTC rule was vacated in July 2025.
- FTC Cooling-Off Rule: emergency repairs are exempt, but upsells sold during the visit are covered.
- TCPA consent ledger, DNC scrub. AI outbound only with consent.
- FTC-compliant review requests.

## 11. Gaps

- No reliable SMB share split between Housecall Pro, Jobber, ServiceTitan, FieldEdge and Workiz.
- No HVAC customer LTV.
- The HVAC-specific 34% answer rate is a secondary reading.
- No booking-rate benchmark.
- ServiceTitan's equipment and membership API schema was not reviewed.
- FieldEdge and Successware APIs were not verified.
- License-display rules outside California were not confirmed.
- No survey of how contractors buy software.

## 12. Sources

- https://vantainsights.com/reports/238220-plumbing-heating-and-air-conditioning-contractors
- https://www.ibisworld.com/classifications/naics/238220/plumbing-heating-and-air-conditioning-contractors/
- https://thesearchsherpa.com/hvac-seo-cost/
- https://www.webtonic.io/blog/hvac-lifecycle-and-retention-marketing-statistics/
- https://www.contractingbusiness.com/contracting-business-success/article/55397404/beyond-the-tune-up-rethinking-the-hvac-maintenance-agreement
- https://oxmaint.com/industries/hvac/hvac-service-contract-renewal-retention-tracking
- https://clicksgeek.com/lead-generation-service-cost/
- https://www.servicetitan.com/field-service-management/kpis
- https://www.servicetitan.com/field-service-management/metrics
- https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026
- https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026
- https://www.withorbital.com/servicetitan-customer-landscape-report
- https://www.housecallpro.com/about/
- https://www.getjobber.com/about/
- https://supergood.ai/api-report-card/servicetitan
- https://servicepytan.readthedocs.io/en/latest/servicepytan.requests.html
- https://supergood.ai/api-report-card/housecall-pro
- https://supergood.ai/api-report-card/jobber
- https://developer.getjobber.com/docs/using_jobbers_api/api_rate_limits
- https://supergood.ai/api-report-card/workiz
- https://www.saashero.net/google-ppc/flat-retainer-marketing-field-service/
- https://www.saashero.net/google-ppc/digital-marketing-field-service-agencies/
- https://cslb.ca.gov/Resources/IndustryBulletins/2020/20-21_Advertising_on_Vehicles.pdf
- https://www.wipfli.com/insights/articles/fi-understand-triggering-terms-to-keep-your-advertising-in-compliance
- https://consumer.ftc.gov/articles/buyers-remorse-ftcs-cooling-rule-may-help


## Corrections (2026-10-07 fact-check)

- Lead cost $127.74 → scoped as Google search-ad leads for AC installation and repair, Apr 2024–Mar 2025 (LocaliQ).
- "Healthy programs renew 86%+" (cited to Contracting Business; not in the article) → removed; replaced with a vendor quote there of roughly 65% to 75% retention (vendor-biased). Same in the §3 renewal-rate assumption and the §8 KPI.
- §3 unanswered callers who go elsewhere: 51% (Invoca) → 50% [assumption].
- §3 recomputed (400 calls, 38% leads, 45% conversion, job value $250 / $350): missed calls recovered $1,220 / $5,860 → $1,200 / $5,750 (400 × 14% × 38% × 50% × 45% × $250 = $1,197; 400 × 48% × 38% × 50% × 45% × $350 = $5,746).
- §3 total per month $3,720 / $11,270 → $3,700 / $11,160; net gain $2,223 / $9,773 → $2,203 / $9,663; return on Growth price unchanged (2.5x / 7.5x); base total still under 4% of $3.5M revenue.
- §9 gas smell or CO alarm: "escalate to the on-call tech at once" → caller leaves and calls 911 from outside, the AI ends the call and texts the tech; no live transfer (PHMSA).
