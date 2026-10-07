# Appointment-based base pack (shared by dental, med spa, chiro/PT, salon/barber, veterinary)

Each industry file in this folder lists only what differs from this base. Everything here is configuration, not code. Stage names, field lists and module calls are design proposals built from the research notes, not industry standards. The notes found no standard taxonomy.

## The shared business model

All five industries run the same front half:

**lead → contact → booking → confirmation → show → first purchase → rebook / recall → review**

They differ in what happens after the first visit:

| Industry | Post-visit money engine |
|---|---|
| Dental | Treatment plan follow-up + hygiene recall |
| Med spa | Consult → treatment → package / membership |
| Chiro / PT | Care plan / plan of care adherence |
| Salon / barber | Rebooking interval |
| Vet | Per-pet preventive reminders |

Each industry needs a **second pipeline for recall, rebooking or reactivation**. In most cases that pipeline earns more than the new-lead pipeline.

## Base pipelines

1. **New client / patient:** New Inquiry → Contacted → Appointment Booked → Confirmed → Showed / Completed → (industry conversion stages) → Active. Exit stages: No-Show, Unresponsive, Lost (with reason).
2. **Retention loop:** Due (computed from last visit + interval) → Reminder Sent → Overdue / At Risk → Lapsed → Win-back → Returned | Churned. Feed this pipeline from the system-of-record sync. Staff should not enter it by hand.
3. **High-value follow-up:** Quote / Plan Presented → Follow-up → Financing or Question → Scheduled → Completed | Declined (dental treatment plans, med spa consults, vet estimates, salon high-ticket consults).

## Base module fit

| Module | Base call | Why |
|---|---|---|
| 1 Core CRM | Core | Contacts, the retention loop and the high-value follow-up pipeline |
| 2 Conversations inbox | Core | SMS is the main client channel; IG/FB DMs are a major lead source in med spa and salon |
| 3 AI agents | Core | Missed calls are the most-cited pain in dental, vet and chiro |
| 4 Campaigns | Core | Recall, rebook nudges, reactivation, review requests |
| 5 Attribution | Core where ad spend is high (dental, med spa, chiro); optional elsewhere | Dental practices spend $2,000–$4,000/mo on Google Ads and LSA on top of agency fees |
| 6 Website + intake | Core for healthcare and vet intake; optional for salon | Intake, consent and records-request forms |
| 7 Calendar | **Sync, not replace** | The PMS / PIMS / booking system stays the system of record |
| 8 Billing | Core only for med spa and cash/wellness chiro | Memberships, packages, deposits |
| 9 Integrations | Core in all five | Recall dates, appointments and patient records live in the PMS / PIMS / booking tool |

## Shared pain points (all five)

1. Missed calls: dental 20–38%, vet 25–30% (both vendor figures).
2. No-shows and cancellations: PT 15–31%, vet 10–15%, salons ~20% without reminders.
3. Slow lead response.
4. Recall, rebook and retention gaps.
5. Too few reviews.

Most of these numbers come from vendor blogs. Treat them as directional. No association-grade missed-call data was found for any vertical.

## Shared custom fields

| Field | Record | Type |
|---|---|---|
| System-of-record ID (PMS / PIMS / booking client ID) | Contact | Text (sync key) |
| Client status | Contact | Dropdown: new / active / inactive / archived |
| Lead source | Contact | Dropdown |
| Preferred provider / staff | Contact | Dropdown or user lookup |
| Preferred channel / language | Contact | Dropdown |
| Last visit | Contact | Date (synced) |
| Next due | Contact | Date (computed: last visit + interval) |
| Usual interval | Contact | Number (days) or dropdown |
| Birthday | Contact | Date |
| Card on file | Contact | Boolean |
| SMS consent: transactional | Contact | Boolean + timestamp + source |
| SMS consent: marketing | Contact | Boolean + timestamp + source + wording |
| Voice / AI-call consent | Contact | Boolean + timestamp |
| Review requested / review left | Contact | Date / boolean + platform |
| Plan / quote value | Deal | Currency |
| Plan presented date | Deal | Date |
| Financing | Deal | Dropdown |
| Objection / lost reason | Deal | Dropdown |

Platform requirements these packs surface:

- Custom objects with **one-to-many relations**: Pet → Owner (vet), Patient → Guarantor/Family (dental).
- Field-level **PHI flags**: mask in the UI and in exports, keep out of SMS bodies and LLM context, audit access.
- **Computed date fields**: next due; chiro PI solicitation hold.
- Recall / rebook pipelines fed by sync.
- CSV import as the universal migration fallback.

