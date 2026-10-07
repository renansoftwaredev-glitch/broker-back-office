# Unanswered leads fund every industry pack

Every US small business the platform will meet fits one of six archetypes: appointment, job/estimate, high-ticket consult, membership, visit/transaction (hospitality and retail), or B2B service. The archetype matters more than the industry label. It decides the pipeline shape, the second "money" pipeline that earns after the first sale, the system of record to sync rather than replace, and the compliance profile. The largest documented money leak is the same everywhere: inquiries nobody answers. **Only 52% of home-services callers reach a person** ([Invoca 2026](https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026)). **Only 40% of mystery-shopped law firms answered the phone** ([Clio 2024 via 2Civility](https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/)). **57% of fitness inquiries got no reply** ([KeepMe](https://www.keepme.ai/case-studies/research-the-state-us-fitness-operator-lead-conversion), vendor). So an AI receptionist with instant text-back is the universal Starter offer. The Growth and Complete tiers add each pack's retention pipelines (dental recall, med spa rebooking, HVAC memberships, insurance renewals, failed-payment recovery), and their value builds over time. The money is real, but it has to be calculated from each client's own call logs and database, because vendors selling the fix publish most of the pain-point statistics. With deliberately conservative inputs, the worked examples below recover about **$3,400 a month for a single dental office from missed calls alone** and **about $16,700 a month for a $2M HVAC company**, against fees of $300 to $5,000 a month. In most verticals, one or two extra customers a month pay for a Growth-tier fee. Build order: **HVAC and plumbing plus law-firm intake first** (no HIPAA, quantified pain, owners already paying agencies). Then build a HIPAA "healthcare cell" for med spa, dental and chiro/PT, then a membership core led by martial arts. Ship solar, mortgage and retail last. The research web-search budget ran out, so material gaps remain. The main ones are agency pricing and per-case values for law, insurance and mortgage, primary-source missed-call rates, reactivation response rates, and API details for about 30 vendors.

## Every number here carries a provenance label

Each figure is labeled. A linked figure is sourced. **(vendor)** marks a figure from a company that sells software or services for the problem it measures, such as AI-phone vendors, booking and POS platforms reporting their own customer data, and agencies; treat it as directional and probably inflated. **(secondary)** marks a third party reporting someone else's data. **(weak)** marks an aggregator that cites unnamed research. **(stale: YEAR)** marks data older than 2024. Two sources need extra care. Supergood wrote most of the API "report cards" and sells unofficial API access, so its facts about how access works are more reliable than its letter grades. Orbital, the source for many market counts, sells lead lists. **[assumption]** marks an input chosen for illustration, and **[computed]** marks arithmetic on labeled inputs. Pipeline stage names, field lists, module-fit ratings and build ranks are design proposals derived from the cited workflows, not survey results.

The nine modules referenced throughout are: (1) core CRM with pipelines and custom fields, (2) conversations inbox, (3) AI agents for chat, voice and back-office work, (4) campaigns for reminders, reactivation and reviews, (5) attribution and reporting, (6) website and intake forms, (7) calendar and booking, (8) memberships and billing on Stripe, and (9) vendor integrations.

## Six archetypes cover 23 industries with one shared core

Every industry runs the same universal spine: capture the lead, answer within a minute, qualify, book, remind, show, convert, then retain and ask for a review. The archetypes differ in what happens after the first sale, and that is where most lifetime revenue sits.

- **Appointment businesses** earn through recall and rebooking.
- **Job/estimate trades** earn through unsold-estimate follow-up and maintenance plans.
- **Consult firms** earn through intake speed and a long nurture or renewal cycle.
- **Membership businesses** earn by preventing churn in months two to four and recovering failed payments.
- **Visit/transaction businesses** have no deal pipeline at all. Their lifecycle stage is computed from point-of-sale data.
- **B2B sellers** need company records, proposals and retainers.

Five research notes independently reached the same architecture: one base pack per archetype, with thin per-industry overlays for the stage gate, the field set, the AI guardrail prompts, the connector and the compliance flags.

The table ranks all 23 industries. Compliance levels are defined as follows:

- **Low:** only the baseline every pack carries (TCPA, CAN-SPAM, FTC review rule).
- **Medium:** the baseline plus one industry rule set.
- **High:** HIPAA or professional-conduct rules.
- **Very high:** several statutes with cancellation or disclosure mechanics, plus heavy TCPA litigation.

Integration difficulty is defined as follows:

- **Easy:** an open self-serve API, or no incumbent system worth keeping.
- **Medium:** plan-gated access or per-site activation.
- **Hard:** a partner review, batch-only data, or no API at all.

| Industry | Archetype | Core modules | Top pain point | Headline ROI driver | Compliance | Integration | Build rank |
|---|---|---|---|---|---|---|---|
| HVAC | Job/estimate | 1–9 | About 34% of calls reach a person ([Invoca, secondary reading](https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026)) | Recovered calls, unsold replacement estimates (~$7,500), membership renewals | Medium | Medium | 1 |
| Plumbing | Job/estimate | 1–9 | Time-critical emergency and after-hours calls | Emergency dispatch, water-heater and repipe estimates | Medium | Medium | 2 |
| Law firms | Consult | 1–9 | 40% answer the phone; 26% of web forms unanswered after 7 days ([Hennessey](https://www.hennessey.com/2025-lead-form-response-time-study/)) | Signed cases from captured inquiries | High | Easy (Clio) to hard (Filevine, Smokeball) | 3 |
| Med spa | Appointment | 1–6, 8, 9; 7 sync | Once-rebooked clients cancel 37% of appointments ([Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026), vendor) | Consult conversion, rebook depth, memberships | High (HIPAA) | Medium | 4 |
| Dental | Appointment | 1–6, 9; 7 sync | 20–38% of calls missed ([ainora](https://ainora.lt/blog/dental-practice-phone-call-statistics-2026), vendor) | New-patient calls, unscheduled treatment, recall | High (HIPAA) | Easy | 5 |
| Roofing | Job/estimate | 1–6, 9 | ~$228 per Google lead; first responder wins ([Search Sherpa](https://thesearchsherpa.com/roofing-seo-cost/), agency) | Storm speed-to-lead, insurance-claim pipeline | High | Hard | 6 |
| Martial arts | Membership | 1–8 | 8% of money owed uncollected; 37% have retries off ([Gymdesk](https://gymdesk.com/blog/martial-arts-industry-statistics), vendor) | Trial conversion 71%→85%, failed-payment recovery | Medium-high | Easy (replace via CSV + Stripe) | 7 |
| Chiro / PT | Appointment | 1–6, 9; 8 for cash chiro; 7 sync | 70% of PT patients do not finish care ([WebPT](https://webpt.com/blog/expectation-vs-reality-why-patients-really-drop-out-of-therapy)) | Plan-of-care adherence, new-patient capture | High (HIPAA + PI holds) | Hard | 8 |
| High-ticket coaches | B2B service | 1–8 | ~25% of sales calls no-show (low confidence) | Show-rate and close-rate lift | Medium-high | Easy | 9 |
| Restaurants | Visit/transaction | 1–5, 9 | Quick-service restaurants (QSR) miss 40% of calls ([Revmo](https://revmo.ai/guides/state-of-calls-report), vendor) | Recovered phone orders, regulars retention | Medium | Medium-hard | 10 |
| Real estate | Consult | 1–5, 7, 9 | 7% use chatbots; 46% see no AI impact ([HousingWire](https://www.housingwire.com/articles/nar-2025-technology-survey-realtor-tech-usage-trends/)) | Speed-to-lead and nurture → extra closings | Medium-high | Easy | 11 |
| Independent insurance | Consult | 1–4, 6, 9 | Renewal and remarketing load across 17 carriers ([Big I](https://www.independentagent.com/news/big-i-and-future-one-release-2024-agency-universe-findings/)) | Retention, cross-sell | Medium-high | Hard | 12 |
| Boutique fitness / CrossFit | Membership | 1–7, 9 | Intro-offer conversion; 15% class no-shows (weak) | Intro conversion, win-back | Medium | Medium | 13 |
| Auto repair | Job/estimate | 1–5, 7, 9 | Up to 21% of service calls unanswered ([Marchex](https://www.marchex.com/up-to-21-percent-of-automotive-service-customer-calls-go-unanswered-creating-significant-revenue-leakage/)) | Declined-work recapture, reminders | Low-medium | Medium | 14 |
| Veterinary | Appointment | 1–4, 6, 9; 7 sync | 25–30% of calls missed ([PupPilot](https://www.puppilot.co/blog/missed-calls-lost-revenue-the-real-cost-of-a-busy-vet-front-desk), vendor) | Per-pet reminders, new-client calls | Medium | Hard | 15 |
| Residential cleaning | Job/estimate | 1–4, 6–8 | One-time cleans that never become recurring | Recurring conversion ($4,160/yr client, agency) | Low | Easy | 16 |
| Salon / barber | Appointment | 1–4, 9; 7 sync | ~20% no-shows without reminders ([SchedulingKit](https://schedulingkit.com/hub/industry-guides/salon-industry-scheduling-statistics), weak) | Rebook at checkout, reminders | Low | Medium | 17 |
| Gyms / health clubs | Membership | 1–5, 9 | 57% of inquiries unanswered (vendor) | Speed-to-lead, failed payments, 90-day onboarding | Medium | Hard | 18 |
| Consultants | B2B service | 1–4, 7, 8 | 70% generate eight or fewer sales calls a month ([Consulting Success](https://consultingsuccess.com/consulting-statistics)) | Proposal follow-up, retainer conversion | Low-medium | Hard (HoneyBook/Dubsado) | 19 |
| Independent retail | Visit/transaction | 1–5, 9 | 70.22% online cart abandonment ([Baymard](https://baymard.com/lists/cart-abandonment-rate)) | Cart recovery, second purchase | Low-medium | Easy | 20 |
| Mortgage brokers | Consult | 1–7, 9 | Volatile loan-officer base; refinance recapture | Rate-drop refi alerts to past clients | Very high | Medium | 21 |
| Residential solar | Job/estimate | 1–3, 5, 6, 9 | Purchased leads close 5–8% ([SurgePV](https://www.surgepv.com/blog/solar-close-rate)) | Appointment setting, cancellation-window retention | Very high | Medium | 22 |
| Marketing agencies | B2B service | 1–5, 7, 8 | 78% annual client retention at 7-figure agencies ([Predictable Profits](https://predictableprofits.com/2025-agency-growth-benchmark-key-metrics-from-300-7-8-figure-agencies/), agency) | Outbound, client retention | Low-medium | Easy | 23 |

## Appointment businesses lose money after the first visit

Dental, med spa, chiro/PT, salon/barber and vet practices share a front half: lead, contact, booking, confirmation, show, first purchase. They diverge in what converts after the first visit:

- **Dental:** a treatment plan.
- **Med spa:** a consult, then a package or membership.
- **Chiro and PT:** a care plan.
- **Salons:** a rebooking interval.
- **Vet:** per-pet preventive reminders.

In each case the second pipeline (recall, rebooking or reactivation) is where most retained revenue sits. The practice-management system (PMS) or booking system remains the system of record, and the CRM syncs with it rather than replacing it.

| Industry | Main pipeline → second pipelines | Must-have fields beyond the base | Systems to sync or migrate | Owner KPIs |
|---|---|---|---|---|
| Dental | New patient (inquiry → insurance verified → booked → exam → treatment presented → scheduled → completed); treatment-plan follow-up; hygiene recall and reactivation fed by PMS sync | PMS patient ID, insurance carrier and type, guarantor/family link, next recall due, unscheduled treatment $, plan total and patient portion, financing | Dentrix, Eaglesoft, Open Dental, NexHealth Synchronizer; Weave as incumbent | New patients, call answer rate, case acceptance, unscheduled treatment $, hygiene reappointment %, overdue recall |
| Med spa | Consult-to-treatment with deposit; treatment-cadence rebook; membership lifecycle | Treatment interests, last treatment and next due date, units (PHI), membership tier, package sessions left, good-faith exam date, treatment and photo consent | Boulevard, Zenoti, Mindbody, Vagaro, Mangomint, Fresha | Consult show and convert %, average ticket, provider utilization, rebook depth, membership MRR |
| Chiro / PT | Chiro: exam → report of findings → care plan → maintenance. PT: referral → benefits verified → evaluation → plan of care → discharge. Adherence pipeline with an "at risk, visits 1–3" stage; personal-injury (PI) sub-pipeline with a compliance hold | Payer type, visits authorized and used, authorization expiry, referring provider, prescribed visits, discharge reason, accident date with computed solicitation-hold date | ChiroTouch, ChiroFusion, Jane, WebPT | Patient visit average (PVA), new patients per week, arrival and cancel rate, plan-of-care completion |
| Salon / barber | New client → rebooked second visit → regular (3+ visits) → member; retention (due → at risk → lapsed); high-ticket consults (extensions, bridal) | Preferred stylist, owning booth renter, rebook interval, color formula, patch-test date, no-show count, card on file | Vagaro, Booksy, Square, Boulevard, Mindbody, Fresha | Rebook at checkout, first-visit retention, utilization, online booking share, average ticket |
| Vet | New client → records requested → first visit → wellness plan; per-pet preventive reminders; estimate follow-up; lapsed client | Owner record plus a Pet child object (species, date of birth, rabies and core-vaccine due dates, pet insurance, deceased flag that stops all reminders) | Cornerstone, ezyVet, AVImark, Covetrus Pulse, Vetspire | Reminder compliance, active patients, no-show %, revenue per FTE vet, estimate acceptance |

### The pain shows up as missed calls, cancellations and dropout

**Dental.** Practices miss **20–38% of calls**, and up to 68% at lunch and other peaks ([ainora](https://ainora.lt/blog/dental-practice-phone-call-statistics-2026), vendor). Two other vendors put the figure at about 35% ([Voicestack](https://resources.voicestack.com/article/why-missed-calls-are-killing-your-dental-practice), vendor) and 38% ([JustCall](https://justcall.io/blog/missed-dental-calls-ai-receptionist-revenue-loss.html), vendor). A missed new-patient call is valued at **about $850 immediately and up to $8,000 over a lifetime** ([JustCall](https://justcall.io/blog/missed-dental-calls-ai-receptionist-revenue-loss.html), vendor).

**Med spa.** Losses come from thin new-client flow and shallow rebooking. **New-client visits fell 11% in 2025.** Clients rebooked only once cancelled **37%** of those appointments, against **4%** for clients rebooked two or more times. Median provider utilization was **38%**, and the median ticket was **$216 against $484 for the top 10%** ([Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026), vendor, customer base skews larger).

**Salons.** The same rebooking pattern is stronger. Guests rebooked once cancel **72%** of appointments against 4% after two or more rebooks ([Zenoti salon benchmark](https://www.zenoti.com/thecheckin/the-2026-beauty-and-wellness-benchmark-report-salon-edition), vendor). The average salon rebooks **10%** of clients within 24 hours, against **30%** at top earners ([Zenoti](https://www.zenoti.com/thecheckin/how-salons-can-make-more-money-without-raising-prices), vendor).

**PT.** About **20% of patients drop out by visit three** and **70% never finish their plan of care** ([WebPT](https://webpt.com/blog/expectation-vs-reality-why-patients-really-drop-out-of-therapy)). One case study found that raising retention from 85% to 88% across 14 sites produced **$150,000 in new revenue with no new patients** ([Curogram](https://curogram.com/blog/emr-integration/webpt/improve-patient-attendance-physical-therapy), secondary). No-shows run 15–31% of PT appointments ([Kemtai](https://kemtai.com/blog/how-much-revenue-are-you-losing-to-patient-no-shows/), vendor), against an acceptable 5–8% ([Pulse RevOps](https://pulserevops.com/industry-kpis/ik0659)).

**Vet.** Clinics miss **25–30% of calls**, over 60% at peaks ([PupPilot](https://www.puppilot.co/blog/missed-calls-lost-revenue-the-real-cost-of-a-busy-vet-front-desk), vendor). No-shows run **10–15%**, or 20–25% without confirmation workflows ([ainora](https://ainora.lt/blog/veterinary-no-show-statistics-2026), vendor). IDEXX gives a separate figure of 10–20% ([IDEXX](https://software.idexx.com/resources/blog/maximizing-veterinary-client-retention-what-to-do-when-pet-owners-miss-appointments), vendor). Client lifetime value is put at a conservative **$2,000–$5,000** ([ainora](https://ainora.lt/blog/veterinary-no-show-statistics-2026), vendor).

### Why each module earns its place

**Modules 1, 2, 3, 4 and 9 are core in all five industries.**
- **AI voice (module 3):** dental, vet and chiro have the highest missed-call exposure, so voice is the opening offer there.
- **Rebooking and reminder campaigns (module 4):** these are the opening offer for salons and med spas, because their losses come from cancellations and lapsed clients.
- **Reminder effect sizes:** platform data shows automated SMS reminders cutting salon no-shows **35%**, combined SMS and email up to **50%**, and deposits **45%** ([SchedulingKit](https://schedulingkit.com/hub/industry-guides/salon-industry-scheduling-statistics), weak). Healthwell PT cut no-shows **40.5%** with automated outreach ([Welcome.ai case study](https://welcome.ai/content/healthwell-pt-achieves-405-reduction-in-no-show-rates-with-penciled.md), vendor).

**Module 8 (billing) is core only for med spa and cash or wellness chiro.**
- Med spa membership sales grew **13%** in 2025 ([Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026), vendor).
- Full-service salon memberships grew **36%**, and membership salons retained existing guests at **4x** the rate of non-membership salons ([Zenoti salon](https://www.zenoti.com/thecheckin/the-2026-beauty-and-wellness-benchmark-report-salon-edition), vendor). Billing is therefore a strong optional add-on for salons.

**Module 5 (attribution) is core where ad spend is high.** Dental practices spend another **$2,000–$4,000 a month** on Google Ads and Local Services Ads on top of agency fees ([Redefine Web](https://redefineweb.com/blog/dental-marketing-agency/), agency).

**Module 7 (calendar) syncs with the PMS rather than replacing it.**

**Module 9 (integration) is part of the pitch.** Treatment-plan follow-up, plan-of-care adherence and per-pet reminders all need PMS data.

### Integration difficulty runs from easy to gated

| Industry | Main systems | Access and API status |
|---|---|---|
| Dental | Dentrix, Eaglesoft, Open Dental | Easiest. These three hold most North American installs ([Siotek](https://siotek.net/resources/dental-practice-management-software-comparison), IT vendor opinion). Open Dental has an open REST API with 200+ endpoints ([ainora](https://ainora.lt/blog/ai-receptionist-open-dental-integration-guide), vendor). NexHealth Synchronizer gives one read/write/webhook API across Dentrix, Eaglesoft, Open Dental, PracticeWorks and 10+ others ([NexHealth](https://synchronizer.nexhealth.com/)). Dentrix Ascend API access needs a signed agreement plus SOC 2 Type II and OAuth 2.0 certification ([Supergood](https://supergood.ai/docs/dentrix-api)). |
| Med spa / salon | Boulevard, Mindbody, Vagaro, Booksy, Zenoti, Square, Fresha | Split. Boulevard's API is **Enterprise-tier only** ([Supergood](https://supergood.ai/api-report-card/boulevard)). Mindbody's public API needs an activation code from each studio ([Mindbody](https://www.mindbodyonline.com/es-es/node/4140)). Vagaro, Booksy, Zenoti, Square Appointments and Fresha API details were not verified. |
| Chiro / PT | Jane, WebPT, ChiroTouch | Gated. Jane's API is for **vetted partners only, has no webhooks**, and limits polling to 100 requests per minute per clinic ([Supergood](https://supergood.ai/api-report-card/jane-app)). WebPT (20,000+ clinics) and ChiroTouch API details were not found. |
| Vet | Cornerstone (IDEXX) | Hardest. Access needs an IDEXX partnership review, and large payloads refresh in **24–72-hour batches** ([Supergood](https://supergood.ai/api-report-card/idexx-cornerstone)). That works for reminders but not for live booking. |

Incumbents already sell reminders and AI reception:
- Weave runs **39,625 locations** ([Weave FY2025](https://www.businesswire.com/news/home/20260218591820/en/Weave-Announces-Fourth-Quarter-and-Full-Year-2025-Financial-Results/)).
- Mindbody ships an AI receptionist, and Zenoti sells an AI concierge ([Supergood](https://supergood.ai/api-report-card/boulevard); [Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026)).

So the agency has to win on cross-channel lead capture, attribution, AI campaign building and high-value follow-up pipelines, not on reminders alone.

### Compliance splits HIPAA from state vet law

Dental, med spa (medical services), chiro and PT should run as HIPAA workloads:
- A business associate agreement (BAA) with every vendor that touches protected health information (PHI): SMS, voice, LLM and hosting.
- Reminder texts carry minimum necessary detail ("appointment tomorrow at 2pm", not the procedure).
- Audit logs.

The TCPA healthcare exemption covers reminders only within strict limits: free to the recipient, non-marketing, at most 160 characters, at most one per day and three per week, with immediate opt-out. **Adding a promotion removes the exemption for that message** ([AccountableHQ](https://www.accountablehq.com/post/tcpa-healthcare-exemption-explained-rules-examples-and-compliance-tips-for-providers)). The campaign builder should therefore refuse to add promotional content to a reminder template in healthcare packs.

Vet is not HIPAA, but **33+ states regulate veterinary-record confidentiality** ([AccountableHQ](https://www.accountablehq.com/post/does-hipaa-apply-to-animals-no-privacy-rules-for-pet-and-veterinary-records-explained)).

Rules for specific industries:
- **Med spa:** identifiable before/after photos need HIPAA authorization, and a consent withdrawal must remove the image everywhere ([DJ Holt Law](https://djholtlaw.com/medspa-compliance-2025-your-essential-guide-to-avoiding-costly-penalties/)). Texas HB 3749 restricts who may administer elective IV therapy from September 1, 2025 ([Texas House analysis](https://capitol.texas.gov/tlodocs/89R/analysis/html/HB03749H.htm)).
- **Chiro:** several states bar contacting accident victims for **30–31 days**. Ohio is a current example ([MS Law Group](https://mslawgroup.com/health-care-practitioners-beware-ohio-enacts-new-law-regulating-telephone-solicitations)). The Texas and Kentucky citations are stale (2007 and 2015). The PI pack therefore needs a computed "solicitation hold until" date that blocks messages.

All five fall under the **FTC Consumer Reviews Rule, in force since October 21, 2024, with penalties up to $53,088 per violation** ([FTC](https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials); [16 CFR 1.98(d)](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-16?part=1&section=1.98)). Review requests go to every customer, with no incentives tied to sentiment.

### Market size and agency pricing favor med spa and dental

| Industry | Market size | Agency pricing |
|---|---|---|
| Dental | **135,665 establishments** ([Cleat, Census-derived](https://cleat.ai/naics/621210)); owner-dentist gross billings **~$1.02M** in 2025 ([Becker's/ADA HPI](https://www.beckersdental.com/?p=25458)); DSO affiliation at 16.1% of dentists ([Becker's](https://www.beckersdental.com/?p=19062)) | Full-scope retainers **$2,500–$8,000 a month**, with most offices at $3,500–$5,000 ([Redefine Web](https://redefineweb.com/blog/dental-marketing-agency/), agency) |
| Med spa | **10,488 locations, 81% single-location, $1.4M average revenue** (stale: 2023) ([AmSpa](https://www.americanmedspa.org/blog/2024-medical-spa-state-of-the-industry-executive-report-recap)) | **$2,500–$8,500 a month** ([Redefine Web](https://redefineweb.com/blog/med-spa-seo-pricing/), agency) |
| Chiropractic | **65,850 businesses** ([IBISWorld](https://www.ibisworld.com/united-states/number-of-businesses/chiropractors/1559/)) | Typically **$1,000–$2,500 a month** for a single clinic ([Search Sherpa](https://thesearchsherpa.com/?p=2242), agency) |
| PT | **About 39,000 clinics, 82% independent** ([Orbital](https://www.withorbital.com/data/largest-physical-therapy-chains-in-the-us/)) | Not sourced |
| Salon / barber | **About 84,000 employer establishments** ([First Research](https://www.firstresearch.com/industry-research/Hair-Care-Services.html)) | Not sourced |
| Vet | **27,000–30,000 practices** ([Orbital](https://www.withorbital.com/data/how-many-veterinarians-in-the-us/)) | Not sourced |

## Job and estimate trades leak revenue at the phone and the unsold quote

HVAC, plumbing, roofing, solar, auto repair and cleaning share one spine: new lead, contacted, qualified, appointment, estimate sent, follow-up, won, scheduled, completed, invoiced, paid, review requested. They differ in the second pipeline: maintenance memberships, insurance claims, financing and interconnection with statutory cancellation windows, declined-work recapture, or recurring-service retention. Each trade works on a different asset, so each pack needs its own object: equipment, roof plus claim, utility usage, vehicle, or home size plus cadence.

| Industry | Main pipeline → second pipelines | Must-have fields beyond the base | Systems to sync or migrate | Owner KPIs |
|---|---|---|---|---|
| HVAC | Service and install (diagnostic → options → financing → sold → installed → membership offered); memberships (tune-ups, renewal reminders at 60/30/0 days); unsold estimates (follow-ups at 24 hours, 3 days and 7 days, then nurture); financing | Equipment type, brand, install year → computed system age, refrigerant, fuel, membership plan, visits remaining, warranty expiry | ServiceTitan, Housecall Pro, Jobber, Workiz | Answer and booking rate, speed-to-lead, cost per booked job, average ticket, close rate by lead type, active memberships, renewal rate |
| Plumbing | Emergency or standard call → dispatched → repair approved → paid; large-ticket sub-pipeline (water heater, repipe, sewer); memberships | Water-heater type and age, pipe material, sewer type, camera inspection, emergency type | Same as HVAC | Same as HVAC, plus emergency response time |
| Roofing | Retail (inspection → proposal → signed → permit → installed); insurance claim (claim filed → adjuster meeting → scope → supplement → first insurer payment → production → depreciation released → deductible collected) | Roof type, age and squares, date of loss, carrier, claim number, adjuster, replacement cost, actual cash value, depreciation and deductible, supplement status | AccuLynx, JobNimbus, Roofr | Leads per storm, speed-to-lead, inspection set rate, close rate, supplement $ recovered, days from claim to production |
| Solar | Qualified → consult → proposal → finance → contract → **cancellation window** → survey → permit → install → permission to operate (PTO) | Utility, average bill, kWh, finance type, cancellation-window end (computed by state and buyer age), 65+ flag, disclosure document delivered, PTO date, Texas seller registration number | Aurora; Enerflo and Salesforce-based CRMs (not verified) | Appointment-to-signed rate, cancellations inside the window, $/W, acquisition cost per watt, days to PTO |
| Auto repair | Booked → checked in → digital inspection → estimate → authorized → ready → paid; declined or deferred work; mileage- or date-based reminders; lapsed customers | Vehicle child object (VIN, mileage, next service due), declined services $, repair order number, fleet flag | Tekmetric, Shopmonkey, Mitchell 1 | Answer rate, car count, average repair order, declined-work recapture %, returning customers % |
| Cleaning | Instant quote → first clean → recurring offer → recurring active → paused or cancelled → win-back; commercial bid pipeline | Square footage, beds and baths, pets, frequency, entry instructions (secure text), assigned team, recurring price | ZenMaid, Launch27, BookingKoala, Jobber, Housecall Pro; many firms have none | Quote-to-book rate, one-time-to-recurring rate, active recurring clients, monthly churn |

### The phone is the largest documented leak in home services

Invoca's 2026 benchmark covers more than 70 million calls across 10 industries; home services is nine sub-industries within it ([Invoca](https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026)). Its findings:
- **Only 52% of callers reach a person.**
- **38% of digital-marketing calls are leads, and 45% of those convert on the call.**
- A secondary reading of the same data puts HVAC at about **34%** answered and plumbing at **74%** ([Stealth Agents](https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026), secondary).
- A separate Invoca survey of 134 US and UK home-services buyers found **51% would stop after one bad experience** ([Invoca Buyer Experience Report 2026](https://www.invoca.com/uk/reports/home-services-buyer-experience-report-2026)). It does not measure callbacks after an unanswered call, and its "hang up 66%" figure has no "unanswered" context, so neither is used as a callback rate.

Auto service misses up to **21%** of calls, and even the best locations miss nearly 10% ([Marchex](https://www.marchex.com/up-to-21-percent-of-automotive-service-customer-calls-go-unanswered-creating-significant-revenue-leakage/)).

Leads are expensive, so every missed one costs real money:
- **HVAC:** about **$127.74 per Google search-ad lead** for AC installation and repair (LocaliQ, Apr 2024–Mar 2025, 3,200+ campaigns; [LocaliQ](https://localiq.com/blog/home-services-search-advertising-benchmarks/)), or $383 per booked job at a one-in-three close rate ([Search Sherpa](https://thesearchsherpa.com/hvac-seo-cost/), agency citing LocaliQ).
- **Roofing:** about $228 per Google lead ([Search Sherpa](https://thesearchsherpa.com/roofing-seo-cost/), agency).
- **Solar:** about $206 blended ([EnrichLabs](https://www.enrichlabs.ai/blog/solar-company-marketing-complete-guide-2026), vendor).
- **Cleaning:** about $46.99 ([Valley Marketing Group](https://thevalleymarketinggroup.com/blog/house-cleaning-google-ads-cost-per-lead-2026/), agency).

Speed decides roofing jobs: **74% of homeowners rank responsiveness above price** ([Roofr](https://roofr.com/blog/roofing-sales-metrics-to-track), vendor survey).

### The second pipeline is where the trades compound

ServiceTitan's benchmarks show why separate pipelines and a lead-source field matter ([ServiceTitan KPIs](https://www.servicetitan.com/field-service-management/kpis), vendor):
- Marketing leads close at **25–35%**.
- Technician-generated leads close at **75–85%**.
- Service-agreement customers close at **70%**.
- Technicians should convert at least **30%** of customers to memberships, and customer service reps on inbound calls can exceed **60%**.

Repeat customers drove **58% of completed HVAC work** (stale: 2022) ([WebTonic](https://www.webtonic.io/blog/hvac-lifecycle-and-retention-marketing-statistics/)). A vendor quoted in Contracting Business puts maintenance-agreement retention at roughly **65% to 75%** ([Contracting Business](https://www.contractingbusiness.com/contracting-business-success/article/55397404/beyond-the-tune-up-rethinking-the-hvac-maintenance-agreement), vendor-biased). Cleaning clients stay **14–18 months**, so a $160 biweekly client is worth **$4,160 a year** ([Valley Marketing Group](https://thevalleymarketinggroup.com/blog/house-cleaning-google-ads-cost-per-lead-2026/), agency).

Ticket sizes set the stakes:

| Job | Typical value | Source |
|---|---|---|
| HVAC replacement | About $7,500 | [Search Sherpa](https://thesearchsherpa.com/hvac-seo-cost/), agency, citing HomeAdvisor |
| HVAC repair | About $350 | [Search Sherpa](https://thesearchsherpa.com/hvac-seo-cost/), agency, citing HomeAdvisor |
| Roof replacement | **$9,605** | [Search Sherpa](https://thesearchsherpa.com/roofing-seo-cost/), citing HomeAdvisor |
| Roof replacement (conflicting estimate) | **About $21,050** | [Fixr](https://www.fixr.com/articles/us-roofing-industry-statistics) |
| Residential solar system | **$31,135** | [EnergySage](https://www.energysage.com/local-data/solar-panel-cost/) |
| Auto repair order | About $704 | [Tekmetric](https://www.tekmetric.com/post/the-numbers-that-drive-auto-repair-shop-performance); from a search summary, not independently verified |

### Why each module earns its place

**Modules 1–5 and 9 are core in all six trades.**
- **AI voice (module 3)** answers the half of calls that no person picks up.
- **The second pipelines in the CRM (module 1)** carry unsold estimates, memberships, claims and declined work, which close at higher rates than cold leads.
- **Attribution (module 5)** justifies $128–$228 leads.

**Booking (module 7) is core for auto, cleaning, HVAC and plumbing.** For roofing and solar it is secondary, covering inspection and consult calendars.

**Billing (module 8) depends on whether revenue recurs.**
- **Core** for HVAC and plumbing memberships and cleaning subscriptions.
- **Optional** for auto service clubs.
- **Not needed** for roofing and solar, where financing or the field-service management system (FSM) handles payment.

### Integration access shapes the positioning

Position the platform as the CRM, communications and AI layer on top of the field-service or shop-management system, not as a replacement for dispatch or invoicing.

ServiceTitan serves only about **9,000 businesses**, but holds **62% of the top-500** HVAC and plumbing firms ([Orbital](https://www.withorbital.com/servicetitan-customer-landscape-report)). Most SMBs run Housecall Pro (**45,000+ businesses**; [Housecall Pro](https://www.housecallpro.com/about/)) or Jobber (400,000+ pros; [Jobber](https://www.getjobber.com/about/)).

| System | API access |
|---|---|
| ServiceTitan | Production access is a paid add-on, with partner dues and credentials the vendor can revoke ([Supergood](https://supergood.ai/api-report-card/servicetitan)) |
| Housecall Pro | Full API reserved for its MAX plan ([Supergood](https://supergood.ai/api-report-card/housecall-pro)) |
| Jobber | Full API reportedly needs a ~$600+/month tier ([Supergood](https://supergood.ai/api-report-card/jobber)) |
| AccuLynx | No custom-field support in the API ([Supergood](https://supergood.ai/api-report-card/acculynx)) |
| JobNimbus | API gated to its ~$550/month tier ([Supergood](https://supergood.ai/api-report-card/jobnimbus)) |
| Tekmetric | Partner-gated, with 2–3-week approval ([Supergood](https://supergood.ai/api-report-card/tekmetric)) |
| Shopmonkey | Public, self-serve API ([Supergood](https://supergood.ai/docs/shopmonkey-api)) |

Small cleaners and roofers often have no FSM at all. For them, the platform's own booking and billing become the system of record.

### Compliance rises from cleaning to solar

**Every trade pack needs:**
- Consent capture with timestamps.
- Do-not-call scrubbing.
- Reg Z trigger-term guardrails on AI-written "as low as $X a month" financing copy ([Wipfli](https://www.wipfli.com/insights/articles/fi-understand-triggering-terms-to-keep-your-advertising-in-compliance)).
- The FTC Cooling-Off Rule for home sales. Emergency repairs are exempt, but upsells sold during the visit are covered ([FTC](https://consumer.ftc.gov/articles/buyers-remorse-ftcs-cooling-rule-may-help)).
- License-number display where required. California requires it on all advertising, with **penalties of $100–$5,000** ([CSLB](https://cslb.ca.gov/Resources/IndustryBulletins/2020/20-21_Advertising_on_Vehicles.pdf), stale: 2020).

**Roofing.** AI scripts must never offer to "cover your deductible." Rebating deductibles is illegal in Colorado ([Colorado Roofing Association](https://coloradoroofing.org/news/waiving-insurance-deductibles-is-illegal-in-colorado)), Texas ([Fixr](https://www.fixr.com/resources/how-texas-house-bill-2102-affects-you-and-your-roofer)) and several other states.

**Solar** carries the heaviest load:
- **California:** a 3-business-day cancellation window (5 days for buyers 65+), a required disclosure document that utilities collect from November 1, 2025, and a signed consumer guide before interconnection ([CPUC](https://www.cpuc.ca.gov/solarguide/)).
- **Texas** (SB 1036, effective September 1, 2025): a 5-business-day window, and if the buyer cancels, the lender must cancel the loan too ([TXSES](https://txses.org/solar-legislation-passed-in-texass-89th-legislative-session-2025/)).
- **Federal:** the 25D homeowner credit expired December 31, 2025, so "30% tax credit" marketing for owned systems is now misleading ([Rewiring America](https://homes.rewiringamerica.org/federal-incentives/25d-rooftop-solar-tax-credit)).
- **Litigation:** TCPA class actions **rose 95.2% to 1,052 filings in the first half of 2025** ([TCPAWorld](https://tcpaworld.com/2025/07/25/midyear-litigation-report-tcpa-class-actions-up-staggering-95-2-from-2024-previously-the-highest-year-on-record/)), and solar is a frequent defendant.

### Market size and agency pricing favor HVAC

**Agency retainers** for field services ([SaaS Hero](https://www.saashero.net/google-ppc/flat-retainer-marketing-field-service/), agency):

| Business size | Monthly retainer |
|---|---|
| Solo operator | $400–$1,500 |
| Growing local firm | $1,750–$4,000 |
| Established multi-technician firm | $2,800–$5,000 |
| Regional fleet | $5,000–$15,000+ |

HVAC firms with $1M–$3M revenue pay **$1,000–$2,500 a month** ([SaaS Hero](https://www.saashero.net/google-ppc/digital-marketing-field-service-agencies/), agency). Steer, an auto-repair vertical CRM, charges **$189–$629 a month** ([Steer](https://steer.io/pricing)).

**Market sizes:**

| Trade | Size | Source |
|---|---|---|
| HVAC and plumbing (combined) | About **111,200 establishments** | [Vanta Insights](https://vantainsights.com/reports/238220-plumbing-heating-and-air-conditioning-contractors); from a search summary, not opened |
| Roofing | **95,313 companies**, 98% independent | [Orbital](https://www.withorbital.com/data/largest-roofing-contractors-in-the-us/) |
| Auto repair | **176,403 establishments**, 75% single-location | [BLS via Stacker](https://keyt.com/stacker-autos-transportation/2026/08/25/states-with-the-most-auto-repair-shops-per-capita/); [Orbital](https://www.withorbital.com/data/how-many-auto-repair-shops-in-the-us/) |
| Maid services | **About 32,270 companies**, 67% grossing under $300,000 | [ISSA/Marketdata](https://www.issa.com/industry-news/17-billion-u-s-residential-maid-services-industry-continues-to-grow/) |

Residential solar installed 4,647 MW in 2025, and is forecast to contract about 19% in 2026 ([SEIA](https://seia.org/wp-content/uploads/2026/06/US-SMI-2025-YIR-ES.pdf), via search summary).

## High-ticket consult firms fail the first five minutes

Law firms, real estate agents, independent insurance agencies and mortgage brokers share one shape: new lead, contacted, qualified, consult, proposal or agreement, signed, post-close referral. Each also has one regulatory gate that must be a hard pipeline stage, one that blocks downstream automation:

- **Law:** a conflict check and engagement letter.
- **Real estate:** a written buyer agreement signed before any tour. This has been required since August 17, 2024 ([NAR settlement FAQ](https://nar.realtor/sites/default/files/documents/nar-settlement-faq-2024-05-31.pdf)).
- **Insurance:** quote and bind, done by a licensed producer.
- **Mortgage:** application and disclosures carrying the company's and loan officer's NMLS IDs ([12 CFR 1026.36](https://www.law.cornell.edu/cfr/text/12/1026.36)).

| Industry | Main pipeline → second pipelines | Must-have fields beyond the base | Systems to sync or migrate | Owner KPIs |
|---|---|---|---|---|
| Law | Intake: inquiry → screening → conflict check pending/cleared → consult → engagement letter → retained → handed off to case management. Practice-area variants (PI, family, estate, immigration, criminal). Second pipelines: nurture, referral partners, past clients | Practice area and case type, incident date plus statute-of-limitations date, conflict status, adverse parties, fee type, contingency %, retainer | Clio, Lawmatics, MyCase, Filevine, Smokeball | Speed to first response, answered-call rate, consult show rate, consult-to-retained %, cost per signed case |
| Real estate | Buyer: qualified → buyer agreement signed (hard gate) → showing → offer → closed. Seller: comparative market analysis → listing appointment → listed → closed. Second pipelines: long nurture, sphere of past clients | Pre-approval status, lender and expiry, buyer agreement status and date, timeline, price range, areas, purchase anniversary | Follow Up Boss, BoldTrail/kvCORE, Lofty | Speed-to-lead, appointments, agreements signed, closed units, gross commission income (GCI) by source |
| Insurance | New business: info gathered → quoting → presented → bound → issued (synced to the agency management system, AMS). Second pipelines: renewal by days to expiration (X-date: 90/60/30), cross-sell, service | Line, policy type, carrier, X-date, premium, AMS client ID, lines held, household | Applied Epic/EZLynx, Vertafore AMS360/QQCatalyst, HawkSoft, AgencyZoom | Quote-to-bind rate, new premium, retention, policies per household, renewals at risk |
| Mortgage | Pre-qualification → application → pre-approved → under contract → processing → underwriting → clear to close → funded. Second pipelines: rate-watch refinance, pre-approval nurture | Loan purpose, program and amount, credit band, rate-lock expiration, loan officer and company NMLS IDs (auto-inserted), closed-loan rate | ICE Encompass, Arive | Applications, pull-through, funded volume, lock fallout, refinance recapture |

### Law has the best-documented intake failure of any industry

Clio's 2024 mystery shop of 500 firms found ([2Civility](https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/); [ABA Journal](https://abajournal.com/news/article/with-lawyers-being-less-responsive-to-clients-clio-unveils-new-ai-productivity-aide-to-help)):

- **Only 33% responded to emails and only 40% answered phone calls**, down from 56% answering in 2019.
- Only **18%** of email responders clearly stated next steps and cost.
- Shoppers who reached a person were about **3x more likely to recommend** the firm.
- Only **7%** of firms use website chatbots.

Hennessey Digital's 2025 study of 1,333 firms found ([Hennessey](https://www.hennessey.com/2025-lead-form-response-time-study/), agency):

- A **13-minute median** web-form response.
- Only 25% responded in under five minutes.
- **26% had not responded within seven days.**

Online scheduling is offered by only **23% of solo and 18% of small firms** ([StealthAgents citing ABA 2024](https://stealthagents.com/research/legal-intake-response-time-statistics-2026), secondary). The market is large: **463,000+ firms, 40% of them solo** ([ABA 2025 Profile](https://www.americanbar.org/news/abanews/aba-news-archives/2025/12/aba-2025-profile-of-the-legal-profession-report/)). That combination is why law ranks third overall.

### Real estate, insurance and mortgage have different pain shapes

**Real estate.** The pain is conversion and tech underuse. **68% of agents use AI but 46% see no noticeable impact, and only 7% use chatbots for lead capture** ([HousingWire on NAR 2025](https://www.housingwire.com/articles/nar-2025-technology-survey-realtor-tech-usage-trends/)). The median agent closes **10 transactions on $2.5M volume and grosses $58,100** ([NAR Member Profile](https://www.nar.realtor/newsroom/realtors-show-strong-commitment-to-profession-amid-market-headwinds-new-nar-report-finds)). That works out to about **$5,800 of agent income per transaction side** [computed]. First-time buyers fell to a record-low 21% share, at a median age of 40 ([NAR](https://www.nar.realtor/research-and-statistics/research-reports/highlights-from-the-profile-of-home-buyers-and-sellers)), which lengthens nurture cycles.

**Insurance.** About **39,000 independent agencies** average **17 carrier appointments**, and one in three expects an ownership change within five years ([Big I 2024](https://www.independentagent.com/news/big-i-and-future-one-release-2024-agency-universe-findings/)). Renewal remarketing and book value therefore drive the economics. In the hard market, 72% saw personal-lines revenue rise, by an average of 24% ([Big I deep dive](https://www.independentagent.com/?p=26010)), which pushes clients to shop at renewal.

**Mortgage.** The loan-officer base is volatile. Active state-licensed loan officers **fell 34% from 2021 to 2025** ([MBA](https://newslink.mba.org/mba-newslinks/2025/september/mba-newslink-wednesday-sept-3-2025/mba-chart-of-the-week-mortgage-industry-employment/)). Broker-channel loan officers, however, **grew 12.5% to 56,803** in 2025 ([HousingWire](https://www.housingwire.com/articles/loan-officer-growth-2025/)).

### Why each module earns its place

**Modules 1–7 are core or near-core for all four industries:**
- **AI voice and chat (modules 2 and 3)** fill the answering gap.
- **Intake forms (module 6)** capture conflict data, statute-of-limitations triage and pre-qualification.
- **Booking (module 7)** solves the online-scheduling gap.
- **Campaigns (module 4)** carry long nurture, insurance X-date remarketing and rate-drop refinance alerts.

**Billing (module 8) is core only for law.** 71% of clients prefer flat fees, and firms bill 34% more cases flat-fee than in 2016 ([ABA Journal](https://abajournal.com/news/article/with-lawyers-being-less-responsive-to-clients-clio-unveils-new-ai-productivity-aide-to-help)). That supports Stripe deposits and packages, with an open caveat on trust-account (IOLTA) handling.

**Integration (module 9) is core everywhere:**

| Industry | Integration targets and access |
|---|---|
| Law | Clio has an open OAuth API with webhooks ([Clio](https://docs.developers.clio.com/clio-manage/api-reference/)). Lawmatics enables its API on request ([Lawmatics](https://help.lawmatics.com/en/articles/10699983-lawmatics-open-api)). MyCase restricts its API to the top plan ([Supergood](https://supergood.ai/api-report-card/mycase)). Filevine charges extra and limits integrations ([Supergood](https://supergood.ai/api-report-card/filevine)). |
| Real estate | Follow Up Boss has a documented API and webhooks ([FUB](https://docs.followupboss.com/reference/webhooks-guide)). |
| Insurance | Agency management systems are mostly partner-gated. HawkSoft's API is for approved partners only ([HawkSoft](https://partner.hawksoft.app)). AgencyZoom syncs two ways only with QQCatalyst, AMS360 and NowCerts ([AgencyZoom](https://support.agencyzoom.com/en/articles/5014259-3-4-ams-integrations)). |
| Mortgage | Encompass exposes open APIs through a partner program ([ICE](https://mortgagetech.ice.com/resources/encompass-developer-connect)). |

### Compliance turns AI agents into collectors, not advisors

**Law.** ABA Formal Opinion 512 (July 29, 2024) applies the duties of competence, confidentiality, communication, supervision and fees to generative AI ([Florida Bar News](https://www.floridabar.org/the-florida-bar-news/aba-issues-first-ethics-guidance-on-a-lawyers-use-of-ai-tools/)). Model Rule 7.3 bars live person-to-person solicitation ([ABA](https://www.americanbar.org/groups/professional_responsibility/publications/model_rules_of_professional_conduct/rule_7_3_solicitation_of_clients/)). So the law pack should run inbound and opt-in only. It must give no legal advice and must include a "not yet a client" disclaimer.

**Real estate.**
- The Fair Housing Act bans preference or limitation by protected class, including "selecting media or locations" that deny segments information. That reaches AI ad targeting and agent scripts ([24 CFR 100.75](https://www.law.cornell.edu/cfr/text/24/100.75)).
- RESPA §8 limits agent-lender co-marketing ([12 CFR 1024.14](https://www.law.cornell.edu/cfr/text/12/1024.14)).

**Insurance.** AI collects and routes. Only licensed producers advise or bind.

**Insurance and mortgage.** Both fall under the GLBA Safeguards Rule. Breaches affecting 500 or more consumers must be reported to the FTC within 30 days ([FTC](https://www.ftc.gov/business-guidance/privacy-security/gramm-leach-bliley-act)).

**Mortgage.** Campaigns need a Reg Z trigger-term filter. A stated payment or rate requires the APR and full repayment terms ([12 CFR 1026.24](https://www.law.cornell.edu/cfr/text/12/1026.24)).

**Agency pricing.** No agency pricing was sourced for this archetype. Software anchors are the only reference points:
- Follow Up Boss: $69 per user to $1,000 a month ([FUB](https://www.followupboss.com/pricing)).
- AgencyZoom: $99–$349 a month ([AgencyZoom](https://www.agencyzoom.com/pricing)).

## Membership businesses churn in months two to four

Gyms, boutique studios and martial arts schools share one funnel: lead, contacted, trial/tour/intro booked, showed, joined, 90-day onboarding, active member. Then comes a retention lifecycle that the evidence says must be its own set of pipelines:
- Onboarding.
- Failed-payment recovery.
- A cancellation save that never blocks the cancellation.
- Win-back.

Martial arts adds rank progression and a parent-led kids funnel.

| Industry | Main pipeline → second pipelines | Must-have fields beyond the base | Systems to sync or migrate | Owner KPIs |
|---|---|---|---|---|
| Gym | Lead → tour or guest pass → joined → "Onboarding 90" → active. Second pipelines: failed-payment recovery, non-blocking cancel save, win-back, personal-training (PT) upsell | Billing status, failed-payment count, payment method type, last visit, visits in the last 30 days, freeze, cancel-request timestamp, access card ID, PT sessions left | ABC Fitness, ClubReady, Kisi/Brivo access control | Speed-to-lead, lead → tour → close, 90-day survival, voluntary vs involuntary churn, visits per member |
| Boutique / CrossFit | Intro offer → first class → 3+ classes → membership or class pack. Second pipelines: pack-to-membership upgrade, ClassPass-to-direct conversion | Class credits, pack expiry, intro offer type and expiry, aggregator source, late-cancel count | Mindbody, PushPress, Wodify, Glofox | Class fill, no-show and late-cancel rate, intro → member %, aggregator vs direct revenue |
| Martial arts | Parent inquiry → trial → enrollment conference → enrolled → first belt test. Second pipelines: rank progression, attendance rescue, kids events | Belt and stripes, next test date, test-eligible (computed), program, date of birth / is-minor flag, guardian link, family account | Spark, Kicksite, Zen Planner | Trial → enrollment, promotions per month, eligible but not tested, kids/adult mix, collections |

### Slow replies, early churn and failed payments are measured

**Lead response.** KeepMe mystery-shopped 45 US fitness brands ([KeepMe](https://www.keepme.ai/case-studies/research-the-state-us-fitness-operator-lead-conversion), vendor). Its findings:
- **57% of email and social inquiries got no reply.** Average responses took 4 hours by email, 17.5 hours on Facebook and 37 hours on Instagram.
- **52% of gym searches happen outside opening hours.**
- **55% of operators send zero reminders before tours.**
- Only **3–6 of every 100 paid leads become members.**

**Early churn and failed payments.** Cancellations peak in **months two to four**, and failed payments drive **up to one in three gym cancellations** ([ABC Fitness](https://abcfitness.com/?p=28703), vendor). Average annual retention across 175 operators is **66.4%** (HFA 2025, global, via the same source).

**Martial arts platform data** ([Gymdesk](https://gymdesk.com/blog/martial-arts-industry-statistics), vendor):
- Trials convert at **85% with automated follow-up versus 71% with manual follow-up**.
- **8% of money owed goes uncollected.**
- **37% of gyms have automatic payment retries turned off.**
- Low-attendance members churn at **about twice** the baseline.
- Schools with kids programs average **237 members against 107** without.

### Why each module earns its place

**Modules 1–5 are core for all three:**
- **AI agents (module 3)** cover the after-hours half of demand.
- **Booking and reminders (module 7)** fix the zero-reminder tours.
- **Onboarding and attendance campaigns (module 4)** target the months-two-to-four cancellation window.
- **Attribution (module 5)** answers the question owners use to judge agencies: cost per acquired member, not cost per lead ([Stackmatix](https://www.stackmatix.com/blog/gym-marketing-agency), agency).

**Billing (module 8) depends on who already bills:**
- **Martial arts:** a core replacement. Spark and Kicksite advertise no API ([Spark](https://sparkmembership.com/pricing/); [Kicksite](https://kicksite.com/pricing/)), so the realistic path is CSV migration plus Stripe billing with family accounts and testing fees.
- **Gyms and studios:** optional. ABC or Mindbody already bills, so the platform syncs instead.

**Integration (module 9) is core for gyms and studios:**

| System | Access |
|---|---|
| ABC Fitness | Contract-locked, and each club must sign a data-release authorization ([Supergood](https://supergood.ai/api-report-card/abc-fitness)) |
| Mindbody | Each studio must activate access, and polling is metered ([Supergood](https://supergood.ai/api-report-card/mindbody)) |
| PushPress, Wodify | Self-serve API keys ([PushPress](https://www.pushpress.com/pricing); [Wodify](https://docs.wodify.com/docs/getting-started)) |
| Kisi (access control) | Open API, so a member's past-due status can suspend door access ([Kisi](https://www.getkisi.com/integrations)) |

### Cancellation law is the compliance center

**Federal.** The FTC's click-to-cancel rule was **vacated by the Eighth Circuit on July 8, 2025** ([Latham & Watkins](https://www.lw.com/en/insights/eighth-circuit-vacates-ftc-click-to-cancel-rule)).

**States.** State rules now bind instead ([Gymdesk compliance guide](https://gymdesk.com/blog/click-to-cancel-gym-compliance)):
- About **30 states** have auto-renewal laws.
- **New York's health-club law explicitly covers martial arts schools.** It requires cancellation to be accepted by any channel.
- **New York City's rule, effective October 1, 2026, fines $525 to $3,500 per violation.** It requires timestamped cancel records and bans save offers that stall a cancellation.
- Equinox paid **$600,000** to settle "cancellation maze" claims.

**AI agents.** The AI agent therefore needs a compliant "cancel now" tool, never a retention wall.

**Children's data.** Martial arts adds COPPA. The amended rule was published April 22, 2025 ([FTC](https://www.ftc.gov/legal-library/browse/rules/childrens-online-privacy-protection-rule-coppa)). The pack should use a guardian-as-account-holder model.

### Market size and pricing anchors

| Segment | Businesses | Revenue or price |
|---|---|---|
| Gyms | **107,878** ([IBISWorld](https://www.ibisworld.com/united-states/number-of-businesses/gym-health-fitness-clubs/1655/)) | Average membership ~$58 a month ([SchedulingKit](https://schedulingkit.com/hub/industry-guides/fitness-booking-statistics), weak) |
| Martial arts schools | **76,364** ([IBISWorld](https://www.ibisworld.com/united-states/number-of-businesses/martial-arts-studios/4187/)) | Average school revenue only $114,657 (stale: 2022) ([Gymdesk](https://gymdesk.com/blog/martial-arts-industry-statistics), vendor); average membership ~$100 a month (Gymdesk, vendor) |

Member lifetime value [computed]:
- Gyms: roughly **$940–$1,330** (about $58 × 16–23 months).
- Martial arts: **$1,200–$3,600** (about $100–$150 × 12–24 months).

Vertical marketing add-ons set the price ceiling for software-only offers:
- PushPress Grow: $329 a month ([PushPress](https://www.pushpress.com/pricing)).
- Zen Planner: $198–$348 a month ([Zen Planner](https://zenplanner.com/pricing/)).

## Hospitality and retail run on regulars, not pipelines

For restaurants and independent retail, the primary CRM object is the contact, and its lifecycle stage is computed nightly from POS or e-commerce data rather than dragged by hand. Revenue concentrates in regulars: **up to 50% of restaurant order volume comes from 7% of guests** ([Resy/Toast Regulars Report 2026](https://blog.resy.com/newsroom/the-regulars-report-2026-resy-toast/), vendor). Enrolling a guest in loyalty raises the return rate from **about 7% to nearly 30%** ([Toast](https://pos.toasttab.com/zh-us/blog/data/restaurant-loyalty-program-return-rate), vendor).

Recognition matters more than points. Nearly half of diners say being remembered makes them feel most valued, yet only 30% consistently get it ([Resy/Toast](https://blog.resy.com/newsroom/the-regulars-report-2026-resy-toast/), vendor). So the back-office agent should push VIP notes to staff, not only send coupons.

| Industry | Lifecycle and deal pipelines | Must-have fields | Systems to sync or migrate | Owner KPIs |
|---|---|---|---|---|
| Restaurants | Computed lifecycle: subscriber → first visit → returning → regular (3+ visits in 12 months) → VIP (top 7%) → at risk (overdue at twice their own visit cadence) → lapsed → reactivated. Deal pipelines for catering, private events, large groups and wholesale | Visit count, last visit, average check, lifetime spend, median days between visits, loyalty, dietary needs and allergies (restricted visibility), birthday, date of birth with 21+ flag, consent source | Toast, Square, Clover; OpenTable, Resy, SevenRooms, Tock | Covers, average check, repeat-guest %, loyalty enrollment, first- vs third-party order mix, review velocity, missed calls answered by AI |
| Retail | Computed lifecycle with the second purchase as the key milestone; abandoned cart; pipelines for special orders, wholesale, styling and consignment | Order count, average order value, lifetime spend, sizes, brands, preferred associate, abandoned cart value | Shopify, Square, Lightspeed R-Series, Clover; Klaviyo (import or displace) | Repeat purchase rate, time to second purchase, cart recovery $, average order value, SMS/email-attributed revenue |

### Restaurant pain is phones, delivery fees and thin margins

| Pain | Evidence |
|---|---|
| Missed calls | QSRs miss **40%** of calls, fast casual about 25%, full-service and pizza 7–9%; callers give up after about 5.5 rings ([Revmo](https://revmo.ai/guides/state-of-calls-report), vendor, 12,091 call recordings). Maple found **33%** missed during peak service hours ([Maple](https://www.maple.inc/blog/the-state-of-restaurant-phone-communication-insights-from-1-million-calls), vendor). GoSnappy estimates about $2,250 a month lost per restaurant ([GoSnappy](https://gosnappy.io/blog/the-cost-of-missed-phone-calls-for-restaurants/), vendor). |
| Delivery fees | DoorDash commissions run **15%, 25% or 30%** by tier ([Sauce](https://getsauce.com/post/doordash-vs-uber-eats-for-restaurants), vendor). Some operators report effective all-in costs of 35–48% ([Unplug Dining](https://unplugdining.com/blog/the-true-cost-of-doordash-and-uber-eats-commissions-in-2026), vendor). |
| Thin margins | **42% of operators said they were not profitable** ([National Restaurant Association](https://www.restaurant.org/research-and-media/media/press-releases/persistent-cost-increases-and-enduring-demand-will-shape-the-restaurant-industry-in-2026)). Margins run 3–6% full-service and 6–10% QSR ([Lightspeed](https://www.lightspeedhq.com/blog/complete-guide-to-restaurant-profit-margins/), vendor). |
| Business failure | Only 52.8% of food-service establishments survive five years ([Founder Reports, BLS-derived](https://founderreports.com/business-failure-statistics/)). |
| Reviews | A one-star Yelp increase lifts independent-restaurant revenue 5–9% ([Harvard Magazine on Luca](https://www.harvardmagazine.com/index%2Ephp/2011/10/hbs-study-finds-positive-yelp-reviews-lead-to-increased-business), stale: 2011). |

Retail's biggest automatable leak is the **70.22% average online cart abandonment** ([Baymard](https://baymard.com/lists/cart-abandonment-rate)).

### Why each module earns its place

**Restaurants: core modules are 1, 2, 3, 4, 5 and 9.**
- **AI voice (module 3)** is the hero product.
- **Campaigns (module 4)** run loyalty, birthday, at-risk and third-party-to-direct conversion.
- **Attribution (module 5)** ties campaigns to POS revenue so the retainer pays for itself.
- **Website (6), booking (7) and billing (8)** are optional. Reservations stay in OpenTable, Resy or Tock, and payments stay in the POS.

**Retail: the same core, with one difference.** The core AI is text and chat, because no retail call-volume data was found.

### Integration is the backbone and differs sharply by vendor

| System | Access |
|---|---|
| Toast (~180,000 locations; [Toast Q2 2026](https://lasvegassun.com/news/2026/aug/04/toast-announces-second-quarter-2026-financial-resu/)) | Gated by a partner program ([Toast](https://doc.toasttab.com/doc/devguide/apiPartnerIntegrationOverview.html)). Standard API access lists no loyalty scope ([Toast scopes](https://doc.toasttab.com/doc/devguide/devApiAccessScopes.html)). Its CRM API is **no longer available** ([Toast developer community](https://developers.toasttab.com/hc/en-us/community/posts/49899844207764-Pushing-guest-data-into-Toast-CRM-via-captive-Wi-Fi-portal-supported-path)). The platform will likely have to own loyalty for Toast tenants. |
| Square | Free, self-serve OAuth APIs covering customers and loyalty ([Supergood](https://supergood.ai/api-report-card/square-for-retail)) |
| Clover | OAuth REST API ([Clover](https://docs.clover.com/dev/docs/making-rest-api-calls)) |
| Shopify | Customer records expose order counts, spend and consent states ([Shopify](https://shopify.dev/docs/api/admin-graphql/latest/objects/Customer)) |
| Lightspeed R-Series | Public API ([Lightspeed](https://developers.lightspeedhq.com/retail/introduction/introduction/)) |
| OpenTable | Partner-gated, with a 3–4-week approval ([Supergood](https://supergood.ai/api-report-card/opentable)) |

### Compliance centers on SMS age gates, card data and loyalty notices

**SMS age gates.**
- Alcohol SMS campaigns need an age gate where the subscriber **enters a date of birth**. A yes/no "are you 21?" question is not enough ([SimpleTexting](https://simpletexting.com/sms-compliance/prohibited-content-shaft/)).
- Twilio rejects campaigns that lack it with error 30956 ([Twilio](https://www.twilio.com/docs/api/errors/30956)).
- Cannabis businesses cannot send US SMS at all ([SendHub](https://support.sendhub.com/hc/en-us/articles/4409175834260-Prohibited-message-content-for-SMS-and-MMS)).

**Card data.** AI phone ordering must never hear a card number (see the PCI requirements below).

**Loyalty programs.** These trigger CCPA financial-incentive notices and Colorado's "bona fide loyalty program" rules ([BakerHostetler](https://www.bakerlaw.com/insights/privacy-vs-perks-comparing-the-ccpas-notice-of-financial-incentive-and-the-colorado-privacy-acts-bona-fide-loyalty-program-rules)).

**Agency pricing.**
- Restaurant agencies quote **$1,500–$3,000 a month** for one location ([Stackmatix](https://www.stackmatix.com/blog/restaurant-marketing-agency), agency).
- Klaviyo-focused e-commerce agencies charge $2,500–$8,000 ([EightX](https://eightx.co/blog/klaviyo-hidden-fees-esp-invoice), agency). That is above what most boutiques can pay.

## B2B service sellers need accounts, proposals and show rates

Coaches, consultants and small agencies split into two shapes.

**Coaches** run a high-volume, application-gated funnel. A booked call leads to a one-call close, and program delivery follows.

**Consultants and agencies** sell low-volume and referral-led:
- **60% of consultants won their first client through referral.**
- **70% generate eight or fewer sales calls a month.**
- 41% want retainers but lack them.

All three figures come from [Consulting Success](https://consultingsuccess.com/consulting-statistics) and its [fees study](https://www.consultingsuccess.com/consulting-fees-study). Meanwhile **90% of agencies bill on retainer, most under $5,000 a month** ([Predictable Profits](https://predictableprofits.com/2025-agency-growth-benchmark-key-metrics-from-300-7-8-figure-agencies/), agency).

These segments need things consumer packs lack:
- A company object with hierarchy.
- Several contacts per deal, each with a buying role.
- Proposals with view tracking, and contracts with e-signature.
- Retainer billing, with MRR and renewal-date fields.

| Industry | Main pipeline → second pipelines | Must-have fields | Systems to sync or migrate | Owner KPIs |
|---|---|---|---|---|
| Coaches | Opt-in → engaged → application → qualified → call booked → confirmed → held → checkout → enrolled. Second pipelines: program delivery, renewal/ascension, low-ticket funnel | Application score, budget band, setter and closer, payment plan, objection, sessions used, refund terms, earnings disclosure shown | GoHighLevel, Kajabi, ClickFunnels, Calendly | Cost per application, show rate (≥70%), close rate on attended calls, cash collected, refund and payment-plan default rates |
| Consultants | Referral or inbound → discovery → scoping → proposal sent/viewed → contract → deposit. Second pipelines: delivery, retainer conversion | Company object, contact role on deal, pricing model, contract value, retainer, renewal date, proposal-viewed timestamp | HubSpot or Pipedrive (APIs not verified), HoneyBook, Dubsado, PandaDoc | Weighted pipeline, proposals per month, win rate, effective hourly rate, % of revenue on retainer |
| Marketing agencies | New business → audit → proposal → contract plus setup fee. Second pipelines: onboarding, account growth (quarterly review, upsell, at risk, churned) | Services, setup fee, monthly retainer, term, notice period, MRR, client health score | GoHighLevel, HubSpot, project-management tools, Apollo, Instantly | MRR, logo and revenue churn, client lifetime value, gross margin per client, revenue per employee |

### Show rate and follow-up are the measurable levers

GrowthSpree's B2B show-rate data ([GrowthSpree](https://www.growthspreeofficial.com/blogs/b2b-saas-demo-show-up-rate-no-show-recovery-benchmarks-2026-by-channel-acv-reminder-cadence), vendor):
- The median show rate is **62–72%**.
- Same-day bookings show at 82–92%, while bookings 14+ days out show at only 35–48%.
- A **four-touch reminder sequence adds 12–22 points** of show rate.
- 35–55% of no-shows are recoverable within 48 hours.

High-ticket coaching typically closes **15–30% of attended calls**, and pre-qualified prospects close at two to three times the rate of unscreened ones ([dmchamp](https://dmchamp.com/tools/high-ticket-close-rate/), low confidence).

Outbound is getting harder. The average cold-email reply rate is **3.43%**, and a meeting costs **$152.73 by cold email versus $2,777.78 by cold calling** ([Instantly](https://instantly.ai/blog/email-sequence-benchmarks-2026-whats-a-good-open-rate-reply-rate-and-cost-per-meeting/?lng=en), vendor).

Agency retention separates the tiers: 7-figure agencies keep **78%** of clients a year, while 8-figure agencies keep 92% ([Predictable Profits](https://predictableprofits.com/2025-agency-growth-benchmark-key-metrics-from-300-7-8-figure-agencies/), agency).

### Why each module earns its place, and where migration bites

**Coaches use modules 1–8:**
- **AI setter (module 3)** qualifies applicants.
- **Booking and reminders (modules 7 and 4)** lift the show rate.
- **Billing (module 8)** handles payment plans and dunning.
- **Memberships** handle program delivery. Kajabi already bundles courses and memberships, so buyers expect it ([Sacra](https://sacra.com/research/kajabi)).

**Consultants and agencies need a lean B2B core:**
- **CRM with accounts and proposals (module 1).**
- **Inbox (module 2).**
- **Back-office and outbound agents (module 3).**
- **Outbound and referral campaigns (module 4).**
- **Discovery booking (module 7).**
- **Retainer billing (module 8).**

Migration is a sales angle here:
- **HoneyBook** (about 55,000 paying customers) has **no public API and no bulk export** ([Supergood](https://supergood.ai/api-report-card/honeybook)).
- **Dubsado** (120,000+ users) has no public API and only a manual CSV export ([Supergood](https://supergood.ai/api-report-card/dubsado)).
- **LinkedIn's Sales Navigator API is closed to new partners** ([Microsoft Learn](https://learn.microsoft.com/en-us/linkedin/sales/)). LinkedIn bans automation tools outright ([LinkedIn](https://www.linkedin.com/help/linkedin/answer/a1341387)), so LinkedIn steps stay manual-assist: the AI drafts the message and a person sends it.

### Compliance turns on claims and email rules

**Email.** CAN-SPAM makes **no exception for business-to-business email**, and penalties run up to $53,088 per message ([FTC](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)).

**Earnings claims.** The FTC is actively pursuing "AI business growth" offers:
- **Air AI** was sued in August 2025 for deceptive earnings claims and refund guarantees it did not honor ([FTC](https://www.ftc.gov/news-events/news/press-releases/2025/08/ftc-sues-stop-air-ai-using-deceptive-claims-about-business-growth-earnings-potential-refund)).
- The March 2026 settlement is a proposed stipulated order, in force once the court signs it. It includes an **$18M judgment** and a ban on selling business opportunities ([FTC](https://www.ftc.gov/news-events/news/press-releases/2026/03/air-ai-its-owners-will-be-banned-marketing-business-opportunities-settle-ftc-charges-company-misled)).

Coach packs therefore need an earnings-claim linter in the AI campaign builder. The finding also binds the agency's own offer, as discussed below.

**Health coaches** need substantiation for health claims ([FTC](https://www.ftc.gov/business-guidance/resources/health-products-compliance-guidance)). They also fall under Washington's consumer-health-data law ([WA AG](https://www.atg.wa.gov/protecting-washingtonians-personal-health-data-and-privacy)).

**Pricing anchors.** Small-business AI agencies charge **$1,500–$5,000 setup plus $500–$1,500 a month**, and productized lead-automation packages sell at about $2,500 a month ([Taskip](https://taskip.net/ai-agency-pricing/), agency).

## A repeatable breakdown turns any business into a priced plan

The platform's "business needs breakdown" should be the same five-step method for every prospect:

1. Classify the archetype.
2. Collect a fixed set of inputs.
3. Map inputs to modules with a stated reason.
4. Value each module with a formula.
5. Show the result as a low/base/high range against the fee.

The low case should use the bottom of each benchmark range. After a short audit, the client's own measured numbers replace the benchmarks. This matters because most leak statistics are vendor-published and probably inflated.

### Step 1 and 2: the inputs to collect

| Area | Inputs | How to get them |
|---|---|---|
| Profile | Industry and sub-vertical; number of locations; states served (drives compliance) | Intake call |
| Calls | Inbound calls per month, with answered and missed counts by hour | Phone-system export, or a 14-day call-tracking audit |
| Leads | Leads per month by source, ad spend, median first-response time | A mystery-shop test of web form, social DM and phone, the method Clio, Hennessey and KeepMe used |
| Funnel | Booking, show and close rates per stage | Client records |
| Value | Average ticket, first-year value, lifetime value, gross or contribution margin | Client records |
| Appointments | Appointments per month and no-show/late-cancel rate | Booking system |
| Recurring | Recurring base (members, plans, retainers), churn, failed-payment rate | Billing system |
| Database | Dormant database size, and how much of it has documented consent per channel | CRM export |
| Staff | Staff time on phones, confirmations and follow-up, and loaded hourly cost | Owner estimate |
| Tools | Current tools with monthly costs, contract end dates and API tier | Invoices |
| Records | The system of record | Intake call |
| Compliance | Health data, minors, alcohol, financing ads, outbound calling plans | Intake questions |

### Step 3: inputs map to modules

The thresholds in this table are [assumption] starting points to tune with real deals.

| Input signal | Trigger | Module(s) | Why |
|---|---|---|---|
| Inbound calls and answer rate | Over 100 calls a month, or answer rate under 85% | 3 voice receptionist, 2 missed-call text-back | Unanswered calls are the largest documented leak in five of six archetypes |
| Lead volume and ad spend | Any paid spend, or over 20 web/DM leads a month | 3 chat/SMS agent, 5 attribution, 6 forms | Speed-to-lead; owners judge agencies on cost per acquired customer |
| Appointment model with no-shows | No-show rate over 8% (the PT "acceptable" ceiling) | 7 booking or sync, 4 reminders, 8 deposits | Reminders and deposits cut no-shows 35–45% (weak) |
| Quote, estimate, treatment plan or proposal | Ticket over $1,000 | 1 second pipeline, 3 back-office follow-up agent | Unsold quotes and plans are the highest-value follow-up |
| Dormant database | Over 500 inactive contacts | 4 reactivation, plus a consent audit | One-time revenue, only with valid consent |
| Recurring revenue | Any memberships, plans, subscriptions or retainers | 8 billing, failed-payment and compliant cancel flows | Failed payments cause up to one in three gym cancellations (vendor) |
| System of record | A PMS, FSM, POS, AMS or loan origination system (LOS) exists | 9 sync. If none exists, the platform becomes the record (7, 8) | Syncing lowers switching cost |
| Locations | More than one | Per-location routing, reporting and pricing | Multi-location dental already buys per location |
| Sensitive data or regulated outreach | Health data, minors, alcohol, financing ads, outbound calls | Compliance profile: HIPAA cell, guardian model, age gate, Reg Z filter, consent ledger | Legal exposure |
| Review position | Fewer reviews or a lower rating than local competitors | 4 review requests sent to every customer | FTC review rule |
| Overlapping tools | Any | Consolidation line in the ROI | Direct savings |

### Step 4: the ROI formulas

Seven formulas cover nearly every case. Each needs gross or contribution margin applied before it is called profit.

**1. Recovered missed-call revenue per month = C × m × n × (1 − r) × b × V**

| Variable | Meaning |
|---|---|
| C | Inbound calls per month |
| m | Share of calls missed |
| n | Share of calls that are new-business opportunities |
| r | Share of callers who would have called back anyway |
| b | Booking rate when the AI answers |
| V | Value per booked first job or visit |

Benchmarks:
- **m:** missed or unanswered rates by archetype are in the benchmark table below.
- **n:** 38% of digital-marketing calls are leads ([Invoca](https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026)).
- **1 − r:** no source measures callbacks, so the examples use **0.5 [assumption]**. A vendor claims 85% never call back ([ainora](https://ainora.lt/blog/dental-practice-phone-call-statistics-2026), vendor). Invoca's separate survey of 134 buyers ("51% would stop after one bad experience") is not a callback measure and is not used.
- **b:** 45% of answered leads convert on the call (Invoca, human-answered). Assuming AI matches that is an [assumption].

**2. No-show recovery per month = A × s × d × k × V_appt**

| Variable | Meaning |
|---|---|
| A | Appointments per month |
| s | Baseline no-show rate |
| d | Relative reduction from reminders, confirmations or deposits |
| k | Share of freed slots that would otherwise go unfilled [assumption 0.5–1] |
| V_appt | Revenue per appointment |

**3. Lead-response conversion lift per month = L × (c_new − c_now) × V**

L is leads per month. The c values are lead-to-customer conversion rates with the new and current response process. The best measured lift is martial arts trial conversion rising from **71% to 85%** with automated follow-up ([Gymdesk](https://gymdesk.com/blog/martial-arts-industry-statistics), vendor). Med spa sites with high AI-booking adoption captured **27% of new clients against 10%** for low-adoption sites ([Zenoti](https://zenoti.com/thecheckin/medspa-trends-2026), vendor). The widely repeated "7x more likely to qualify within an hour" figure is a 2011 HBR study whose body could not be verified; do not use it in proposals.

**4. Reactivation revenue (one-time) = D × q × p × V**

D is dormant contacts, q is the share reachable with valid consent for the channel, p is the response-to-booking rate, and V is the value per reactivated customer. **No sourced reactivation response rate was found**, so p is always an [assumption]. It should be measured on a first 200-contact batch before quoting.

**5. Staff hours saved per month = Σ(task volume × minutes saved) ÷ 60 × loaded hourly cost**

Both minutes and wage are [assumption]. The only benchmark is a vendor claim of "15–25 hours back every week" ([Spark](https://sparkmembership.com/pricing/), vendor).

**6. Software consolidation per month = Σ(cost of replaced tools) − platform fee**

Benchmark prices:

| Tool | Monthly price | Source |
|---|---|---|
| GoHighLevel (GHL) | $97, $297 or $497 | [GoHighLevel](https://www.gohighlevel.com/pricing) |
| GHL AI Employee add-on | $50 or $97 per sub-account | [GoHighLevel](https://www.gohighlevel.com/pricing) |
| GHL usage fees | Add 30–50% | [NetPartners](https://netpartners.marketing/gohighlevel-disadvantages/), affiliate |
| Weave | From $199 | [Weave](https://www.getweave.com/pricing/) |
| Steer | $189–$629 | [Steer](https://steer.io/pricing) |
| Spark | $199 | [Spark](https://sparkmembership.com/pricing/) |
| Kicksite | $49–$199 | [Kicksite](https://kicksite.com/pricing/) |
| Klaviyo | $30–$510 | [MoEngage](https://www.moengage.com/blog/klaviyo-pricing/) |
| Follow Up Boss | $69 per user to $1,000 | [FUB](https://www.followupboss.com/pricing) |
| AgencyZoom | $99–$349 | [AgencyZoom](https://www.agencyzoom.com/pricing) |
| Self-serve AI receptionists | $25–$899 | [AgentZap](https://agentzap.ai/blog/ai-receptionist-pricing-complete-cost-guide-2025), vendor |

**7. Archetype-specific retention formulas**

- **Failed-payment recovery** = members × dues × uncollected rate × recovery share. The uncollected rate is 8% ([Gymdesk](https://gymdesk.com/blog/martial-arts-industry-statistics), vendor).
- **Unsold-estimate lift** = estimates × close-rate lift × ticket.
- **Renewal lift** = members × (target − current renewal rate) × annual plan value. No source gives a "healthy" renewal benchmark. The worked example below uses a 75% target, the top of the roughly 65% to 75% retention range a vendor quoted in [Contracting Business](https://www.contractingbusiness.com/contracting-business-success/article/55397404/beyond-the-tune-up-rethinking-the-hvac-maintenance-agreement) (vendor-biased).

### Benchmarks by archetype

| Archetype | Missed or unanswered | No-show / show | Response and conversion | Unit value | Retention |
|---|---|---|---|---|---|
| Appointment | Dental 20–38% (vendor); vet 25–30% (vendor) | PT 15–31% (vendor); vet 10–15% (vendor); salon ~20% without reminders (weak); reminders −35%, deposits −45% (weak) | Med spa AI-booking sites 27% vs 10% new-client capture (vendor) | Dental first visit ~$850 (vendor); med spa median ticket $216, salon $114 (vendor) | Two or more rebooks: 4% cancellation, against 37% (med spa) and 72% (salon) after one (vendor); 70% of PT patients do not finish care |
| Job/estimate | 48% unanswered, HVAC ~66% (Invoca; HVAC figure secondary); auto 10–21% | n/a | Marketing leads close 25–35%, tech-generated 75–85% (vendor); lead costs $47–$228 (agencies) | HVAC $7,500 / $350; roof $9,605–$21,050; solar $31,135; repair order ~$704 (unverified); cleaning $160 a visit | HVAC retention roughly 65–75% (vendor quoted in Contracting Business, vendor-biased); cleaning clients stay 14–18 months (agency) |
| Consult | Law: 60% of calls unanswered, 67% of emails unanswered (Clio 2024) | n/a | Law forms: median 13 minutes, 26% no response in 7 days (agency) | Real estate ~$5,800 per side [computed]; law, insurance and mortgage values unsourced | Insurance: one in three agencies expects an ownership change |
| Membership | 57% of inquiries unanswered (vendor) | Tours: 75% show; 55% of operators send no reminders (vendor) | 3–6 members per 100 paid leads; martial arts trials 71% → 85% (vendor) | Gym ~$58 a month (weak); martial arts ~$100 a month (vendor) | 66.4% annual retention; failed payments cause up to 1 in 3 cancellations (vendor) |
| Visit/transaction | QSR 40%, fast casual ~25%, full-service 7–9% (vendor) | n/a | Loyalty enrollment 7% → ~30% return rate (vendor); cart abandonment 70.22% | Average check unsourced; retail transaction $53.98 (stale: 2018) | 7% of guests produce up to 50% of orders (vendor) |
| B2B service | n/a | Show rate 62–72%; four-touch reminders add 12–22 points (vendor); coaching ~25% no-show (low confidence) | Cold-email reply rate 3.43%; $152.73 per meeting (vendor) | Consultant projects $15K–$50K for 33% of consultants; agency client LTV $125K (agency) | Agencies retain 78–92% of clients (agency) |

### Worked examples with conservative inputs

| Example business | Driver | Inputs (labeled) | Monthly result [computed] |
|---|---|---|---|
| Dental, 1 location | Recovered calls | 400 calls [assumption] × 20% missed (low end of the vendor range) × 20% new-patient [assumption] × 50% would not call back [assumption; the vendor claims 85%] × 50% booked by AI [assumption] × $850 (vendor) | ≈ **$3,400** (4 new patients) |
| Dental | Reactivation | 1,500 dormant patients × 60% with consented mobile × 3% book × $300 visit [all assumption] | ≈ **$8,100 one-time** |
| HVAC, $2M revenue | Recovered calls | 600 calls [assumption] × 48% unanswered (Invoca) × 38% leads (Invoca) × 50% unrecoverable otherwise [assumption] × 45% booked (Invoca human rate applied to AI [assumption]) × $350 repair | ≈ **$8,600** (~25 jobs) |
| HVAC | Unsold estimates | 20 replacement estimates [assumption] × +5 points close rate [assumption] × $7,500 | ≈ **$7,500** (1 job) |
| HVAC | Membership renewals | 300 members [assumption] × (75% − 66%) renewal × $250 plan [assumption] ÷ 12 | ≈ **$560**. The 75% is the top of a vendor-quoted 65–75% range (vendor-biased). The 66% average comes from low-reliability vendor blogs. |
| PI law firm, small | Captured inquiries | 150 inquiries [assumption] × 60% unreached today (Clio 2024) × 20% qualified × 50% would hire elsewhere × 30% retained [last three assumption] | ≈ **2.7 signed cases**. Fee per case is unsourced; a $2,000 monthly fee breaks even if a case is worth more than ~$740 |
| Martial arts school, 150 students | Trial conversion | 60 leads × 40% book a trial [assumption] × (85% − 71%) (vendor) × $1,800 lifetime value ($100 × 18 months) [computed] | ≈ **3.4 students**, ≈ **$6,000 lifetime value added per month** |
| Martial arts school | Failed payments | 150 × $100 × 8% uncollected (vendor) × 50% recovered [assumption] | ≈ **$600** |
| QSR, 1 location | Recovered phone orders | 1,500 calls [assumption] × 40% missed (vendor) × 60% actionable (vendor) × 70% completed by AI [assumption] × $25 order [assumption] | ≈ **$6,300 gross sales**, only ≈ $380–$630 net profit at 6–10% margin (vendor) |
| High-ticket coach | Show-rate lift | 120 booked calls [assumption] × +15 points show rate (inside the vendor's +12–22 range) × 20% close (low confidence) × $5,000 program [assumption] | ≈ **$18,000** (3.6 enrollments) |
| Any front desk | Staff hours | (150 AI-handled calls × 4 minutes + 600 confirmations × 1 minute) ÷ 60 × $25 an hour [all assumption] | ≈ **$500** |
| Any SMB | Software consolidation | Standalone AI receptionist $25–$899 (vendor) plus a texting/reminder suite from $199 (vendor) | ≈ **$220–$1,100** replaced |

### What the worked examples teach

**Revenue recovery outweighs cost savings.** Recovered revenue runs one to two orders of magnitude above staff-hour savings, so proposals should lead with revenue. Labor savings only carry the pitch at multi-location groups.

**Margin changes the story.** A QSR recovering $6,300 of sales keeps only a few hundred dollars of profit [computed], so restaurant pricing must stay low and lean on regulars and loyalty. An HVAC replacement or a med spa membership keeps far more.

### One unit of value covers a Growth fee in most verticals

This is the "hard to say no" arithmetic. Against a $1,500 monthly Growth fee [assumption], the number of extra units needed each month is small in most verticals.

| Industry | Value of one unit | Units per month to cover $1,500 [computed] |
|---|---|---|
| HVAC replacement / repair | $7,500 / $350 | 0.2 / 4.3 |
| Roofing replacement | $9,605–$21,050 | 0.07–0.16 |
| Solar system (gross sale) | $31,135 | 0.05 |
| Real estate transaction side | ~$5,800 [computed] | 0.26 |
| Cleaning recurring client (first year) | $4,160 (agency) | 0.36 |
| Vet client lifetime | $2,000–$5,000 (vendor) | 0.3–0.75 |
| Martial arts student lifetime | $1,200–$3,600 [computed] | 0.4–1.25 |
| Med spa 12-month client value | $1,800 median ([WebTonic](https://www.webtonic.io/blog/med-spa-aesthetics-lifecycle-and-retention-marketing-statistics), aggregator, unverified) | 0.8 |
| Chiro new patient (collections) | ~$1,240 ([Search Sherpa](https://thesearchsherpa.com/?p=2242), survey year unstated) | 1.2 |
| Gym member lifetime | $940–$1,330 [computed] | 1.1–1.6 |
| Dental new patient (first visit) | ~$850 (vendor) | 1.8 |
| Auto repair order | ~$704 (unverified) | 2.1 |
| Salon full-service visit | $114 median (vendor) | 13 |
| Law, insurance, mortgage, restaurants | Not sourced | Compute from client data |

## Three tiers make the offer hard to refuse

The offer should rise in three tiers. Each tier adds the next archetype-specific money pipeline, and each tier's price sits below the value of one or two recovered customers.

| Tier | Modules | Promise | Agency price benchmarks | Proposed list price [assumption] |
|---|---|---|---|---|
| **Starter**: "Never miss a lead" | 1 pack pipeline and fields; 2 inbox; 3 inbound voice receptionist, missed-call text-back and web chat with a usage cap; 4 reminders and review requests; 6 one hosted intake form; 7 booking or calendar sync; consent ledger; one-way contact export to GHL | Every call and inquiry answered in under a minute | Starter receptionist $1,500–$2,500 setup + $300–$450 a month ([Ciela](https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent), vendor). Self-serve AI receptionists $25–$899 a month ([AgentZap](https://agentzap.ai/blog/ai-receptionist-pricing-complete-cost-guide-2025), vendor). GHL AI Employee resold at ~$197 ([NetPartners](https://netpartners.marketing/gohighlevel-voice-ai-conversation-ai-pricing-2026/), affiliate). Vertical add-ons $199–$348 (vendor pricing pages) | **$297–$497 a month**, setup $0–$500 |
| **Growth**: "Fill the calendar" | Starter plus: full campaigns (reactivation; unsold-estimate, treatment-plan and proposal drips; win-back; nurture), the pack's second pipelines, 5 attribution, 6 landing pages, 9 one system-of-record sync, consented outbound AI follow-up | Turns the existing database and open quotes into booked revenue | Small-business AI agency $1,500–$3,000 setup + $500–$1,500 a month ([DAN](https://digitalagencynetwork.com/ai-agency-pricing/); [Taskip](https://taskip.net/ai-agency-pricing/)). Booking agent $2,500–$4,000 + $450–$650 a month ([Ciela](https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent), vendor). HVAC firms with $1M–$3M revenue pay $1,000–$2,500; chiro $1,000–$2,500 (agencies) | **$997–$1,997 a month**, setup ~$1,500 |
| **Complete**: "Run the front office" | Growth plus: 8 Stripe memberships and billing, failed-payment and compliant cancel flows, back-office agent (estimates, claims, intake prep), multi-location reporting, the industry compliance kit (HIPAA cell, age gate, solicitation holds), two-way GHL sync, done-for-you monthly campaigns, monthly ROI review | One system for leads, retention and recurring revenue | Full front-desk voice $4,000–$5,000 setup + $650–$800 a month (Ciela, vendor). AI marketing-ops bundle $4,500 a month ([Taskip](https://taskip.net/ai-agency-pricing/)). Dental full scope $2,500–$8,000 and med spa $2,500–$8,500 a month including SEO/PPC (agencies). Multi-location dental $500–$1,000 per location plus a $1,999–$3,500 central retainer ([Redefine Web](https://redefineweb.com/blog/dental-marketing-agency/)) | **$2,497–$4,997 a month per location**, setup ~$3,000 |

### Prices vary by industry

**Lighter tiers for low-ticket businesses.** Salons, cleaners, cafes, boutiques and solo life coaches should get Starter or a "Growth lite" priced around $197–$600 a month [assumption, consistent with the cleaning research's $200–$600 inference]. Their tickets ($77–$114 in salons) and incomes cannot carry agency-level retainers. For example, 67% of maid services gross under $300,000.

**Growth as the entry point for high-ticket businesses.** Dental, med spa, law, HVAC and roofing should start at Growth, since their agency retainers already run $1,000–$8,500.

**A cost-covering healthcare add-on.** Healthcare tenants should pay a separate HIPAA add-on priced near GHL's own **$297-a-month HIPAA add-on** ([GoHighLevel](https://www.gohighlevel.com/pricing)). That price is set to cover the healthcare cell's fixed vendor floor, described below. Never put legally required compliance behind a paywall. The consent ledger, opt-out handling and AI disclosures belong in every tier.

### Seven mechanics make the offer hard to refuse

**1. Show the leak in the client's own numbers.** Open with a free two-week money-leak audit: call tracking plus a mystery-shop of the web form, DM and phone. This is the same method Clio, Hennessey and KeepMe used to expose the gaps cited above, so the prospect sees the loss in their own data rather than in a vendor statistic.

**2. Price below one unit.** Quote the fee next to the break-even table above. "Two new patients a month pays for it" is easier to accept than a percentage ROI.

**3. Remove switching costs.**
- **Offer done-for-you migration that includes conversation history.** GHL has no native conversation export ([HighLevel Ideas](https://ideas.gohighlevel.com/conversations/p/conversation-history)). Vertical vendors already win switchers with free migration and long trials: Spark offers an 8-week trial with free data migration ([Spark](https://sparkmembership.com/pricing/)).
- **Keep the client's system of record and sync with it.** No dentist or HVAC owner has to give up their PMS or ServiceTitan.
- **Offer GHL export as an exit guarantee.** "Your data and setup can go to your own GHL at any time" is a trust signal that GHL itself does not offer. Agencies leaving GHL cite poor data portability.

**4. Make pricing predictable.** Include AI usage up to a cap. GHL usage fees typically add 30–50% to the bill ([NetPartners](https://netpartners.marketing/gohighlevel-disadvantages/), affiliate), and agencies report running ~30% over budget ([The Stack Insiders](https://www.thestackinsiders.com/blog/gohighlevel-pricing-reddit), Reddit-derived). Flat fees with usage caps are the recommended SMB model ([Ciela](https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent), vendor).

**5. Share the risk on reactivation.** Offer it on a pay-per-booked-appointment or setup-plus-revenue-share basis ([Ciela](https://ciela.ai/blogs/database-reactivation-ai-offer-for-agencies), vendor). The client pays only when the dormant list produces bookings.

**6. Sell compliance as protection.**
- NYC cancellation fines run up to $3,500 per violation.
- TCPA class actions nearly doubled in the first half of 2025.
- The FTC review rule carries penalties up to $53,088 per violation ([16 CFR 1.98(d)](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-16?part=1&section=1.98)).

"We keep you on the right side of these" is a feature owners pay for.

**7. Match the commitment to the vertical.** Restaurants and retail need month-to-month terms and fast setup, because about half of new establishments close within five years. Contractors already accept the 6–12-month lock-ins common in their market ([Clicks Geek](https://clicksgeek.com/lead-generation-service-cost/), agency).

### What the agency itself must never promise

The Air AI case applies to the agency directly. The FTC's proposed order (in force once the court signs it) bans a company that sold AI-powered "business growth" with unsubstantiated earnings claims and refund guarantees it did not honor.

- **Guarantee operating metrics the platform controls**, such as 100% of calls answered or a sub-60-second first response. Do not guarantee revenue outcomes.
- **Present every revenue projection as a labeled estimate** built from the client's own inputs.
- **Honor any refund promise exactly as written.**

## The packs force fourteen platform-level requirements

Building 23 packs as configuration, not code, depends on fourteen platform primitives. Most are requirements of the data or the law, not features. Each one surfaced in at least two archetypes.

| # | Requirement | Why it is needed | Packs that need it |
|---|---|---|---|
| 1 | **Custom objects with parent-child and many-to-many links** | One owner has many pets; patients have guarantors; customers have vehicles; properties have equipment; households have policies; students have guardians; companies have contacts with deal roles | Vet, dental, auto, HVAC, insurance, martial arts, all B2B |
| 2 | **Computed fields** | Next due = last visit + interval; system age; solar cancellation-window end by state and buyer age; PI solicitation hold = accident date + state days; statute-of-limitations date; belt-test eligibility; visit-business lifecycle stage and "at risk" from each guest's own visit cadence | Nearly all |
| 3 | **Field-level sensitivity flags** | PHI, lockbox codes and allergies must be masked in the UI, audit-logged, and kept out of SMS bodies, email, Stripe metadata, logs, LLM prompts and JSON schemas. Anthropic warns against PHI in schemas ([Anthropic](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)) | Healthcare, cleaning, restaurants |
| 4 | **Hard-gate stages** | Stages that block automations until a condition is met: buyer agreement signed, conflict check cleared, cancellation window passed, NMLS disclosures sent | Real estate, law, solar, mortgage |
| 5 | **Consent ledger per tenant × channel × purpose × campaign** | Stores timestamp, IP, form version and exact wording. CTIA says consent is not transferable and applies only to the sender and campaign it was given for ([CTIA](https://api.ctia.org/wp-content/uploads/2023/05/230523-CTIA-Messaging-Principles-and-Best-Practices-FINAL.pdf)). Transactional (informational) consent is kept separate from marketing consent | All |
| 6 | **Send-time guard and revocation engine** | Default window of 8am–8pm in the recipient's local time (our policy [assumption]; the federal limit is 8am–9pm per [eCFR 64.1200](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-47?part=64&section=64.1200); Florida and Maryland are 8am–8pm, Connecticut 9am–8pm, Texas 9am–9pm and Sundays noon–9pm); caps of 3 touches per 24 hours for Florida, Oklahoma and Maryland numbers ([LeadGen Economy](https://www.leadgen-economy.com/blog/state-mini-tcpa-laws-ftsa-otsa/)). Opt-outs honored within the 10-business-day legal maximum ([eCFR 64.1200](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-47?part=64&section=64.1200)). The FCC's "revoke-all" scope rule, delayed to January 31, 2027 ([Burr & Forman](https://www.burr.com/telephone-consumer-protection-act/the-fcc-delays-effective-date-of-tcpa-revoke-all-rule-until-january-31-2027)), must be switchable | All |
| 7 | **Outbound AI voice gated on consent** | AI voices are "artificial" under the TCPA since February 8, 2024 ([WSGR](https://wsgr.com/en/insights/fcc-rules-ai-generated-voices-are-artificial-under-the-tcpa.html)). The FCC's one-to-one consent rule was vacated January 24, 2025 ([MoFo](https://www.mofo.com/resources/insights/250130-eleventh-circuit-vacates-fcc-s-tcpa-one-to-one-consent-rule)). Written consent remains the safe default despite the Fifth Circuit's 2026 split ([Womble](https://www.womblebonddickinson.com/us/insights/alerts/fifth-circuit-rejects-application-fccs-prior-express-written-consent-requirement)) | All, strictest for solar, roofing, law |
| 8 | **10DLC and toll-free onboarding wizard** | As an ISV, the platform registers a Secondary Customer Profile and Brand for each client using that client's EIN-exact details ([Twilio](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/onboarding-isv)). Sole proprietors without an EIN are capped at about 1,000 T-Mobile segments a day ([Twilio](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc)). Unverified toll-free numbers cannot send SMS ([Twilio](https://www.twilio.com/docs/messaging/compliance/toll-free/api-onboarding)). Each tenant also needs its own authenticated email domain (SPF, DKIM, DMARC) and one-click unsubscribe ([Google](https://support.google.com/a/answer/81126)) | All |
| 9 | **A HIPAA "healthcare cell"** | Separate projects and orgs for healthcare tenants, because vendor HIPAA modes apply org-wide and switch features off (details below) | Dental, med spa, chiro, PT, health coaches |
| 10 | **AI guardrail and disclosure packs** | A non-removable opening line covering AI identity, recording notice and a human option. All-party recording states include California, Florida and Washington ([Wikipedia](https://en.wikipedia.org/wiki/Telephone_call_recording_laws)). California AB 3030 requires a healthcare AI disclaimer at the start and end of audio ([FindLaw](https://codes.findlaw.com/ca/health-and-safety-code/hsc-sect-1339-75/)); Texas TRAIGA requires healthcare AI disclosure ([Texas HB 149](https://capitol.texas.gov/tlodocs/89R/billtext/html/HB00149F.htm)). Industry filters cover legal, medical, veterinary and coverage advice, fair-housing language, Reg Z trigger terms, deductible rebates, and earnings and health claims, plus emergency escalation | All, per pack |
| 11 | **Payments that keep the platform out of PCI scope** | AI agents never take card numbers. Use Stripe Checkout or Payment Links (SAQ A, [Stripe](https://stripe.com/guides/pci-compliance)) or Twilio `<Pay>` keypad capture, which redacts digits ([Twilio](https://www.twilio.com/docs/voice/twiml/pay)). Stripe Connect per tenant, PAN detection and redaction on transcripts, and cancel flows that never block cancellation | Membership, restaurants, all billing users |
| 12 | **A "sync, not replace" integration layer** | Webhooks plus a nightly reconciliation pull, CSV import as the universal fallback, partner-program applications started early (Toast, IDEXX, Jane, ABC, Tekmetric, HawkSoft), and an onboarding step for owner-signed authorizations such as Mindbody activation codes and ABC data releases | All |
| 13 | **Versioned first-party packs** | Pack updates must propagate to every tenant. GHL snapshots do not update automatically; they must be refreshed and re-pushed by hand ([GHL Snapshots](https://help.gohighlevel.com/support/solutions/articles/48000982511-snapshots-overview)) | All |
| 14 | **Per-location pricing and AI usage metering with caps** | Multi-location dental and restaurants already buy per location; capped usage keeps pricing predictable | All |

### The healthcare cell has a fixed cost floor

HIPAA does not require physical separation. But every vendor's HIPAA mode is scoped to an org or project and turns features off, so a separate cell keeps non-healthcare tenants on the cheaper, full-featured stack. The cell consists of:

| Component | Vendor and HIPAA terms |
|---|---|
| Database | A Supabase project in High Compliance mode with a signed BAA ([Supabase](https://supabase.com/docs/guides/platform/hipaa-projects)). Secondary sources put this at about **$949 a month** on the Team plan with the HIPAA add-on ([JetAdmin](https://www.jetadmin.io/blog/supabase-pricing-2026-guide-to-plans-limits-and-real-world-costs/), secondary); which plan is the minimum is in conflict. |
| Hosting | Vercel's **$350-a-month** BAA add-on on Pro ([Vercel](https://vercel.com/docs/plans/pro-plan)) |
| LLM | An Anthropic org with HIPAA readiness. It is **permanent and org-level**, and blocks the Files API, Batch API and MCP connector ([Anthropic](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)). |
| SMS and voice | A Twilio Security or Enterprise Edition account ([Twilio](https://www.twilio.com/en-us/hipaa)) |
| Voice AI | Retell, with a self-serve BAA at no tier fee ([Retell](https://www.retellai.com/blog/hipaa-compliant-voice-ai-without-enterprise-contract)), or Vapi's **$2,000-a-month** HIPAA add-on ([Vapi](https://vapi.ai/pricing)) |

PHI must never reach SendGrid, Postmark or Resend, because none of them signs a BAA ([Twilio SendGrid](https://www.twilio.com/docs/sendgrid/ui/account-and-settings/hipaa-compliant); [Postmark](https://postmarkapp.com/support/article/1041-is-postmark-hipaa-compliant)). Stripe also signs no BAA ([HIPAA Journal](https://www.hipaajournal.com/is-stripe-hipaa-compliant/)).

The fixed floor comes to roughly **$1,300–$3,300+ a month before Twilio's undisclosed edition price** [computed]. That cost is why healthcare packs follow the first non-healthcare wave rather than lead it.

Required safeguards for the cell:
- Audit logs kept six years ([eCFR](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-45?part=164&subpart=C)).
- Breach notice to the covered entity within 60 days ([eCFR](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-45?part=164&subpart=D)).
- MFA and encryption, in anticipation of the pending HIPAA Security Rule update ([Medcurity](https://medcurity.com/hipaa-security-rule-2026-update/)).

### GHL export works through the API but not end to end

**Authentication paths.** The export connector has two ways in:

| Path | How it works | What it supports |
|---|---|---|
| Private Integration Token (PIT) | The client creates a static, scoped token in their sub-account and hands it over. Tokens do not auto-refresh, up to 20 are allowed per location, and rotation is recommended every 90 days ([HighLevel](https://help.gohighlevel.com/support/solutions/articles/155000003054-private-integrations-everything-you-need-to-know)). | One-way contact pushes. No webhooks. |
| OAuth Marketplace app | The client's sub-account admin installs the app. Access tokens last one day and refresh tokens are single-use, so rotation must be stored transactionally ([HighLevel OAuth FAQs](https://marketplace.gohighlevel.com/docs/oauth/Faqs/index.html)). Because the token is location-scoped, the client's agency does not need Agency Pro. | Two-way sync, and the only path to webhooks |

**Push order and API details.**
1. **Custom fields.** Created via `POST /locations/:id/customFields` on contacts or opportunities ([HighLevel](https://marketplace.gohighlevel.com/docs/ghl/locations/create-custom-field/index.html)).
2. **Tags.**
3. **Pipelines.** These can now be **created, updated and deleted** through the v3 API ([HighLevel Pipelines](https://marketplace.gohighlevel.com/docs/ghl/opportunities/pipelines/)). Pre-2026 guides that call pipelines read-only are outdated. Two cautions: a PUT replaces the whole stage array, and a DELETE also deletes every opportunity in the pipeline.
4. **Contacts.** Upsert behavior depends on each location's "Allow Duplicate Contact" setting ([HighLevel Contacts](https://marketplace.gohighlevel.com/docs/ghl/contacts/contacts/)). The connector should therefore look contacts up itself (email first, then phone) and store GHL IDs in a mapping table.
5. **Opportunities.**
6. **Tasks and notes.**

**What the API cannot push.** Workflows, forms, funnels and AI bots still come from a snapshot. The API can generate a one-time, permanent, agency-restricted or sub-account-restricted **share link** ([HighLevel](https://marketplace.gohighlevel.com/docs/ghl/snapshots/create-snapshot-share-link/index.html)). There is no endpoint to create or load a snapshot, so the client imports it in the UI. Snapshots never carry contacts, conversations or appointments ([HighLevel](https://help.gohighlevel.com/support/solutions/articles/48000982511-snapshots-overview)).

**Limits.** Rate limits are **100 requests per 10 seconds and 200,000 a day per app per location** ([HighLevel OAuth FAQs](https://marketplace.gohighlevel.com/docs/oauth/Faqs/index.html)). An initial push of 10,000 contacts with their opportunities and notes is about 30,000 calls, which takes roughly an hour at the burst cap [computed]. The connector needs a per-location token-bucket queue that reads the rate-limit headers.

**Webhooks.** Webhooks use Ed25519 signatures; RSA signatures were scheduled for deprecation on September 1, 2026. Failed deliveries retry up to 12 times ([HighLevel Webhooks](https://marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide/index.html)). Several 2026 bugs drop fields: task webhooks lack the contact ID, upserts discard gender, and additional emails cannot be written ([GitHub issues](https://github.com/GoHighLevel/highlevel-api-docs/issues)). Sync should treat a webhook as a change signal and re-fetch the record.

**Importing from GHL.** The reverse direction has no bulk export, so every resource must be paginated ([Supergood](https://supergood.ai/api-report-card/gohighlevel)). Workflows must be rebuilt from the platform's own pack, and that rebuild is the selling point.

## Build HVAC, law and a healthcare cell first

The ranking weighs six factors:
- How well the pain is quantified.
- Ticket size and ability to pay (existing agency retainers).
- Integration access.
- Compliance build cost.
- Competition.
- Reuse of a shared archetype core.

It combines each archetype note's own internal ranking into one order, and it is an inference, not a measured result.

**Wave 1: non-HIPAA, quantified pain, owners already paying agencies.**
- **HVAC (rank 1) and plumbing (rank 2).** Same NAICS code and software, so plumbing is a near clone. They have the strongest independent evidence: Invoca's 70M+-call dataset (10 industries; home services is nine sub-industries within it). Ticket sizes are high ($7,500 replacements), maintenance memberships justify billing, and retainers of $1,000–$5,000 are normal.
- **Law-firm intake (rank 3).** About 463,000 firms, the best-documented intake failure of any industry, Clio's open API, and an inbound-only design that sidesteps the hardest outbound rules.
- **Roofing (rank 6).** Reuses the job/estimate core and adds the insurance-claim pipeline. Its storm-season TCPA exposure and weak AccuLynx API push it behind the healthcare packs.

**Wave 2: the healthcare cell, built once and reused.**
- **Med spa (rank 4).** It uses every module and has the highest marketing intensity. 81% of med spas are single-location owners who buy directly.
- **Dental (rank 5).** The largest healthcare universe, with the easiest practice-management integration via NexHealth or Open Dental. Weave, NexHealth and DSO procurement crowd it.
- **Chiro/PT (rank 8).** One pack with a payer-model switch: cash or wellness versus insurance and plan of care. It adds personal-injury solicitation holds.

**Wave 3: the membership core.**
- **Martial arts (rank 7).** Weak incumbent APIs make a full replacement with Stripe billing realistic. Kids programs double school size. New York's laws explicitly cover the industry, so a compliant cancel flow is a selling point.
- **Boutique fitness (rank 13) and gyms (rank 18).** These follow as overlays, slowed by Mindbody's metered per-site API and ABC's contract-locked one.

**Wave 4: volume packs on the shared cores.**
- **High-ticket coaches (rank 9).** GHL's home turf, where export and migration matter most, but it brings FTC exposure.
- **Restaurants (rank 10).** Voice-led with a light CRM. Margins are thin and Toast is gated.
- **Real estate (11) and insurance (12).**
- **Auto (14), vet (15), cleaning (16) and salon (17).**

**Last:**
- **Consultants (19).** HoneyBook and Dubsado migration is manual.
- **Retail (20).** Clean APIs, but small accounts with Klaviyo entrenched.
- **Mortgage (21).** The heaviest regulation in its archetype.
- **Solar (22).** A contracting 2026 market and the worst TCPA record.
- **Marketing agencies (23).** Better treated as a channel than as end customers.

### The strongest counter-arguments

**Restaurants have the largest count**, about 606,000 establishments ([Mewayz, Census-derived](https://data.mewayz.com/industry/7225)). But 42% of operators are unprofitable, and recovered sales keep little margin.

**Dental has the largest healthcare universe and the easiest integration.** But the healthcare cell's fixed cost argues for first proving the core where HIPAA does not apply.

**Coaches are where GHL lives.** They are the natural first migration target. But they are crowded, lower-income on average, and in the FTC's current enforcement sights.

If the agency's existing client base clusters in one vertical, that vertical should jump the queue. Real pipeline beats modeled attractiveness.

## Search-budget gaps still block precise pricing

The research team's web-search budget ran out before these checks were finished. Each gap below is a missing search, not evidence that the data does not exist.

| Gap | What it blocks | How to close it |
|---|---|---|
| Agency pricing for salon, vet, law, real estate, insurance, mortgage, auto, cleaning and solar; pay-per-appointment rates for roofing and solar | Tier prices in those verticals | Price-page sweep and agency-owner interviews |
| Per-deal values: PI and other legal fees, insurance commission per household, loan-officer compensation and loan size, PT revenue per visit, restaurant average check, boutique order value; customer lifetime value for HVAC, plumbing and auto | ROI formulas for consult and visit/transaction packs | Collect from the client during the needs breakdown; association reports (most paywalled) |
| Primary-source (non-vendor) missed-call rates in every vertical; reactivation response rates; fitness win-back and save rates; cleaning churn; solar cancellation rates; HVAC booking rate | Defensible low-case ROI | Measure in the first 10 client audits and publish the platform's own benchmarks |
| API access for Vagaro, Zenoti, Square Appointments, Booksy, Fresha, WebPT, ChiroTouch, ezyVet, AVImark, FieldEdge, Successware, Roofr, Enerflo, Mitchell 1, ZenMaid, Launch27, BookingKoala, BoldTrail, Lofty, Applied Epic, EZLynx, Arive, Total Expert, Club OS, ClassPass, Gymdesk, SpotOn, Olo, Popmenu, Kartra, Keap, HubSpot, Pipedrive | Integration effort estimates and connector roadmap | Developer-portal review and partner applications |
| GHL details: the agency-to-location token exchange; whether a private app can be installed by another agency's sub-accounts; creating forms and users; importing conversation history; bulk import; pagination; SaaS-mode resale tiers | GHL export scope and effort | Sandbox testing against the live API |
| FCC AI-call disclosure rule status; Utah AI law; California AB 2905; carrier prohibited-content list from primary sources; 10DLC vetting times; HUD AI ad-targeting guidance; CFPB RESPA guidance withdrawal; state rules on AI and producer licensing; status of the FTC earnings-claim rule; minors' waivers; state health-spa statutes; COPPA compliance dates; New Jersey gym law | Compliance flags for several packs | Counsel review before each pack ships |
| Census nonemployer counts for salons, chiros and cleaners; boutique studio and solar installer counts; how owners buy in each vertical; willingness to pay per module; GHL usage share by vertical | Market sizing and go-to-market | Census API key, owner surveys |
| Supabase HIPAA add-on price and minimum plan (sources conflict); Twilio edition prices; ElevenLabs and Deepgram enterprise prices; OpenAI's HIPAA endpoint list (realtime voice eligibility unverified) | Healthcare-cell budget | Vendor sales quotes |

## Conclusion

The research changes what the product is. It is not a CRM with industry templates. It is a set of second pipelines (recall, rebooking, unsold estimates, claims, renewals, failed payments) running on a shared compliance and consent spine, with an AI receptionist as the low-friction way in. Incumbent vertical tools already cover reminders and basic AI reception: Weave, NexHealth, Mindbody, Zenoti, Toast and Steer. What none of them provides is the cross-channel follow-up of high-value open items. That gap is where the agency's tiers should concentrate.

Two implications follow. First, demand will not limit how fast packs ship. Integration access will: IDEXX, Toast, Jane, ABC, Tekmetric and HawkSoft all gate their data behind partner reviews, so partner applications belong on the critical path months before each pack launches. Second, the platform's most persuasive sales asset is evidence it has not yet collected. Almost every leak statistic in this market comes from a vendor selling the cure. An agency that publishes its own measured answer rates, show-rate lifts and reactivation yields from its first client audits will have the only neutral benchmarks in the space. Those benchmarks would make the offer credible, and they would keep the agency clear of the earnings-claim enforcement now hitting AI growth sellers.


## Corrections (2026-10-07 fact-check)

- Invoca "more than 70 million calls across nine home-services sub-industries" (and "70M-call dataset") → 70M+ calls across 10 industries; home services is nine sub-industries within it.
- "66% hung up when unanswered and 51% stopped after trying one provider" → removed as callback rates. Source is a separate Invoca survey (134 US/UK buyers): "51% would stop after one bad experience"; "hang up 66%" has no "unanswered" context.
- 1 − r: "0.5–0.85 range" built on 66% / 51% / 85% → 0.5 [assumption]; 85% stays as a vendor claim. The dental and HVAC recovered-call examples already used 50% and are unchanged ($3,400; $8,600).
- HVAC lead cost $127.74 → Google search-ad leads for AC installation and repair, Apr 2024–Mar 2025 (LocaliQ).
- "Healthy maintenance program renews at 86% or more" (not in the cited article) → vendor-quoted retention of roughly 65% to 75% (vendor-biased). Renewal-lift target 86% → 75% (top of that range); HVAC membership-renewals example (86% − 66%) → (75% − 66%): 300 × 9% × $250 ÷ 12 = $563, so $1,250 → ≈ $560.
- Executive summary HVAC example total: about $17,000 → about $16,700 a month ($8,600 + $7,500 + $560).
- Self-serve AI receptionists $25–$300 (secondary) → $25–$899 (AgentZap, vendor). Software-consolidation example: $25–$300 + $199 ≈ $200–$900 → $25–$899 + $199 ≈ $220–$1,100 (the old range did not match its own inputs: $25–$300 + $199 = $224–$499).
- FTC review-rule penalty: ~$52,000 → $53,088 per violation (two places).
- Air AI: "settlement imposed an $18M judgment" and "the FTC banned" → proposed stipulated order, in force once the court signs it.
- Send-time guard: 8am–8pm stated as the window → our policy [assumption]; federal 8am–9pm, FL and MD 8am–8pm, CT 9am–8pm, TX 9am–9pm (Sundays noon–9pm). "3 touches per 24 hours" for FL, OK, MD and NJ → FL, OK, MD (no NJ cap found).
