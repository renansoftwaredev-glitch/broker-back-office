# Job / estimate base pack (shared by HVAC, plumbing, roofing, solar, auto repair, cleaning)

Each industry file lists only what differs from this base. Stage and field lists are design proposals built from workflow facts in the notes. No ServiceTitan, Jobber or Housecall Pro default taxonomy was sourced.

## The shared business model

All six run one spine:

**New Lead → Contacted → Qualified → Appointment / Inspection Booked → Estimate Sent → Follow-Up → Won → Scheduled → In Progress → Completed → Invoiced → Paid → Review Requested**

Lost reasons: price, timing, went with competitor, financing declined, no response.

They differ in the second pipeline and in the "asset" they work on:

| Industry | Asset object | Second pipeline | Recurring model |
|---|---|---|---|
| HVAC | Equipment (brand, age, fuel) | Memberships; unsold estimates; financing | Maintenance plans |
| Plumbing | Water heater, pipes, sewer | Memberships; large-ticket estimates | Maintenance plans |
| Roofing | Roof + insurance claim | Insurance claim + supplements | None (referrals) |
| Solar | Utility usage + system | Permit, PTO and finance milestones; statutory cancellation window | None (referrals) |
| Auto repair | Vehicle (VIN, mileage), many per customer | Declined work; mileage / date reminders | Service reminders |
| Cleaning | Home size + visit cadence | Recurring retention | Subscriptions |

**Position the platform as the CRM, communications and AI layer on top of the field-service or shop-management system (FSM / SMS).** Do not try to replace dispatch, inventory or invoicing. Replacing ServiceTitan or Tekmetric is unrealistic for an agency, and partner terms (revocable credentials) make deep sync fragile.

Default sync: webhooks for contacts, jobs and estimates, plus a nightly reconciliation pull. Small cleaners and small roofers may have no FSM at all; then the platform's booking (7) and billing (8) become the system of record.

## Base module fit

| Module | Base call | Notes |
|---|---|---|
| 1 Core CRM | Core | Customer + asset records |
| 2 Inbox | Core | SMS and calls dominate |
| 3 AI agents | Core | Voice receptionist for missed and after-hours calls; back-office estimate follow-up. Solar is consent-gated |
| 4 Campaigns | Core (solar: optional / high-risk) | Unsold-estimate drips, reminders, reviews |
| 5 Attribution | Core (cleaning: optional) | CPL is high: $50–$228 in home services, ~$206 in solar |
| 6 Website / forms | Core (auto: optional) | Instant quote, inspection request, savings calculator |
| 7 Calendar | Core for HVAC, plumbing, auto, cleaning; optional for roofing and solar | Dispatch stays in the FSM; the CRM books appointment windows |
| 8 Billing | Core for HVAC, plumbing, cleaning; optional for auto; not needed for roofing and solar | Plans, subscriptions, deposits |
| 9 Integrations | Core (cleaning: optional) | FSM / SMS / design-tool sync |

## Shared pain points

