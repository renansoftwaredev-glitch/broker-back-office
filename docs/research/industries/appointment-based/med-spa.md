# Med spa / aesthetics industry pack

Archetype: appointment-based (base pack: [_shared.md](_shared.md)). Build priority: **#4 of 23**. Compliance: **High** (HIPAA when medical services are offered; photo consent; advertising rules). Integration: **Medium** (Boulevard API is Enterprise-only; Mindbody needs per-site activation).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US med spas | 10,488 in 2023 (8,899 in 2022). 81% single-location. **Pre-2024 data.** The April 2026 AmSpa report is paid ($995) and its figures are not public | AmSpa |
| Industry size | Over $17B, growing more than $1B a year (2023 data) | AmSpa |
| Growth | 18% center growth in 2025 on Zenoti's platform | Zenoti (vendor) |
| Typical revenue | $1,398,833 average in 2023 (up from $1,307,587 in 2022) | AmSpa 2024 report |
| Average ticket | Median $216; 75th percentile $346; top 10% $484 (2025) | Zenoti (vendor; customers skew larger) |
| Client lifetime value | 12-month LTV: median $1,800, 75th percentile $3,500, 90th $5,200 | WebTonic (aggregator; unverified) |
| Trend | New-client visits −11% and existing-client visits −2% in 2025; same-store revenue +2%; membership sales +13% | Zenoti |

## 2. What they need and why

| Module | Fit | Pain it solves for a med spa |
|---|---|---|
| 1 Core CRM | Core | The consult pipeline is the main revenue engine. Every consult that does not book a treatment is money left behind, and the CRM tracks each one to a decision. |
| 2 Conversations inbox | Core | Instagram and Facebook DMs are a major lead source. DMs, texts and web chat in one place stop leads going cold in a phone app. |
| 3 AI agents | Core | Speed wins. Sites with high AI-booking adoption captured 27% of new clients vs 10% for low-adoption sites (Zenoti). The chat agent books consults from DMs 24/7. The voice agent answers calls. |
| 4 Campaigns | Core | Clients rebooked only once cancel 37% of appointments vs 4% after two or more rebooks. Cadence reminders, win-back and review requests close that gap. |
| 5 Attribution | Core | Paid social and search drive leads. The owner sees cost per consult and per treated client, not just clicks. |
| 6 Website + intake | Core | Landing pages per treatment, intake and consent forms before the visit. |
| 7 Calendar | Optional / sync | May replace booking for consults. Otherwise syncs with Boulevard, Zenoti or Mindbody. |
| 8 Billing | Core | Memberships, packages and consult deposits. Membership sales grew 13% in 2025. Deposits cut no-shows (−45% in salon data). |
| 9 Integrations | Core | Booking-system sync for treatments, last visit and packages. |

## 3. Money it saves or earns

One single-location med spa (81% of med spas are single-location, AmSpa) using Boulevard, Zenoti, Mindbody or Vagaro for booking.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Annual revenue | $1,398,833 | $1,398,833 | AmSpa 2024 report, 2023 average ($1,398,833; pre-2024 data) |
| Extra annual sales growth from AI booking and instant replies | 1% | 4% | Zenoti 2025: AI-booking users grew sales 5% vs 1% for non-users (vendor platform data). Conservative = 1 point (assumption) |
| Consults + treatments booked per month | 300 | 300 | assumption |
| No-show rate | 5% | 10% | assumption (no med-spa no-show rate in the notes) |
| No-show reduction from reminders / deposits | 35% | 45% | SchedulingKit (salon data, aggregator): SMS reminders −35%; deposits −45% |
| Average ticket | $216 | $216 | Zenoti 2025 median ticket (vendor platform data) |
| Lapsed clients (past their treatment interval) | 400 | 400 | assumption |
| Share won back per month | 1% | 2% | assumption |
| Front-desk hours saved per month | 20 | 40 | assumption |
| Front-desk cost per hour | $20 | $25 | assumption |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Faster lead response / AI booking | annual revenue × extra growth ÷ 12 | $1,170 | $4,660 |
| No-show reduction | appointments × no-show rate × reduction × ticket | $1,130 | $2,920 |
| Win-back of lapsed clients | lapsed clients × win-back rate × ticket | $860 | $1,730 |
| Staff hours saved | hours × hourly cost | $400 | $1,000 |
| **Total per month** | | **$3,560** | **$10,310** |
| Suggested Growth tier price (inference, see §4) | | $1,497 | $1,497 |
| **Net gain per month** | | **$2,063** | **$8,813** |
| Return on Growth price | | 2.4x | 6.9x |

