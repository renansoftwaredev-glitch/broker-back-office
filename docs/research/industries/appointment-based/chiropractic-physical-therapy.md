# Chiropractic + physical therapy industry pack

Archetype: appointment-based (base pack: [_shared.md](_shared.md)). Build priority: **#9 of 23**. Compliance: **High** (HIPAA, plus state bans on soliciting accident victims). Integration: **High difficulty** (Jane is partner-only with no webhooks; WebPT and ChiroTouch APIs were not found).

One pack with a **payer-model switch**:

- **Chiro mode:** cash/wellness, marketing-driven.
- **PT mode:** insurance/referral, plan of care.

## 1. Snapshot

| Item | Chiro | PT | Source |
|---|---|---|---|
| US businesses | 65,850 chiro businesses in 2025 (+0.6%); 182,565 employed. About 61,200 chiropractors employed (BLS May 2023, pre-2024) | ~39,000 outpatient clinics (June 2026); 82% (~32,000) independent or groups under 25 clinics; top 10 chains hold 17%. APTA 2024 sizing: 38,000–40,000 | IBISWorld; MasterMind Behavior; Orbital |
| Typical revenue | $450,425 collections a year (Chiropractic Economics 28th survey; year not stated) | Not in the notes. Medicare fee cuts since 2021 squeeze independents | Search Sherpa; Orbital |
| Average ticket | The Joint: $55 per visit, $499 for 20 visits | Not in the notes | Search Sherpa |
| Funnel | ~7 new patients a week; patient visit average (PVA) about 12 | ~11 appointments per PT per day (WebPT survey, ~6,000 PTs) | Search Sherpa; Planet C1; Curogram |
| Lifetime value | ~$1,240 collections per new patient. LTV $1,000–$1,800 in smaller markets and $1,500–$3,000 in major metros. Commercial target above $1,650 | Not in the notes | Search Sherpa; Lifted Logic; Pulse RevOps |

## 2. What they need and why

