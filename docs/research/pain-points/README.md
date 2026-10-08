# Pain → solution → proof: the Trifecta playbook

Research date: 2026-10-07. For sales (what to say, what to show) and for build decisions (what to build next).

**What this is.** For each of the 23 industry packs: the three pains that cost the owner the most money or time, what each costs, how Trifecta solves it (module and roadmap sub-project), the number the owner will see as proof, and a one-line pitch. Then the pains no planned sub-project solves, and the top 10 pains across all industries.

**Deep dives with owner-voice evidence** for the wave-1 industries: [hvac.md](hvac.md), [plumbing.md](plumbing.md), [roofing.md](roofing.md), [law-firm.md](law-firm.md).

## How to read the numbers

- **Cost to the owner** is the monthly money at stake from each industry file's §3 model ([../industries/](../industries/README.md)), shown as *conservative–base* for one typical single-location business. These are **computed** from inputs that are either sourced or labeled assumptions; the inputs and formulas are in each file's §3. Corrected values from [FACT-CHECK.md](../../offers/starter/FACT-CHECK.md) are used (callback share 50% [assumption], plumber visit $341).
- The cost is what is **at stake**, not what Trifecta will earn. **Never promise revenue** (FTC v. Air AI). Promise operating outcomes (calls answered, reply time, follow-ups sent) and show the owner's own numbers after a call-log audit.
- **Evidence labels:** **verified** = independent, association or government source, text checked · **vendor-biased** = the source sells the fix or the software (text checked unless noted) · **secondary** = someone reporting someone else's data · **assumption** = chosen for illustration · **computed** = arithmetic on labeled inputs.
- **Status:** **Now** = in the core CRM build (sub-project #1, in progress on `feat/core-crm`): pipelines, custom fields, saved segments, tasks, consent records, CSV and GHL import/export. **#n** = sub-project in [ROADMAP.md](../../product/ROADMAP.md). **Starter kit** = what the agency delivers today on GoHighLevel ([docs/offers/starter](../../offers/starter/README.md)). **HIPAA cell** = required before any healthcare tenant goes live (roadmap: "Later").

## 1. Solution building blocks

The matrix refers to these blocks by code.

| Code | Block | What the AI does | What gets automated | Module → sub-project | Default proof metric |
|---|---|---|---|---|---|
| **AIR** | AI receptionist | Answers with the AI + recording disclosure, qualifies, books, follows the owner's emergency rules, never quotes or advises beyond approved copy | Contact + deal creation, owner summary text, callback task. Missed-call text-back is **on hold until counsel confirms consent** (FACT-CHECK "Still open") | 3 AI + 2 inbox → **#3** (Starter kit today) | Calls answered that nobody could pick up; bookings from those calls |
| **REPLY** | Instant reply to forms, DMs and portal leads | Replies in under a minute, qualifies, books | Form → contact → reply → booking | 3 + 6 forms + 7 booking → **#3, #7, #8** | Median minutes to first reply; % under 5 minutes |
| **FU** | Open-quote follow-up | Drafts short personal follow-ups (no payment amounts without Reg Z disclosures) | Sequences at 24h / 3d / 7d / 30–90d, stop on reply | Pipeline **Now**; sequences **#4/#5**; system-of-record sync **#10** | Quotes followed up within 24–48h; $ sold after a follow-up |
| **BACK** | Reactivation and recall | Writes the win-back or recall message | Segment (**Now**) → consented campaign | **#5** (+ consent ledger) | Lapsed customers contacted with consent; rebooked |
| **SHOW** | No-show prevention | Confirms, reschedules by text | Reminders, confirmations, deposits | **#5, #8, #9** | No-show rate before vs after |
| **PAY** | Recurring billing and dunning | Answers billing questions from approved copy; never blocks a cancellation | Retries, card-update links, renewal reminders | **#9** (+ #10 where ABC / Mindbody bill) | Failed payments recovered ($); renewals due vs renewed |
| **STATUS** | Status updates | Answers "where's my job / claim / case?" from the record | Text at each stage change | Pipeline **Now**; **#4** + **#10** | Updates sent without staff; status calls avoided |
| **TIME** | Office time given back | Summaries, drafts | Everything above | **#4**; tile in **#6** | Hours given back = action count × minutes per action [assumption, shown to the owner] |
| **SRC** | Lead-source tracking | Tags source on every contact | Monthly source report | Contact source **Now**; **#6** | Cost per booked job (or client) by source |
| **REV** | Reviews and referrals | Same ask to every customer (FTC rule: no gating, no incentives tied to positive reviews) | Ask after the job, one reminder | **#5** | Requests sent; new reviews; referral leads |

## 2. The 23-industry matrix

Cost = monthly money at stake, conservative–base, **computed** from the pack's §3 model unless labeled otherwise. "Evidence" is the headline fact behind the pain.

### Job / estimate trades

| Industry | # | Pain | Cost / month | Evidence (label) | Solution | Proof metric | One-line pitch |
|---|---|---|---|---|---|---|---|
| HVAC | 1 | Calls nobody answers (mid-job, nights, summer) | $1,200–$5,750 | 52% of home-services callers reach a person (Invoca 2026, vendor-biased); HVAC may be ~34% (secondary reading) | AIR | Jobs booked from calls nobody could pick up | "When you're on a roof or asleep, the phone still gets answered and the job gets booked." |
| HVAC | 2 | Unsold replacement estimates | $1,880–$3,750 | $7,500 average replacement (HomeAdvisor, verified); 47% of $10M+ contractors get 11–15% of income from follow-ups (ServiceTitan, vendor-biased) | FU (**Unsold estimates** pipeline **Now**) | Estimates followed up in 24h; $ sold after follow-up | "Every replacement quote gets followed up on schedule, without you remembering." |
| HVAC | 3 | Maintenance-plan renewals lapse | $220–$660 | Retention "roughly 65% to 75%" (vendor quoted in Contracting Business, vendor-biased) | PAY + BACK (renewal segments **Now**) | Renewals due vs renewed | "Plan members get reminded and booked before they lapse." |
| Plumbing | 1 | Emergency and after-hours calls | $1,200–$3,030 | Plumbing ~74% answered (secondary reading of Invoca); $341 average visit (HomeAdvisor, verified) | AIR + emergency triage (**#3/#4**) | Emergency calls answered after hours; minutes to on-call alert | "The 2 a.m. burst-pipe call goes to your on-call plumber, not the next name on Google." |
| Plumbing | 2 | Water-heater, repipe and sewer quotes not followed up | $620–$2,000 | No sourced figure (assumption) | FU (**Large-ticket jobs** pipeline **Now**) | Large-ticket quotes followed up; $ sold after follow-up | "Your big quotes get followed up until you hear yes or no." |
| Plumbing | 3 | Membership renewals | $110–$330 | Assumption (HVAC plan prices used as proxy) | PAY + BACK | Renewals; flushes booked | "Inspection and flush reminders go out on time, every year." |
| Roofing | 1 | Slow first reply on the most expensive leads in home services | $2,400–$4,800 | $228.15 per Google lead (LocaliQ, checked); 74% of homeowners put responsiveness above price (Roofr, vendor-biased) | REPLY + AIR | Minutes to first reply; inspections booked within 24h | "You paid about $228 for that lead. It gets an answer in under a minute, even on storm day." |
| Roofing | 2 | Proposals not followed up | $1,920–$3,840 | 8% of deals close at the first sit; 43% take 2–5 days to deliver an estimate (RoofLink, vendor-biased, secondary) | FU (**Retail sales** pipeline **Now**) | Proposals followed up in 48h; signed after follow-up | "Most roofs don't sell at the first visit. Every proposal gets followed up." |
| Roofing | 3 | Claim status calls and storm paperwork | 20–40 hours, $400–$1,000 | Assumption; no supplement statistic found | STATUS (**Insurance claim** pipeline **Now**) | Claim updates sent without staff | "Homeowners get claim updates by text, so they stop calling your office." |
| Solar | 1 | Purchased leads close at 5–8% | $7,780–$15,570 gross contract value (not margin) | SurgePV (vendor-biased) | REPLY + AIR, **consent-gated**; needs the solar compliance engine (not on the roadmap table) | Minutes to first reply; consults booked | "Every lead you buy gets a reply while it's still warm." |
| Solar | 2 | Referrals not asked for | $6,230–$15,570 gross | Referrals close 20–30% (SurgePV, vendor-biased) | REV (#5) | Referral leads; referral close rate | "Happy customers get asked for referrals at the right moment, every time." |
| Solar | 3 | "Where's my permit?" calls | 20–40 hours, $400–$1,000 | Assumption | STATUS (#4 + #10) | Milestone updates sent | "Customers see every permit and PTO step without calling you." |
| Auto repair | 1 | Missed calls at peak hours | $1,720–$2,960 | Up to 21% missed (Marchex, vendor-biased, sample undisclosed) | AIR + repair-order status lookup (#3 + #10) | Calls answered; appointments booked from missed calls | "Every call gets answered, including 'is my car ready?'" |
| Auto repair | 2 | Customers not reminded when service is due | $1,300–$2,110 | $650–$704 repair order (Tekmetric via search summary, not independently verified) | BACK (vehicle object needs **#4** custom objects) | Customers returning from reminders | "Customers get reminded when their car is due, and book it." |
| Auto repair | 3 | Declined work forgotten | $600–$1,200 | Assumption | FU (#4/#5 + Shopmonkey sync #10) | Declined jobs rebooked | "Work the customer said 'not today' to gets a reminder at 7, 30 and 90 days." |
| Cleaning | 1 | One-time cleans never become recurring | $1,040–$2,080 | $160 biweekly ≈ $4,160 a year (Valley Marketing Group, agency) | REPLY (instant-quote chat) + FU | One-time → recurring conversions | "Every first-time client gets a recurring offer at the right moment." |
| Cleaning | 2 | Recurring clients quit (14–18 month average stay) | $700–$1,330 | Valley Marketing Group (agency) | PAY (pause instead of cancel) + BACK | Pauses instead of cancels; win-backs | "Clients who want to stop get a pause option and a clean way to cancel." |
| Cleaning | 3 | Schedule-change texts | 10–20 hours, $200–$500 | Assumption | TIME (AI reschedules by text, #3/#8) | Hours given back | "Reschedules and skips handled by text without you." |

### Appointment businesses (dental, med spa and chiro/PT need the HIPAA cell first)

| Industry | # | Pain | Cost / month | Evidence (label) | Solution | Proof metric | One-line pitch |
|---|---|---|---|---|---|---|---|
| Dental | 1 | Missed calls, worst at lunch | $1,780–$6,830 | 20–38% missed (ainora, vendor-biased); "85% don't call back" (vendor-repeated, origin unknown) | AIR (#3 + HIPAA cell) | New-patient calls booked | "New-patient calls get answered, even at lunch." |
| Dental | 2 | Overdue recall and inactive patients | $1,600–$3,600 | Assumption (no national recall-overdue rate) | BACK (PMS sync #10: NexHealth / Open Dental) | Patients reactivated | "Overdue patients get reminded and booked without the front desk calling." |
| Dental | 3 | Front-desk hours on phones and confirmations | 20–40 hours, $400–$1,000 | Assumption. Unscheduled treatment plans are a known pain but unquantified | TIME + FU (treatment-plan follow-up) | Hours given back; plans followed up | "Your front desk stops playing phone tag." |
| Med spa | 1 | Slow replies to DMs and calls | $1,170–$4,660 | High-tech-adoption sites took 27% of new clients vs 10%; AI-concierge users grew sales 5% vs 1% (Zenoti 2026, vendor-biased) | REPLY + AIR (#2/#3 + HIPAA cell if medical) | DMs answered under 5 minutes; consults booked | "Instagram DMs get answered and booked, even at 11 p.m." |
| Med spa | 2 | No-shows | $1,130–$2,920 | Reminders −35%, deposits −45% (SchedulingKit, salon data, weak) | SHOW + deposits (#9) | No-show rate before vs after | "Reminders and deposits keep your provider's day full." |
| Med spa | 3 | Clients rebooked once often cancel | $860–$1,730 | Once-rebooked clients cancel 37% vs 4% after two (Zenoti, vendor-biased) | BACK (cadence nudges) | Clients rebooked twice or more | "Clients get nudged back on their treatment cycle." |
| Chiro / PT | 1 | New-patient calls during adjustments | $1,000–$2,480 | Assumption (no chiro missed-call rate found) | AIR (#3 + HIPAA cell) | New patients booked from calls | "New patients get booked while you're with a patient." |
| Chiro / PT | 2 | No-shows | $400–$2,280 | PT no-shows 15–31% (Kemtai, vendor-biased) | SHOW | No-show rate | "Patients get reminded and confirm by text." |
| Chiro / PT | 3 | Patients drop out of the care plan | PT $450–$890 (+ chiro reactivation $660–$1,240) | 70% of PT patients don't finish the plan (WebPT, EMR vendor) | BACK (dropout rescue; EHR sync gated, #10) | Patients finishing the plan | "Patients who miss a visit get a nudge before they drop out." |
| Salon / barber | 1 | No-shows | $1,080–$3,080 | ~20% without reminders (SchedulingKit, weak) | SHOW + deposits | No-show rate | "Reminders and deposits stop empty chairs." |
| Salon / barber | 2 | Clients not rebooked | $460–$1,710 | Once-rebooked guests cancel 72% (Zenoti, vendor-biased) | BACK (rebook nudges) | Rebook rate | "Every client gets a rebook nudge on their usual cycle." |
| Salon / barber | 3 | Lapsed clients | $460–$1,030 | Assumption | BACK | Lapsed clients back | "Clients who drift away get invited back." |
| Veterinary | 1 | Missed calls | $910–$3,750 | 25–30% unanswered (PupPilot, vendor-biased) | AIR (no triage; emergencies escalated) | Calls answered; new clients booked | "Every call gets answered; emergencies go straight to your team." |
| Veterinary | 2 | No-shows | $1,200–$2,810 | 10–15% (ainora, vendor-biased) | SHOW | No-show rate | "Owners confirm by text, so fewer empty slots." |
| Veterinary | 3 | Lapsed clients and overdue vaccines | $1,000–$1,250 | Assumption | BACK (per-pet reminders; PIMS sync gated, #10) | Pets back on schedule | "Every pet's reminders go out on time, and stop for pets that have died." |

### Membership businesses

| Industry | # | Pain | Cost / month | Evidence (label) | Solution | Proof metric | One-line pitch |
|---|---|---|---|---|---|---|---|
| Martial arts | 1 | Trial follow-up done by hand | $500–$1,010 | 85% enroll with automated follow-up vs 71% manual (Gymdesk, vendor-biased) | FU (trial sequence) | Trial → enrollment rate | "Every trial family gets followed up, not just the ones you remember." |
| Martial arts | 2 | Students drop out | $580–$1,160 | 50% first-year dropout (weak aggregator) | BACK (attendance rescue + win-back) | Students saved; re-enrollments | "Students who stop showing up get a nudge before they quit." |
| Martial arts | 3 | Tuition uncollected | $220–$450 | 8% uncollected; 37% have retries off (Gymdesk, vendor-biased) | PAY (full Stripe billing, #9) | $ recovered | "Failed payments get retried and chased automatically." |
| Gym | 1 | Failed payments | $560–$2,230 | Up to 1 in 3 cancellations (ABC Fitness, vendor-biased) | PAY (#9, or sync with ABC #10) | $ recovered | "Failed payments get fixed before they become cancellations." |
| Gym | 2 | Early quitting, months 2–4 | $710–$1,420 | 66.4% annual retention (HFA 2025 via ABC Fitness, secondary) | BACK (Onboarding 90 pipeline **Now** in membership base) | 90-day survival | "New members get a 90-day plan so they don't quit in month three." |
| Gym | 3 | Inquiries never answered | $700–$1,390 | 57% got no reply; 52% of searches after hours (KeepMe, vendor-biased, checked) | REPLY + AIR | Inquiries answered; tours booked | "Every inquiry gets a reply and a tour time, even at midnight." |
| Boutique studio | 1 | Intro offers not converted | $1,060–$2,880 | Assumption | REPLY + FU | Intro → member rate | "Every intro-offer buyer gets a membership offer after class three." |
| Boutique studio | 2 | ClassPass and lapsed visitors not converted | $660–$1,800 | Assumption | BACK | Aggregator visitors converted | "ClassPass visitors get invited to join direct." |
| Boutique studio | 3 | Members cancel | $240–$430 | 75–80% retention (Uptivo, unsourced) | BACK + PAY | Saves | "Members who slip get noticed before they cancel." |

### High-ticket consult

| Industry | # | Pain | Cost / month | Evidence (label) | Solution | Proof metric | One-line pitch |
|---|---|---|---|---|---|---|---|
| Law firm | 1 | Intake calls nobody answers | $2,310–$10,770 (fee is an assumption) | Only 40% of firms answered the phone (Clio 2024 mystery shop, vendor-biased, checked) | AIR with "not yet a client" disclaimer (**Intake** pipeline **Now**) | Inquiries answered after hours; consults booked | "Every new-client call gets a real answer in minutes, day or night." |
| Law firm | 2 | Web forms and chats answered slowly or never | $1,500–$5,000 | Median 13 minutes; 26% never reply in 7 days (Hennessey 2025, agency, checked) | REPLY | Median minutes to first reply vs the 13-minute benchmark | "Web inquiries get a reply in under a minute, not 13 minutes or never." |
| Law firm | 3 | Admin and intake time | 20–40 hours, $500–$1,200 | 59.86% of Colorado solos name admin their top challenge (2024 survey, verified) | TIME + STATUS (Clio sync #10) | Hours given back | "Intake notes, reminders and document chasing happen without you." |
| Real estate | 1 | Portal leads go cold | $480–$970 per agent | 7% of agents use chatbots for lead capture (HousingWire on NAR 2025, secondary) | REPLY (+ Follow Up Boss sync #10) | Minutes to first reply; appointments set | "Every portal lead gets a reply in seconds and follow-up for months." |
| Real estate | 2 | Past clients forgotten | $240–$480 per agent | Assumption ($5,810 per side computed from NAR) | BACK (home anniversaries) | Repeat and referral deals | "Past clients hear from you every year, so they call you first." |
| Real estate | 3 | ISA and follow-up hours | 10–20 hours, $200–$500 | Assumption | TIME | Hours given back | "Follow-up runs without an assistant." |
| Insurance agency | 1 | CSR time on COIs, ID cards, changes | $400–$1,000 | Assumption | AIR + TIME (service deflection; AMS partner-gated, #10) | Requests handled without a CSR | "Clients get ID cards and certificates without waiting for a CSR." |
| Insurance agency | 2 | Single-policy households not cross-sold | $300–$800 | Assumption | BACK (cross-sell campaigns) | Policies per household | "Single-policy clients get offered the coverage they're missing." |
| Insurance agency | 3 | Clients shop at renewal after big increases | $190–$500 | Personal lines +24%, commercial +21% average increases (Big I, association; not re-checked here) | FU (renewal X-date pipeline; insurance pack not built yet) | Renewals reviewed before the X-date | "Every renewal gets reviewed before the client starts shopping." |
| Mortgage | 1 | Rate shoppers answered too slowly | $750–$2,000 | Assumption (LO comp not sourced) | REPLY with Reg Z guardrail | Minutes to first reply | "Rate shoppers get a reply before they reach the next lender." |
| Mortgage | 2 | Past clients not told when rates drop | $750–$2,000 | Assumption | BACK (rate-watch; LOS sync #10) | Refinances from past clients | "Past clients hear from you when a refinance makes sense." |
| Mortgage | 3 | Document chasing and status updates | 10–20 hours, $200–$500 | Assumption | STATUS + TIME | Updates sent without staff | "Borrowers and agents get status updates without calling." |

### Hospitality and retail

| Industry | # | Pain | Cost / month | Evidence (label) | Solution | Proof metric | One-line pitch |
|---|---|---|---|---|---|---|---|
| Restaurant | 1 | Missed phone orders | $680–$2,200 **gross sales** (3–10% margin) | QSR miss 40%, fast casual ~25% (Revmo, vendor-biased) | AIR (order links, reservation hand-off; POS sync #10) | Calls answered; orders and bookings from calls | "Every call gets answered during the rush." |
| Restaurant | 2 | Catering leads not followed up | $500–$1,600 | Assumption | FU (**Catering, events and special orders** pipeline **Now**) | Catering leads answered; booked | "Catering inquiries get an instant reply and a follow-up." |
| Restaurant | 3 | Regulars drift away | $500–$1,050 | Up to 50% of orders from 7% of guests (Resy / Toast, vendor-biased) | BACK (**At risk** segment **Now**; POS sync #10) | At-risk guests who came back | "Regulars who stop coming get noticed and invited back." |
| Retail | 1 | Abandoned online carts | $340–$950 | 70.22% average cart abandonment (Baymard, verified) | BACK (cart recovery; Shopify sync #10) | Carts recovered ($) | "Shoppers who leave a cart get a reminder that brings them back." |
| Retail | 2 | Lapsed customers | $270–$750 | Assumption | BACK | Customers back | "Customers who drift away hear about what's new in their size." |
| Retail | 3 | Owner stuck answering DMs | 8–16 hours, $160–$400 | Assumption | REPLY (DM agent) | DMs answered by AI | "Availability and order-status questions get answered without you." |

### B2B and coaching

| Industry | # | Pain | Cost / month | Evidence (label) | Solution | Proof metric | One-line pitch |
|---|---|---|---|---|---|---|---|
| Coach / course creator | 1 | Sales-call no-shows | $1,440–$4,800 | ~25% no-shows (low confidence); 4-touch reminders add 12–22 points (GrowthSpree, vendor-biased) | SHOW (4-touch reminders) | Show rate | "More booked calls actually show up." |
| Coach / course creator | 2 | Setter and admin hours | 20–40 hours, $400–$1,000 | Assumption | REPLY (AI setter) + TIME | Qualified calls booked by AI | "An AI setter answers DMs and books only qualified calls." |
| Coach / course creator | 3 | Failed installments | $250–$500 | Assumption | PAY | $ recovered | "Missed installments get chased automatically." |
| Consultant | 1 | Few retainers | $1,000–$3,000 | 41% want retainers but don't have them (Consulting Success survey; it sells consultant training, vendor-biased) | FU (**Renewals and upsell** pipeline **Now** in B2B base) + PAY | Retainers signed | "Every finished project ends with a retainer offer." |
| Consultant | 2 | Proposals and referrals not followed up | $830–$2,500 | 70% hold 8 or fewer sales calls a month (Consulting Success) | FU (proposal view tracking is gap G2) | Proposals followed up | "Every proposal gets a follow-up until it's signed or closed." |
| Consultant | 3 | Owner admin | 5 hours, $240–$950 | BLS median wage ÷ 2,080 ($49) to $190 survey fee | TIME | Hours given back | "Admin you do at night gets done for you." |
| Marketing agency | 1 | Winning new clients | $2,500–$8,000 | Cold-email reply rate 3.43% (Instantly, vendor-biased) | Outbound agent with deliverability guardrails (#3/#5) | Meetings booked | "Outbound that stays out of spam and books meetings." |
| Marketing agency | 2 | Client churn | $1,000–$3,200 | 78% retention at 7-figure agencies (Predictable Profits, agency) | STATUS (client reporting #6) + **Renewals and upsell** pipeline **Now** | Client retention | "Clients see their results every month, so they stay." |
| Marketing agency | 3 | Reporting and onboarding hours | 20–40 hours, $1,030–$2,060 | BLS QCEW average pay $107,302 ÷ 2,080 h | TIME (reporting agent) | Hours given back | "Client reports write themselves." |

**Roadmap notes from the matrix (not pain gaps):** the solar compliance engine, the insurance and mortgage packs, the vehicle / pet custom objects (#4) and the white-label sub-account layer for agencies are needed by these rows but are not listed as sub-projects in ROADMAP.md.

## 3. Pains no planned sub-project solves (gap list)

Ranked by how often owners raised them in the wave-1 deep dives (count of distinct sources across HVAC, plumbing, roofing and law; see each file's §2).

| Rank | Gap | Owner count | Where it shows up | Suggested feature |
|---|---|---|---|---|
| 1 · **G1** | **Finding and keeping technicians, crews and staff** | **16** (HVAC 7, plumbing 4, roofing 4, law 1) | EGIA 2025 and 2026 (association): "hiring and retention" is the #1 internal challenge; roofing: lack of qualified workers 38% residential, 61% commercial (Roofing Contractor 2025, verified); PHCC 2023: 40% not fully staffed | **Hiring pack**: an applicant pipeline (Applied → Screened → Interview → Ride-along → Offer → Hired → 90-day check-in), a job-application form, AI screening texts, interview booking, new-hire onboarding checklist, and a referral ask to current staff. It reuses #1, #4, #7 and #8; no new infrastructure. Employment-law review needed (no protected-class questions in AI screening) |
| 2 · G4 | Rising material and labor costs (out of scope) | 9 (HVAC 3, plumbing 2, roofing 2, law 2) | EGIA top threats; roofing materials 47% (residential) | **No CRM feature recommended.** At most: estimate-expiry reminders so old quotes get re-priced |
| 3 · **G3** | **Getting paid on one-off work** (law fees, contractor cash flow) | **7** (law 4, HVAC 2, plumbing 1) | AffiniPay 2025: 68% of firms call fee collection a challenge (vendor-biased); Colorado solos 28.87% (verified); ServiceTitan: cash flow is a top-3 priority (vendor-biased) | **Invoice chaser**: payment link on every invoice, reminder sequence, payment-plan offer, paid/overdue view. #9 covers memberships; confirm whether #9 also covers one-off invoices. For law, trust-account (IOLTA) handling needs counsel and a LawPay or Clio Payments connection |
| 4 · **G2** | **Price-only buyers and low-ball competitors** | **6** (HVAC 2, roofing 2, plumbing 1, law 1) | Roofing: low-ball pricing 35% (Roofing Contractor 2025, verified); ServiceTitan: 54% of thriving contractors use good / better / best on half their jobs vs under 10% of struggling ones (vendor-biased) | **Option-based estimates and proposals**: good / better / best pages with financing links (Reg Z-safe), view tracking ("opened twice yesterday" triggers a follow-up) and e-sign. #2 builds proposals for Trifecta's own sales, not for clients' customers; the B2B packs need the same thing |
| 5 · **G5** | Insurance-claim supplement preparation (roofing) | 2 (roofing) | RoofersCoffeeShop 2025: claims down 35–40%; 2009 forum thread on storm paperwork | **Supplement tracker**: per-claim checklist of commonly missed items (drip edge, ice and water shield, ventilation), photo upload, status and dollars recovered. Pipeline status exists **Now**; the document workflow does not |

Pains owners raised that **are** covered by a planned sub-project (not gaps): unanswered calls (#3), lead cost and source tracking (#6), owner admin (#4/#6), unsold estimates (#4/#5/#10), reviews and referrals (#5), status calls (#4/#10).

## 4. Top 10 pains across all 23 industries

**Ranking method:** score = median *base* monthly cost across the packs that model the pain × number of packs that model it. Pains with no dollar model rank after the modeled ones, ordered by how many industries share them. All costs are per business per month, computed from each pack's §3.

| Rank | Pain | Packs | Cost / month (conservative–base range across packs; median base) | Key evidence (label) | Solution | Proof metric | Pitch |
|---|---|---|---|---|---|---|---|
| 1 | **Calls nobody answers** | 8 modeled (HVAC, plumbing, auto, dental, vet, chiro, restaurant, law) | **$680–$10,770; median $3,390** | 52% of home-services callers reach a person (Invoca 2026, vendor-biased); 40% of law firms answered (Clio 2024, vendor-biased) | AIR → #3 | Calls answered that nobody could pick up; bookings from them | "When you can't pick up, it answers and books." |
| 2 | **Owner and staff time on phones, reminders and status updates** | 23 | **$160–$2,060; median $1,000** (8–40 hours) | **All assumption** except wage figures for consultants and agencies; 59.86% of Colorado solos name admin their top challenge (verified) | TIME → #4, #6 | Hours given back (counts × minutes, shown) | "We take the reminder texts and callbacks off your plate, and show you the hours." |
| 3 | **Slow replies to web forms, DMs and portal leads** | 11 (roofing, solar, med spa, law, real estate, mortgage, gym, boutique, martial arts, insurance, cleaning) | **$150–$5,000** (solar up to $15,570 gross contract value); **median $2,080** | 57% of fitness inquiries got no reply (KeepMe, vendor-biased); law-firm forms: 13-minute median, 26% never (Hennessey, agency) | REPLY → #3, #7, #8 | Median minutes to first reply | "Every lead gets a reply in under a minute." |
| 4 | **Lapsed customers never brought back** | 13 (dental, vet, chiro, med spa, salon, auto, gym, martial arts, boutique, restaurant, retail, real estate, mortgage) | **$240–$3,600; median $1,250** | No sourced reactivation rate anywhere; every input is an assumption. Measure on a first 200-contact batch | BACK → #5 (segments **Now**) | Lapsed customers rebooked (consented contacts only) | "Customers who drift away get invited back." |
| 5 | **No-shows and late cancels** | 5 (med spa, chiro / PT, salon, vet, coach) | **$400–$4,800; median $2,920** | PT 15–31% (vendor-biased); reminders −35% (weak) | SHOW → #5, #8, #9 | No-show rate before vs after | "Reminders and deposits keep your calendar full." |
| 6 | **Unsold quotes, plans and proposals** | 6 modeled (HVAC, plumbing, roofing, auto, restaurant catering, consultant) + 3 cited (dental plans, vet estimates, med spa consults) | **$500–$3,840; median $2,250** | 8% of roofing deals close at the first sit (vendor-biased); ServiceTitan follow-up data (vendor-biased) | FU → pipelines **Now**, #4/#5, #10 | Quotes followed up within 24–48h; $ sold after follow-up | "Every quote gets followed up until you hear yes or no." |
| 7 | **Recurring revenue leaks: failed payments, lapsed renewals, early quitting** | 9 (HVAC, plumbing, gym, martial arts, boutique, cleaning, coach, insurance, agency) | **$110–$3,650; median $660** | Failed payments drive up to 1 in 3 gym cancellations (ABC, vendor-biased); 8% of tuition uncollected (Gymdesk, vendor-biased) | PAY → #9 | Failed payments recovered; renewals | "Failed payments and renewals get handled before you lose the member." |
| 8 | **Ad money you can't trace to booked work** | 9 with lead-cost data (HVAC, plumbing, roofing, solar, cleaning, law, dental, med spa, gym) | Not modeled. Lead costs: $46.99 (cleaning) to $228.15 (roofing) per Google lead (LocaliQ / agency data) | Owners judge agencies on cost per acquired customer (Stackmatix, agency) | SRC → #6 | Cost per booked job or client by source | "See which ads book jobs, not just which ones ring the phone." |
| 9 | **Reviews and referrals not asked for consistently** | 23 | Not modeled. 67% of homeowners call reviews very or extremely important (Roofing Contractor 2025, verified) | FTC rule: ask everyone, no gating, up to $53,088 per violation | REV → #5 | Requests sent; new reviews; referral leads | "Every customer gets the same review and referral ask, every time." |
| 10 | **Getting paid on one-off work** | Law plus trades (cash flow) | Not modeled. 68% of law firms call fee collection a challenge (AffiniPay, vendor-biased) | See gap G3 | Partly #9; rest is gap G3 | Days from invoice to paid | "Invoices get a payment link and a polite reminder, automatically." |

Owner surveys in the trades rank **hiring** above all of these (EGIA 2025 and 2026). It is outside every planned sub-project, so it is gap G1, not in this table.

## 5. How to use this in a sale

1. **Run the audit first** (sales kit): pull the prospect's call log and mystery-shop their form, DMs and phone. Replace every benchmark above with their own number.
2. **Pick the three rows** for their industry. Show the cost as "at stake", computed from their inputs, with every benchmark labeled.
3. **Demo the 2-minute moment** from the deep dive.
4. **Promise operating metrics only** (calls answered on our line, minutes to first reply, follow-ups sent). Show the proof metrics monthly on the dashboard (#6).

## 6. What could not be verified

- **Reddit**: our fetch tool is blocked by Reddit, and Brave rate-limited us after two searches. HVAC has Reddit evidence (snippets only); plumbing has one thread; **roofing and law have none.** ContractorTalk, HVAC-Talk, PlumbingZone and RoofingTalk sit behind a bot paywall (TollBit) and were not opened. Re-run the r/Plumbing, r/Roofing, r/LawFirm and r/Lawyertalk searches, or interview 10 owners per trade, before treating the wave-1 rankings as final.
- **Full survey reports** for EGIA (paid), ServiceTitan (form-gated) and Roofing Contractor (sample size unpublished) were not read; only their public summaries.
- **The law-firm fee per retained client**, plumbing large-job values, and every reactivation and win-back rate remain assumptions.
- **Found while checking (not changed; files outside this folder):** [med-spa.md](../industries/appointment-based/med-spa.md) says the 27% vs 10% Zenoti figure is about "AI-booking adoption"; Zenoti's text says "high technology adoption". [plumbing.md](../industries/job-estimate/plumbing.md) §3 still uses the $350 HVAC proxy; FACT-CHECK row 15 sourced $341 (used here). The law pack's LocaliQ lead cost is from Apr 2022–Mar 2023 data.

## Sources

Each industry's sources are in its file under [../industries/](../industries/README.md) §12. New sources for this playbook are linked inline in the four deep dives. Most-used: [Invoca 2026](https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026) · [Clio 2024 via 2Civility](https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/) · [Hennessey 2025](https://www.hennessey.com/2025-lead-form-response-time-study/) · [KeepMe](https://www.keepme.ai/case-studies/research-the-state-us-fitness-operator-lead-conversion) · [LocaliQ home services](https://localiq.com/blog/home-services-search-advertising-benchmarks/) · [Zenoti med spa 2026](https://zenoti.com/thecheckin/medspa-trends-2026) · [EGIA 2026](https://egia.org/wp-content/themes/EGIA/documents/press_release/2026ContractorSurveyPressReleaseFINAL.pdf) · [Roofing Contractor 2025 SOI](https://www.roofingcontractor.com/articles/100416-2025-state-of-the-roofing-industry-report) · [Colorado 2024 solo survey](https://www.lawweekcolorado.com/article/2024-state-of-the-solo-survey-findings/) · [AffiniPay 2025](https://www.lawnext.com/2025/03/affinipays-2025-legal-industry-report-portrays-a-profession-at-a-technological-crossroads.html) · [FTC v. Air AI](https://www.ftc.gov/news-events/news/press-releases/2025/08/ftc-sues-stop-air-ai-using-deceptive-claims-about-business-growth-earnings-potential-refund).