## Shared ROI drivers (formulas used in each industry file)

- **Missed calls recovered** = inbound calls × missed share × share that are new clients × share who don't call back × share the AI books × value per new client
- **No-show reduction** = appointments × no-show rate × reduction × ticket
- **Reactivation / win-back** = lapsed clients × monthly reactivation rate × visit value
- **Staff hours saved** = hours × hourly cost
- **Software consolidation** = subscription replaced (only where the notes give a price, e.g., Weave from $199/mo)
- Reviews are not given a dollar value in this archetype. The notes have no conversion figure for these industries.

## Base offer tiers

| Tier | Modules | Job it does |
|---|---|---|
| **Starter** | 1 (light), 2, 3 (AI voice receptionist + missed-call text-back), 4 (review requests only), 9 (CSV import) | Stop losing callers |
| **Growth** | Starter + 3 (text/web chat agent), 4 (recall, rebook and reactivation campaigns), 5, 6 (intake forms), 7 (calendar sync) | Fill the schedule and bring lapsed clients back |
| **Complete** | Growth + 8 (memberships, packages, deposits), 9 (two-way PMS / booking sync), 3 (back-office agent), done-for-you campaigns | Run the whole front office |

Price benchmarks from the notes:

| Benchmark | Figure | Source |
|---|---|---|
| Dental full-scope retainer, one location | $2,500–$8,000/mo; most $3,500–$5,000, plus $2,000–$4,000 ad spend | Redefine Web |
| Dental multi-location | $500–$1,000 per location + $1,999–$3,500 central retainer | Redefine Web / RankAI |
| Healthcare marketing setup fee | $1,500–$5,500 one-time | ClicksGeek |
| Med spa program | $2,500–$8,500/mo (Redefine Web) **vs** $1,200–$6,500/mo (Search Sherpa): sources conflict | Redefine Web; Search Sherpa |
| Chiro | $1,500–$8,000/mo; most single clinics $1,000–$2,500; budget from $749 | WebTonic; Search Sherpa; Perfect Patients |
| Salon, vet | No sourced agency pricing | — |
| AI voice agent packages | Starter receptionist $1,500–$2,500 setup + $300–$450/mo; booking agent $2,500–$4,000 + $450–$650/mo; full front desk $4,000–$5,000 + $650–$800/mo | Ciela AI (vendor) |
| Self-serve AI receptionists | $25–$899/mo; setup $0–$499 | [AgentZap](https://agentzap.ai/blog/ai-receptionist-pricing-complete-cost-guide-2025) (vendor); Ringly and AIRA figures not rechecked |

Per-location pricing is standard in multi-location dental and should apply across these packs.

## Base AI agent script

**Jobs (chat and voice):**

- Answer every call, including after hours and during lunch peaks.
- Text back missed calls within a minute.
- Book, reschedule and confirm appointments into the system of record.
- Answer FAQs: hours, location, services, price ranges, payment and insurance or financing options.
- Send intake forms.
- Run recall and rebook nudges.
- Send review requests to every client after a visit.
- Hand off to staff with a summary.

**Must never:**

- Give medical, dental or veterinary advice, diagnose, or triage. Escalate emergencies to a human or to the ER / emergency clinic.
- Put PHI in SMS or email bodies. Write "You have an appointment tomorrow at 2pm," not the procedure.
- Take card numbers by voice or chat. Send a Stripe payment link instead.
- Place outbound AI calls without a consent record.
- Write, edit or filter reviews, or offer incentives tied to positive reviews.
- Promise results ("guaranteed", typical-result claims) or use before/after photos without photo consent.

**Opening line (all tenants):** the platform default AI + recording disclosure (see cross-cutting/compliance-and-hosting.md §5). Healthcare tenants in California repeat the AI disclaimer at the end of calls with clinical content (AB 3030).

## Base compliance flags

| Flag | Applies to | Rule |
|---|---|---|
| `hipaa=true` | Dental, med spa (medical services), chiro, PT | BAAs with SMS, voice, LLM and hosting vendors. Run in the healthcare cell. No PHI in Stripe, SendGrid, Postmark or Resend |
| `sms_mode` transactional vs marketing | All | The TCPA healthcare exemption covers HIPAA providers only, and only if messages are free, non-marketing, ≤160 characters, ≤1/day and ≤3/week. Adding a promotion removes the exemption, so the campaign builder must block promo content in reminder templates |
| `voice_ai_outbound` | All | Blocked without a consent record (FCC Feb 8, 2024: AI voices are "artificial voice") |
| `review_requests` | All | Send to everyone; no sentiment-conditioned incentives; no AI or staff-written reviews (FTC rule effective Oct 21, 2024; penalties up to $53,088 per violation, [16 CFR 1.98(d)](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-16?part=1&section=1.98)) |
| `before_after_media` | Med spa, salon | Photo consent required; typical-results disclaimer attached (FTC Endorsement Guides 2023) |
| Consent record | All | Store timestamp, source, disclosures, IP/device and staff/user ID |

Not researched in the appointment notes: state call-recording consent, A2P 10DLC, the HIPAA Security Rule update, state corporate-practice-of-medicine rules beyond Texas, and board rules on testimonials. See cross-cutting/compliance-and-hosting.md for the platform-level answers.

## Base KPIs

New clients per month; call answer rate; lead-to-booked %; show rate; rebook / retention rate; average ticket; reactivated clients; reviews per month; cost per new client (where ads run).

## Integration approach

The calendar syncs; it does not replace. Integration access, from easiest to hardest:

1. **Dental:** NexHealth Synchronizer (one paid API across 15+ PMSs) plus Open Dental's open REST API.
2. **Med spa / salon:** Mindbody public API (per-site activation); Boulevard API is Enterprise-only (Core and Premier get Zapier/Make); others unverified.
3. **Chiro / PT:** Jane is vetted-partner only with no webhooks; WebPT and ChiroTouch are unverified.
4. **Vet:** IDEXX partner review and 24–72h batch refresh.

## Pack switches (one pack, several modes)

- **Chiro vs PT:** payer model (cash/wellness vs insurance/plan of care).
- **Salon vs barber:** booth-renter mode (whose client is this?) and walk-in queue.
- **Med spa:** medical vs non-medical services toggle that sets the HIPAA flags.

## Competitive position

Incumbents already cover reminders, two-way texting and basic AI reception:

- Weave: 39,625 locations at end of 2025.
- NexHealth.
- Mindbody Messenger[ai].
- Zenoti HyperConnect.
- Vagaro's built-in reminders.

Do not sell on reminders alone. Sell on:

- Cross-channel lead capture.
- AI agents across every inbox.
- Attribution.
- AI campaign building.
- Follow-up pipelines for treatment plans, consults and estimates, which PMS and booking tools handle poorly.

## Sources

- https://synchronizer.nexhealth.com/supported-systems
- https://www.businesswire.com/news/home/20260218591820/en/Weave-Announces-Fourth-Quarter-and-Full-Year-2025-Financial-Results/
- https://redefineweb.com/blog/dental-marketing-agency/
- https://rankai.ai/articles/dental-seo-pricing-guide-costs-factors-roi
- https://clicksgeek.com/?p=21294
- https://redefineweb.com/blog/med-spa-seo-pricing/
- https://thesearchsherpa.com/?p=1840
- https://www.webtonic.io/blog/best-chiropractic-marketing-companies
- https://thesearchsherpa.com/?p=2242
- https://www.perfectpatients.com/?p=17482
- https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent
- https://agentzap.ai/blog/ai-receptionist-pricing-complete-cost-guide-2025
- https://www.accountablehq.com/post/tcpa-healthcare-exemption-explained-rules-examples-and-compliance-tips-for-providers
- https://www.tratta.io/blog/tcpa-healthcare-exemption-rules
- https://www.orrick.com/en/Insights/2024/02/Did-the-FCC-Really-Ban-AI-Generated-Voice-Calls-No-But-Restrictions-Apply
- https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials
- https://djholtlaw.com/medspa-compliance-2025-your-essential-guide-to-avoiding-costly-penalties/
- https://supergood.ai/api-report-card/jane-app
- https://supergood.ai/api-report-card/idexx-cornerstone
- https://supergood.ai/api-report-card/boulevard
- https://codes.findlaw.com/ca/health-and-safety-code/hsc-sect-1339-75/


## Corrections (2026-10-07 fact-check)

- Self-serve AI receptionists: $25–$300/mo → $25–$899/mo (AgentZap, vendor).
- FTC review-rule penalty: ~$52,000 → $53,088 per violation.
