# Auto repair industry pack

Archetype: job / estimate (base pack: [_shared.md](_shared.md)). Build priority: **#12 of 23**. Compliance: **Medium** (California written-estimate and authorization rules). Integration: **Medium** (Shopmonkey API is public and self-serve; Tekmetric is partner-gated and graded F; Mitchell 1 unverified).

In this file, "SMS" in a vendor context means **shop management system**, not text messaging.

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US shops | **Counts conflict:** 176,403 establishments (BLS QCEW, Q4 2025); ~166,000 (Census NAICS 8111); ~227,000 (IBISWorld 2024); 227,418 (Orbital) | Stacker / KEYT; Orbital |
| Structure | 75% single-location; top 10 chains hold ~7% of sites. ~70% independent and 53% under $500K revenue, with most on paper / legacy tools (**Feb 2023, stale**) | Orbital; Contrary Research |
| Typical revenue | Monthly car count: average 118, median 97, top 25% 180 → about $63,000 a month at the median (computed) | Tekmetric Shop Index (search summary, not independently verified) |
| Average ticket | ARO: average $704.25, median $649.88, top 25% $879.38. Parts margin 58% / 56% / 65%. Effective labor rate $134.92 / $134.31 / $154.06 (data through June 2026, 10,000+ shops) | Tekmetric (search summary) |
| Customer lifetime value | Not in the notes. Depends on reminder-driven repeat visits | — |
| Missed calls | Up to 21% of service calls missed; major operators ~11–14%; best locations still ~10%; healthy is 10% or less (sample not disclosed) | Marchex |

## 2. What they need and why

| Module | Fit | Pain it solves for a repair shop |
|---|---|---|
| 1 Core CRM | Core | One customer, several vehicles. The CRM knows each car's mileage, last service and declined work. |
| 2 Conversations inbox | Core | Texting repair orders, inspection photos and approvals is normal now. One inbox for every advisor. |
| 3 AI agents | Core | Up to 21% of calls are missed at peak hours. The AI answers, books, and tells customers whether their car is ready. |
| 4 Campaigns | Core | Declined-work reminders, mileage / date service reminders, win-back of customers gone 6–18 months, reviews. |
| 5 Attribution | Core | Which channel brings cars in the bay, measured by car count and ARO. |
| 6 Website / forms | Optional | Marketing CRMs and shop systems often provide booking widgets. |
| 7 Calendar | Core | Online booking. |
| 8 Billing | Optional | Oil-change / maintenance clubs; fleet billing. |
| 9 Integrations | Core | Tekmetric / Shopmonkey / Mitchell 1 sync for vehicles, ROs and declined work. |

## 3. Money it saves or earns

One independent single-location shop at the Tekmetric median: about 97 cars a month at a ~$650 ARO.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Inbound calls per month | 400 | 400 | assumption |
| Share of calls missed | 11% | 14% | Marchex: major operators miss ~11–14% (up to 21%; ≤10% is healthy) |
| Share of calls that are booking opportunities | 30% | 30% | assumption |
| Unanswered callers who go elsewhere | 50% | 50% | assumption (no source measures callbacks; see [hvac.md](hvac.md) §3) |
| Recovered opportunities the AI books | 40% | 50% | assumption |
| Average repair order | $650 | $704 | Tekmetric Shop Index via search summary: median $649.88, average $704.25 (not independently verified) |
| Declined jobs recaptured per month | 2 | 4 | assumption |
| Average declined job | $300 | $300 | assumption |
| Lapsed customers returning per month (reminders) | 2 | 3 | assumption |
| Advisor hours saved per month | 10 | 20 | assumption |
| Cost per hour | $20 | $25 | assumption |
| Software replaced per month | $189 | $479 | Steer Booking Tool $189; Essentials $479 (campaigns, texting, reminders, reviews) |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Missed calls recovered | calls × missed × opportunity share × lost share × AI booking × ARO | $1,720 | $2,960 |
| Declined-work recapture | recaptured jobs × declined-job value | $600 | $1,200 |
| Service reminders / win-back | returning customers × ARO | $1,300 | $2,110 |
| Staff hours saved | hours × hourly cost | $200 | $500 |
| Software consolidation | replaced subscription | $190 | $480 |
| **Total per month** | | **$4,010** | **$7,250** |
| Suggested Growth tier price (inference, see §4) | | $697 | $697 |
| **Net gain per month** | | **$3,313** | **$6,553** |
| Return on Growth price | | 5.8x | 10.4x |

