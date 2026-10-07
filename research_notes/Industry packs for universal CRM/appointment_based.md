# Appointment-based industry packs (US, as of Oct 2026): dental, med spa/aesthetics, chiropractic + physical therapy, hair salons + barbershops, veterinary

Read-me for the report writer:
- Each section below is one key question. Inside each section, findings are split by industry: **DENTAL**, **MED SPA**, **CHIRO/PT**, **SALON/BARBER**, **VET**.
- Pipeline stages, custom fields, module fit and most KPIs are **proposed pack configuration**. They are workflow design inferred from the cited facts, so they sit under "Inferences". Sourced facts sit under "Cited Findings".
- Source quality: many quantified pain-point stats (missed calls, no-shows, lifetime value) come from blogs run by AI-receptionist or software vendors (ainora.lt, puppilot.co, justcall.io, voicestack, kemtai, schedulingkit). Those vendors profit from high numbers, so treat the stats as directional. supergood.ai, which wrote several API "report cards" cited here, sells unofficial API access and has a reason to stress how limited official APIs are. Orbital (withorbital.com) sells lead lists. Zenoti benchmarks use Zenoti's own customers, who skew toward larger and multi-location businesses.
- Data older than 2024 is flagged **[pre-2024: YEAR]**.

---

## 1. Pipeline: stages from first inquiry to paying customer to retention, plus second pipelines

### Takeaway
All five industries share one front half: lead, contact, booking, confirmation, show, first purchase. Where they differ is what happens after the first visit. Dental and chiro/PT run a **treatment-plan / plan-of-care** conversion. Med spa runs a **consult, then treatment, then package/membership** sale. Salon/barber runs a **rebooking-interval** loop. Vet runs **per-pet preventive reminders**. Each industry needs a second pipeline for recall, rebooking or reactivation, and that pipeline earns more than the new-lead pipeline in most cases.