| Module | Fit | Pain it solves |
|---|---|---|
| 1 Core CRM | Core | A care plan is a promise of 12+ visits. The CRM tracks who accepted, who is drifting and who dropped. |
| 2 Conversations inbox | Core | Patients reschedule by text. Every message in one place means fewer missed visits. |
| 3 AI agents | Core | Answers new-patient calls while the doctor is adjusting. In PT, collects benefits and authorization details at intake. |
| 4 Campaigns | Core | About 20% of PT patients drop out within three visits and 70% never finish the plan (WebPT). Dropout-rescue, reactivation and review campaigns attack that. |
| 5 Attribution | Core (chiro) / optional (PT) | Chiro buys ads; PT is referral-driven, so PT tracks referral sources instead. |
| 6 Website + intake | Core | Intake, consent and personal-injury (PI) forms before the first visit. |
| 7 Calendar | Sync | The EHR stays the schedule. Cash chiro clinics may book natively. |
| 8 Billing | Core (chiro cash/wellness) / optional (PT) | Wellness memberships and prepaid packages (e.g., The Joint's $499 for 20 visits). |
| 9 Integrations | Core | Visits, plans of care and authorizations live in the EHR. |

## 3. Money it saves or earns

One chiropractic clinic at survey averages: about 7 new patients a week, about 12 visits per patient, about $450k collections a year. PT clinics add the plan-of-care line shown below the total.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Patient visits per month | 364 | 364 | Chiropractic Economics 28th survey via Search Sherpa (7 new patients/week) × PVA ≈ 12 (Planet C1); derived |
| No-show rate | 10% | 15% | Kemtai: PT no-shows 15–31% (vendor blog); Pulse RevOps: above 10% needs action. Conservative 10% (assumption) |
| No-show reduction from automated outreach | 20% | 40.5% | Conservative assumption; base = Healthwell PT −40.5% with Penciled (vendor case study) |
| Revenue per visit | $55 | $103 | The Joint $55/visit (Search Sherpa); $103 = $450,425 collections ÷ 4,368 visits (derived) |
| Extra new patients per month from answered calls and instant replies | 1 | 2 | assumption |
| Value per new patient | $1,000 | $1,240 | The Leading Practice LTV $1,000–$1,800 small markets (via Lifted Logic); $1,240 collections per new patient (Chiro Economics via Search Sherpa) |
| Inactive / discharged patients | 300 | 300 | assumption |
| Share reactivated per month | 1% | 1% | assumption |
| Visits per reactivated patient | 4 | 4 | assumption |
| Front-desk hours saved per month | 15 | 30 | assumption |
| Front-desk cost per hour | $20 | $25 | assumption |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| No-show reduction | visits × no-show rate × reduction × revenue per visit | $400 | $2,280 |
| Missed calls + faster lead response | extra new patients × value per new patient | $1,000 | $2,480 |
| Reactivation | inactive × reactivation rate × visits × revenue per visit | $660 | $1,240 |
| Staff hours saved | hours × hourly cost | $300 | $750 |
| **Total per month** | | **$2,360** | **$6,750** |
| Suggested Growth tier price (inference, see §4) | | $997 | $997 |
| **Net gain per month** | | **$1,363** | **$5,753** |
| Return on Growth price | | 2.4x | 6.8x |
| PT clinics only: plan-of-care retention (not in total) | $150,000 ÷ 14 sites ÷ 12 months (WebPT/Strive Labs case via Curogram, secondary); conservative = half | $450 | $890 |

Sanity check: Survey collections of $450,425 a year are about $37,500 a month. The base total is about 18% of that, so present the conservative case first.

- The new-patient value is earned over the care plan, not in one month.
- Not counted: reviews, software consolidation (no chiro/PT tool prices in the notes), and chiro missed-call rates (none found).
- Vendor-biased: Kemtai, Penciled/Welcome.ai and Curogram are vendors or vendor summaries. The Chiropractic Economics survey year is not stated.

## 4. Offer tiers

| Tier | Modules | Suggested price (inference) |
|---|---|---|
| Starter | AI voice + missed-call text-back (3), inbox (2), review requests (4), CRM light (1), CSV import (9) | $397/mo + $1,500 setup |
| Growth | Starter + dropout-rescue and reactivation campaigns (4), intake and PI forms (6), attribution (5, chiro), EHR calendar sync (7) | $997/mo + $2,500 setup |
| Complete | Growth + wellness memberships and packages (8), EHR sync via partner programs (9), back-office benefits-intake agent (3), done-for-you campaigns | $1,997/mo + $3,500 setup |

Benchmarks:

- Chiro agencies charge **$1,500–$8,000/mo**, with websites billed separately. Most single-location clinics pay **$1,000–$2,500/mo**, and budget options start at $749/mo.
- No sourced PT agency pricing.

## 5. Pipelines

- **Chiro P1 New Patient:** New Lead → Contacted → New Patient Exam Booked → Exam Completed → Report of Findings → Care Plan Accepted → Active Care Plan → Maintenance / Wellness Member. Exits: No-Show, Declined Plan, Dropped Mid-Plan.
- **PT P1 Referral / Direct-Access Intake:** Referral or Lead Received → Benefits / Authorization Verified → Evaluation Booked → Evaluation Completed → Plan of Care Active → Discharged (Goals Met) → Alumni / Wellness.
- **P2 Plan-of-Care Adherence (both):** At Risk (visit 1–3) → Missed Visit → Outreach → Rescheduled | Dropped.
- **P3 Reactivation:** Discharged / Inactive 6–12 months → Check-in → Re-eval Booked.
- **PI sub-pipeline (chiro):** PI Lead → Solicitation Hold (until the state window passes) → Attorney / Claim Info Collected → Booked.

## 6. Custom fields

Base fields are in `_shared.md`. Chiro/PT adds:

| Field | Record | Type |
|---|---|---|
| Payer Type | Contact | Dropdown: cash, commercial, Medicare, Medicaid, PI/auto, workers' comp |
| Insurance Carrier | Contact | Dropdown |
| Visits Authorized / Visits Used | Contact | Number |
| Authorization Expires | Contact | Date |
| Referring Provider | Contact | Text / relation |
| Direct Access | Contact | Boolean |
| Complaint / Body Region | Contact | Dropdown: neck, low back, shoulder, knee, sports, post-surgical, headache, vestibular |
| Plan of Care Start / End | Contact | Date |
| Prescribed Visits | Contact | Number |
| Frequency | Contact | Dropdown: 1x / 2x / 3x per week |
| Discharge Date / Reason | Contact | Date / dropdown: goals met, self-discharge, insurance exhausted |
| Intake Pain Score | Contact | Number 0–10 (PHI) |
| Wellness Membership | Contact | Dropdown |
| Injury / Accident Date (PI) | Contact | Date |
| Attorney (PI) | Contact | Text |
| Claim Number (PI) | Contact | Text (PHI) |
| Solicitation Hold Until (PI) | Contact | Date (computed from accident date + state window) |
| Care Plan Value | Deal | Currency |
| Visits in Plan | Deal | Number |
| Prepaid Package | Deal | Boolean |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| ChiroTouch (PracticeTek, PE-backed) | Largest chiro EHR; about 1 in 6 US clinics; claims 12,500+ practices | Not found in the notes | Apply for partnership; CSV and calendar sync fallback |
| ChiroFusion | Claims 14,000+ users, mostly solo to 3-provider | Not found | CSV |
| ChiroHD, Genesis, paper | Rest of chiro market | Not found | CSV |
| Jane App | Chiro and PT | Versioned REST API for **vetted partners only**; no self-serve signup; **no webhooks**; poll under 100 requests/min per endpoint per clinic; OAuth 2.0 + PKCE per clinic | Apply to the partner program early; build polling sync |
| WebPT (incl. Clinicient) | Dominant rehab EMR, 20,000+ clinics | Not found | Apply to partner program; CSV |
| Raintree, Prompt Health, Net Health Therapy | PT alternatives | Not found | CSV |

The buyer is the clinic owner or office manager, not a corporate office.

## 8. KPIs for the dashboard

- New patients per week (benchmark about 7).
- PVA (chiro; about 12).
- Care-plan acceptance %.
- Arrival rate and cancel/no-show %. Target 5–8%; above 10% needs action.
- Plan-of-care completion %.
- Dropout in visits 1–3.
- Visits per provider per day.
- Referral volume by referring provider (PT).
- Reactivations.
- Collections per visit.
- LTV per new patient.

## 9. AI agent scripts

**Chat and voice jobs:**

- Book new-patient exams and PT evaluations.
- Capture payer type, carrier and referral details for benefits checks.
- Confirm visits.
- Check in on patients at visits 1–3.
- Reschedule missed visits the same day.
- Run reactivation for discharged patients.
- Explain wellness memberships and packages.
- Request reviews.

**Must never:**

- Diagnose, recommend exercises or treatment, or comment on whether care is needed.
- Promise insurance coverage or visit authorizations.
- Contact a PI lead (call, text or email) before the state solicitation window ends, or reach out to people found through accident reports.
- Pressure a patient to continue care.
- Put PHI in texts.
- Take card numbers.

## 10. Compliance flags

- `hipaa=true` (healthcare cell, BAAs, PHI masking).
- `pi_solicitation_hold`. The platform blocks SMS, email and calls to PI leads whose accident date is inside the hold window, and flags leads sourced from accident reports. State windows:
  - **Texas:** 31 days (2007 bill analysis).
  - **Kentucky:** 30 days for motor-vehicle accidents (2015 article).
  - **Ohio:** 30 days by call, text or email; US mail allowed.
  - **New Jersey:** 31-day proposal (1996–97 bill).
  - **Indiana:** a 30-day rule that chiropractor–lawyer arrangements were reported to get around.
- Solo practitioners without an EIN are capped at Sole Proprietor 10DLC: one number, about 1,000 T-Mobile segments a day. That is enough for reminders, not for blasts.
- TCPA healthcare exemption limits for reminders. Marketing consent for reactivation.
- California AB 3030 and Texas TRAIGA AI disclosures.

## 11. Gaps

- No chiro missed-call rate, no PT revenue per visit or LTV, no PT agency pricing.
- The Chiropractic Economics survey year is not stated.
- No API details found for WebPT, ChiroTouch or ChiroFusion.
- Most no-show stats are vendor blogs or vendor case studies.
- PI solicitation laws were sampled for 5 states only, several from pre-2024 sources. A full state table is needed before launch.
- APTA/PPS benchmarks are paywalled.

## 12. Sources

- https://www.ibisworld.com/united-states/number-of-businesses/chiropractors/1559/
- https://mastermindbehavior.com/post/chiropractic-statistics
- https://www.withorbital.com/data/largest-physical-therapy-chains-in-the-us/
- https://thesearchsherpa.com/?p=2242
- https://planetc1.com/pva-equals-knowledge/
- https://medical.liftedlogic.com/?p=1232
- https://pulserevops.com/knowledge/ik0116
- https://pulserevops.com/industry-kpis/ik0659
- https://webpt.com/blog/expectation-vs-reality-why-patients-really-drop-out-of-therapy
- https://curogram.com/blog/emr-integration/webpt/improve-patient-attendance-physical-therapy
- https://kemtai.com/blog/how-much-revenue-are-you-losing-to-patient-no-shows/
- https://welcome.ai/content/healthwell-pt-achieves-405-reduction-in-no-show-rates-with-penciled.md
- https://withorbital.com/data/software/chirotouch/
- https://withorbital.com/data/software/chirofusion/
- https://www.sprypt.com/blog/best-emr-physical-therapy-2025-buyers-guide
- https://supergood.ai/api-report-card/jane-app
- https://www.webtonic.io/blog/best-chiropractic-marketing-companies
- https://www.perfectpatients.com/?p=17482
- https://capitol.texas.gov/tlodocs/80R/analysis/html/HB01519E.htm
- https://www.insurancejournal.com/magazines/mag-features/2015/08/17/378194.htm
- https://mslawgroup.com/health-care-practitioners-beware-ohio-enacts-new-law-regulating-telephone-solicitations
- https://www.njleg.state.nj.us/9697/Bills/S1000/693_I1.htm
- https://theindianalawyer.com/?p=132794
- https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-sole-proprietor-registration-overview
