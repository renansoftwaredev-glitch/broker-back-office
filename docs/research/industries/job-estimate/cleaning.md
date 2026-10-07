# Residential + commercial cleaning industry pack

Archetype: job / estimate (base pack: [_shared.md](_shared.md)). Build priority: **#18 of 23**. Compliance: **Low**, the lowest of the job packs. Integration: **Low** (many cleaners have no field-service tool, so the platform can be the system of record; cleaning-tool APIs unverified).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US companies (residential) | **Counts conflict:** ~32,270 maid-service companies (3,900 solo), per Marketdata via ISSA, Apr 2026, **vs** ~357,000 residential cleaning businesses per IBISWorld, likely including nonemployer solo cleaners. ISSA notes the industry is not tracked separately by the Census | ISSA; IBISWorld |
| Market size | Residential maid services $17.2B (2025), +5.5% forecast for 2026. ~16% of US households (22M) use a maid service, up from 8% in 2012 | ISSA |
| Typical revenue | 67% of maid services gross under $300k a year. Franchises are ~8% of units but 26% of sales; franchise units average $577,840 a year | ISSA |
| Commercial janitorial | NAICS 561720: ~67,799 establishments, 1.09M employees, ~$72.6B (CBP 2023 / Economic Census 2022 via search summary). Other counts range from ~63k to 107k | Vanta Insights |
| Average ticket | Recurring clean for a 1,500 sq ft home $120–$175 biweekly; 2,500 sq ft with pets $175–$250 (2026, search summary) | Housecall Pro |
| Customer lifetime value | $160 biweekly ≈ $4,160 a year; LTV ~$6,000–$7,500; average retention 14–18 months. 64% of leads come from repeat customers | Valley Marketing Group |
| Lead costs | Google Ads CPL ~$46.99 (LocaliQ 2025); LSA $60–$70; commercial cleaning $60–$200 per lead | Valley Marketing Group |

## 2. What they need and why

| Module | Fit | Pain it solves for a cleaning company |
|---|---|---|
| 1 Core CRM | Core | Home details, frequency and assigned team in one record. |
| 2 Conversations inbox | Core | Schedule changes generate a flood of texts. One inbox handles them. |
| 3 AI agents | Core | Web visitors want a price now. The chat agent gives an instant quote from the price grid and books the first clean. |
| 4 Campaigns | Core | Turning one-time cleans into recurring clients is the key lever. Also win-back and reviews. |
| 5 Attribution | Optional | Ad spend is smaller (CPL ~$47). |
| 6 Website / forms | Core | Instant-price quote form (sq ft, beds, baths, pets). |
| 7 Calendar | Core | Recurring scheduling and staff assignment if no field-service tool. |
| 8 Billing | Core | Recurring subscriptions, card on file, cancellation fees. |
| 9 Integrations | Optional | ZenMaid / Launch27 / BookingKoala / Jobber where used. |

## 3. Money it saves or earns

One residential maid service (most gross under $300k a year) with about 60 recurring clients.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Extra recurring clients won per month (instant quote + one-time → recurring) | 0.25 | 0.5 | assumption |
| First-year value of a recurring client | $4,160 | $4,160 | Valley Marketing Group: $160 biweekly ≈ $4,160/yr |
| Active recurring clients | 60 | 60 | assumption |
| Monthly churn | 5.6% | 7.1% | Derived from 14–18 month average retention (Valley Marketing Group) |
| Relative churn reduction (pause instead of cancel, win-back) | 10% | 15% | assumption |
| Extra months kept per saved client | 6 | 6 | assumption |
| Hours saved per month (schedule-change messages) | 10 | 20 | assumption |
| Cost per hour | $20 | $25 | assumption |
| Software replaced per month | $0 | $39 | ZenMaid Starter $19/user + $4/seat (5 seats assumed) |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Recurring conversions | extra recurring clients × first-year value | $1,040 | $2,080 |
| Churn saves | active × churn × reduction × months × (first-year value ÷ 12) | $700 | $1,330 |
| Staff hours saved | hours × hourly cost | $200 | $500 |
| Software consolidation | replaced subscription | $0 | $40 |
| **Total per month** | | **$1,940** | **$3,950** |
| Suggested Growth tier price (inference, see §4) | | $397 | $397 |
| **Net gain per month** | | **$1,543** | **$3,553** |
| Return on Growth price | | 4.9x | 9.9x |

Sanity check: 67% of maid services gross under $300k a year (under $25,000 a month). The base total is about 16% of that ceiling.

- Not counted: commercial cleaning bids (no bid-cycle or win-rate data), reviews.
- Excluded as unverified: '6.06% monthly churn' and '$174 average recurring clean' (search summaries only).

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price (inference) |
|---|---|---|
| Starter | Instant-quote chat agent, missed-call text-back, review requests, CRM | $197/mo, self-serve setup |
| Growth | Starter + recurring-conversion and win-back campaigns, recurring booking with team assignment, AI voice | $397/mo + $500 setup |
| Complete | Growth + Stripe subscriptions with card on file, pause / cancel flows, commercial bid pipeline, done-for-you campaigns | $697/mo + $1,000 setup |