### Cited Findings
**DENTAL**
- Unscheduled treatment and recall are where dental revenue sits. Dental PMS integrations used by AI tools expose objects such as appointments, patients, insurance, providers, operatories and recall, and the Open Dental API documents 200+ endpoints that cover these — [ainora Open Dental guide](https://ainora.lt/blog/ai-receptionist-open-dental-integration-guide); [NexHealth Synchronizer](https://synchronizer.nexhealth.com/supported-systems) supports patient recalls and appointments across Dentrix, Eaglesoft, Open Dental, PracticeWorks.
- New-patient wait times are tracked nationally; ADA HPI reported new-patient wait times of 18 days (November reading) — [Becker's Dental](https://beckersdental.com/dentists/39890-new-dental-patient-wait-times-drop-to-lowest-point-since-august.html).

**MED SPA**
- The repeat cycle drives growth. In Zenoti's 2025 data, new-client visits fell 11% and existing-client visits fell 2%. Clients rebooked only once cancelled 37% of those appointments, against 4% for clients rebooked two or more times, and clients not rebooked had a 21% cancellation rate — [Zenoti medspa trends 2026](https://zenoti.com/thecheckin/medspa-trends-2026).
- Medspa membership sales grew 13% year over year in 2025 — [Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026). Members are reported to spend 2.5x what non-members spend; this figure appeared in search summaries and was not on the fetched Zenoti page, so treat it as unverified — [Zenoti benchmark report page](https://www.zenoti.com/beauty-and-wellness-benchmark-report-2026-medspa-edition).

**CHIRO/PT**
- Chiro funnel economics: the Chiropractic Economics 28th Annual Salary and Expense Survey reported a typical practice attracting 7 new patients per week (364/yr), with a patient visit average (PVA = total visits ÷ new patients) of about 12 nationally — [The Search Sherpa](https://thesearchsherpa.com/?p=2242); [Planet C1 on PVA](https://planetc1.com/pva-equals-knowledge/). The survey year was not stated.
- PT plan-of-care attrition: WebPT's co-founder says about 20% of PT patients drop out within the first three visits and 70% do not complete their full course of care — [WebPT blog](https://webpt.com/blog/expectation-vs-reality-why-patients-really-drop-out-of-therapy).
- A WebPT/Strive Labs case study found that raising retention from 85% to 88% across a 14-site PT group produced $150,000 in new revenue with no new patients — [Curogram summary](https://curogram.com/blog/emr-integration/webpt/improve-patient-attendance-physical-therapy) (secondary source).

**SALON/BARBER**
- In Zenoti's 2025 salon data, 72% of appointments for guests rebooked only once were cancelled, against 4% for guests rebooked two or more times. New-guest visits fell 5% (full-service) and 7% (specialty). Existing-guest visits were flat (full-service) and up 4% (specialty) — [Zenoti 2026 salon benchmark](https://www.zenoti.com/thecheckin/the-2026-beauty-and-wellness-benchmark-report-salon-edition).
- First-visit retention for spas and salons averages 45–55%, and 30–35% of clients rebook at checkout — [JeriCommerce retention stats](https://blog.jericommerce.com/resources/spas-salons-medspas-retention-statistics) (aggregator). Top salons rebook 30% of clients within 24 hours, against an industry average of 10% — [Zenoti salon revenue guide](https://www.zenoti.com/thecheckin/how-salons-can-make-more-money-without-raising-prices).

**VET**
- New-client churn is commonly blamed on a bad phone experience — [PupPilot "one and done"](https://www.puppilot.co/blog/one-and-done-a-data-dive-on-how-a-bad-phone-experience-is-your-1-cause-of-new-client-churn) (vendor).
- Missed-appointment follow-up is presented as a client-retention workflow in IDEXX's own PIMS guidance — [IDEXX software blog](https://software.idexx.com/resources/blog/maximizing-veterinary-client-retention-what-to-do-when-pet-owners-miss-appointments).

### Inferences
Proposed pipeline stage names (pack configuration):

**DENTAL**
- *P1 New Patient:* New Inquiry → Contacted → Insurance Verified → Appointment Booked → Confirmed → New Patient Exam Completed → Treatment Presented → Treatment Scheduled → Treatment Completed → Active Patient (in Recall). Exit stages: No-Show, Unresponsive, Lost (chose competitor / price / insurance).
- *P2 Treatment Plan Follow-up (unscheduled treatment):* Plan Presented → Follow-up 1 (48h) → Insurance/Financing Question → Financing Approved → Scheduled → Completed | Declined.
- *P3 Hygiene Recall & Reactivation:* Recall Due → Reminder Sent → Overdue 30d → Overdue 90d → Inactive 12m+ (Reactivation) → Booked → Returned. The PMS is the source of truth for recall dates, so this pipeline should be fed by sync and not entered by hand.

**MED SPA**
- *P1 Consult-to-Treatment:* New Lead (ad/form/DM) → Engaged → Consult Booked (deposit) → Consult Showed → Treatment Plan Quoted → First Treatment Booked → Treated → Package/Membership Sold. Exit stages: No-Show, Price Objection, Not a Candidate.
- *P2 Treatment Cadence / Rebook:* Due for Touch-up → Reminder Sent → Rebooked → Lapsed (past interval + 60d) → Win-back Offer → Returned | Churned. Intervals are set per treatment (for example neurotoxin about every 3–4 months, a laser series by session count). These intervals are domain assumptions with no source in this research, so each clinic should set its own.
- *P3 Membership Lifecycle:* Active → Payment Failed → Paused → Cancelled → Win-back.

**CHIRO/PT**
- *Chiro P1 New Patient:* New Lead → Contacted → New Patient Exam Booked → Exam Completed → Report of Findings → Care Plan Accepted → Active Care Plan → Maintenance/Wellness Member. Exit stages: No-Show, Declined Plan, Dropped Mid-Plan.
- *PT P1 Referral/Direct-Access Intake:* Referral or Lead Received → Benefits/Authorization Verified → Evaluation Booked → Evaluation Completed → Plan of Care Active → Discharged (Goals Met) → Alumni/Wellness.
- *P2 Plan-of-Care Adherence (both):* Missed Visit → Outreach → Rescheduled | Dropped. Includes an "At Risk (visit 1–3)" stage, because WebPT puts about 20% of dropout in the first three visits.
- *P3 Reactivation:* Discharged/Inactive 6–12 months → Check-in → Re-eval Booked.
- *Personal-injury (chiro) sub-pipeline:* PI Lead → Attorney/Claim Info Collected → Booked. It needs a compliance hold (see §8).

**SALON/BARBER**
- *P1 New Client:* Inquiry → First Visit Booked → Showed (New Client) → Rebooked 2nd Visit → Regular (3+ visits) → Member. Zenoti's data shows that two or more rebooks cuts cancellations sharply, so "Rebooked 2+" should be its own stage.
- *P2 Retention:* Due (usual interval) → Reminder Sent → At Risk (interval + 14d) → Lapsed (90d+) → Win-back → Returned | Churned.
- *P3 High-ticket service consults* (extensions, bridal, color correction): Inquiry → Consult → Quote → Deposit Paid → Booked → Completed.

**VET**
- *P1 New Client:* Inquiry → New Client Appointment Booked → Records Requested from Prior Vet → Confirmed → First Visit Completed → Wellness Plan Offered → Active Client.
- *P2 Preventive Reminders (per pet, not per owner):* Vaccine/Wellness Due → Reminder 1 → Reminder 2 → Overdue 30d → Booked → Completed.
- *P3 Estimate Follow-up* (dental cleaning, surgery, diagnostics): Estimate Given → Follow-up → Scheduled → Completed | Declined.
- *P4 Lapsed Client:* No visit in 12–18 months → Reactivation → Returned. A "Deceased pet" status must stop all reminders.

### Gaps
- No primary source found for standard stage names. The names above are proposals.
- No source found for treatment re-treatment intervals (neurotoxin, filler, laser) or for vet reminder schedules (AAHA vaccine guidelines were not fetched).

---

## 2. Key custom fields on contact and deal records (with field types)

### Takeaway
Fields fall into four groups: **payer/insurance**, **clinical interest/treatment**, **cadence dates** (last visit, next due), and **links back to the system of record** (PMS/PIMS IDs). Vet needs a **child "Pet" object**, because one owner has many patients. Dental needs **family/guarantor links**. A flat contact record is not enough for either.

### Cited Findings
- The data objects that dental PMS APIs expose (patients, appointments, insurance, providers, operatories, recall) define which fields can be synced — [ainora Open Dental guide](https://ainora.lt/blog/ai-receptionist-open-dental-integration-guide); [NexHealth Synchronizer](https://synchronizer.nexhealth.com/).
- Boulevard's Admin API covers staff, clients, appointments and inventory — [supergood Boulevard report card](https://supergood.ai/api-report-card/boulevard).
- Vet PIMS integrations through IDEXX cover patient records, lab/diagnostic results, appointments, invoices and inventory — [supergood Cornerstone report card](https://supergood.ai/api-report-card/idexx-cornerstone). Partners such as Trupanion (pet insurance) and CareCredit integrate with Cornerstone and ezyVet — [IDEXX ezyVet integrations](https://software.idexx.com/ezyvet-integrations).
- Med spa photo use needs documented patient consent and, for identifiable images, HIPAA authorization. Consent withdrawal must be acted on — [DJ Holt Law](https://djholtlaw.com/medspa-compliance-2025-your-essential-guide-to-avoiding-costly-penalties/).
- Several states bar soliciting accident victims for 30–31 days after the accident, which makes "injury date" a compliance field for chiro personal-injury (PI) leads — [Ohio summary, MS Law Group](https://mslawgroup.com/health-care-practitioners-beware-ohio-enacts-new-law-regulating-telephone-solicitations).

### Inferences
Proposed fields (type in brackets). **PHI** = restrict visibility, encrypt, exclude from SMS bodies.

**DENTAL**
- *Contact:* PMS Patient ID [text]; Patient Status [dropdown: new/active/inactive/archived]; Insurance Carrier [dropdown + other]; Insurance Type [dropdown: PPO/HMO/DHMO/Medicaid/none/in-house membership]; Subscriber/Member ID [text, PHI]; Guarantor/Family Head [contact relation]; Last Hygiene Visit [date]; Next Recall Due [date]; Recall Interval [dropdown: 3/4/6 mo]; Preferred Provider/Hygienist [dropdown]; Unscheduled Treatment Value [currency]; Dental Anxiety [boolean]; Preferred Language [dropdown]; In-house Membership Plan [dropdown].
- *Deal:* Treatment Category [dropdown: implants, clear aligners, crown/bridge, veneers/cosmetic, whitening, perio, emergency, hygiene]; Treatment Plan Total [currency]; Insurance Estimate [currency]; Patient Portion [currency]; Financing [dropdown: CareCredit/Sunbit/in-house/none]; Plan Presented Date [date]; Phase [number].

**MED SPA**
- *Contact:* Treatment Interests [multi-select: neurotoxin, filler, laser hair removal, resurfacing/laser, microneedling, body contouring, weight loss/GLP-1, IV therapy, hormone, facials]; Last Treatment Date [date]; Last Treatment Type [dropdown]; Next Due Date [date]; Last Neurotoxin Units [number, PHI]; Preferred Provider [dropdown]; Membership Tier [dropdown]; Package Sessions Remaining [number]; Medical Clearance/GFE Date [date]; Consent on File [boolean + date]; Photo Consent [boolean]; Contraindication Flag [boolean, PHI]; Fitzpatrick Skin Type [dropdown, PHI]; Lead Source [dropdown]; Birthday [date]; Card on File [boolean].
- *Deal:* Treatment Plan Value [currency]; Consult Date [date]; Deposit Amount [currency]; Financing [dropdown]; Objection [dropdown: price/fear/timing/candidacy].

**CHIRO/PT**
- *Contact:* Payer Type [dropdown: cash, commercial, Medicare, Medicaid, PI/auto, workers' comp]; Insurance Carrier [dropdown]; Visits Authorized [number]; Visits Used [number]; Authorization Expires [date]; Referring Provider [text/relation]; Direct Access [boolean]; Complaint/Body Region [dropdown: neck, low back, shoulder, knee, sports, post-surgical, headache, vestibular]; Plan of Care Start/End [date]; Prescribed Visits [number]; Frequency [dropdown: 1x/2x/3x per week]; Discharge Date [date]; Discharge Reason [dropdown: goals met/self-discharge/insurance exhausted]; Intake Pain Score [number 0–10, PHI]; Wellness Membership [dropdown].
- *PI-only:* Injury/Accident Date [date]; Attorney [text]; Claim Number [text, PHI]; Solicitation Hold Until [date, computed].
- *Deal:* Care Plan Value [currency]; Visits in Plan [number]; Prepaid Package [boolean].

**SALON/BARBER**
- *Contact:* Preferred Stylist/Barber [staff lookup]; Owning Booth Renter [staff lookup], which decides whose client this is; Services [multi-select: cut, color, highlights/balayage, extensions, blowout, keratin, beard/shave, kids]; Usual Rebook Interval [number, days]; Last Visit [date]; Next Appointment [date]; Color Formula [long text]; Hair Type/Texture [dropdown]; Patch Test Date [date]; Average Ticket [currency]; Lifetime Spend [currency]; No-show Count [number]; Card on File [boolean]; Membership [dropdown]; Birthday [date]; Preferred Channel [dropdown].
- *Deal (consults only):* Service Package [dropdown]; Quote [currency]; Deposit [currency]; Event Date [date].

**VET** (Contact = owner, child object = Pet)
- *Owner:* PIMS Client ID [text]; Number of Active Pets [number]; Preferred Clinic/Location [dropdown]; Preferred Vet [dropdown]; Wellness Plan [dropdown]; Account Balance [currency]; Records Release Authorization [boolean + date].
- *Pet:* Pet Name [text]; Species [dropdown: dog, cat, exotic, equine]; Breed [text]; Date of Birth [date]; Sex/Spay-Neuter [dropdown]; Weight [number]; Rabies Due [date]; Core Vaccine Due (DHPP/FVRCP) [date]; Parasite Preventive Due [date]; Dental Due [date]; Pet Insurance [dropdown: Trupanion/Nationwide/Healthy Paws/other/none]; Microchip # [text]; Behavior/Fear-Free Notes [text]; Deceased [boolean, suppresses all reminders]; PIMS Patient ID [text].
- *Deal:* Estimate Type [dropdown: dental, surgery, diagnostics]; Estimate Amount [currency]; Estimate Date [date].

Platform requirement: the universal CRM needs configurable **custom objects with a one-to-many relation** (Pet to Owner, Patient to Guarantor), field-level **PHI flags** (masking, audit, exclusion from SMS/LLM context), and **computed date fields** (next due = last visit + interval; solicitation hold).

### Gaps
- No industry survey was found listing which fields practices actually use. The field lists are proposals based on API objects and workflows.

---

## 3. Software used today (PMS/booking/POS), market share, API/export availability

### Takeaway
**Dental** is the easiest to integrate. Three PMSs (Dentrix, Eaglesoft, Open Dental) cover most installs, Open Dental has an open REST API, and NexHealth Synchronizer gives one paid API across 15+ PMSs. **Vet** and **chiro/PT** are gated: IDEXX partner review, Jane's vetted-partner program, and no API details found for WebPT or ChiroTouch. **Salon/med spa** is split. Boulevard's API is Enterprise-only, and Mindbody runs a public developer API with a site activation process.

### Cited Findings
**DENTAL**
- Dentrix, Eaglesoft and Open Dental account for the large majority of North American PMS installs. Dentrix is #1, Eaglesoft #2, and Open Dental #3 and growing fast — [Siotek IT comparison](https://siotek.net/resources/dental-practice-management-software-comparison) (IT vendor opinion).
- Technographic share estimates: Dentrix 19% (1,676 companies), Eaglesoft 7% (662), Open Dental <5% (417). A newer dataset shows Dentrix 25%, Eaglesoft 8%, Open Dental 7% — [iDataLabs](https://idatalabs.com/tech/dental-software). This counts companies detectable online, not practices, so its reliability is low.
- The US dental PMS market was worth $924.04M in 2024 and is projected to reach $1.55B by 2030 (9.1% CAGR) — [ResearchAndMarkets via BusinessWire](https://www.businesswire.com/news/home/20250623198049/en/U.S.-Dental-Practice-Management-Software-Market-Trends-Analysis-Report-2025-2030-Digital-Technologies-Drive-Growth-with-Key-Focus-on-3D-and-Cloud-Solutions---ResearchAndMarkets.com).
- Open Dental: open-source, with a fully documented REST API of 200+ endpoints (appointments, patients, insurance, providers, operatories, recall, communications) — [ainora](https://ainora.lt/blog/ai-receptionist-open-dental-integration-guide); [DEV Community](https://dev.to/lake22traillady/taming-the-wild-west-of-dental-pms-apis-hgc).
- Dentrix (Henry Schein One): Dentrix Ascend exposes a data API through the Dentrix Developer Portal. Access requires a signed agreement plus SOC 2 Type II and OAuth 2.0 certification — [supergood Dentrix docs](https://supergood.ai/docs/dentrix-api).
- NexHealth Synchronizer: one API across Dentrix, Dentrix Enterprise, Eaglesoft, Open Dental, PracticeWorks and 10+ others, with read, write and webhooks. Tier 1 support covers Dentrix G6.2+, Eaglesoft 18+ and Open Dental V17+ — [NexHealth Synchronizer](https://synchronizer.nexhealth.com/); [supported systems](https://synchronizer.nexhealth.com/supported-systems).
- Weave, the main patient-communication incumbent, had 39,625 customer locations on Dec 31, 2025 (+4,628 net in 2025) across dental, optometry, veterinary and specialty medical — [Weave FY2025 results](https://www.businesswire.com/news/home/20260218591820/en/Weave-Announces-Fourth-Quarter-and-Full-Year-2025-Financial-Results/).

**MED SPA**
- Common platforms: Boulevard, Zenoti, Mindbody/Booker, Vagaro, Mangomint, Fresha, Square Appointments. Zenoti is positioned for multi-location; Boulevard for high-end single-location or small chains — [supergood Boulevard report card](https://supergood.ai/api-report-card/boulevard); [Carly blog](https://www.usecarly.com/blog/boulevard-ai/).
- Boulevard: 5,000+ businesses. It has a documented Client API, Admin API (GraphQL) and webhooks at developers.joinblvd.com, and version 2026-06 adds OAuth app registration with scopes. API access is **Enterprise-tier only**. Core and Premier customers get only the pre-built Shopify, Klaviyo, Zapier and Make connectors — [supergood Boulevard](https://supergood.ai/api-report-card/boulevard); [Boulevard blog on APIs](https://www.joinblvd.com/blog/all-about-APIs).
- Mindbody already includes an AI front-desk receptionist (Messenger[ai]) — [supergood Boulevard report card](https://supergood.ai/api-report-card/boulevard). Zenoti sells an AI concierge (HyperConnect); in 2025, medspas using AI booking tools grew sales 5%, against 1% for non-users — [Zenoti medspa trends 2026](https://zenoti.com/thecheckin/medspa-trends-2026).

**CHIRO/PT**
- ChiroTouch (owned by PracticeTek, a PE-backed roll-up) runs about one in six US chiro clinics and is the largest installed chiro EHR. The rest are split across ChiroFusion, ChiroHD, Genesis, Jane and paper — [Orbital ChiroTouch](https://withorbital.com/data/software/chirotouch/). ChiroTouch claims 12,500+ US practices; ChiroFusion claims 14,000+ users, mostly solo to 3-provider clinics — [Orbital ChiroFusion](https://withorbital.com/data/software/chirofusion/).
- WebPT is the dominant rehab-therapy EMR with 20,000+ clinics. Other options: Raintree (growing/enterprise), Prompt Health, Net Health Therapy, and Clinicient (now part of WebPT) — [SPRY buyer's guide](https://www.sprypt.com/blog/best-emr-physical-therapy-2025-buyers-guide) (a competitor's blog); [Orbital PT market](https://www.withorbital.com/data/largest-physical-therapy-chains-in-the-us/).
- Jane App: versioned REST API at developers.jane.app for **vetted partners only**, with no self-serve signup and **no webhooks**. Integrations must poll under a 100 requests/min per-endpoint per-clinic limit, using OAuth 2.0 + PKCE per clinic tenant — [supergood Jane report card](https://supergood.ai/api-report-card/jane-app).
- PT software buyers are the clinic owner or office manager, not a corporate office — [Orbital PT market](https://www.withorbital.com/data/largest-physical-therapy-chains-in-the-us/).

**SALON/BARBER**
- Vagaro is estimated to serve 85,000–100,000 owner-run salons, spas and studios. Orbital's view: "Booksy owns the barber, Mindbody owns the gym, Vagaro owns the rest" — [Orbital Vagaro](https://www.withorbital.com/data/software/vagaro/). 84% of Vagaro customers are in the US and 86% have under 50 employees — [iDataLabs Vagaro](https://www.idatalabs.com/tech/products/vagaro).
- Other competitors: Mindbody, Booker (by Phorest), Square Appointments, Acuity, Fresha (Shedul), Boulevard — [DataHorizzon](https://datahorizzonresearch.com/salon-booking-software-market-73037) (low-quality market-research source).
- Mindbody Public API: developers create source credentials in the Developer Portal, then request per-site access through an activation code. It covers clients, staff, schedules, sales and sign-ins — [Mindbody Developer Tools](https://www.mindbodyonline.com/es-es/node/4140).

**VET**
- Cornerstone (IDEXX, server-based) is "arguably the most widely used" PIMS. ezyVet (IDEXX, cloud) integrates with IDEXX VetConnect PLUS. AVImark (Covetrus, Windows/on-prem) was reported to have the highest share at 8,500–9,000 customers **[pre-2024: 2021 data]** — [Provet top 10 vet software](https://www.provet.com/blog/top-10-veterinary-software-solutions-2025) (Provet is a competitor).
- The market splits between legacy server PIMS (AVImark, Cornerstone) and cloud-native platforms (ezyVet, IDEXX Neo, Provet Cloud, Shepherd, Vetspire, Digitail) — [Provet](https://www.provet.com/blog/top-10-veterinary-software-solutions-2025); [Orbital vet universe](https://www.withorbital.com/data/how-many-veterinarians-in-the-us/).
- Cornerstone third-party access goes through the **IDEXX Data Services API**, which requires an integration request form and partnership review. Large payloads refresh in **24–72 hour batches**, with no documented real-time surface — [supergood Cornerstone](https://supergood.ai/api-report-card/idexx-cornerstone). The same source grades AVImark and Covetrus Pulse "F" and IDEXX Neo "D" for API access.
- IDEXX lists integration partners for Cornerstone and ezyVet, including CareCredit, Trupanion, Talkatoo and Vello (client engagement) — [IDEXX ezyVet integrations](https://software.idexx.com/ezyvet-integrations).
- Vetspire offers full cloud API sync but has fewer third-party connections — [PupPilot Cornerstone vs Vetspire](https://www.puppilot.co/resources/compare-pims/cornerstone-vs-vetspire/).
- Global vet software market: $616.0M (2025), projected $984.7M by 2034 — [IMARC](https://www.imarcgroup.com/report/en/veterinary-software-market).

### Inferences
- **Sync strategy by industry:** For dental, buy NexHealth Synchronizer (or a similar aggregator) and build on Open Dental's API directly. For med spa/salon, start with Mindbody (public API), Zapier/Make bridges for Boulevard Core/Premier, and CSV import. For chiro/PT, apply to Jane's and WebPT's partner programs early, and plan CSV import and two-way calendar sync as the fallback. For vet, apply to the IDEXX partner program and expect batch (not real-time) data, which works for reminders but not for live booking.
- **Competitive overlap:** Weave (39.6k locations), Mindbody Messenger[ai], Zenoti HyperConnect and Vagaro's built-in reminders already cover reminders, two-way texting and AI reception. The agency should position on cross-channel attribution, AI agents across all inboxes, and campaign building, not on reminders alone.

### Gaps
- No verified public API details found for **Vagaro, Zenoti, Square Appointments, Booksy, Fresha, WebPT, ChiroTouch, ezyVet, AVImark** (the search budget ran out before these were checked). Each vendor's developer portal needs confirming.
- No independent, practice-level market share for dental, vet, salon or chiro software was found. Available figures are technographic estimates or vendor claims.
- No data found on med-spa-specific EMRs (Aesthetic Record, PatientNow, Moxie) or on how widely GoHighLevel is used in each vertical.

---

## 4. Top 5 pain points an AI agency can solve (with stats)

### Takeaway
The same five pain points show up in all five industries: **missed calls, no-shows/cancellations, slow lead response, retention/recall/rebooking gaps, and too few reviews**. The scale differs. Healthcare verticals cite 20–38% missed calls. Salons and medspas lose the most to weak rebooking. Vet and dental lose the most to overdue recall. Most quantified stats come from vendor blogs; treat them as directional.

### Cited Findings
**DENTAL**
1. *Missed calls:* dental practices miss 20–38% of calls on average and up to 68% at lunch and other peaks — [ainora dental call stats 2026](https://ainora.lt/blog/dental-practice-phone-call-statistics-2026). Other sources: about 35% missed during business hours — [Voicestack](https://resources.voicestack.com/article/why-missed-calls-are-killing-your-dental-practice); 38% unanswered in a Feb 2026 analysis — [JustCall](https://justcall.io/blog/missed-dental-calls-ai-receptionist-revenue-loss.html). A blog attributes "30–40% missed in hours, 70%+ from 7pm–8am" to an ADA HPI 2024 survey, but that attribution was not verified — [Clerri](https://clerri.com/blog/dental-practice-profitability-statistics/).
2. *Value of a missed new-patient call:* about $850 immediate and up to $8,000 lifetime; or $700–$1,200 first-year value — [JustCall](https://justcall.io/blog/missed-dental-calls-ai-receptionist-revenue-loss.html); [Viva](https://www.getviva.ai/reduce-missed-calls-dental-practice/) (vendor estimates).
3. *Callers don't retry:* about 85% of patients who can't reach a provider on the first try move on, and 75% call a competitor — [ainora](https://ainora.lt/blog/dental-practice-phone-call-statistics-2026); [Hyperleap](https://hyperleap.ai/blog/dental-clinics-lose-patients-slow-response) (vendor-repeated; original source unknown).
4. *Unscheduled treatment / recall / reactivation:* the PMS integrations exist to automate recall and appointment workflows — [NexHealth Synchronizer](https://synchronizer.nexhealth.com/supported-systems). No quantified national stat was found.
5. *Reviews:* see §8 for the FTC rule; no dental-specific review stat found.

**MED SPA**
1. *Shrinking new-client flow:* new-client visits fell 11% in 2025 — [Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026).
2. *Cancellations after a single rebook:* 37% of once-rebooked appointments cancelled; 21% for clients not rebooked; 4% after 2+ rebooks — [Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026).
3. *Low provider utilization:* median 38%, 75th percentile 56%, top 10% 80% — [Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026).
4. *Ticket gap:* median ticket $216 against $484 for the top 10% — [Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026). Membership and package upsell closes this gap; membership sales +13% YoY.
5. *Speed to lead:* sites with high AI-booking adoption captured 27% of new clients against 10% for low-adoption sites — [Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026).

**CHIRO/PT**
1. *No-shows:* a study of 400,000+ US PT patients puts no-shows at 15–31% of appointments. Broader research ranges from 10% to 73%, with revenue loss up to 50.6% in some settings — [Kemtai](https://kemtai.com/blog/how-much-revenue-are-you-losing-to-patient-no-shows/). A 5–8% cancel/no-show rate is the acceptable benchmark; above 10% needs action — [Pulse RevOps PT KPIs](https://pulserevops.com/industry-kpis/ik0659).
2. *Plan-of-care dropout:* about 20% drop out by visit 3 and 70% don't finish the plan of care — [WebPT](https://webpt.com/blog/expectation-vs-reality-why-patients-really-drop-out-of-therapy).
3. *Retention value:* +3 points of retention (85% to 88%) produced $150k across 14 PT sites — [Curogram](https://curogram.com/blog/emr-integration/webpt/improve-patient-attendance-physical-therapy).
4. *Healthwell PT cut no-shows 40.5% with automated scheduling outreach (Penciled)* — [Welcome.ai case study](https://welcome.ai/content/healthwell-pt-achieves-405-reduction-in-no-show-rates-with-penciled.md) (vendor case study).
5. *New-patient flow (chiro):* the typical practice gets about 7 new patients per week — [The Search Sherpa](https://thesearchsherpa.com/?p=2242). Lead response and missed calls matter here, but no chiro-specific missed-call stat was found.

**SALON/BARBER**
1. *No-shows:* salons without automated reminders run about 20% no-shows, costing about $3,600/month — [SchedulingKit salon stats](https://schedulingkit.com/hub/industry-guides/salon-industry-scheduling-statistics) (aggregator).
2. *What works:* Vagaro platform data shows 35% fewer no-shows with automated SMS reminders. Combined SMS+email reminders cut no-shows up to 50%, online self-scheduling 38%, and deposits 45% — [SchedulingKit](https://schedulingkit.com/hub/industry-guides/salon-industry-scheduling-statistics).
3. *Rebooking:* industry average 10% rebooked within 24 hours against 30% at top earners — [Zenoti](https://www.zenoti.com/thecheckin/how-salons-can-make-more-money-without-raising-prices). 72% of once-rebooked appointments cancel — [Zenoti salon benchmark](https://www.zenoti.com/thecheckin/the-2026-beauty-and-wellness-benchmark-report-salon-edition).
4. *New-guest decline:* −5% (full-service) and −7% (specialty) in 2025 — [Zenoti](https://www.zenoti.com/thecheckin/the-2026-beauty-and-wellness-benchmark-report-salon-edition).
5. *Utilization/online booking:* median staff utilization 47–49%; median online booking share only 26–28% (54–61% at the 90th percentile) — [Zenoti](https://www.zenoti.com/thecheckin/the-2026-beauty-and-wellness-benchmark-report-salon-edition).

**VET**
1. *Missed calls:* 25–30% of calls to small and medium vet clinics go unanswered, over 60% at peak times; 85% of missed callers don't call back — [PupPilot](https://www.puppilot.co/blog/missed-calls-lost-revenue-the-real-cost-of-a-busy-vet-front-desk) (vendor).
2. *No-shows:* 10–15% in general practice, 20–25% without confirmation workflows — [ainora vet stats 2026](https://ainora.lt/blog/veterinary-no-show-statistics-2026) (vendor, cites AAHA/AVMA/VHMA). Another source says 10–20%, higher for new clients — [IDEXX blog](https://software.idexx.com/resources/blog/maximizing-veterinary-client-retention-what-to-do-when-pet-owners-miss-appointments).
3. *Client lifetime value at stake:* conservatively $2,000–$5,000. Other estimates run $4,000–$10,000 per pet, using a 5–7 year window per AAHA/VetPartners — [ainora](https://ainora.lt/blog/veterinary-no-show-statistics-2026); [PupPilot](https://www.puppilot.co/blog/are-you-missing-calls-what-is-it-costing-your-veterinary-clinic/).
4. *Combined loss:* over $100,000/yr from missed revenue and wasted marketing for a typical 3-doctor practice — [PupPilot](https://www.puppilot.co/blog/missed-calls-lost-revenue-the-real-cost-of-a-busy-vet-front-desk) (vendor estimate).
5. *Productivity squeeze:* companion-animal gross revenue per FTE vet was lower in 2025 than in 2024 — [AVMA 2026 State of the Profession intro](https://ebusiness.avma.org/files/productdownloads/26_AVMA_SOTP_TOC_Intro_PRO.pdf).

### Inferences
- An AI voice receptionist plus speed-to-lead text-back is the strongest opening offer for dental, vet and chiro, since those three have the highest missed-call exposure. For salon and med spa, rebooking and reminder automation plus membership/deposit enforcement is the strongest opening offer, since their losses come from cancellations and lapsed clients.
- Treatment-plan follow-up (dental), plan-of-care adherence (PT) and per-pet reminders (vet) are the stickiest retention plays. They depend on PMS/PIMS sync, which makes integration (module 9) part of the pitch.

### Gaps
- No primary-source (association/academic) missed-call rates were found for any vertical; all are vendor figures.
- No national dental recall-overdue rate, chiro missed-call rate, or barbershop-specific no-show rate was found.

---

## 5. Module fit (modules 1–9: core / optional / not needed)

### Takeaway
Modules 1 (CRM), 2 (Inbox), 3 (AI agents), 4 (Campaigns) and 9 (Integrations) are **core in all five industries**. Calendar (7) is mostly **sync-not-replace**, because the PMS/booking system stays the system of record. Billing (8) is core only for **med spa and chiro** (memberships, packages, deposits). Attribution (5) is core where ad spend is high: **med spa, dental, chiro**.

### Cited Findings
- Membership sales grew 13% in medspas — [Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026). Membership growth reached 36% (full-service salons) and 16% (specialty salons), and membership salons grew revenue and retained existing guests at 4x the rate of non-membership salons — [Zenoti salon benchmark](https://www.zenoti.com/thecheckin/the-2026-beauty-and-wellness-benchmark-report-salon-edition).
- Deposits reduce salon no-shows by about 45% — [SchedulingKit](https://schedulingkit.com/hub/industry-guides/salon-industry-scheduling-statistics).
- The Joint Chiropractic advertises $55 per visit and $499 for 20 visits, a package/membership model — [The Search Sherpa](https://thesearchsherpa.com/?p=2242).
- Ad spend is significant: dental practices typically spend another $2,000–$4,000/month on Google Ads and Local Services Ads on top of agency fees — [Redefine Web dental](https://redefineweb.com/blog/dental-marketing-agency/).
- Booking systems already run reminders and online booking: Vagaro (SMS reminders), Boulevard, Zenoti, Mindbody (AI receptionist) — [SchedulingKit](https://schedulingkit.com/hub/industry-guides/salon-industry-scheduling-statistics); [supergood Boulevard](https://supergood.ai/api-report-card/boulevard).

### Inferences
| Module | Dental | Med spa | Chiro/PT | Salon/Barber | Vet |
|---|---|---|---|---|---|
| 1 Core CRM | **Core**: treatment-plan and recall pipelines | **Core**: consult pipeline is the main revenue engine | **Core**: care-plan pipeline | **Core (light)**: contacts and retention; few deal pipelines | **Core**: needs Pet object |
| 2 Inbox | **Core**: SMS is the main patient channel | **Core**: Instagram/FB DMs are a major lead source | **Core** | **Core**: SMS and IG DMs | **Core** |
| 3 AI agents | **Core**: voice receptionist for missed calls; back-office agent for insurance-verification prep | **Core**: DM/web chat agent for consult booking; voice | **Core**: voice and text; PT intake/benefits | **Core**: voice receptionist while stylists are busy with clients | **Core**: voice for high call volume; must escalate emergencies and not triage |
| 4 Campaigns | **Core**: recall, reactivation, reviews | **Core**: win-back, promos, reviews | **Core**: reactivation, dropout rescue, reviews | **Core**: rebook nudges, win-back, reviews | **Core**: reminders, lapsed clients, reviews |
| 5 Attribution | **Core**: ad spend $2–4k/mo | **Core**: paid social/search-heavy | **Core (chiro) / Optional (PT)**: PT is referral-driven | **Optional**: low ad spend | **Optional** |
| 6 Website + intake | **Core**: forms; Optional: website | **Core**: landing pages + intake/consent | **Core**: intake + PI forms | **Optional** | **Core**: new-client and records-request forms |
| 7 Calendar | **Sync**: PMS is the system of record | **Optional/Sync**: may replace for consults; sync with Boulevard/Zenoti | **Sync** (cash chiro may use natively) | **Sync**: Vagaro/Square/Booksy | **Sync**: PIMS |
| 8 Billing (Stripe) | **Optional**: in-house membership plans for uninsured; financing links | **Core**: memberships, packages, deposits | **Core (chiro cash/wellness) / Optional (PT)** | **Optional**: deposits, memberships growing | **Optional**: wellness plans usually in PIMS or with a third party |
| 9 Integrations | **Core**: PMS sync is required | **Core** | **Core** | **Core**: POS/booking | **Core**: PIMS |

### Gaps
- No survey data was found on which of these modules owners would pay for separately.

---

## 6. KPIs owners track

### Takeaway
All five track **new clients/patients, show rate, rebooking/retention and average ticket**. On top of that: dental tracks **case acceptance and hygiene reappointment**, chiro tracks **PVA**, PT tracks **arrival rate and plan-of-care completion**, salon/med spa track **utilization and rebook rate**, and vet tracks **reminder compliance and revenue per FTE vet**.

### Cited Findings
- **DENTAL:** gross billings per owner dentist averaged $1,016,790 in 2025 (solo $1,110,690; non-solo $888,780; GP owners $965,660) — [Becker's Dental, ADA HPI data](https://www.beckersdental.com/?p=25458). Gross hourly billings are an ADA-tracked metric — [Becker's](https://www.beckersdental.com/benchmarking/dentists-gross-hourly-billings-up-6). A KPI list for dentists: [PatientNews](https://patientnews.com/article/the-kpis-dentists-should-care-about-but-dont-always-know).
- **MED SPA:** average ticket, staff utilization, new vs existing client visits, cancellation by rebook depth, membership sales growth, same-store revenue growth (+2% in 2025) — [Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026). 12-month patient LTV: $1,800 median, $3,500 at the 75th percentile, $5,200 at the 90th — [WebTonic](https://www.webtonic.io/blog/med-spa-aesthetics-lifecycle-and-retention-marketing-statistics) (aggregator; unverified).
- **CHIRO:** PVA (about 12 nationally), new patients/week (about 7), collections — [Planet C1](https://planetc1.com/pva-equals-knowledge/); [The Search Sherpa](https://thesearchsherpa.com/?p=2242). Commercial chiro aims for lifetime value per new patient above $1,650 — [Pulse RevOps](https://pulserevops.com/knowledge/ik0116).
- **PT:** cancel/no-show rate (5–8% acceptable), patient LTV, retention — [Pulse RevOps PT KPIs](https://pulserevops.com/industry-kpis/ik0659). WebPT survey of about 6,000 PTs: 11 appointments per PT per day — [Curogram](https://curogram.com/blog/emr-integration/webpt/improve-patient-attendance-physical-therapy).
- **SALON/BARBER:** average ticket, revenue per location, online booking rate, staff utilization, tip rate, membership growth, same-store growth, guest-visit growth — [Zenoti salon benchmark](https://www.zenoti.com/thecheckin/the-2026-beauty-and-wellness-benchmark-report-salon-edition). First-visit retention and rebook-at-checkout — [JeriCommerce](https://blog.jericommerce.com/resources/spas-salons-medspas-retention-statistics).
- **VET:** gross revenue per FTE veterinarian (AVMA metric) — [AVMA](https://ebusiness.avma.org/files/productdownloads/26_AVMA_SOTP_TOC_Intro_PRO.pdf). Client lifetime value over a 5–7 year window — [ainora](https://ainora.lt/blog/veterinary-no-show-statistics-2026).

### Inferences
Proposed KPI dashboard per pack:
- **DENTAL:** New patients/month; call answer rate; lead-to-booked %; show rate; case acceptance % and $; unscheduled treatment $; hygiene reappointment %; overdue recall count; reactivated patients; production/collections per day; cost per new patient; reviews/month.
- **MED SPA:** Leads by source and cost per lead; consult booked/show/convert %; average ticket; provider utilization; rebook rate and rebook depth; active members and membership MRR; churned members; 12-month client LTV; ROAS.
- **CHIRO/PT:** New patients/week; PVA (chiro); care-plan acceptance %; arrival rate and cancel/no-show % (target 5–8%); plan-of-care completion %; dropout in visits 1–3; visits per provider per day; referral volume by referring provider (PT); reactivations; collections per visit.
- **SALON/BARBER:** Average ticket; rebook-at-checkout %; first-visit retention %; utilization per stylist; no-show %; online booking %; lapsed clients (90d+); win-backs; membership count; revenue per stylist; retail attach.
- **VET:** New clients/month; active clients and patients (seen in 12–18 months); reminder compliance %; no-show %; call answer rate; average transaction charge; revenue per FTE DVM; wellness plan enrollment; estimate acceptance %; reviews.

### Gaps
- No association-published KPI benchmark sets were retrieved (ADA HPI Survey of Dental Practice, AAHA/VHMA benchmarks, PBA salon benchmarks, APTA/PPS benchmarks). Most are paywalled.

---

## 7. Typical agency pricing and average ticket / lifetime value

### Takeaway
Agency retainers are highest in **dental and med spa** ($2,500–$8,500/mo for full scope, plus ad spend) and lower in **chiro** (most single clinics pay $1,000–$2,500/mo). No sourced salon or vet agency pricing was found. Ticket and lifetime value line up the same way: dental and med spa are high, chiro and vet mid, salon low per visit but high frequency.

### Cited Findings
**Agency pricing**
- **DENTAL:** full-scope retainers run $2,500–$8,000/month for one location. Most private offices pay $3,500–$5,000 (SEO, PPC, reputation, reporting) plus $2,000–$4,000/month in ad spend. SEO alone runs $1,000–$2,500/month. Multi-location: $500–$1,000 per location per month plus a $1,999–$3,500 central retainer. DSOs with 25–60 locations pay $12,000–$35,000/month for full-service SEO — [Redefine Web](https://redefineweb.com/blog/dental-marketing-agency/); [RankAI dental SEO pricing](https://rankai.ai/articles/dental-seo-pricing-guide-costs-factors-roi). One-time setup fees for comparable healthcare marketing run $1,500–$5,500 — [ClicksGeek local marketing pricing](https://clicksgeek.com/?p=21294).
- **MED SPA:** $2,500–$8,500/month for a working program. Single-location SEO runs $1,500–$3,500/month plus a 90-day rollout fee of $6,000–$12,000 — [Redefine Web med spa SEO pricing](https://redefineweb.com/blog/med-spa-seo-pricing/). Another source puts retainers at $1,200–$6,500/month — [The Search Sherpa med spa SEO cost](https://thesearchsherpa.com/?p=1840).
- **CHIRO:** $1,500–$8,000/month, with websites billed separately. Most single-location clinics pay about $1,000–$2,500/month, and budget options start at $749/month — [WebTonic chiro agencies](https://www.webtonic.io/blog/best-chiropractic-marketing-companies); [The Search Sherpa](https://thesearchsherpa.com/?p=2242); [Perfect Patients](https://www.perfectpatients.com/?p=17482).
- General agency retainers run $3,000–$25,000/month depending on tier — [MarketerHire](https://marketerhire.com/blog/marketing-agency-pricing-models).

**Ticket / lifetime value / revenue**
- **DENTAL:** owner-dentist gross billings averaged about $1.02M in 2025 — [Becker's/ADA HPI](https://www.beckersdental.com/?p=25458). A new patient is worth about $850 immediately and up to $8,000 over a lifetime (vendor estimate) — [JustCall](https://justcall.io/blog/missed-dental-calls-ai-receptionist-revenue-loss.html).
- **MED SPA:** average med spa revenue was $1,398,833 in 2023, up from $1,307,587 in 2022 **[pre-2024: 2023 data, published in AmSpa's 2024 report]** — [AmSpa 2024 recap](https://www.americanmedspa.org/blog/2024-medical-spa-state-of-the-industry-executive-report-recap). AmSpa updated its statistics page in April 2026 with a newer paid report ($995); its figures were not public — [AmSpa statistics](https://www.americanmedspa.org/med-spa-statistics). Ticket: median $216, 75th percentile $346, top 10% $484 (2025) — [Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026). 12-month LTV median $1,800 — [WebTonic](https://www.webtonic.io/blog/med-spa-aesthetics-lifecycle-and-retention-marketing-statistics) (unverified).
- **CHIRO:** typical practice collections $450,425/yr, about $1,240 per new patient (Chiropractic Economics 28th survey, year unstated). Patient LTV runs $1,000–$1,800 in smaller markets and $1,500–$3,000 in major metros (The Leading Practice). The Joint charges $55 per visit — [The Search Sherpa](https://thesearchsherpa.com/?p=2242); [Lifted Logic](https://medical.liftedlogic.com/?p=1232).
- **PT:** no sourced visit-revenue or LTV figures found.
- **SALON/BARBER:** 2025 average ticket at full-service salons: median $114, 75th percentile $139, 90th $169. Specialty salons: $77/$90/$142. Revenue per location: full-service median $2.1M (75th $2.6M, 90th $5.3M); salons median $596k (75th $734k, 90th $1.33M). Tip rate is a 12% median — [Zenoti salon benchmark](https://www.zenoti.com/thecheckin/the-2026-beauty-and-wellness-benchmark-report-salon-edition). Zenoti's customers skew larger, so a typical independent salon or barbershop will be smaller.
- **VET:** client lifetime value is conservatively $2,000–$5,000; other estimates run $4,000–$10,000 per pet — [ainora](https://ainora.lt/blog/veterinary-no-show-statistics-2026); [PupPilot](https://www.puppilot.co/blog/are-you-missing-calls-what-is-it-costing-your-veterinary-clinic/).

### Inferences
- Suggested platform + AI pricing anchors (inference; not sourced): dental/med spa can bear a higher software + AI fee per location, since agency retainers there already run $2.5k–$8.5k. Chiro sits around the $1k–$2.5k retainer band. Salon/barber needs a low-touch, lower-priced SaaS tier, because a typical salon earns well under $1M and has a $77–$114 ticket.
- Per-location pricing is standard in multi-location dental ($500–$1,000/location), and the same model should apply across packs.

### Gaps
- No sourced agency pricing for **salons/barbershops** or **veterinary** clinics.
- No sourced market pricing for **AI voice receptionist** subscriptions (per-location or per-minute) in any vertical.
- No primary source for PT revenue per visit, or for dental average new-patient production from ADA HPI.

---

## 8. Industry-specific compliance and what it means for SMS, voice AI and data storage

### Takeaway
Dental, med spa (medical services), chiro and PT should be treated as **HIPAA** workloads: BAAs with every PHI subprocessor (SMS, voice, LLM, hosting), minimum-necessary content in texts, and audit logs. Vet is **not HIPAA** but falls under **state veterinary-records confidentiality laws** (33+ states). Salon/barber has no health-privacy regime. Rules that apply to all five: **TCPA** (consent; FCC says AI voices count as "artificial voice"), the **FTC Consumer Review Rule** (in force since Oct 21, 2024), and **FTC endorsement/testimonial guides** for before/after content. Chiro has a specific trap: **state bans on soliciting accident victims for 30–31 days**.

### Cited Findings
**Cross-industry**
- **TCPA healthcare exemption:** appointment and exam reminders, wellness checkups, pre-registration and prescription notices can be TCPA-exempt when sent by HIPAA-compliant providers. Conditions: messages must be free to the recipient, non-marketing, at most 160 characters, at most 1 per day and 3 per week, sent to the number the patient provided, with opt-outs honored immediately. Adding a promotion removes the exemption for that message — [AccountableHQ](https://www.accountablehq.com/post/tcpa-healthcare-exemption-explained-rules-examples-and-compliance-tips-for-providers); [Tratta](https://www.tratta.io/blog/tcpa-healthcare-exemption-rules). Care texts otherwise rely on the prior express consent given when the patient provides a mobile number — [Curogram](https://curogram.com/blog/patient-texting-consent-hipaa-tcpa-rules).
- **FCC AI voice ruling (Feb 8, 2024):** calls using AI-generated voices are "artificial or prerecorded voice" calls under the TCPA, so they need prior express consent unless an exemption or emergency applies. The FCC did not ban the technology — [Orrick](https://www.orrick.com/en/Insights/2024/02/Did-the-FCC-Really-Ban-AI-Generated-Voice-Calls-No-But-Restrictions-Apply); [Hunton](https://huntonak.com/privacy-and-information-security-law/fcc-issues-declaratory-ruling-that-tcpa-applies-to-ai-generated-voice-calls).
- **FTC Consumer Reviews and Testimonials Rule:** issued Aug 14, 2024, effective Oct 21, 2024. It bans fake or AI-generated reviews, buying reviews, incentives conditioned on a particular sentiment, undisclosed insider reviews, company-controlled "independent" review sites, review suppression (removal or threats), and fake social indicators. Civil penalties reach nearly $52,000 per violation — [FTC press release](https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials); [WSGR](https://wsgr.com/en/insights/ftc-issues-final-rule-banning-fake-and-misleading-consumer-reviews-and-testimonials.html).
- **FTC Endorsement Guides (updated 2023) [pre-2024: 2023]:** before/after visuals must show typical results or carry a clear disclosure of typical outcomes; material connections must be disclosed — [DJ Holt Law](https://djholtlaw.com/medspa-compliance-2025-your-essential-guide-to-avoiding-costly-penalties/).
- **HIPAA messaging:** PHI messaging requires platforms that sign BAAs and encrypt messages — [Zenoti medspa marketing guide](https://www.zenoti.com/medspa-marketing-guide); [DJ Holt Law](https://djholtlaw.com/medspa-compliance-2025-your-essential-guide-to-avoiding-costly-penalties/).
- Consent records should store timestamp, source, disclosures, IP/device and staff/user ID — [AccountableHQ](https://www.accountablehq.com/post/tcpa-healthcare-exemption-explained-rules-examples-and-compliance-tips-for-providers).

**MED SPA**
- Identifiable patient photos and videos (faces, names, distinguishing marks) used in marketing need HIPAA authorization and safeguards. Photos must not be altered, and consent withdrawal must remove the image from every location — [DJ Holt Law](https://djholtlaw.com/medspa-compliance-2025-your-essential-guide-to-avoiding-costly-penalties/); [Katten](https://quickreads.ext.katten.com/post/102lvv0/med-spas-at-the-intersection-of-beauty-wellness-and-law).
- **Texas HB 3749 ("Jenifer's Law"):** signed June 20, 2025, effective Sept 1, 2025. It covers elective IV therapy outside physician offices and licensed facilities. Only physicians, PAs, APRNs or RNs may administer it, under physician supervision, and delegation to unlicensed staff is no longer allowed — [Texas House bill analysis](https://capitol.texas.gov/tlodocs/89R/analysis/html/HB03749H.htm); [Polsinelli](https://www.polsinelli.com/publications/new-texas-iv-therapy-law); [National Law Review](https://natlawreview.com/article/needle-little-regulation-what-texass-new-iv-therapy-law-really-says).

**CHIRO/PT**
- **Accident-victim solicitation bans:** Texas bars soliciting accident/disaster victims for 31 days **[pre-2024: 2007 bill analysis]** — [Texas HB 1519 analysis](https://capitol.texas.gov/tlodocs/80R/analysis/html/HB01519E.htm). Kentucky bars contacting motor vehicle accident victims within 30 days **[pre-2024: 2015 article]** — [Insurance Journal](https://www.insurancejournal.com/magazines/mag-features/2015/08/17/378194.htm). Ohio requires 30 days before contacting auto-accident or crime victims by call, text or email; US mail is allowed — [MS Law Group](https://mslawgroup.com/health-care-practitioners-beware-ohio-enacts-new-law-regulating-telephone-solicitations). New Jersey proposed a 31-day ban **[pre-2024: 1996–97 bill]** — [NJ S693](https://www.njleg.state.nj.us/9697/Bills/S1000/693_I1.htm). Chiropractor–lawyer arrangements have been reported to get around Indiana's 30-day rule — [Indiana Lawyer](https://theindianalawyer.com/?p=132794).

**VET**
- HIPAA does not apply to animal records. At least 33 states regulate the confidentiality of veterinary records, most treating them as privileged and requiring written client authorization for release. Exceptions include subpoena/court order, public-health or animal-welfare officials, and anonymized research — [AccountableHQ](https://www.accountablehq.com/post/does-hipaa-apply-to-animals-no-privacy-rules-for-pet-and-veterinary-records-explained); [The Horse](https://thehorse.com/136323/unintended-consequences/). Examples: [Florida Admin. Code 61G18-18.002](https://www.law.cornell.edu/regulations/florida/Fla-Admin-Code-Ann-R-61G18-18-002), [Michigan R 338.4921](https://www.law.cornell.edu/regulations/michigan/Mich-Admin-Code-R-338-4921), [Indiana Code 25-38.1-4-5.5](https://law.justia.com/codes/indiana/title-25/article-38-1/chapter-4/section-25-38-1-4-5-5).

### Inferences
**Pack compliance flags (proposed):**
- `hipaa=true` for dental, med spa, chiro, PT: BAA required with SMS, voice and LLM vendors and hosting. PHI fields are masked in UI/exports and excluded from SMS bodies ("You have an appointment tomorrow at 2pm", not the procedure name) and from LLM prompts unless the LLM vendor signs a BAA. Access is audit-logged. Data is encrypted at rest and in transit.
- `sms_mode`: **transactional** (reminders, confirmations; may use the healthcare exemption only for HIPAA covered entities) kept separate from **marketing** (reactivation, promos, win-back; needs documented prior express written consent and an opt-out footer). The campaign builder should refuse to add promotional content to a reminder template in healthcare packs.
- `voice_ai_outbound`: blocked unless a consent record exists (FCC 2024 ruling). Inbound AI reception is the lower-risk entry point. The AI must not give medical or veterinary advice, and the pack scripts need emergency escalation (dental trauma, vet emergency "toxin ingestion / not breathing" → transfer or ER referral).
- `review_requests`: send to all customers (no sentiment-conditioned incentives). AI-written or staff reviews are never allowed (FTC rule).
- `before_after_media` (med spa, salon): photo-consent field must be true, with typical-results disclaimer text attached.
- `pi_solicitation_hold` (chiro): block SMS, email and calls to PI leads whose accident date falls inside the state hold window (30–31 days in TX/KY/OH), and flag leads sourced from accident reports.
- **Vet:** no BAA needed, but records release requires written client authorization, so store an authorization flag and date. Inference: the TCPA healthcare exemption is written around HIPAA providers, so vet reminder texts should not rely on it; collect express consent at intake. Verify with counsel.
- **Cash-only practices** (some med spas and chiro offices) may not be HIPAA "covered entities" if they never conduct standard electronic insurance transactions. The platform should still apply HIPAA controls to any pack that handles medical treatment data. Inference only; confirm with counsel.

### Gaps
- Not researched due to budget: state **call-recording consent** (all-party states such as CA and FL matter for voice AI recording), **A2P 10DLC** carrier registration rules, the status of the proposed **HIPAA Security Rule update**, state **corporate practice of medicine** and med spa ownership rules beyond Texas, state medical/dental/chiro board rules on **testimonials**, and state cosmetology board rules.
- No verification of whether the FTC review rule explicitly covers "review gating". Google's review policies were not checked.

---

## 9. Market attractiveness (establishments, revenue, tech adoption, how they buy)

### Takeaway
By count, **dental (~136k establishments)** and **salon/barber (~84k employer establishments)** are the largest, followed by **chiro (~66k businesses)**, **PT (~39k clinics)**, **vet (~27–30k practices)** and **med spa (~10.5k, but $1.4M average revenue, mostly single-location, growing fastest)**. Med spa and dental combine high revenue per location with high marketing spend. Vet and PT have strong retention needs but gated integrations. Salons are numerous but have low tickets and already-bundled booking tools.

### Cited Findings
**DENTAL**
- Offices of dentists (NAICS 621210): 135,665 establishments and 1,028,889 employees (Census CBP 2023), with $160.3B revenue (2022 Economic Census) — [Cleat NAICS 621210](https://cleat.ai/naics/621210) (aggregator of Census data; the Census API now requires a key and could not be queried directly).
- About 200,000 practicing dentists. 16.1% were DSO-affiliated in 2024, up from 7.2% in 2015, and more than 1 in 4 dentists within 10 years of graduation are DSO-affiliated. DSO share ranges by state from 27% (NV, CO) to 2% (HI) — [Becker's Dental](https://www.beckersdental.com/?p=19062); [ADA News Nov 2025](https://adanews.ada.org/new-dentist/2025/november/hpi-more-new-dentists-affiliated-with-dsos/).
- Owner-dentist gross billings were about $1.02M in 2025 — [Becker's/ADA HPI](https://www.beckersdental.com/?p=25458).
- Communication tech is already widely adopted: Weave has 39,625 locations across dental, optometry, vet and medical — [Weave FY2025](https://www.businesswire.com/news/home/20260218591820/en/Weave-Announces-Fourth-Quarter-and-Full-Year-2025-Financial-Results/).

**MED SPA**
- 10,488 med spas in 2023, up from 8,899 in 2022. 81% are single-location. Average revenue was $1.40M. The industry exceeds $17B and grows more than $1B/yr **[pre-2024: 2023 data]** — [AmSpa 2024 recap](https://www.americanmedspa.org/blog/2024-medical-spa-state-of-the-industry-executive-report-recap); [AmSpa statistics](https://www.americanmedspa.org/med-spa-statistics).
- Medspas were among the fastest-growing segments, with 18% center growth in 2025 (Zenoti platform) — [Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026).

**CHIRO/PT**
- Chiro: 65,850 chiropractor businesses in 2025 (+0.6% vs 2024) and 182,565 people employed in the industry — [IBISWorld](https://www.ibisworld.com/united-states/number-of-businesses/chiropractors/1559/). About 61,200 chiropractors were employed **[pre-2024: BLS May 2023]** — [MasterMind Behavior](https://mastermindbehavior.com/post/chiropractic-statistics); state breakdown at [Statista](https://statista.com/statistics/1302949/number-of-employed-chiropractors-by-us-state).
- PT: about 39,000 active outpatient PT clinics (June 2026). 82% (~32,000) are independents or groups under 25 clinics; the top 5 chains hold 11% (~4,200) and the top 10 hold 17% (~6,750). APTA's 2024 sizing was 38,000–40,000. Medicare fee-schedule cuts since 2021 have squeezed independent margins — [Orbital PT market](https://www.withorbital.com/data/largest-physical-therapy-chains-in-the-us/).
- Buyers: the PT clinic owner or office manager — [Orbital](https://www.withorbital.com/data/largest-physical-therapy-chains-in-the-us/). Chiro EHR use is concentrated in solo and 2-doctor owner-operated practices — [Orbital ChiroTouch](https://withorbital.com/data/software/chirotouch/).

**SALON/BARBER**
- About 84,000 US hair care establishments: almost 80,000 beauty salons and over 5,000 barber shops (employer establishments; last updated June 2024) — [First Research Hair Care Services](https://www.firstresearch.com/industry-research/Hair-Care-Services.html).
- BLS projects 5% employment growth for barbers, hairstylists and cosmetologists over 2024–2034 — [Beancount guide citing BLS](https://beancount.io/blog/2026/05/18/salon-barbershop-booth-rental-bookkeeping-schedule-c-vs-schedule-e-1099-shop-owners-booth-renters-self-employment-records-guide).
- Booth renters run independent businesses inside salons: they set their own prices and hours and book their own clients — [same source](https://beancount.io/blog/2026/05/18/salon-barbershop-booth-rental-bookkeeping-schedule-c-vs-schedule-e-1099-shop-owners-booth-renters-self-employment-records-guide).
- Software is widely used: Vagaro alone is estimated at 85,000–100,000 owner-run salons, spas and studios — [Orbital Vagaro](https://www.withorbital.com/data/software/vagaro/).

**VET**
- Practice counts conflict. AVMA data cited as 56,092 practicing veterinarians at 27,123 practices — [Causo hub citing AVMA](https://hub.causo.ai/guides/veterinary-clinics-list-2026); [AVMA economics](https://www.avma.org/resources-tools/veterinary-economics). Orbital, citing AVMA 2024, gives ~30,402 active practices and 129,375 licensed veterinarians — [Orbital vet universe](https://www.withorbital.com/data/how-many-veterinarians-in-the-us/). The gap probably reflects different scopes (private-practice sample vs all licensed vets).
- Ownership: about 30% of companion-animal general practices are corporate-owned and about 70% independent (Brakke estimate). Overall estimates run 25% to almost 50%, up from under 10% a decade ago. About 75% of specialty/emergency practices are corporate/PE-owned — [American Economic Liberties Project](https://www.economicliberties.us/our-work/the-save-our-pets-act-stopping-the-corporate-takeover-of-veterinary-practices/); [dvm360](https://www.dvm360.com/view/how-many-practices-have-consolidators-swallowed). Mars (~2,200 locations) holds under 8% — [Orbital](https://www.withorbital.com/data/how-many-veterinarians-in-the-us/).
- Companion-animal revenue per FTE vet fell in 2025 against 2024 — [AVMA](https://ebusiness.avma.org/files/productdownloads/26_AVMA_SOTP_TOC_Intro_PRO.pdf).

### Inferences
Proposed build order (judgment combining count, revenue per location, marketing spend, integration ease and compliance cost):
1. **Med spa:** highest marketing intensity and ticket; 81% single-location owners who buy directly; consult pipelines plus memberships use every module; HIPAA is needed but there are no insurance workflows. Weakness: a small universe (~10.5k), and Boulevard/Zenoti AI features compete.
2. **Dental:** largest healthcare universe (~136k establishments, ~$1M billings per owner dentist), easiest PMS sync (NexHealth Synchronizer, Open Dental API) and clear ROI (missed calls, treatment plans). Weakness: Weave/NexHealth already well established; 16% of dentists (and rising) in DSOs with central procurement.
3. **Chiro:** ~66k businesses, cash/wellness memberships, marketing-driven, retainers of $1k–$2.5k. Needs the PI-solicitation guard.
4. **Vet:** ~27–30k practices, about 70% independent, high client lifetime value, reminder-heavy; no HIPAA (lower compliance cost). Weakness: PIMS APIs are gated (IDEXX partner review, 24–72h batches).
5. **PT:** ~39k clinics, 82% independent; plan-of-care dropout (70%) is a strong use case. Weakness: insurance/referral-driven (less marketing spend), Medicare margin pressure, and WebPT/Jane integration gating.
6. **Salon/barber:** large count (~84k employer establishments, plus many solo booth renters) and low compliance burden. Weakness: low ticket ($77–$114 median), booking incumbents (Vagaro, Booksy, Square, Boulevard) already bundle reminders and marketing, and willingness to pay is lower. Best sold as a lighter, self-serve tier.
- Chiro and PT can share one pack with a "payer model" switch (cash/wellness vs insurance/plan of care). Salon and barber can share one pack with a "booth-renter mode" switch.

### Gaps
- Census CBP and Nonemployer Statistics could not be pulled directly (the API requires a key). Solo/nonemployer counts for salons, barbers and chiros, which are likely much larger than employer counts, are missing.
- Little sourced information on **how owners buy** (trade shows, associations, PMS marketplaces, referrals, agency cold outreach) in any vertical.
- No current (2024+) AmSpa establishment count was available publicly; the April 2026 report is paywalled.

---

## 10. Summary: what the 5 industries share vs where they differ

### Takeaway
One universal core fits all five: **lead capture → booking → reminders → show → rebook/recall → review**, run by an AI receptionist and a text agent over an omnichannel inbox, synced to an external system of record. The packs differ in **(a)** the post-visit conversion object (treatment plan, consult/package, care plan, rebooking interval, per-pet reminder), **(b)** the data model (Pet child object; guarantor/family; payer/authorization), **(c)** the compliance profile (HIPAA vs state vet law vs none, plus med spa advertising and chiro PI rules), and **(d)** integration difficulty (open dental APIs vs gated vet/PT/chiro vs Enterprise-only Boulevard).

### Cited Findings
- **Shared:** missed calls (20–38% dental, 25–30% vet) and no-shows (15–31% PT, 10–15% vet, ~20% salons without reminders) appear in every vertical — [ainora dental](https://ainora.lt/blog/dental-practice-phone-call-statistics-2026); [PupPilot vet](https://www.puppilot.co/blog/missed-calls-lost-revenue-the-real-cost-of-a-busy-vet-front-desk); [Kemtai PT](https://kemtai.com/blog/how-much-revenue-are-you-losing-to-patient-no-shows/); [SchedulingKit salon](https://schedulingkit.com/hub/industry-guides/salon-industry-scheduling-statistics).
- **Shared:** rebooking depth predicts retention in both salons (72% vs 4% cancellation) and medspas (37% vs 4%) — [Zenoti salon](https://www.zenoti.com/thecheckin/the-2026-beauty-and-wellness-benchmark-report-salon-edition); [Zenoti medspa](https://zenoti.com/thecheckin/medspa-trends-2026).
- **Shared:** memberships are growing in medspas (+13%) and salons (+36% full-service) — same Zenoti sources.
- **Shared:** all five are subject to TCPA (including the FCC AI-voice ruling) and the FTC review rule — [FTC](https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials); [Orrick](https://www.orrick.com/en/Insights/2024/02/Did-the-FCC-Really-Ban-AI-Generated-Voice-Calls-No-But-Restrictions-Apply).
- **Different:** HIPAA applies to the human-health verticals, while vet records fall under 33+ state laws — [AccountableHQ](https://www.accountablehq.com/post/does-hipaa-apply-to-animals-no-privacy-rules-for-pet-and-veterinary-records-explained).
- **Different:** integration access ranges from Open Dental's open REST API and NexHealth's unified API, to Jane's vetted-partner-only API with no webhooks, IDEXX partner review with 24–72h batches, and Boulevard's Enterprise-only API — [NexHealth](https://synchronizer.nexhealth.com/); [supergood Jane](https://supergood.ai/api-report-card/jane-app); [supergood Cornerstone](https://supergood.ai/api-report-card/idexx-cornerstone); [supergood Boulevard](https://supergood.ai/api-report-card/boulevard).
- **Different:** ownership structure. Medspas are 81% single-location; dentists 16.1% DSO-affiliated; vet ~25–30% corporate; PT 82% independent — [AmSpa](https://www.americanmedspa.org/blog/2024-medical-spa-state-of-the-industry-executive-report-recap); [Becker's](https://www.beckersdental.com/?p=19062); [dvm360](https://www.dvm360.com/view/how-many-practices-have-consolidators-swallowed); [Orbital PT](https://www.withorbital.com/data/largest-physical-therapy-chains-in-the-us/).

### Inferences
- **Universal platform requirements surfaced by these packs:** custom objects with parent-child relations (Pet, Family); PHI field flags; separate transactional and marketing SMS consent; outbound voice-AI consent gating; computed "next due" dates; recall/rebook pipelines fed by sync; per-location pricing; CSV import as the universal migration fallback.
- **Pack switches instead of separate packs:** chiro vs PT (payer model), salon vs barber (booth-renter mode, walk-in queue), med spa (medical vs non-medical services toggle that sets HIPAA flags).
- **Differentiation vs incumbents:** incumbents (Weave, NexHealth, Vagaro, Boulevard, Zenoti, Mindbody) already cover reminders and basic AI reception. The agency's edge has to be cross-channel lead capture, attribution, AI campaign building and pipelines for high-value follow-up (treatment plans, consults, estimates), which the PMS/booking tools handle poorly.

### Gaps
- Overall caveat: most pain-point statistics are vendor-sourced. Association-grade data (ADA HPI Survey of Dental Practice, AmSpa 2026 report, AVMA economic reports, AAHA/VHMA benchmarks, PBA salon data, APTA/PPS) is paywalled and was not accessed in full.
- The web search budget for this session ran out before vendor API pages for Vagaro, Zenoti, Square, WebPT, ChiroTouch and ezyVet could be checked.