Sanity check: 97 cars × $650 is about $63,000 a month. The base total is about 12% of that.

- Not counted: online-booking lift, reviews.
- Marchex did not disclose its sample. Tekmetric figures are from a search summary of Tekmetric content.

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price (inference) |
|---|---|---|
| Starter | AI phone answering with RO-status lookups, missed-call text-back, review requests | $297/mo + $500 setup |
| Growth | Starter + declined-work and service-reminder campaigns, online booking, shop-system sync (Shopmonkey first), attribution | $697/mo + $1,000 setup |
| Complete | Growth + fleet-account pipeline, maintenance-club billing, win-back, back-office agent, done-for-you campaigns | $1,297/mo + $2,000 setup |

Benchmarks:

- The owner already compares against **Steer**: Booking Tool $189/mo, Essentials $479/mo (campaigns, two-way texting, reminders, reviews), Ultimate $629/mo (caller ID, call intelligence, AI call summaries), websites +$100/mo.
- No auto-specific agency retainer data was found. General local agency retainers run $1,500–$8,000+/mo.
- Growth is priced just above Steer Essentials because it adds AI answering.

## 5. Pipelines

- **Repair (main):** Inquiry / Appointment Request → Appointment Booked → Vehicle Checked In → Digital Vehicle Inspection Sent → Estimate Sent → Authorized (fully / partially) → In Service → Ready for Pickup → Paid → Review Requested.
- **Declined / Deferred Work:** Declined → Reminder 7d → 30d → 90d → Rebooked.
- **Service Reminders:** oil / maintenance due by date or mileage → Reminder → Booked.
- **Lapsed Customer Win-back:** no visit in 6 / 12 / 18 months → Offer → Returned.
- **Fleet Accounts:** Prospect → Terms → Active Account.

## 6. Custom fields

Base fields are in `_shared.md`. **Vehicle = custom object (one customer to many vehicles).**

| Field | Record | Type |
|---|---|---|
| Vehicle Year / Make / Model | Vehicle | Picklists |
| VIN | Vehicle | Text (17-character validation) |
| License Plate | Vehicle | Text |
| Mileage at Last Visit | Vehicle | Number |
| Last Service Date | Vehicle | Date |
| Next Service Due (date / mileage) | Vehicle | Date / number |
| Declined Services | Vehicle / Deal | Multi-line text + amount (currency) |
| Repair Order # | Deal | Text |
| Fleet Account | Contact | Checkbox |
| Preferred Advisor | Contact | User lookup |
| Authorization Log (CA) | Deal | File / SMS approval record |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Mitchell 1 (Snap-on) | Incumbent installed base | Not verified | CSV; verify |
| Tekmetric | Fastest-growing cloud shop system: 14,000+ US shops (Orbital, June 2026); "more than 15,000" (Tekmetric / MOTOR, July 2026). "Most installs are a Mitchell 1 replacement" | Partner-gated: paid subscription + manual approval (2–3 weeks); OAuth client credentials; gated docs; 25 records per query; customers / vehicles, ROs, inventory, appointments, payments. Graded F | Apply early; slow paginated sync |
| Shopmonkey | Modern swap; 5,000+ customers (**Dec 2022, stale**) | **Public self-serve** REST v3 with Bearer key; 50+ resources (work orders, customers, vehicles, invoices, appointments) plus webhooks | Build first; two-way |
| AutoLeap | Modern swap | Not verified | Verify |
| Steer (marketing CRM) | Competitor / incumbent | Connects with 40+ shop systems | Replace; migrate contacts by CSV |