Sanity check: AmSpa 2023 average revenue is about $116,600 a month. The base total is about 9% of that.

- Not counted: membership upsell (the 'members spend 2.5x' claim is unverified), software consolidation (the notes give no med-spa tool prices), reviews.
- Overlap risk: Zenoti's 5% vs 1% sales growth already includes some of the no-show and win-back effects. Do not stack all lines in a sales pitch without saying so.
- Vendor-biased: Zenoti's benchmarks come from its own customers, who skew larger and multi-location. SchedulingKit is an aggregator, and its no-show figures are salon data.

## 4. Offer tiers

| Tier | Modules | Suggested price (inference) |
|---|---|---|
| Starter | DM / web chat + voice agent (3), inbox (2), review requests (4), CRM light (1), CSV import (9) | $497/mo + $1,500 setup |
| Growth | Starter + consult pipeline and cadence / win-back campaigns (4), treatment landing pages and consent forms (6), attribution (5), consult booking (7) | $1,497/mo + $2,500 setup |
| Complete | Growth + memberships, packages and deposits on Stripe (8), booking-system sync (9), back-office agent (3), done-for-you campaigns | $2,997/mo + $5,000 setup |

Benchmarks:

- A working med spa marketing program costs **$2,500–$8,500/mo** per Redefine Web. Search Sherpa puts it at **$1,200–$6,500/mo**. The sources conflict.
- Single-location SEO runs $1,500–$3,500/mo plus a 90-day rollout fee of $6,000–$12,000.
- AI voice packages run $1,500–$5,000 setup plus $300–$800/mo (Ciela, vendor).

## 5. Pipelines

- **P1 Consult-to-Treatment:** New Lead (ad / form / DM) → Engaged → Consult Booked (deposit) → Consult Showed → Treatment Plan Quoted → First Treatment Booked → Treated → Package / Membership Sold. Exits: No-Show, Price Objection, Not a Candidate.
- **P2 Treatment Cadence / Rebook:** Due for Touch-up → Reminder Sent → Rebooked → Lapsed (past interval + 60d) → Win-back Offer → Returned | Churned. Each clinic sets its own intervals per treatment. The notes have no sourced re-treatment intervals.
- **P3 Membership Lifecycle:** Active → Payment Failed → Paused → Cancelled → Win-back.

## 6. Custom fields

Base fields are in `_shared.md`. Med spa adds:

| Field | Record | Type |
|---|---|---|
| Treatment Interests | Contact | Multi-select: neurotoxin, filler, laser hair removal, resurfacing/laser, microneedling, body contouring, weight loss/GLP-1, IV therapy, hormone, facials |
| Last Treatment Date / Type | Contact | Date / dropdown |
| Next Due Date | Contact | Date (computed) |
| Last Neurotoxin Units | Contact | Number (PHI) |
| Membership Tier | Contact | Dropdown |
| Package Sessions Remaining | Contact | Number |
| Medical Clearance / GFE Date | Contact | Date |
| Consent on File | Contact | Boolean + date |
| Photo Consent | Contact | Boolean |
| Contraindication Flag | Contact | Boolean (PHI) |
| Fitzpatrick Skin Type | Contact | Dropdown (PHI) |
| Treatment Plan Value | Deal | Currency |
| Consult Date | Deal | Date |
| Deposit Amount | Deal | Currency |
| Objection | Deal | Dropdown: price / fear / timing / candidacy |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Boulevard | High-end single location / small chains; 5,000+ businesses | Client API, Admin API (GraphQL) and webhooks. Version 2026-06 adds OAuth apps with scopes. **Enterprise tier only** | Enterprise: direct API. Core / Premier: Zapier or Make connectors, plus CSV |
| Zenoti | Multi-location; sells HyperConnect AI concierge | Not verified | CSV; verify developer portal |
| Mindbody / Booker | Wide use; includes Messenger[ai] AI receptionist | Public API; per-site activation code; clients, staff, schedules, sales | Direct API after owner activation |
| Vagaro, Mangomint, Fresha, Square Appointments | Common | Not verified | CSV; verify |
| Med-spa EMRs (Aesthetic Record, PatientNow, Moxie) | Used for charting | No data found | Not researched |

## 8. KPIs for the dashboard