1. **Unanswered calls**, the largest and best-documented pain.
   - Invoca 2026 (70M+ calls across 10 industries; home services is nine sub-industries within it): only **52%** of home-services callers reach a person. The range by sub-industry is 32–74%.
   - A separate Invoca survey of 134 US and UK home-services buyers found "51% would stop after one bad experience" ([Invoca Buyer Experience Report 2026](https://www.invoca.com/uk/reports/home-services-buyer-experience-report-2026)). It does not measure callbacks after an unanswered call, and its "hang up 66%" figure has no "unanswered" context, so neither is used as a callback rate.
   - CallRail (Jan 2025) measured a **14%** missed rate.
   - The methods differ, so both figures are shown.
2. **Speed to lead on expensive leads.**
   - HVAC ~$128 CPL (Google search ads for AC installation and repair, Apr 2024–Mar 2025; [LocaliQ](https://localiq.com/blog/home-services-search-advertising-benchmarks/)); roofing Google ~$228; solar ~$206; cleaning ~$47.
   - HBR (2011): responding within an hour made a lead ~7x as likely to qualify, and 60x vs 24h+. This is old, cited via a secondary source.
3. **Unsold-estimate follow-up.**
4. **Membership / recurring retention.**
5. **Reviews.** 41% of ServiceTitan customers have 500+ Google reviews, so review volume concentrates among leaders.

## Shared custom fields (all six packs)

| Field | Record | Type |
|---|---|---|
| Service Address | Deal | Address (can differ from billing) |
| Property Type | Contact | Picklist: single-family / townhome / condo / multi-family / commercial |
| Owner vs Renter | Contact | Picklist |
| Lead Source | Contact | Picklist + UTM text |
| Preferred Contact Channel | Contact | Picklist |
| SMS Marketing Consent | Contact | Checkbox + timestamp + source URL / text |
| Voice / AI-call Consent | Contact | Checkbox + timestamp |
| DNC Flag | Contact | Checkbox |
| Review Requested Date | Contact | Date |
| Review Left | Contact | Checkbox + platform picklist |
| Financing Status | Deal | Picklist: not offered / applied / approved / declined / funded |
| Lender | Deal | Picklist |
| Estimate Amount | Deal | Currency |
| Estimate Sent Date | Deal | Date |
| Lost Reason | Deal | Picklist |
| License # (display in ads / templates) | Company setting | Text |

## Shared ROI drivers (formulas)

- **Missed calls recovered** = calls × missed share × lead share (38%, Invoca) × share lost if unanswered (50% **[assumption]**; no source measures callbacks) × conversion when answered (45%, Invoca) × job value
- **Estimate / proposal follow-up** = extra jobs closed per month × job value
- **Membership / recurring retention** = members × extra renewal rate ÷ 12 × plan value, or churn saves
- **Staff hours** = hours × hourly cost
- **Software consolidation** = vertical CRM replaced (e.g., Steer $189–$629, ZenMaid $19/user)
- Reviews are not given a dollar value. No conversion figure for these trades in the notes.

## Base offer tiers

| Tier | Modules | Job it does |
|---|---|---|
| **Starter** | 1, 2, 3 (AI voice receptionist + missed-call text-back + instant SMS reply to web leads), 4 (review requests), 9 (CSV) | Answer every call and lead |
| **Growth** | Starter + 4 (unsold-estimate drips, reminders, win-back), 5 (CPL / cost per booked job by source), 6 (quote / inspection forms), 7 (appointment windows), FSM webhook sync | Close more of the estimates already written |
| **Complete** | Growth + 8 (memberships / subscriptions / deposits where applicable), back-office agent (claim, permit or job-status updates), financing links, done-for-you campaigns | Run the front office and the second pipeline |

Price benchmarks from the notes:

| Benchmark | Figure | Source |
|---|---|---|
| Field-service flat retainers by ad spend | Solo (≤$5k spend) $400–$1,500/mo; growing ($5k–$15k) $1,750–$4,000; established ($15k–$30k) $2,800–$5,000; regional ($30k–$50k+) $5,000–$15,000+ | SaaS Hero |
| HVAC retainers by revenue | $1M–$3M → $1,000–$2,500/mo; $3M–$6M → $2,500–$5,000; $6M–$10M → $5,000–$8,000 (search summary) | SaaS Hero |
| General local agency | Retainer $1,500–$8,000+/mo; setup $1,000–$5,000; ad-spend markup 20–30%; 6–12 month lock-ins; contractors spend $2,000–$6,000/mo on fees + ads; CPL $40–$150 | Clicks Geek (Feb 2026) |
| Software anchors | GoHighLevel $97 / $297 / $497; Steer (auto) $189 / $479 / $629 (+$100 websites) | GHL; Steer |
| Notes' inference | CRM + AI bundles between GHL's $297–$497 and Steer's $479–$629; all-in HVAC / roofing retainer ~$1,000–$3,000/mo excluding ads; cleaning ~$200–$600/mo | Inference |

## Base AI agent script

**Jobs:**

- Answer 100% of calls, including after hours and peak season.
- Text back missed calls.
- Reply to web leads within a minute.
- Qualify (address, issue, owner vs renter, urgency).
- Book appointment windows or inspections.
- Follow up on open estimates at 24h, 3 days, 7 days, then 30 / 60 / 90 days.
- Send financing links.
- Send job-status updates.
- Request reviews from every customer.

**Must never:**

- Quote "as low as $X/month" or any payment, term or finance charge without the required Reg Z disclosures (APR, repayment terms).
- Call leads with an AI voice without prior express written consent for marketing.
- Promise or offer anything that breaks the industry rules in each file: deductible rebates (roofing), "30% tax credit" for owned systems (solar), implied utility or government affiliation (solar).
- Write or gate reviews.
- Take card numbers. Send a payment link.

## Base compliance flags

| Flag | Rule | Source |
|---|---|---|
| Consent capture | SMS / voice consent with timestamp and source; STOP handling; DNC scrub before any outbound | Notes (all packs) |
| AI outbound voice | AI voices are "artificial voice" under the TCPA (FCC Feb 8, 2024); prior express written consent for telemarketing | Hunton |
| TCPA litigation | 1,052 class actions in H1 2025 vs 539 in H1 2024 (+95.2%); September 2025 filings +283% | TCPAWorld |
| Reviews | FTC rule effective Oct 21, 2024: no fake / AI reviews, no sentiment-conditioned incentives, no suppression; up to $53,088 per violation ([16 CFR 1.98(d)](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-16?part=1&section=1.98)) | FTC; DWT |
| Financing copy | Reg Z trigger terms ("monthly payment", term, finance charge) require APR and repayment disclosures, including in AI-written ads | Wipfli |
| License display | California B&P 7030.5: license number on all ads and commercial vehicles (radio ads under 30s exempt); penalties $100–$5,000 (2020 bulletin). Other states not confirmed | CSLB; Gravel2Gavel |
| Door-to-door | FTC Cooling-Off Rule: home sales $25+ (temporary locations $130+) cancellable until midnight of the 3rd business day, with written notice + 2 cancellation forms. Emergency repairs are exempt, but extra items sold during them are covered | FTC |

Note: the job-estimate notes could not confirm the FTC click-to-cancel status. The membership notes confirm it was vacated July 8, 2025. State auto-renewal laws still apply to memberships and subscriptions.

## Base KPIs

- Call answer rate.
- Booking rate.
- Speed to lead.
- CPL and cost per booked job by source.
- Average ticket.
- Close rate by lead type.
- Unsold-estimate value.
- Recurring members / subscriptions and renewal rate.
- Review count and rating.

## Sources

- https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026
- https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026
- https://hbr.org/2011/03/the-short-life-of-online-sales-leads
- https://www.withorbital.com/servicetitan-customer-landscape-report
- https://www.saashero.net/google-ppc/flat-retainer-marketing-field-service/
- https://www.saashero.net/google-ppc/digital-marketing-field-service-agencies/
- https://clicksgeek.com/lead-generation-service-cost/
- https://www.gohighlevel.com/pricing
- https://steer.io/pricing
- https://huntonak.com/privacy-and-information-security-law/fcc-issues-declaratory-ruling-that-tcpa-applies-to-ai-generated-voice-calls
- https://tcpaworld.com/2025/07/25/midyear-litigation-report-tcpa-class-actions-up-staggering-95-2-from-2024-previously-the-highest-year-on-record/
- https://tcpaworld.com/2025/10/28/woah-tcpa-class-actions-just-spiked-283-in-september-2025-and-this-out-of-control/
- https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials
- https://dwt.com/insights/2024/08/ftc-finalizes-rule-banning-fake-consumer-reviews
- https://www.wipfli.com/insights/articles/fi-understand-triggering-terms-to-keep-your-advertising-in-compliance
- https://cslb.ca.gov/Resources/IndustryBulletins/2020/20-21_Advertising_on_Vehicles.pdf
- https://www.gravel2gavel.com/advertising/
- https://consumer.ftc.gov/articles/buyers-remorse-ftcs-cooling-rule-may-help
- https://www.ftc.gov/legal-library/browse/rules/negative-option-rule
- https://www.lw.com/en/insights/eighth-circuit-vacates-ftc-click-to-cancel-rule


## Corrections (2026-10-07 fact-check)

- "70M+ calls" (Invoca) → 70M+ calls across 10 industries; home services is nine sub-industries within it.
- "66% of callers hang up when nobody answers, and 51% stop after one provider" → removed as a callback rate. Source is a separate Invoca survey (134 US/UK buyers): "51% would stop after one bad experience"; "hang up 66%" has no "unanswered" context.
- Missed-call formula, share lost if unanswered: 51% (Invoca) → 50% [assumption].
- HVAC ~$128 CPL → Google search-ad leads for AC installation and repair, Apr 2024–Mar 2025 (LocaliQ).
- FTC review-rule penalty: ~$52,000 → $53,088 per violation.
