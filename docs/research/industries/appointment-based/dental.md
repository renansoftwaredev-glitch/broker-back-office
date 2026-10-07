# Dental industry pack

Archetype: appointment-based (base pack: [_shared.md](_shared.md)). Build priority: **#5 of 23**. Compliance: **High (HIPAA)**. Integration: **Low difficulty** (NexHealth Synchronizer, Open Dental API).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US establishments | 135,665 offices of dentists (NAICS 621210); 1,028,889 employees (Census CBP 2023) | Cleat (Census aggregator) |
| Industry revenue | $160.3B (2022 Economic Census) | Cleat |
| Dentists | ~200,000 practicing; 16.1% DSO-affiliated in 2024 (7.2% in 2015); by state from 27% (NV, CO) to 2% (HI) | Becker's Dental; ADA News |
| Typical revenue | Owner-dentist gross billings $1,016,790 in 2025 (solo $1,110,690; non-solo $888,780; GP $965,660) | Becker's / ADA HPI |
| Average ticket | Not in the notes | — |
| New-patient value | ~$850 immediate, up to $8,000 lifetime (JustCall, vendor); $700–$1,200 first year (Viva, vendor) | Vendor estimates |
| Access signal | New-patient wait time 18 days (ADA HPI, November reading) | Becker's Dental |
| Software market | US dental PMS $924.04M (2024), projected $1.55B by 2030 | ResearchAndMarkets |

## 2. What they need and why

| Module | Fit | Pain it solves for a dental office |
|---|---|---|
| 1 Core CRM | Core | Treatment plans patients never schedule, and overdue hygiene recalls, sit in the PMS with no follow-up owner. The CRM puts every open plan and every overdue patient in a list someone works. |
| 2 Conversations inbox | Core | Patients text. One inbox for SMS, web chat and social messages means nobody's question waits until tomorrow. |
| 3 AI agents | Core | Offices miss 20–38% of calls (up to 68% at lunch, vendor data), and ~85% of those callers do not try again. The AI receptionist answers every call. The back-office agent preps insurance-verification details for staff. |
| 4 Campaigns | Core | Recall reminders, reactivation of patients gone 12+ months, treatment-plan nudges and review requests run on schedule. |
| 5 Attribution | Core | Offices spend $2,000–$4,000/mo on Google Ads and LSA. The owner sees which channel produced patients who actually showed up. |
| 6 Website + intake | Core (forms) / optional (website) | New-patient forms and insurance details arrive before the visit, not on a clipboard. |
| 7 Calendar | Sync | The PMS stays the schedule. The AI books into it through the sync. |
| 8 Billing | Optional | In-house membership plans for uninsured patients; financing links (CareCredit, Sunbit). |
| 9 Integrations | Core | Recall dates, appointments and treatment plans live in the PMS, so sync is required. |

## 3. Money it saves or earns

One general dental office, single location, using a PMS (Dentrix, Eaglesoft or Open Dental).

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Inbound calls per month | 600 | 600 | assumption |
| Share of calls missed | 20% | 30% | ainora 2026: 20–38% missed (vendor) |
| Share of missed calls that are new-patient inquiries | 10% | 15% | assumption |
| Missed callers who do not call back | 85% | 85% | ainora / Hyperleap: ~85% move on (vendor-repeated, original source unknown) |
| Recovered new-patient calls the AI books | 25% | 35% | assumption |
| First-year value of a new patient | $700 | $850 | Viva: $700–$1,200 first year (vendor); JustCall: ~$850 immediate (vendor) |
| Overdue-recall / inactive patients in the PMS | 800 | 800 | assumption |
| Share reactivated per month | 1% | 1.5% | assumption |
| Value of a returning recall visit | $200 | $300 | assumption (no sourced figure) |
| Front-desk hours saved per month | 20 | 40 | assumption |
| Front-desk cost per hour | $20 | $25 | assumption |
| Software replaced per month | $0 | $199 | Weave Pro from $199/mo (Weave pricing page); $0 if the practice keeps Weave |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Missed calls recovered | calls × missed × new-patient share × no-callback × AI booking rate × first-year value | $1,780 | $6,830 |
| Recall reactivation | inactive patients × reactivation rate × visit value | $1,600 | $3,600 |
| Staff hours saved | hours × hourly cost | $400 | $1,000 |
| Software consolidation | replaced subscription | $0 | $200 |
| **Total per month** | | **$3,780** | **$11,630** |
| Suggested Growth tier price (inference, see §4) | | $1,497 | $1,497 |
| **Net gain per month** | | **$2,283** | **$10,133** |
| Return on Growth price | | 2.5x | 7.8x |