- Leads by source and cost per lead.
- Consult booked / showed / converted %.
- Average ticket (median $216; top 10% $484).
- Provider utilization (median 38%; top 10% 80%).
- Rebook rate and rebook depth.
- Active members and membership MRR; churned members.
- 12-month client LTV.
- ROAS.
- New vs existing client visits.

## 9. AI agent scripts

**Chat and voice jobs:**

- Reply to DMs, form fills and calls within a minute.
- Answer price-range and treatment-availability questions from the clinic's menu.
- Book consults with a Stripe deposit link.
- Send intake and consent forms.
- Run cadence reminders (clinic-set intervals) and lapsed-client win-back offers.
- Explain membership and package terms.
- Send review requests to every client.

**Must never:**

- Decide candidacy, give medical advice, or discuss dosing (neurotoxin units, GLP-1, hormones). Those go to a licensed provider.
- Promise results or describe typical outcomes without the clinic's approved disclaimer.
- Send or post before/after photos for anyone without photo consent on file.
- Put treatment details in SMS or email.
- Take card numbers by voice or chat.

## 10. Compliance flags

- `hipaa` follows the medical-services toggle:
  - Medical services (injectables, laser, GLP-1, IV) → healthcare cell and BAAs.
  - Cash-only med spas may not be HIPAA covered entities (inference; confirm with counsel), but apply HIPAA controls to any treatment data. They can also fall under Washington's My Health My Data Act.
- `before_after_media`:
  - Identifiable photos or videos used in marketing need HIPAA authorization.
  - Photos must not be altered.
  - Consent withdrawal must remove the image everywhere.
  - Visuals must show typical results or disclose them (FTC Endorsement Guides, 2023).
- **Texas HB 3749 ("Jenifer's Law", effective Sept 1, 2025):** elective IV therapy outside physician offices may be given only by physicians, PAs, APRNs or RNs under physician supervision. Booking rules must assign IV therapy only to licensed providers in Texas.
- TCPA:
  - Transactional reminders are separate from marketing (memberships, promos).
  - Outbound AI voice is blocked without consent.
- FTC Consumer Reviews Rule.
- California AB 3030 disclaimers for genAI messages with clinical information.

## 11. Gaps

- No current (2024+) public AmSpa establishment count or revenue figures.
- No med-spa no-show rate, no missed-call rate, no sourced re-treatment intervals.
- The "members spend 2.5x" claim did not appear on Zenoti's fetched page; it is unverified.
- API details for Zenoti, Vagaro, Square and Fresha are unverified.
- No data on med-spa EMRs or on GoHighLevel's share in med spa.
- State corporate-practice-of-medicine and ownership rules beyond Texas were not researched.
- How owners buy was not researched.

## 12. Sources

- https://www.americanmedspa.org/blog/2024-medical-spa-state-of-the-industry-executive-report-recap
- https://www.americanmedspa.org/med-spa-statistics
- https://zenoti.com/thecheckin/medspa-trends-2026
- https://www.zenoti.com/beauty-and-wellness-benchmark-report-2026-medspa-edition
- https://www.webtonic.io/blog/med-spa-aesthetics-lifecycle-and-retention-marketing-statistics
- https://supergood.ai/api-report-card/boulevard
- https://www.joinblvd.com/blog/all-about-APIs
- https://www.usecarly.com/blog/boulevard-ai/
- https://www.mindbodyonline.com/es-es/node/4140
- https://schedulingkit.com/hub/industry-guides/salon-industry-scheduling-statistics
- https://redefineweb.com/blog/med-spa-seo-pricing/
- https://thesearchsherpa.com/?p=1840
- https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent
- https://djholtlaw.com/medspa-compliance-2025-your-essential-guide-to-avoiding-costly-penalties/
- https://quickreads.ext.katten.com/post/102lvv0/med-spas-at-the-intersection-of-beauty-wellness-and-law
- https://www.zenoti.com/medspa-marketing-guide
- https://capitol.texas.gov/tlodocs/89R/analysis/html/HB03749H.htm
- https://www.polsinelli.com/publications/new-texas-iv-therapy-law
- https://natlawreview.com/article/needle-little-regulation-what-texass-new-iv-therapy-law-really-says
- https://www.atg.wa.gov/protecting-washingtonians-personal-health-data-and-privacy
- https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials
- https://codes.findlaw.com/ca/health-and-safety-code/hsc-sect-1339-75/