Benchmarks:

- No cleaning-specific agency pricing was verified.
- The notes' inference: cleaning shops support only about **$200–$600/mo**, because 67% gross under $300k.
- Software anchors are very low: ZenMaid from $19/user/mo; Launch27 has a free plan for up to 10 users.

## 5. Pipelines

- **Residential:** Lead → Quote Sent (instant price by sq ft / beds / baths) → Booked First Clean → First Clean Done → Recurring Offer → Recurring Active (weekly / biweekly / monthly) → Paused → Cancelled → Win-back. One-time sub-types: deep clean, move-in / out, post-construction.
- **Commercial** (inference; no source documents commercial janitorial pipelines): Lead → Walk-through Scheduled → Walk-through Done → Bid / Proposal Sent → Negotiation → Contract Signed → Onboarding → Active Account → Renewal Due → Renewed / Lost.

## 6. Custom fields

Base fields are in `_shared.md`. Cleaning adds:

| Field | Record | Type |
|---|---|---|
| Home Sq Ft | Contact | Number |
| Bedrooms / Bathrooms | Contact | Number |
| Pets | Contact | Picklist |
| Service Type | Deal | Picklist: standard / deep / move-in-out / post-construction / commercial |
| Frequency | Contact | Picklist: weekly / biweekly / every 4 weeks / one-time |
| Preferred Day / Time | Contact | Picklist |
| Entry Instructions / Lockbox Code | Contact | **Secure text** (restricted visibility) |
| Assigned Cleaner / Team | Contact | Lookup |
| Recurring Price | Contact | Currency |
| Subscription Status | Contact | Picklist |
| Paused Until | Contact | Date |
| Satisfaction Score | Contact | Number |
| Facility Sq Ft / Facility Type / Cleaning Days per Week | Deal (commercial) | Number / picklist / number |
| Contract Term / Renewal Date | Deal (commercial) | Number / date |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| ZenMaid | Purpose-built for cleaning; Starter $19/mo per user (+$4/seat) | Not verified (supergood page 404) | CSV; replace |
| Launch27 | Free plan up to 10 users (G2 listing) | Not verified | CSV; replace |
| BookingKoala | 2,363 websites detected, 1,226 live; takes customers from Launch27 and ZenMaid (BuiltWith) | Not verified | CSV; replace |
| Jobber / Housecall Pro | Both list cleaning among their industries | Jobber: GraphQL OAuth (~$600+/mo tier for full access); HCP: full API on MAX | Webhooks or CSV |
| None | Many small cleaners | — | Platform becomes the system of record |

## 8. KPIs for the dashboard

- Quote-to-book %.
- One-time-to-recurring conversion.
- Active recurring clients.
- Monthly churn.
- Client LTV.
- Revenue per cleaner-hour.
- CPL by source.
- Reviews.

## 9. AI agent scripts

**Cleaning-specific jobs:**

- Give instant quotes from the tenant's price grid.
- Book first cleans.
- Offer recurring service after the first clean.
- Handle reschedules and skips.
- Offer "pause" as an option when a client wants to stop, alongside a clear cancel path.
- Win back lapsed clients.
- Book commercial walk-throughs.
- Request reviews.

**Must never:**

- Quote outside the price grid or promise add-ons not offered.
- Reveal lockbox or entry codes in chat or SMS, or to anyone except the assigned team.
- Block or stall a cancellation.
- Take card numbers. Send a Stripe link.

## 10. Compliance flags

- The lowest regulatory load. No contractor licensing was documented in the notes.
- **Recurring billing:** state auto-renewal laws apply to subscriptions:
  - Clear terms.
  - Affirmative consent to auto-renew.
  - Easy cancellation.
  - Disclosed cancellation fees.
- TCPA consent and 10DLC; FTC review rule.
- Treat entry and lockbox codes as sensitive data with restricted access and audit logging (inference).

## 11. Gaps

- Company counts conflict (32k vs 357k).
- No verified quote-to-book rate.
- The "6.06% monthly churn" and "$174 average recurring clean" figures were unverified and excluded.
- No commercial-cleaning bid-cycle length or win rates.
- No cleaning agency pricing.
- ZenMaid, Launch27 and BookingKoala APIs were not verified.

## 12. Sources

- https://www.issa.com/industry-news/17-billion-u-s-residential-maid-services-industry-continues-to-grow/
- https://www.ibisworld.com/industry-statistics/market-size/residential-cleaning-services-united-states/
- https://vantainsights.com/industry/561720-janitorial-services
- https://www.housecallpro.com/?p=46025
- https://thevalleymarketinggroup.com/blog/house-cleaning-google-ads-cost-per-lead-2026/
- https://www.getapp.ca/compare/101813/108721/zenmaid-software/vs/launch27
- https://get.zenmaid.com/es/compare/launch27
- https://www.g2.com/products/launch27/pricing
- https://trends.builtwith.com/widgets/BookingKoala
- https://www.housecallpro.com/about/
- https://www.getjobber.com/about/
- https://supergood.ai/api-report-card/jobber
- https://supergood.ai/api-report-card/housecall-pro
