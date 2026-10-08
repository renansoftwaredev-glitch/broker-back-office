# Chiropractic + physical therapy: pain → solution → proof

Research date: 2026-10-08. Part of [README.md](README.md). Base research: [../industries/appointment-based/chiropractic-physical-therapy.md](../industries/appointment-based/chiropractic-physical-therapy.md) (numbers corrected per [FACT-CHECK.md](../../offers/starter/FACT-CHECK.md)). One pack with a payer-model switch: **chiro mode** (cash and wellness, marketing-driven) and **PT mode** (insurance, referrals, plan of care).

## How this was researched, and the limits

- **Owner voice** comes from APTA (the physical therapy association: its 2025 administrative-burden survey and 2024 hiring report), WebPT's annual State of Rehab Therapy report (EMR vendor), a chiropractic marketing agency's survey of 600+ chiropractors, and an EHR vendor's chiropractic survey. Patient-behavior data comes from a peer-reviewed study.
- **Not read:** ACA (American Chiropractic Association) publishes no owner-challenge survey that we found; the ACA page we found is sponsored vendor content. WebPT's 2025 report, ChiroHD's report and APTA Private Practice benchmarks are gated or paid; only public summaries were read. Reddit (r/physicaltherapy, r/Chiropractic) is blocked for our fetch and search tools.
- **Chiro and PT differ.** PT pains are about payers and plan-of-care adherence; chiro pains are about new patients and perceived value. The sample of chiro owner voice is thin (one agency survey, one vendor landing page).
- Labels as in [hvac.md](hvac.md#how-this-was-researched-and-the-limits). Quotes are 15 words or fewer, one per source.

## 1. Owner-voice evidence

| # | Source | Type | Pains raised | Quote or summary | Link |
|---|---|---|---|---|---|
| C1 | APTA third administrative-burden survey, mid-2025, sent to ~19,000 PTs (APTA News, Nov 12, 2025) | Verified (association) | Prior authorization delays (30% wait 1–2 weeks); **83% say delays make patients stop treatment**; 75% hired staff only for payer work; 57% dropped at least one payer; 91% say admin burden drives burnout; ~60% spend 30+ minutes per claim appeal | APTA's president: "Administrative burden is excessive, unsustainable" | [APTA](https://www.apta.org/article/2025/11/12/survey-findings-drive-new-apta-advocacy-resources-on-administrative-burden) |
| C2 | APTA benchmark report on hiring, outpatient PT (Oct 16, 2024) | Verified (association) | About 13% of PT and PTA positions at outpatient practices are open; vacancy 9.5% vs 4.8% US average | Summary: about 13% of outpatient PT and PTA positions open | [APTA](https://apta.org/article/2024/10/16/report-on-hiring-challenges-2024) |
| C3 | WebPT State of Rehab Therapy 2024 (8th edition, Nov 2024; founder letter) | Vendor-biased (EMR); sample not stated in the letter | Declining reimbursement, provider burnout, pay not keeping up with education costs; only 28% have fully integrated software | Reimbursement cuts are a "yearly headwind" | [WebPT](https://webpt.com/blog/rehab-therapys-crystal-ball-the-state-of-rehab-therapy-report) |
| C4 | WebPT on patient dropout (Heidi Jannenga, WebPT co-founder) | Vendor-biased | About 20% of PT patients drop out within three visits; 70% don't finish the plan; reasons: no quick results, cost, schedules | "70% fail to complete their full course of care" | [WebPT](https://www.webpt.com/blog/expectation-vs-reality-why-patients-really-drop-out-of-therapy) |
| C5 | Bhavsar et al., "Prevalence and predictors of no-shows to physical therapy", PLOS ONE, 2021; 444,995 patients, 828 US clinics in 26 states, 2016–2017 | Verified (peer-reviewed) | Missed visits: **73% of patients missed at least one appointment** in an episode; more prior cancellations and longer gaps between scheduling and visit predict no-shows | "73% missed at least 1 appointment for a given physical therapy care episode" | [IDEAS/RePEc](https://ideas.repec.org/a/plo/pone00/0251336.html) |
| C6 | Perfect Patients State of Chiropractic 2024, 600+ chiropractors worldwide (Jan 31, 2024) | Vendor-biased (chiropractic marketing agency) | New patients (35% actively seeking growth; 4.3% at capacity); 72% report patients citing financial stress; struggling practices spend under $250 a month on marketing; 61.8% wish they had more business education | A chiropractor asks: "How can we increase the perceived value of chiropractic services?" | [Perfect Patients](https://www.perfectpatients.com/state-of-chiropractic-2024/) |
| C7 | ChiroHD State of the Chiropractic Industry, 224 US practices (date not shown) | Vendor-biased (EHR); landing page only, report gated | Staff burnout; slow, disconnected tool stacks ("the Frankenstein problem") | Summary: landing page names staff burnout and disconnected tools | [ChiroHD](https://www.chirohd.com/web/landing-pages/state-of-the-industry) |

Supporting facts (not owner voice):

- Missed calls: "small healthcare practices miss approximately 30% of incoming calls" (Invoca, quoted in **sponsored** content on the ACA website by an answering-service vendor, Sept 2025; [ACA](https://www.acatoday.org/news-publications/missed-calls-hurting-your-practice-capture-every-opportunity-for-care/)). Vendor-biased; no chiro-specific rate exists.
- No-show benchmarks: PT 15–31% (Kemtai, vendor, in the pack); a 40.5% no-show reduction with automated outreach (Healthwell PT case study, vendor).
- Chiro funnel (pack): ~7 new patients a week, ~12 visits per patient, $450,425 collections a year (Chiropractic Economics survey; year not stated).

## 2. How often each pain appears

| Pain | Count | Sources | Cost to the owner |
|---|---|---|---|
| Staff shortages and burnout | 4 | C1, C2, C3, C7 | Not modeled (gap G1). Front-desk time: **15–30 hours, $300–$750 a month** [assumption] |
| Patients who miss visits or don't finish care | 3 | C1, C4, C5 | **No-shows: $400–$2,280 a month** (364 visits [derived] × 10–15% no-show (vendor) × 20–40.5% reduction (assumption / vendor case) × $55–$103 a visit; computed). **PT plan-of-care retention: $450–$890** (WebPT/Strive case via Curogram, secondary). **Reactivation: $660–$1,240** (assumptions) |
| Payer admin and reimbursement | 2 | C1, C3 | Fee cuts are outside a CRM. Prior-auth and benefits labor not modeled (new gap V1) |
| Getting new patients (chiro) | 1 | C6 | **$1,000–$2,480 a month** (1–2 extra new patients [assumption] × $1,000–$1,240 value (survey via agency); computed) |
| Patients' cost worries and perceived value | 1 | C6 | Not modeled |
| Too many disconnected tools | 1 | C7 | Not modeled (consolidation is the business model; chiro/PT tool prices not sourced) |

## 3. Ranked pains

1. **Staff shortages and burnout** (4). Hiring is gap G1. Burnout from phones and admin is partly TIME.
2. **Patients who miss visits or drop out** (3; $400–$2,280 no-shows + $660–$1,240 reactivation; PT plan-of-care $450–$890). The best-evidenced pain Trifecta can act on: 73% of PT patients miss at least one visit (C5, peer-reviewed).
3. **Payer admin** (2). Prior authorization makes patients stop care (C1: 83% agree). New gap V1.
4. **New patients for chiro** (1; $1,000–$2,480, assumption-based).
5. **Perceived value and patient cost** (1). Wellness memberships and packages (#9) for cash chiro.
6. **Disconnected tools** (1).

## 4. Solution design per pain

Status key: **Now** = appointment base pack in the core CRM (#1): **New client**, **Retention loop**, **Quote / plan follow-up** pipelines; segments **Last visit 6+ months ago**, **Last visit 12+ months ago**, **Inactive clients**; consent fields. No chiro/PT overlay is built yet (plan-of-care fields, PI hold and payer type exist only in the industry file). **HIPAA cell** = required before any chiro or PT tenant stores patient data. **EHR sync** is hard: Jane is partner-only with no webhooks; WebPT and ChiroTouch APIs were not found (**#10**, partner-gated).

### P1. Patients who miss visits or drop out

| Item | Design |
|---|---|
| What the owner sees | A plan-adherence list: patients at visits 1–3 (highest dropout risk, C4), missed visits today, patients with no next visit booked, each with plan visits used vs prescribed. |
| What the AI does | Confirms visits; when a visit is missed, texts the same day with two reschedule times; at visits 1–3 checks in with a generic message ("how are you feeling after your first sessions?") and routes any symptom reply to the clinician. **Never** recommends exercises, comments on whether care is needed, or pressures the patient. |
| What gets automated | Reminders (inside the TCPA healthcare-exemption limits); missed-visit outreach; "no next visit booked" alert to the front desk; discharge → reactivation check-in at 6–12 months (marketing consent). |
| Module / status | Pipelines and segments **Now** (the plan-of-care stages need configuration); reminders and sequences → **#5**; visit data → **#10** (until then CSV or a daily schedule export). Refilling a missed slot from a waitlist is scope question **V2** ([dental.md](dental.md#8-what-this-pack-does-not-fix)). HIPAA cell first. |
| Proof metric | No-show rate before vs after (clinic's own EHR report) · missed visits rescheduled within 48 hours · % of plans completed · dropouts at visits 1–3. |
| Pitch | "Patients who miss a visit get a reschedule text the same day, before they drop out." |

### P2. New-patient calls while the doctor is adjusting

| Item | Design |
|---|---|
| What the owner sees | Calls answered by AI during treatment hours; new-patient exams and PT evaluations booked; each caller on **New client**. |
| What the AI does | Disclosure; collects complaint area, payer type (cash, commercial, Medicare, PI, workers' comp), referral source; books the exam or evaluation; tells PT callers which documents to bring. Flags PI callers and applies the solicitation hold (see §7). |
| What gets automated | Contact, summary, callback task, intake-form link. Missed-call text-back on hold until counsel confirms consent. |
| Module / status | **#3**, forms **#7**, booking **#8/#10**. Starter kit only with the HIPAA add-on and written BAA coverage of AI features. |
| Proof metric | Calls answered that nobody could pick up · new patients booked from them. |
| Pitch | "New patients get booked while you're with a patient." |

### P3. Payer paperwork at intake (partial)

| Item | Design |
|---|---|
| What the owner sees | New patients with carrier, member ID, referral and authorization details collected before the first visit; a task for the biller when an authorization is needed. |
| What the AI does | Collects the details through a secure form; reminds the patient to bring the referral. **Does not check eligibility or request authorizations** (gap V1). |
| What gets automated | Intake form, document upload, biller task, authorization-expiry reminder from a date field. |
| Module / status | Forms **#7**, tasks **#1 Now**, reminders **#4**. Eligibility and prior-auth submission: no sub-project. |
| Proof metric | % of new patients with complete payer details before visit 1; authorization expiries caught before the visit. |
| Pitch | "Insurance details arrive before the patient does." |

### P4. Cash chiro: perceived value and recurring revenue

| Item | Design |
|---|---|
| What the owner sees | Wellness members, package visits remaining, members whose card failed. |
| What the AI does | Explains membership and package terms from approved copy; sends a card-update link after a failed payment. |
| What gets automated | Stripe memberships and packages; dunning; renewal reminders; maintenance-visit nudges. |
| Module / status | **#9**; nudges **#5**. |
| Proof metric | Active wellness members · failed payments recovered ($) · maintenance visits booked. |
| Pitch | "Patients who finish care stay on a wellness plan, and failed cards get fixed automatically." |

### P5. Front-desk time and disconnected tools

| Item | Design |
|---|---|
| What the owner sees | The "time given back" tile and, in the proposal, the tools Trifecta replaces vs connects to. |
| What the AI does | Summaries, reminders, review requests to every patient. |
| What gets automated | Everything above. |
| Module / status | **#4**, **#6**; proposal comparison **#2**. |
| Proof metric | Hours given back (count × minutes [assumption, shown]); tools retired and their monthly cost. |
| Pitch | "One inbox and one system for calls, texts and reminders, and you see the hours saved." |

## 5. The two-minute demo moment

1. **0:00–0:40.** The PT owner calls the test line: "My doctor referred me for knee therapy after surgery. Do you take Aetna?" She hears the disclosure, the accepted-plans answer, a request to bring the referral, and an evaluation booked.
2. **0:40–1:10.** Screen share: a made-up patient who missed visit 3. The same-day text already went out ("We missed you today; want Thursday 4:15 or Friday 9:00?") and the reply booked Thursday.
3. **1:10–1:40.** A chiro example: a caller says he was in a car accident yesterday. The card lands on **New client** tagged PI, and outreach is blocked until the state solicitation window passes; the caller who called in is still booked.
4. **1:40–2:00.** "Your monthly report shows missed visits rescheduled and plans completed. In a study of 444,995 PT patients, 73% missed at least one visit."

Honest note: needs the HIPAA cell (or the HIPAA-covered Starter kit) and #3/#5; EHR sync is partner-gated, so early clients run on schedule exports.

## 6. Objections owners raise, with honest answers

| Objection | Honest answer |
|---|---|
| "My problem is payers, not phones." | "Payer rules are outside what we fix, and we don't submit authorizations. APTA members say auth delays make patients stop care; we catch those patients and reschedule them." |
| "I can't hire a front desk person anyway." | "That's the point: the AI answers while your team is busy. It doesn't replace your biller." |
| "Patients drop out because they feel better." | "Some do. A same-day reschedule text is cheap, and the clinician decides who should finish." |
| "Our EHR (WebPT / Jane / ChiroTouch) already sends reminders." | "Keep them. We add answering, missed-visit rescue and reactivation. Jane opens its API only to partners, so we start from schedule exports." |
| "HIPAA?" | "Patient data only in a system with a BAA; texts never mention the condition." |
| "Can it market to accident victims?" | "No. Outreach to PI leads is blocked until the state solicitation window passes, and we never use accident reports." |
| "Guarantee new patients?" | "No. I guarantee calls that reach our line get answered and missed visits get a reschedule text." (FTC Air AI case.) |
| "Too expensive." | "At $1,240 per new chiro patient over the care plan (survey via agency), one extra new patient a month covers the $997 Growth tier." [computed: 997 ÷ 1,240 = 0.8] |

## 7. Compliance flags that change the solution

- **HIPAA:** healthcare cell, BAAs (SMS, voice, LLM, email, hosting), PHI masking, audit logs; no condition or body region in texts.
- **TCPA healthcare exemption:** reminders free, non-marketing, 160 characters or less, at most 1 a day and 3 a week. Reactivation and wellness promotions need marketing consent.
- **Personal-injury solicitation holds:** the platform blocks calls, texts and email to PI leads inside the state window (Texas 31 days, Kentucky 30 for motor-vehicle accidents, Ohio 30 by phone/text/email; others per the pack, several from pre-2024 sources) and never uses accident reports. **A full 50-state table is needed before launch.** Inbound callers who contact the clinic themselves can be served.
- **Medicare and Medicaid patients:** discounts or free services offered to win them back can raise beneficiary-inducement issues (federal Civil Monetary Penalties Law). Offers to these patients need counsel review; the campaign builder should exclude them from promotions by default. (Not researched in depth.)
- **Scope of practice:** the AI never recommends exercises or treatment; PT direct-access rules vary by state (not researched).
- **Sole-proprietor texting cap:** solo practitioners without an EIN get one number and about 1,000 T-Mobile messages a day (Twilio; FACT-CHECK row 54): enough for reminders, not for blasts.
- **AI voice and recording:** consent for outbound AI calls; disclosure at the start of calls; California AB 3030 and Texas TRAIGA disclosures (per the pack).

## 8. What this pack does not fix

- **Hiring PTs, PTAs and front-desk staff** (gap G1; +2 sources: C2, C3).
- **Reimbursement cuts** (outside a CRM; G4-type).
- **New gap V1: payer admin** (prior authorization, benefit checks, claim appeals): +1 source (C1). Same feature as in [dental.md](dental.md#8-what-this-pack-does-not-fix).
- **Scope question V2: waitlist backfill** for missed visits: +1 source (C5).
- **EHR access**: WebPT and ChiroTouch APIs unknown; Jane partner-only (#10 risk, not a pain gap).
- **Evidence gaps:** no chiro missed-call rate; no independent chiro owner survey; no forum quotes (Reddit blocked). Interview 5 chiro and 5 PT owners.

## Sources

All links are inline above. Pack sources for no-show and value inputs: [Kemtai](https://kemtai.com/blog/how-much-revenue-are-you-losing-to-patient-no-shows/) (vendor); [Healthwell PT case](https://welcome.ai/content/healthwell-pt-achieves-405-reduction-in-no-show-rates-with-penciled.md) (vendor); [Curogram](https://curogram.com/blog/emr-integration/webpt/improve-patient-attendance-physical-therapy) (secondary); [Twilio sole proprietor](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-sole-proprietor-registration-overview).