## 8. KPIs for the dashboard

- Call answer rate (healthy ≤10% missed).
- Appointments booked online.
- Car count (median 97).
- ARO (median ~$650).
- Parts margin.
- Effective labor rate.
- Declined-work $ and recapture %.
- Returning-customer %.
- Reminder-to-booking conversion.
- Reviews.

## 9. AI agent scripts

**Auto-specific jobs:**

- Answer peak-hour calls.
- Book appointments.
- Tell customers their vehicle's status from the RO.
- Send the digital inspection and estimate link and record the customer's approval.
- Remind customers of declined work at 7 / 30 / 90 days.
- Send mileage / date service reminders.
- Win back lapsed customers.
- Request reviews.

**Must never:**

- Diagnose a vehicle or quote a repair not on the advisor's estimate.
- Treat silence or a vague reply as authorization for added work. California requires written authorization, and further authorization when more work is found.
- Take card numbers.
- Send marketing offers to contacts who gave only service-reminder consent.

## 10. Compliance flags

- **California B&P 9884.9** (enforced by BAR):
  - Written estimate and customer authorization before work.
  - Further authorization for additional work.
  - Estimates itemize parts and labor and show the shop's BAR registration number.
  - Store SMS approval logs as the authorization record.
- Service reminders are arguably informational. Marketing campaigns (specials, win-back offers) need marketing consent.
- TCPA and 10DLC basics; FTC review rule.
- Estimate laws outside California were not researched.

## 11. Gaps

- Shop counts conflict (166k–227k).
- Tekmetric benchmarks come from a search summary, not independently verified.
- No auto customer LTV.
- No estimate authorization (close) rate.
- No auto agency retainer data.
- Mitchell 1 and AutoLeap APIs were not verified.
- Shopmonkey's customer count is from 2022.
- Estimate and authorization laws outside California were not researched.

## 12. Sources

- https://keyt.com/stacker-autos-transportation/2026/08/25/states-with-the-most-auto-repair-shops-per-capita/
- https://www.withorbital.com/data/how-many-auto-repair-shops-in-the-us/
- https://research.contrary.com/company/shopmonkey
- https://www.tekmetric.com/post/the-numbers-that-drive-auto-repair-shop-performance
- https://www.motor.com/2026/07/tekmetric-launches-free-shop-benchmarking-tool/
- https://www.marchex.com/up-to-21-percent-of-automotive-service-customer-calls-go-unanswered-creating-significant-revenue-leakage/
- https://www.withorbital.com/data/software/tekmetric/
- https://www.withorbital.com/data/software/mitchell1/
- https://supergood.ai/api-report-card/tekmetric
- https://supergood.ai/docs/shopmonkey-api
- https://steer.io/pricing
- https://help.steercrm.com/knowledge/connecting-your-shop-management-system-to-autoops
- https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026
- https://terms.law/Demand-Letters/Consumer/california-auto-repair-fraud-demand.html
- https://dcba.lacounty.gov/portfolio/car-repairs/
- https://clicksgeek.com/lead-generation-service-cost/


## Corrections (2026-10-07 fact-check)

- §3 unanswered callers who go elsewhere: 51% (Invoca home-services survey) → 50% [assumption].
- §3 recomputed: missed calls recovered $1,750 / $3,020 → $1,720 / $2,960 (400 × 11% × 30% × 50% × 40% × $650 = $1,716; 400 × 14% × 30% × 50% × 50% × $704 = $2,957).
- §3 total per month $4,040 / $7,310 → $4,010 / $7,250; net gain $3,343 / $6,613 → $3,313 / $6,553; return on Growth price 5.8x / 10.5x → 5.8x / 10.4x.