Sanity check: Owner-dentist gross billings averaged about $1.02M in 2025 (Becker's/ADA HPI), about $84,700 a month. The base total is about 14% of that.

- Not counted: no-show reduction (the notes have no dental no-show rate), unscheduled-treatment follow-up (no national stat), reviews (no dental review stat).
- Not used: JustCall's 'up to $8,000 lifetime value' per new patient (vendor). Using it would multiply the missed-call line roughly 10x.
- Vendor-biased: every missed-call input comes from AI-receptionist vendors (ainora, JustCall, Viva, Hyperleap). Read them as directional. A Clerri blog credits '30–40% missed in hours' to ADA HPI, but nobody has verified that attribution.

## 4. Offer tiers

| Tier | Modules | Suggested price (inference) |
|---|---|---|
| Starter | AI voice receptionist + missed-call text-back (3), inbox (2), review requests (4), CRM light (1), CSV import (9) | $497/mo + $1,500 setup |
| Growth | Starter + recall / reactivation / treatment-plan campaigns (4), web chat agent (3), intake forms (6), attribution (5), PMS calendar sync (7) | $1,497/mo + $2,500 setup |
| Complete | Growth + two-way PMS sync via NexHealth or Open Dental (9), back-office agent for insurance prep (3), membership plans and financing links (8), done-for-you campaigns | $2,997/mo + $5,000 setup |

Benchmarks:

- Full-scope dental marketing retainers run **$2,500–$8,000/mo** for one location. Most offices pay $3,500–$5,000, plus $2,000–$4,000 ad spend.
- SEO alone runs $1,000–$2,500/mo.
- Multi-location: $500–$1,000 per location plus a $1,999–$3,500 central retainer.
- DSOs with 25–60 locations pay $12,000–$35,000/mo for SEO.
- Setup fees for comparable healthcare marketing run $1,500–$5,500.

The suggested prices sit below those retainers because they exclude ad management. Price per location for groups.

## 5. Pipelines

- **P1 New Patient:** New Inquiry → Contacted → Insurance Verified → Appointment Booked → Confirmed → New Patient Exam Completed → Treatment Presented → Treatment Scheduled → Treatment Completed → Active Patient (in Recall). Exits: No-Show, Unresponsive, Lost (competitor / price / insurance).
- **P2 Treatment Plan Follow-up (unscheduled treatment):** Plan Presented → Follow-up 1 (48h) → Insurance/Financing Question → Financing Approved → Scheduled → Completed | Declined.
- **P3 Hygiene Recall & Reactivation:** Recall Due → Reminder Sent → Overdue 30d → Overdue 90d → Inactive 12m+ (Reactivation) → Booked → Returned. Fed by PMS sync, never entered by hand.

## 6. Custom fields

Base fields are in `_shared.md`. Dental adds:

| Field | Record | Type |
|---|---|---|
| PMS Patient ID | Contact | Text (sync key) |
| Insurance Carrier | Contact | Dropdown + other |
| Insurance Type | Contact | Dropdown: PPO / HMO / DHMO / Medicaid / none / in-house membership |
| Subscriber / Member ID | Contact | Text (PHI) |
| Guarantor / Family Head | Contact (relation) | Contact relation (one-to-many) |
| Last Hygiene Visit | Contact | Date |
| Next Recall Due | Contact | Date |
| Recall Interval | Contact | Dropdown: 3 / 4 / 6 months |
| Preferred Provider / Hygienist | Contact | Dropdown |
| Unscheduled Treatment Value | Contact | Currency |
| Dental Anxiety | Contact | Boolean |
| In-house Membership Plan | Contact | Dropdown |
| Treatment Category | Deal | Dropdown: implants, clear aligners, crown/bridge, veneers/cosmetic, whitening, perio, emergency, hygiene |
| Treatment Plan Total | Deal | Currency |
| Insurance Estimate | Deal | Currency |
| Patient Portion | Deal | Currency |
| Financing | Deal | Dropdown: CareCredit / Sunbit / in-house / none |
| Plan Presented Date | Deal | Date |
| Phase | Deal | Number |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Dentrix (Henry Schein One) | #1 PMS | Dentrix Ascend data API via the Developer Portal; needs a signed agreement plus SOC 2 Type II and OAuth 2.0 certification | Via NexHealth Synchronizer (Dentrix G6.2+ Tier 1) or direct partnership later |
| Eaglesoft | #2 PMS | Not documented directly in the notes | Via NexHealth Synchronizer (Eaglesoft 18+ Tier 1) |
| Open Dental | #3, growing fast | Open-source; documented REST API, 200+ endpoints (appointments, patients, insurance, providers, operatories, recall, communications) | Build direct; read and write |
| NexHealth Synchronizer | Aggregator | One paid API across Dentrix, Dentrix Enterprise, Eaglesoft, Open Dental, PracticeWorks and 10+ more; read, write, webhooks | Buy it as the default PMS connector |
| PracticeWorks | Smaller PMS | — | Via NexHealth |
| Weave | Patient-communication incumbent (39,625 locations across dental, optometry, vet, medical; end 2025) | Not researched | Coexist or replace. Pro plan from $199/mo is the consolidation target |

Share estimates conflict and are low reliability. iDataLabs puts Dentrix at 19%, Eaglesoft 7% and Open Dental under 5% in one dataset, and 25%, 8% and 7% in a newer one. These count companies detectable online, not practices.

## 8. KPIs for the dashboard

- New patients per month.
- Call answer rate.
- Lead-to-booked %.
- Show rate.
- Case acceptance (% and $).
- Unscheduled treatment ($).
- Hygiene reappointment %.
- Overdue recall count.
- Reactivated patients.
- Production and collections per day.
- Cost per new patient.
- Reviews per month.

Gross hourly billings and gross billings per owner dentist are ADA-tracked benchmarks.

## 9. AI agent scripts

**Chat and voice jobs:**

- Book new-patient exams and emergencies into the PMS.
- Collect insurance carrier, plan type and subscriber details for the back-office agent. The agent checks eligibility; staff confirm coverage.
- Answer "do you take my insurance?" from the office's accepted-plans list.
- Run hygiene recall and reactivation texts.
- Send treatment-plan follow-ups with financing links. Messages are generic, e.g., "your treatment plan," not the procedure.
- Request reviews from every patient.

**Must never:**

- Diagnose, give clinical advice, or say whether a treatment is needed.
- Quote what insurance will pay as fact.
- Put procedure names or PHI in SMS or email.
- Handle a dental trauma without escalation. Facial swelling, knocked-out tooth or uncontrolled bleeding goes straight to staff or to emergency care.
- Take card numbers.
- Call patients with an AI voice without consent.

## 10. Compliance flags

- `hipaa=true`:
  - Run in the healthcare cell.
  - BAAs with SMS, voice, LLM and hosting vendors.
  - PHI fields masked and audit-logged.
  - No PHI in Stripe descriptions, email via SendGrid/Postmark/Resend, or LLM prompts without a BAA.
- `sms_mode`: reminders may use the TCPA healthcare exemption only within its limits:
  - Free to the patient.
  - Non-marketing.
  - ≤160 characters.
  - ≤1 per day and ≤3 per week.
  - Reactivation and promotions need marketing consent.
- `voice_ai_outbound` blocked without consent (FCC Feb 2024).
- California: AB 3030 genAI disclaimers on patient communications with clinical information (start and end of calls). Texas: TRAIGA AI-use disclosure.
- `review_requests` FTC-compliant: everyone asked, no conditioned incentives, no AI or staff reviews.
- DSOs (16.1% of dentists) buy centrally. Expect procurement and security review for groups.

## 11. Gaps

- No dental no-show rate, no national unscheduled-treatment or recall-overdue rate, no dental review stat, and no average ticket in the notes.
- All missed-call stats are vendor figures. The "ADA HPI 30–40%" attribution (Clerri) is unverified.
- No practice-level PMS market share; only technographic estimates.
- Weave's API and GoHighLevel's share in dental were not researched.
- ADA HPI Survey of Dental Practice benchmarks are paywalled.
- No sourced AI voice receptionist pricing specific to dental.
- How owners buy (trade shows, PMS marketplaces, referrals) was not researched.

## 12. Sources

- https://cleat.ai/naics/621210
- https://www.beckersdental.com/?p=19062
- https://adanews.ada.org/new-dentist/2025/november/hpi-more-new-dentists-affiliated-with-dsos/
- https://www.beckersdental.com/?p=25458
- https://beckersdental.com/dentists/39890-new-dental-patient-wait-times-drop-to-lowest-point-since-august.html
- https://www.businesswire.com/news/home/20250623198049/en/U.S.-Dental-Practice-Management-Software-Market-Trends-Analysis-Report-2025-2030-Digital-Technologies-Drive-Growth-with-Key-Focus-on-3D-and-Cloud-Solutions---ResearchAndMarkets.com
- https://ainora.lt/blog/dental-practice-phone-call-statistics-2026
- https://ainora.lt/blog/ai-receptionist-open-dental-integration-guide
- https://resources.voicestack.com/article/why-missed-calls-are-killing-your-dental-practice
- https://justcall.io/blog/missed-dental-calls-ai-receptionist-revenue-loss.html
- https://www.getviva.ai/reduce-missed-calls-dental-practice/
- https://hyperleap.ai/blog/dental-clinics-lose-patients-slow-response
- https://clerri.com/blog/dental-practice-profitability-statistics/
- https://synchronizer.nexhealth.com/
- https://synchronizer.nexhealth.com/supported-systems
- https://siotek.net/resources/dental-practice-management-software-comparison
- https://idatalabs.com/tech/dental-software
- https://supergood.ai/docs/dentrix-api
- https://dev.to/lake22traillady/taming-the-wild-west-of-dental-pms-apis-hgc
- https://www.businesswire.com/news/home/20260218591820/en/Weave-Announces-Fourth-Quarter-and-Full-Year-2025-Financial-Results/
- https://www.getweave.com/pricing/
- https://redefineweb.com/blog/dental-marketing-agency/
- https://rankai.ai/articles/dental-seo-pricing-guide-costs-factors-roi
- https://clicksgeek.com/?p=21294
- https://patientnews.com/article/the-kpis-dentists-should-care-about-but-dont-always-know
- https://www.beckersdental.com/benchmarking/dentists-gross-hourly-billings-up-6
- https://www.accountablehq.com/post/tcpa-healthcare-exemption-explained-rules-examples-and-compliance-tips-for-providers
- https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials
- https://codes.findlaw.com/ca/health-and-safety-code/hsc-sect-1339-75/
