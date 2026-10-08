# New industries: pain → solution → proof

Research date: 2026-10-08. Scope: 18 US small-business industries that Trifecta has no pack for yet. Same method, labels and solution blocks as [README.md](README.md) (read its "How to read the numbers" and §1 block codes first). This file does not change the README index; the controller merges it.

**One swap.** Tutoring / education centers was replaced by **water and fire damage restoration**. Why: tutoring has only 11,451 employer establishments (NAICS 611691, BLS QCEW 2024), low monthly tickets, franchise systems (Kumon, Mathnasium, Sylvan) that ship their own tools, and no owner survey with a number was found. Restoration has the highest ticket of any new industry ($3,868 average water job, HomeAdvisor), 24/7 emergency calls (the strongest fit for the AI receptionist), and it reuses the roofing insurance-claim pipeline. Car wash, pet care, staffing and auto dealers were kept on purpose so the owner gets an explicit "do not build" verdict on them.

## How to read this file

- **Market size** = private employer establishments, 2024 annual average, from the BLS QCEW open-data API (government, **verified**). Establishments are locations, not firms, and exclude one-person nonemployer businesses, so solo-heavy trades (pool, lawn, painters) are undercounted. Industries without their own NAICS code use the best labeled substitute.
- **Cost / month** is money **at stake** for one typical single-location business, *conservative–base*, **computed** from the inputs shown (each input sourced or labeled assumption). Most dollar figures are **gross revenue or gross contract value, not profit**. Never promise revenue (FTC v. Air AI); promise operating metrics.
- **Standard missed-call formula (MC)**, used where noted: calls/month × 38% of answered calls are leads × 48% not answered by a person × 50% never call back [assumption, same as README] × 45% of leads book on the call × ticket. The three Invoca 2026 inputs are home-services averages (vendor-biased); Invoca's home-services set includes pest control, lawn & trees, doors & windows and restoration, but per-trade figures are not published. Combined factor = **0.041**.
- **Follow-up uplift** (FU rows) is an assumption of +5 to +10 close-rate points on quotes that get a 24h / 3d / 7d / 30d sequence. No trade outside HVAC publishes this number; measure it on the client's own quotes.
- **Labels:** verified · vendor-biased · secondary · assumption · computed (see README). "Search summary" = the number came from a search-engine summary of the page; the page itself was not opened or was blocked.
- **Status:** **Now** = core CRM (sub-project #1). **#n** = ROADMAP sub-project. **G1–G5** = existing gaps (README §3). **N1–N4** = new gaps found here (§4).

## 1. Matrix

| # | Industry | Archetype | US establishments (QCEW 2024 unless noted) | #1 pain by money (cost/month, cons–base) | Evidence strength | Attractiveness (1–5) | Build a pack? |
|---|---|---|---|---|---|---|---|
| 1 | Electricians | Job / estimate | 99,259 (238210) | Unfilled electrician seats ($11,060–$14,740 per seat) | Medium (vendor surveys + HomeAdvisor tickets) | **5** | **Yes**, clone of HVAC |
| 2 | Pest control | Job / estimate + recurring plan | 17,606 (561710); 16,565 firms, 81.4% with 1–2 locations (NPMA) | Unfilled technician routes ($10,220 per route) | **Strong** (NPMA association + FieldRoutes n=1,025) | **4** | **Yes** |
| 3 | Landscaping / lawn care | Job / estimate + recurring | 123,133 (561730) | Unfilled crew slots ($6,460–$7,630 per slot) | Medium (trade press) | 3 | Later, light |
| 4 | Pool service | Recurring route + repairs | 20,997 (561790, broader category); ~100k+ service contractors (secondary estimate) | Inquiries missed on route ($1,050–$4,730) | Weak | 2 | No (self-serve job pack) |
| 5 | Garage door | Job / estimate | No NAICS code; IDA has 1,000+ members | Emergency calls missed ($1,630–$3,260) | Weak–medium | **4** | **Yes**, light variant |
| 6 | Painters | Job / estimate | 42,020 (238320) | Unfilled painter seats ($12,080–$14,220 per seat) | Medium (PCA association) | 3 | Later, variant |
| 7 | Remodelers / GCs | Job / estimate (high-ticket) | 126,785 remodelers (236118) + 89,841 new-home GCs (236115) | Slow lead follow-up ($8,080–$26,940 gross contract value) | Medium | **4** | **Yes**, after G2 and G3 |
| 8 | Moving | Job / estimate | 9,944 (484210) | Slow first reply ($3,390–$14,590) | Medium (SmartMoving n=484, vendor) | 3 | Later, light + FMCSA guardrail |
| 9 | Property management | B2B (owners) + resident service desk | 77,238 (531311) | Vacancy days from slow leasing replies ($710–$2,660 of owners' rent) | Medium | 3 | No pack; sell AIR + owner pipeline |
| 10 | Accounting / tax | High-ticket consult, seasonal | 63,177 CPA (541211) + 37,615 tax prep (541213) + 71,408 other (541219) | Chasing client documents ($1,060–$4,520 staff time in season) | Medium (NATP association, AICPA verified) | 3 | Later, after N1 |
| 11 | Home health / senior care ⚠ HIPAA | Appointment (recurring visits) + consult intake | 51,628 home health (621610); non-medical count unreliable* | Cases turned down for lack of caregivers ($6,060–$12,120 billing) | Medium (vendor benchmark via trade press) | 3 | After HIPAA cell + G1 |
| 12 | Childcare / daycare | Membership (tuition) | 78,926 (624410) | Classrooms closed for lack of teachers ($4,380–$6,560) | **Strong** (NAEYC, n>10,000) | 2 | No |
| 13 | Water / fire restoration (swap) | Job / estimate, emergency + insurance | 8,979 remediation (562910); most restorers coded elsewhere | Emergency calls missed ($9,520–$19,050 gross) | Weak–medium | **5** | **Yes**, reuse roofing claims |
| 14 | Pet grooming / boarding | Appointment | 27,118 (812910) | No-shows ($770–$2,600) | Weak (vendor) | 2 | No (reuse salon pack) |
| 15 | Auto dealers (independent) | High-ticket consult | 26,018 used-car dealers (441120) | Web and marketplace leads not answered ($2,000–$12,500 gross profit) | Weak (franchise-dealer data only) | 2 | No |
| 16 | Car wash / detailing | Membership + visit | 19,736 (811192) | Members lost to declined cards ($190–$750 MRR per month, compounding) | Medium (Rinsed, ~3,500 sites, vendor) | 2 | No |
| 17 | Event venues | High-ticket consult | No NAICS code (711310 promoters with facilities: 4,844, partial) | Slow inquiry replies ($3,000–$18,300 gross) | Weak (vendor/marketplace) | 3 | Later, reuse consult base |
| 18 | Staffing agencies | B2B (two-sided) | ~27,000 firms, ~54,000 offices (ASA, 2021); 97,214 temp-help establishments (561320) | Candidate no-shows and ghosting ($500–$1,500 + client risk) | Weak (Indeed 2019) | 2 | No; feeds the G1 hiring pack |

\* QCEW shows 1,019,682 establishments in 624120 (services for the elderly and disabled) because consumer-directed care makes individual households employers. Do not use it as an agency count. No HCAOA agency count was reachable.

## 2. Per-industry detail

Rows are ranked by base cost. Rows with no dollar model rank last, with two exceptions: accounting staffing (AICPA ranks it the top issue) and remodeler draws ($17.5K average owed outweighs the status-call hours). "AI does → automated" lists what the AI writes or decides, then what runs without staff.

### 2.1 Electricians

- **Archetype:** job / estimate, same software stack as HVAC and plumbing (ServiceTitan, Housecall Pro, Jobber).
- **Market:** 99,259 establishments, 1.09M employees, average pay $83,084 (QCEW 2024, verified).
- **Tickets:** $351 average service call, range $163–$538 (HomeAdvisor, updated Jun 2026, checked). Panel upgrade $1,347 and whole-house generator $5,160 (HomeAdvisor, search summary).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Can't hire licensed electricians; each open seat caps revenue | $11,060–$14,740 gross per unfilled seat (computed: $351 × 1.5–2 jobs/day [assumption] × 21 days) | Housecall Pro survey of 400+ HVAC, plumbing and electrical pros: 60% hurt by the labor shortage, 86% cite lack of qualified candidates (vendor-biased, search summary). EC&M Top 50: 83% report shortages (trade press, **large firms only**) | **Gap G1** hiring pack (Now pipelines + #3, #4, #7, #8) | Texts applicants fixed, job-related screening questions; books interviews → applicant pipeline, reminders, staff referral ask | Applicants → interviews → hires; days to fill |
| 2 | Calls missed while on a job or after hours | $1,440–$2,880 (MC, 100–200 calls, $351) | Invoca 2026: 52% of home-services callers reach a person (vendor-biased) | AIR → #3 (Starter kit today) | Answers with disclosure, books, applies the owner's emergency rules → contact, deal, owner summary text | Calls answered that nobody could pick up; jobs booked from them |
| 3 | Panel, generator and EV-charger quotes not followed up | $750–$2,500 (6–10 quotes × $2,500 blended ticket [assumption between $1,347 and $5,160] × +5–10 pts) | No electrician figure. HVAC proxy only (ServiceTitan, vendor-biased) | FU: Unsold-estimates pipeline **Now**; sequences #4/#5; option pages = **G2** | Drafts short follow-ups → 24h / 3d / 7d / 30d sequence, stops on reply | Quotes followed up in 24h; $ sold after follow-up |

- **Pitch:** "When you're in a panel, the phone still gets answered and the job gets booked."
- **Compliance:** same as HVAC (TCPA consent, AI disclosure). The AI gives no electrical safety or code advice; burning smell or sparking goes to the owner's emergency script (tell the caller to contact 911 or the utility, then alert on-call).
- **Attractiveness 5/5.** Tickets from $351 to $5,000+; high call volume; already uses field-service software, so it buys add-ons; well-paid workforce signals ability to pay; same competitors as HVAC, where we already have a pack.
- **Build?** **Yes.** Mostly a clone of the HVAC pack. New: generator maintenance-plan renewals, panel and EV-charger option pages (needs G2).

### 2.2 Pest control

- **Archetype:** job / estimate with recurring service plans (route business).
- **Market:** 17,606 establishments (QCEW). NPMA: $13.416B revenue in 2025 (+6%), **16,565 firms, 81.4% with one or two locations**, 109,384 technicians, about 13.29M residential customers (Specialty Consultants for NPMA, 800 owners surveyed; association, checked).
- **Tickets:** $172 average treatment; quarterly service $100–$300; monthly $40–$70 (HomeAdvisor, checked).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Not enough technicians to grow | $10,220 gross per unfilled route (computed: $13.416B ÷ 109,384 technicians ÷ 12) | 36.8% say too few technicians constrain growth (NPMA 2025, **verified**); recruiting is the #4 goal (45%) and #5 threat (43%) (FieldRoutes 2025, n=1,025, vendor-biased, checked) | **Gap G1** hiring pack | As electricians | Hires; days to fill |
| 2 | New-customer calls and leads lost (lead generation is the top growth problem) | $1,060–$4,100 (MC; 150 calls × $172 → 250 calls × $400 first-year plan value = 4 × $100 quarterly) | Acquiring customers is the #3 goal (52%) (FieldRoutes, vendor-biased) | AIR + REPLY → #3, #7, #8 | Answers, qualifies pest type, books the initial service, offers the plan (approved copy only) → contact, deal, plan enrollment task | Calls answered; initial services booked; % converted to a plan |
| 3 | Recurring customers cancel | $270–$1,200 first-year revenue saved (400–800 accounts [assumption] × 2–3 pts less annual churn [assumption] × $400–$600 per year) | Retention is the #2 goal (56%) and #4 threat (46%) (FieldRoutes, vendor-biased). Churn rate itself: agency blogs only (weak) | BACK + PAY: segments **Now**; save/win-back campaigns #5; billing #9 or sync FieldRoutes/PestPac #10 | Writes the save offer and the win-back text → "cancel requested" trigger, pause option, win-back at 30/90 days | Cancels saved; win-backs; retention % |

- **Pitch:** "Every call becomes a booked service, and every customer who wants to cancel gets a reason to stay."
- **Compliance:** TCPA consent for plan reminders. The AI gives no pesticide-safety or health advice (label and state rules); it hands those questions to a licensed tech.
- **Attractiveness 4/5.** Recurring revenue and ~$810k average revenue per firm (computed: $13.416B ÷ 16,565); 66% want an all-in-one tool and 73% use no AI (FieldRoutes, vendor-biased); 45% juggle 10+ tools. Competitors FieldRoutes, PestPac and GorillaDesk bundle texting, so sell as AI layer + #10 sync.
- **Build?** **Yes.** Job-estimate base + membership renewals (HVAC pattern).

### 2.3 Landscaping / lawn care

- **Archetype:** job / estimate (design-build) + recurring maintenance.
- **Market:** 123,133 establishments, 900,726 employees, average pay $50,368 (QCEW).
- **Tickets:** mowing $123 per visit, $100–$300 a month; cleanups $190–$1,000 (HomeAdvisor, checked).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Crews can't be hired or kept | $6,460–$7,630 gross per unfilled crew slot (computed: $50,368 average pay ÷ 55–65% labor share of revenue [assumption] ÷ 12) | 64% had labor challenges (Landscape Management 2024 State of the Industry, trade press, checked); NALP leaders name hiring first (association blog, qualitative) | **Gap G1** (H-2B timeline reminders as a pipeline stage) | As electricians, plus Spanish-language screening texts | Hires before spring; days to fill |
| 2 | Spring-rush calls and forms answered late | $500–$4,310 (MC; 100 calls × $123 → 150 calls × $700 season value = $100/month × 7 months [assumption]) | Invoca home services, incl. lawn & trees (vendor-biased) | AIR + REPLY → #3, #7 | Answers, collects address and lot size, books the estimate visit → contact, deal, estimate appointment | Calls answered; estimates booked |
| 3 | Design-build estimates not followed up | $1,200–$3,840 (8–12 estimates × $3,000–$4,000 [assumption] × +5–8 pts) | Assumption. Low-priced competitors are a named pain, but the 40.8% figure found is **Canadian** (Landscape Trades) and is not used | FU (pipeline **Now**, #4/#5) + **G2** option pages | Drafts follow-ups → sequence | Estimates followed up; $ sold after follow-up |

- **Pitch:** "Spring calls get answered and every estimate gets followed up, while your crews keep mowing."
- **Compliance:** TCPA. H-2B and wage rules sit outside the CRM.
- **Attractiveness 3/5.** Largest establishment count among the trades here, but price-sensitive buyers, moderate tickets and a labor-first owner agenda. Competitors: Jobber, LMN, Aspire.
- **Build?** **Later**, as a light variant of the cleaning/job pack once G1 exists.

### 2.4 Pool service

- **Archetype:** recurring route (monthly service) + repair estimates.
- **Market:** QCEW 561790 shows 20,997 establishments, but that code also covers other building services. POOLCORP's 10-K counts ~125,000 professional customers; PoolDial estimates ~100,000+ of them are service contractors (secondary, derived, mostly solo operators). PHTA: ~10.4M residential pools (search summary).
- **Tickets:** cleaning and water testing $80–$150 a month (HomeAdvisor, search summary).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Calls missed while on route (opening season) | $1,050–$4,730 first-year contract value (MC; 40 calls × 8 months × $80 → 80 calls × 12 × $120) | Invoca home-services average (vendor-biased); pool-specific: none | AIR → #3 | Answers, qualifies pool size and service, books a start date → contact, deal | Calls answered; new routes added |
| 2 | Repair and equipment quotes (pumps, heaters) not followed up | $240–$1,200 (6–10 quotes × $800–$1,200 [assumption] × +5–10 pts) | Assumption | FU (**Now** pipeline; #4/#5) + **G2** | Follow-up drafts → sequence | Repair quotes sold |
| 3 | Monthly billing: late and failed payments | $190–$900 (80–150 accounts × $80–$120 × 3–5% failing [assumption]) | 54% bill a flat monthly rate (Skimmer 2025, 2,000+ pros, vendor-biased) | PAY → #9 (or Skimmer sync #10) | Answers billing questions from approved copy → retries, card-update links | Failed payments recovered |

- **Pitch:** "New pool owners get booked while you're in someone's backyard."
- **Compliance:** low (TCPA, auto-renewal disclosures for autopay plans).
- **Attractiveness 2/5.** Mostly solo operators, low tickets, Skimmer dominates the software. Inflation and labor were the top 2024 concerns (Skimmer, vendor-biased).
- **Build?** **No pack.** Serve through a self-serve job / recurring template.

### 2.5 Garage door

- **Archetype:** job / estimate with emergency repairs.
- **Market:** no own NAICS code (installers fall under 238290 and others). The International Door Association lists 1,000+ dealer and industry members (search summary). Count unknown; do not size it.
- **Tickets:** repair $265, range $155–$379 (HomeAdvisor, Jun 2026, checked); new door $1,231 (HomeAdvisor, search summary).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | "Door won't open" emergency calls missed | $1,630–$3,260 (MC; 150–300 calls × $265) | Invoca home services incl. doors & windows (vendor-biased) | AIR → #3 | Answers, triages (car trapped / spring broken), books same-day → contact, deal, on-call alert | Emergency calls answered; same-day jobs booked |
| 2 | Paid leads that never turn into jobs | $1,550–$3,100 of ad spend on leads that did not book ($2,500–$5,000 spend [assumption] × 62% not booked) | Garage-door LSA leads about $49 with a 38% book rate (agency blogs Elevarus / WebTonic, search summary, vendor-biased) | SRC: contact source **Now**; reporting #6 | Tags source on every contact → monthly cost per booked job by source | Cost per booked job by source |
| 3 | Replacement-door quotes not followed up | $620–$2,460 (10–20 quotes × $1,231 × +5–10 pts) | Assumption | FU (**Now** pipeline; #4/#5) + **G2** good/better/best doors | Follow-up drafts → sequence | Door quotes sold after follow-up |

- **Pitch:** "When a customer's car is stuck, they reach you first, not the next ad on Google."
- **Compliance:** TCPA. Trust is a sales angle: Google adds extra verification for this category because of fake listings (widely reported, **not re-checked here**).
- **Attractiveness 4/5.** Phone-driven, emergency demand, heavy paid-lead spend, decent tickets. Count unknown and evidence thin.
- **Build?** **Yes, light variant** of the job pack (emergency triage from plumbing + replacement options).

### 2.6 Painters

- **Archetype:** job / estimate.
- **Market:** 42,020 establishments, 205,165 employees, average pay $57,999 (QCEW).
- **Tickets:** interior job $2,022, range $965–$3,089 (HomeAdvisor, Jun 2026, checked).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Hiring painters | $12,080–$14,220 gross per unfilled seat (computed: $57,999 ÷ 34–40% labor share ÷ 12) | PCA: in-house labor should be 34–40% of revenue (association, checked); hiring ranked painters' top challenge, low-price competition second (Paint Magazine, search summary; page 404) | **Gap G1** | As electricians | Hires; days to fill |
| 2 | Estimates not closed (no follow-up) | $2,020–$4,850 (20–30 estimates × $2,022 × +5–8 pts) | PCA: "A good close rate is about 33%" (association, checked) | FU (**Now** pipeline; #4/#5) + **G2** options | Drafts follow-ups; flags estimates opened but unsigned (needs G2 view tracking) → sequence | Close rate vs PCA's 33% |
| 3 | Lead slippage (leads that never get an estimate) | $1,340–$4,000 (40–60 leads × 5–10 pts less slippage × 33% close × $2,022) | PCA: aim for 25–30% slippage; Facebook leads around 50% (association, checked) | REPLY + booking → #3, #7, #8 | Replies in under a minute, books the estimate visit → reminders | Slippage % vs PCA target |

- **Pitch:** "Every lead gets an estimate booked, and every estimate gets followed up until you hear yes or no."
- **Compliance:** low (TCPA; EPA lead-safe rules are outside the CRM).
- **Attractiveness 3/5.** Good documentation from PCA and a clear follow-up pain; mid tickets; many small shops.
- **Build?** **Later**, as a job-pack variant once G2 exists.

### 2.7 Remodelers and general contractors

- **Archetype:** job / estimate, high-ticket, long sales cycle.
- **Market:** 126,785 residential remodelers (236118) and 89,841 new single-family GCs (236115) (QCEW).
- **Tickets:** kitchen remodel $26,940 average (HomeAdvisor, search summary).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Leads qualified and followed up too slowly over a long cycle | $8,080–$26,940 **gross contract value** (10–20 qualified leads × +3–5 pts × $26,940) | Houzz US 2025 (1,500+ pros): rising costs are GCs' top challenge; "difficulty finding prospective customers" is named without a US % (vendor-biased, checked). The 33% figure in search results is **Houzz UK** and is not used | REPLY + FU → #3, #4/#5; qualification fields **Now** | Qualifies budget, timeline and scope; books the design consult → nurture sequence for 3–12 months | Consults booked; proposals signed |
| 2 | Getting paid on progress draws | Not modeled | QuickBooks 2025: 56% of US small businesses are owed money, $17.5K average (vendor-biased, checked, all industries, not remodeler-specific) | **Gap G3** (one-off and milestone invoices) | Polite draw reminders → payment link per milestone | Days from draw request to paid |
| 3 | Client calls about status and change orders | $300–$800 (10–20 hours × $30–$40 [assumption]) | Assumption | STATUS: pipeline **Now**; #4 + Buildertrend/JobTread sync #10; portal = **N4** | Answers "what's next on my job?" from the record → stage-change texts | Status calls avoided |

- **Pitch:** "Every serious remodel lead gets qualified and nurtured until they're ready to sign with you."
- **Compliance:** state home-improvement contract rules (right to cancel, deposit limits) and financing ads under Reg Z. The AI quotes no prices or financing terms.
- **Attractiveness 4/5.** Very high tickets and ability to pay; leads cost a lot; competitors Buildertrend and JobTread own project management, not intake.
- **Build?** **Yes, after G2 (proposals + e-sign) and G3 (draw invoices).**

### 2.8 Moving companies

- **Archetype:** job / estimate (quote race).
- **Market:** 9,944 establishments (484210, QCEW).
- **Tickets:** local move $1,696, range $875–$2,548 (HomeAdvisor, checked).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Slow first reply to quote requests | $3,390–$14,590 (100–215 leads × +2–4 pts close × $1,696) | 2026 State of Moving (SmartMoving, n=484, vendor-biased, checked): 39% average close rate; only 38% reply within 5 minutes; 215 leads a month on average | REPLY + AIR → #3, #7, #8 | Replies in under a minute, collects move date and size, books a (virtual) survey → contact, deal | Minutes to first reply; % under 5 minutes |
| 2 | Quoted moves not followed up | $2,070–$6,670 (100–215 leads × 61% unbooked × +2–3 pts × $1,696) | 2.5 days from lead to booking on average (SmartMoving, vendor-biased) | FU (**Now**; #4/#5) | Follow-ups that never change the price → sequence | Quotes followed up; bookings after follow-up |
| 3 | Trust: reviews and scam fears | Not modeled | 67% of home-services consumers check 3+ review sources (Scorpion 2024, agency, vendor-biased) | REV → #5 | Same ask to every customer (no gating) → request + one reminder | New reviews per month |

- **Pitch:** "Your quote reaches the customer first, while three other movers are still calling back."
- **Compliance:** **FMCSA 49 CFR 375 for interstate moves**: binding estimates must be written and based on a physical or virtual survey (Cornell LII, checked). The AI may collect inventory and book surveys but **never issues an estimate**. TCPA.
- **Attractiveness 3/5.** High lead volume and a proven speed-to-lead pain; small count; SmartMoving and Supermove include CRMs.
- **Build?** **Later, light**, with the FMCSA guardrail.

### 2.9 Property management

- **Archetype:** B2B (property owners are the clients) plus a resident service desk. A hybrid; no existing archetype fits exactly.
- **Market:** 77,238 residential property-manager establishments (QCEW).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Leasing inquiries answered late, so units sit vacant | $710–$2,660 of **owners'** rent (200–500 doors × 40% yearly turnover [assumption] ÷ 12 × 2–3 days saved [assumption] × $53/day = $1,600 rent [assumption]); the manager's own share is its fee (~10%, assumption) | EliseAI mystery shop of 132 communities: one-third never responded, 11.8-hour average (2023, vendor-biased, checked) | REPLY + booking → #3, #8; AppFolio/Buildium sync #10 | Answers availability, pets and deposits from the listing; books showings → contact, showing reminders | Minutes to first reply; days vacant |
| 2 | After-hours maintenance calls and staff burnout | $500–$1,400 (20–40 hours × $25–$35 [assumption]) | NAA 2024 (~1,000 respondents): 16% name "inability to disconnect after working hours" their top challenge (association, verified) | AIR → #3 (emergency triage like plumbing) | Triage: emergency → on-call; routine → work-order form → ticket in PM software (#10) | After-hours calls handled without staff |
| 3 | Owners leave (door churn) and growth stalls | $260–$1,200 (200–500 doors × 10–15% churn × 10% saved [assumption] × $128–$160 fee per door) | Growth is the #1 priority 7 years running; 91% plan to expand (Buildium 2025, vendor-biased, checked landing page); 15%/year churn example (agency blog, weak) | B2B base: owner-acquisition pipeline **Now**; campaigns #5; owner reporting #6 | Writes owner updates and proposals → nurture for prospective owners | Doors added and lost per quarter |

- **Pitch:** "Prospects get answers in seconds and residents' 2 a.m. calls stop reaching your cell phone."
- **Compliance:** **Fair Housing Act** applies to every leasing reply (no steering or familial-status questions); FCRA for screening (leave screening in the PM software); state rent-collection and debt rules. Late rent (41% call it a major challenge, Buildium via search summary) stays in AppFolio or Buildium.
- **Attractiveness 3/5.** Many calls and a recurring-revenue client base, but AppFolio, Buildium and EliseAI already sell AI leasing and maintenance.
- **Build?** **No full pack.** Sell AIR (maintenance line) + the B2B owner pipeline.

### 2.10 Accounting and tax preparers

- **Archetype:** high-ticket consult / recurring engagement, very seasonal.
- **Market:** 63,177 CPA offices, average pay $117,536; 37,615 tax-prep offices, average pay $54,863; 71,408 other accounting (QCEW).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Chasing clients for missing documents | $1,060–$4,520 in season (40–80 staff hours [assumption] × $26.38–$56.51/h, computed from QCEW pay ÷ 2,080) | NATP 2026: about 80% regularly see missing, incomplete or late documents (association; search summary, page 403). NATP 2022 (23,000+ members) named late and incomplete documents a top issue (via Accounting Today, checked). Financial Cents 2025 (816 firms) covers document collection (vendor-biased; no % on the public page) | **Gap N1** document collection; forms #7 | Sends each client's checklist, reminds until complete, answers "what's missing?" → chase sequence stops when the checklist is done | Days to complete document set; reminders sent without staff |
| 2 | Not enough qualified staff | Not modeled | AICPA PCPS 2024 (667 firms): finding qualified staff is the top issue for every firm size except sole practitioners (verified) | **Gap G1** | As electricians | Hires |
| 3 | "Where's my return?" calls in season | $260–$1,130 (10–20 hours × same wages) | Assumption | STATUS (pipeline **Now**; #4; TaxDome/Karbon sync #10) + AIR | Answers status from the record → stage texts | Status calls avoided |

- **Pitch:** "Clients get their document checklist and reminders automatically, so your team prepares returns instead of chasing paper."
- **Compliance:** **IRC §7216**: using tax-return information to market non-tax services needs written client consent, and consent cannot be requested after the return is handed over for signature (IRS, search summary of irs.gov). Add a §7216 consent type to the consent ledger. **FTC Safeguards Rule** covers tax-preparation firms (written security program; FTC, checked). Never let the AI give tax advice.
- **Attractiveness 3/5.** Large count and good ability to pay; seasonal; TaxDome, Karbon and Canopy own client portals.
- **Build?** **Later**, after N1.

### 2.11 Home health and senior care ⚠ HIPAA

- **Archetype:** appointment (recurring visits) with consult-style intake.
- **Market:** 51,628 home health establishments, 1.76M employees, average pay $40,618 (QCEW). Non-medical home care count unknown (see the 624120 footnote).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Cases turned down because there are no caregivers | $6,060–$12,120 of monthly billing not started (2–4 cases [assumption] × $3,030 = 20 h/week × 4.33 × $35/h [assumption]) | Activated Insights 2024: caregiver turnover 79.2%; 63.3% of providers turned down cases; only 12.8% of home-care applicants hired (benchmark vendor, via Home Health Care News, checked) | **Gap G1** (healthcare variant) + shift fill **N3** | Screens applicants, books interviews, chases credentials → applicant pipeline; open-shift texts to qualified caregivers | Applicant → hire rate; cases accepted |
| 2 | Family inquiries not converted | $2,730–$9,090 of new monthly billing (30–60 inquiries × +3–5 pts × $3,030) | Invoca senior care 2026: 53% of callers reach a person; 60% of providers never ask for an assessment (vendor-biased, checked). Average agency converts about one-third of inquiries (Activated Insights, search summary) | AIR + REPLY → #3 **inside the HIPAA cell** | Answers, asks for the assessment, books it; no clinical advice → referral and inquiry pipeline | Answer rate; inquiry → assessment → client |
| 3 | Scheduling call-offs eat coordinator time | $440–$880 (20–40 hours × $22 [assumption]) | Assumption | **Gap N3** shift fill; EVV / scheduling stays in WellSky or AxisCare (#10) | Texts available caregivers in order → first yes fills the shift | Shifts filled without calls |

- **Pitch:** "Families reach a person and book an assessment, and open shifts get filled by text."
- **Compliance:** **HIPAA**: Medicare-certified home health agencies are covered entities, and non-medical agencies usually handle health information too. Treat the whole industry as **HIPAA-cell only** (ROADMAP "Later"). Also EVV for Medicaid personal care (stays in the scheduling system), FCRA background checks, TCPA for recruiting texts.
- **Attractiveness 3/5.** High value per client and a desperate hiring pain, but the HIPAA cell is a prerequisite and WellSky and AxisCare are entrenched.
- **Build?** **After the HIPAA cell and the G1 hiring pack.** Hiring is the hero.

### 2.12 Childcare and daycare

- **Archetype:** membership (monthly tuition).
- **Market:** 78,926 establishments, 983,412 employees, average pay $32,595 (QCEW).
- **Price:** $13,128 a year national average in 2024, about $1,094 a month (Child Care Aware of America, via Fox, secondary).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Classrooms can't open for lack of teachers | $4,380–$6,560 per missing teacher (computed: 4–6 seats at state ratios [assumption] × $1,094) | NAEYC Jan 2024 (10,000+ educators): 53% of directors and owners report shortages, 68% in centers; 89% of under-enrolled programs blame staffing (association, checked via Highland County Press) | **Gap G1** | As electricians | Teacher hires; rooms open |
| 2 | Open seats not filled (inquiry → tour → enroll) | $2,190–$4,380 (2–4 empty seats × $1,094) | 56% under-enrolled (NAEYC 2024); affordability is the top reason (41%) in early 2025 (NAEYC via The 74, secondary). **A CRM fixes only the inquiry leak, not affordability or staffing** | REPLY + booking (#3, #8) + waitlist **N3** | Answers, books tours, keeps the waitlist warm → tour reminders, "seat open" texts by age group | Inquiry → tour → enrolled |
| 3 | Late and failed tuition | $1,310–$4,380 delayed or at risk (60–100 children × $1,094 × 2–4% [assumption]) | 46% of centers had more than one declined payment or bounced check (Procare 2025, vendor-biased, checked) | PAY → #9, or Procare/brightwheel sync #10 | Answers billing questions from approved copy → retries, card-update links | Failed tuition recovered |

- **Pitch:** "Parents who call get a tour booked, and every open seat gets offered to the waitlist the same day."
- **Compliance:** children's records, photos and custody instructions are sensitive: restrict AI access and never send child data by text. State licensing ratios. TCPA.
- **Attractiveness 2/5.** Thin margins; the main causes of empty seats (staffing, affordability) are outside the CRM; Procare and brightwheel own parent communication and billing.
- **Build?** **No.** At most an enrollment-funnel template.

### 2.13 Water and fire damage restoration (replaces tutoring)

- **Archetype:** job / estimate with 24/7 emergencies and insurance claims (roofing-like).
- **Market:** no clean NAICS code. 562910 remediation services: 8,979 establishments (includes asbestos and lead abatement); many restorers are coded as specialty trades. Size it with a labeled assumption only.
- **Ticket:** water damage $3,868 average, range $1,383–$6,369 (HomeAdvisor, checked).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Emergency calls missed (nights, weekends, storms) | $9,520–$19,050 **gross** (MC; 60–120 calls × $3,868) | Invoca home services incl. restoration (vendor-biased) | AIR + emergency triage → #3/#4 (plumbing pattern) | Answers in seconds, asks water source and category, dispatches on-call → contact, job, on-call alert | Emergency calls answered; minutes to dispatch |
| 2 | Insurance pays slowly | $800–$2,000 carrying cost (assumption: 30 extra days on $80k–$200k monthly billing at 1%/month) | Cleanfax 2025 benchmarking survey, contractor quote: "AR collections and cash turnover are slowing down" (trade press, checked; % not public) | **G3** invoice chaser + claim pipeline (**Now**, from roofing) + **G5**-style document tracker | Status texts to the homeowner and adjuster; AR reminders → overdue view | Days sales outstanding |
| 3 | Referral partners (plumbers, agents, adjusters) and pay-for-play competitors | Not modeled | Cleanfax 2025: "pay-for-play companies dominate local work" (trade press, contractor quote) | **New gap N2** referral-partner management | Partner touch reminders; tells each partner how their referral is going → partner scorecard | Referrals per partner per month |

- **Pitch:** "The 3 a.m. flooded-basement call gets answered and a crew dispatched before the homeowner calls anyone else."
- **Compliance:** contractors negotiating a claim for the homeowner can count as unlicensed public adjusting in some states (same guardrail as the roofing pack; **not re-checked here**). TCPA. The AI never promises insurance coverage.
- **Attractiveness 5/5.** Highest ticket in this set, true 24/7 phone demand, insurance-driven ability to pay, reuse of the roofing claim pipeline and plumbing triage.
- **Build?** **Yes.**

### 2.14 Pet grooming and boarding

- **Archetype:** appointment.
- **Market:** 27,118 establishments (812910, QCEW). Non-vet services (grooming, boarding, walking, insurance and more) were $14.3B in 2025 (APPA, search summary).
- **Ticket:** grooming $85–$104 a session (aggregator, weak).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | No-shows and late cancels | $770–$2,600 (300–500 appointments × −3 to −5 pts × $85–$104) | Typical no-show rate 5–15% (MoeGo, vendor-biased, search summary) | SHOW → #5, #8, #9 deposits | Confirms and reschedules by text → reminders, deposits for new clients | No-show rate |
| 2 | Calls missed while grooming | $800–$2,340 (150–300 calls × 25–30% unanswered [vet proxy, PupPilot, vendor-biased] × 50% no callback × 50% book [assumption] × $85–$104) | Proxy only | AIR → #3 | Books, answers prices from approved copy → booking | Calls answered |
| 3 | Clients drift off their rebooking cycle | $850–$2,080 (10–20 lapsed clients won back [assumption] × $85–$104) | MoeGo: rebooked clients no-show less (vendor-biased) | BACK (segments **Now**; #5) | Rebook nudges on each pet's cycle → stop for deceased pets | Rebook rate |

- **Pitch:** "Every dog gets rebooked on schedule, and every empty slot gets filled."
- **Compliance:** low. Vaccination records for boarding → **N1**.
- **Attractiveness 2/5.** Low tickets; MoeGo and Gingr bundle reminders and booking.
- **Build?** **No.** Reuse the salon pack with a pet custom object (#4).

### 2.15 Auto dealers (independent)

- **Archetype:** high-ticket consult.
- **Market:** 26,018 used-car dealer establishments (441120, QCEW). NIADA's 2025 report separates licensees ("six-figure") from active dealers (not six-figure), but the count itself is paywalled ($450).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Web and marketplace leads not answered | $2,000–$12,500 gross profit (100–250 leads × +1–2 pts × $2,000–$2,500 per unit [assumption]) | Pied Piper 2025 (4,023 **franchise** dealers): 19% of web leads got no personal response (consultancy, checked via Auto Remarketing). No independent-dealer figure | REPLY → #3 | Replies with availability from the listing feed; books test drives; never quotes payments (Reg Z) → appointment reminders | Minutes to first reply; appointments shown |
| 2 | Past buyers never contacted again | $830–$3,130 (5–15 repeat or referral sales a year [assumption] × $2,000–$2,500 ÷ 12) | Assumption | BACK (#5) | Equity and trade-in check-ins → consented campaigns | Repeat and referral sales |
| 3 | Buy-here-pay-here payment reminders | Not modeled | Assumption | PAY (#9) or DMS sync (#10) | Reminders from approved copy only | On-time payment rate |

- **Pitch:** "Every online shopper gets an answer and a test-drive time before they message the next lot."
- **Compliance:** **FTC Safeguards Rule** covers dealers that arrange financing (FTC, checked); Reg Z/Reg M advertising; TCPA. The FTC CARS Rule was vacated by the Fifth Circuit on 2025-01-27 (law-firm summary, search). Collections have state-law limits.
- **Attractiveness 2/5.** High gross per unit, but dealer CRMs (DealerCenter, VinSolutions, DriveCentric) are entrenched and the compliance load is heavy.
- **Build?** **No.**

### 2.16 Car wash and detailing

- **Archetype:** membership (unlimited plans) + visit.
- **Market:** 19,736 establishments (811192, QCEW).
- **Price:** about $19 a month average membership (search summary, origin unknown, weak); $25 used as base [assumption].

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Members lost to declined cards | $190–$750 MRR saved per month, compounding (1,000–3,000 members × 1 pt recovered [assumption] × $19–$25) | Rinsed Q2 2025 (~3,500 sites): 7.7% total monthly churn, 3% from card declines (vendor-biased, checked via Professional Carwashing) | PAY → #9, or POS sync #10 | Card-update links and retries | Declines recovered |
| 2 | Retail washers not converted to members | $190–$1,500 new MRR per month (2,000–6,000 retail washes × 0.5–1% [assumption] × $19–$25) | Membership revenue +15.2% while retail −11.9% (Rinsed, vendor-biased) | BACK / REPLY (#5) | Offer after the 2nd visit (needs plate or POS data, #10) | Retail → member conversion |
| 3 | Voluntary cancels | $95–$750 (0.5–1 pt of 4.7% voluntary churn saved [assumption]) | Rinsed (vendor-biased) | PAY (pause instead of cancel) | Pause offer; never blocks a cancel → cancel flow | Saves |

- **Pitch:** "Members whose cards fail get fixed before they quietly drop off."
- **Compliance:** state automatic-renewal laws for memberships (the federal FTC click-to-cancel rule was vacated in 2025; **not re-checked here**).
- **Attractiveness 2/5.** Low price per member, and POS vendors (DRB, Sonny's, Rinsed) already bundle membership CRM and SMS.
- **Build?** **No.**

### 2.17 Event venues

- **Archetype:** high-ticket consult.
- **Market:** no NAICS code. 711310 (promoters of events with facilities): 4,844 establishments, a partial proxy only.
- **Ticket:** couples spent $12,200 on average on the venue for 2024 weddings (The Knot 2025 Real Weddings Study, via Fox/KTVU, secondary). 82% hired the venue first (The Knot venue report, 16,956 couples, marketplace, vendor-biased, checked).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Inquiries answered slowly | $3,000–$18,300 gross (30–50 inquiries × +2–3 pts × $5,000 blended [assumption] → $12,200 wedding) | 77% of consumers rate venue responsiveness highly important (Tripleseat 2025, vendor-biased, checked). "50% book the first vendor to reply" is repeated by vendors with no traceable source (**not used**) | REPLY → #3, #7, #8 | Answers date availability, capacity and packages; books a tour → contact, deal, tour reminders | Minutes to first reply; tours booked |
| 2 | Tours and proposals not followed up | $2,500–$12,200 (10–20 proposals × +5 pts × $5,000–$12,200) | Assumption | FU (**Now**; #4/#5) + **G2** packages and e-sign | Follow-up drafts → sequence; date-hold expiry reminders (**N3**) | Proposals signed |
| 3 | Deposits and installments chased by hand | $250–$500 (10–20 hours × $25 [assumption]) | Assumption | **G3** invoice chaser (milestones) | Payment reminders → payment links on schedule | Installments paid on time |

- **Pitch:** "Couples get your availability and a tour time in a minute, while other venues reply tomorrow."
- **Compliance:** low (TCPA, deposit-refund terms in state law).
- **Attractiveness 3/5.** High tickets and inquiry-driven sales, but fragmented, unmeasured, and Tripleseat and Perfect Venue cover the CRM.
- **Build?** **Later**, from the consult base once G2 and G3 exist.

### 2.18 Staffing agencies

- **Archetype:** B2B, two-sided (client companies and candidates).
- **Market:** about 27,000 staffing and recruiting companies operating about 54,000 offices (ASA, 2021 data, association, checked); 97,214 temporary-help establishments (561320, QCEW).

| # | Pain | Cost / month | Evidence (label) | Solution (status) | AI does → automated | Proof metric |
|---|---|---|---|---|---|---|
| 1 | Candidates ghost interviews and first shifts | $500–$1,500 lost margin (10–30 no-show shifts × $50 gross margin per shift [assumption]) + client churn risk | Indeed 2019 (4,000 workers, 900 employers): 83% of employers were ghosted; 65% had new hires miss day one (vendor-biased, **old**, checked via HR Dive) | SHOW (#5, #8) + **N3** shift fill | Confirms shifts and interviews by text; offers backups → reminders | Show rate; shifts filled |
| 2 | Past candidates never redeployed | $620–$1,230 recruiter time (20–40 hours × $30.78/h, computed from 561311 average pay) | Assumption | BACK (#5) on the candidate database | Re-engagement texts for matching jobs → consented campaigns | Redeployments |
| 3 | Winning client accounts | Not modeled | Assumption | B2B base pipeline **Now** | — | Accounts won |

- **Pitch:** "Candidates confirm every interview and shift by text, so fewer no-shows reach your clients."
- **Compliance:** TCPA for candidate texting; EEO and Title VII; **NYC Local Law 144** (bias audits for automated hiring tools; **not re-checked here**); FCRA for background checks.
- **Attractiveness 2/5.** Bullhorn, Avionté and texting add-ons are entrenched.
- **Build?** **No pack.** Its workflows (screen, schedule, confirm, redeploy) are the blueprint for the **G1 hiring pack**.

## 3. Next industries to add (top 5)

Ranked on attractiveness, pain size and evidence, build cost (reuse of existing packs), and compliance load.

| Rank | Industry | Why |
|---|---|---|
| 1 | **Electricians** | 99,259 establishments; tickets $351 to $5,000+; the HVAC pack, scripts and integrations (ServiceTitan, Housecall Pro, Jobber) carry over almost unchanged. Cheapest new pack with the largest count. |
| 2 | **Water / fire restoration** | Highest ticket here ($3,868 average); 24/7 emergencies are the best AIR demo; reuses plumbing triage and the roofing claim pipeline. Count is uncertain, so validate with 10 owner calls first. |
| 3 | **Pest control** | Best-documented new industry (NPMA association + FieldRoutes n=1,025); 81.4% of firms are one or two locations; recurring plans exercise #9; 73% use no AI yet (vendor-biased). |
| 4 | **Garage door** | Phone-first emergency demand and heavy paid-lead spend; a light variant (plumbing triage + replacement options). Weakest data in the top 5: no establishment count. |
| 5 | **Remodelers / GCs** | 126,785 establishments and $27K tickets; the highest ability to pay. Ranked 5th because it needs G2 (proposals, e-sign) and G3 (draw invoices) first. |

Next in line: painters (PCA-documented close-rate pain, needs G2), landscaping (largest count, labor-first), moving (lead-race pain, FMCSA guardrail). Home care moves up only once the HIPAA cell and the G1 hiring pack exist.

## 4. Gaps no roadmap sub-project solves

### 4.1 Existing gaps, recounted across the 18 new industries

| Gap | New industries where it appears | Count | Strongest evidence (label) |
|---|---|---|---|
| **G1 Hiring and keeping staff** | Electricians, pest, landscaping, pool, garage door*, painters, remodelers, moving*, accounting, home care, childcare, restoration, car wash*, staffing | **14** (11 sourced, 3 assumption*) | NPMA 36.8% constrained by too few techs (verified); AICPA PCPS staff #1 issue (verified); NAEYC 53% shortages (verified); LM 64% (trade press); Activated Insights 79.2% caregiver turnover (vendor-biased) |
| **G3 One-off and milestone invoices** | Electricians, landscaping installs, garage door, painters, remodelers (draws), moving (deposits), accounting (AR), restoration (insurance AR), event venues (installments) | **9** | QuickBooks 2025: 56% of US small businesses owed money, $17.5K average (vendor-biased, checked); Cleanfax AR quote (trade press) |
| **G2 Options-based estimates, broadened to contracts and e-sign** | Options: electricians, pest plan tiers, landscaping, pool equipment, garage door, painters, remodelers, event-venue packages. Contracts and e-sign: moving written estimates, accounting engagement letters with §7216 consent, home-care service agreements, childcare enrollment agreements | **8 + 4 = 12** | PCA 33% close-rate benchmark (verified) |

**Result:** G1 is the most common gap in this set (it was already #1 in the wave-1 deep dives), and in home care and childcare it is the main cause of lost revenue. Build the G1 hiring pack before any of these packs except electricians. It needs employment-law review (no protected-class questions, FCRA for background checks, NYC LL 144 if AI scores candidates).

### 4.2 New gaps

| Rank | Gap | Industries | Count | Suggested feature | Closest roadmap item (why it is not enough) |
|---|---|---|---|---|---|
| **N1** | **Collecting documents and records from customers** (checklists, secure upload, auto-chase, expiry) | Accounting (tax docs), childcare (immunization and enrollment forms), home care (assessments, caregiver credentials), pet boarding (vaccines), staffing (I-9, certifications), restoration (photos, moisture logs), moving (inventory video for virtual surveys), property management (applications, move-in docs), auto dealers (loan stips) | **9** | Per-contact document checklist on a custom object; secure upload link; reminders until complete; expiry reminders (vaccines, licenses); retention and deletion rules; encrypted storage (tax data falls under the Safeguards Rule, health data under the HIPAA cell) | #7 forms take one submission; nothing tracks completeness, chases, or expiry. G5 (roofing supplements) is a narrower version |
| **N2** | **Referral-partner management** (B2B2C) | Restoration (plumbers, agents, adjusters), home care (discharge planners; 63.3% turned cases down), remodelers (designers, agents), property management (agents), accounting (advisors, bankers), moving (agents), pest (agents, WDO inspections), event venues (planners) | **8** | Partner accounts linked to referred jobs; partner scorecard (referrals, booked, revenue); touch cadence; "your referral is scheduled" updates to the partner; referral-fee log with a legal check (RESPA §8 for real-estate settlement services, state rules) | REV (#5) asks customers, not partners; #6 tracks source, not the partner relationship |
| **N3** | **Capacity, waitlists and shift fill** | Home care (call-offs), staffing (open shifts), childcare (waitlist by age group), pet boarding (holiday capacity), event venues (date holds), moving (crews and trucks in peak season) | **6** | Capacity per slot or resource; waitlist with auto-offer when a slot opens; first-yes-wins shift broadcast; hold expiry | #8 books appointments; it has no capacity pools, waitlists or broadcast |
| **N4** | **Client, family or owner portal** (status, documents, payments in one place) | Remodelers, property management, accounting, home care, childcare, restoration | **6** | Read-only portal on top of STATUS + N1 + #9 | Not on the roadmap. Lowest priority: most of these industries already get a portal from their vertical software, so **connect (#10) first** |

### 4.3 Compliance work these industries add (not pains, but blockers)

- **Consent ledger:** add a §7216 consent type (tax) and a candidate-texting consent type (staffing, hiring pack).
- **Guardrails in AI scripts:** FMCSA no-estimate rule (moving); Fair Housing (leasing replies); no tax, pesticide, electrical-safety or clinical advice; Reg Z (dealers, remodel financing).
- **Security:** FTC Safeguards Rule programs for tax preparers and dealers; HIPAA cell for home health.
- **Hiring pack:** EEO, FCRA, NYC LL 144.

## 5. Most common pains across the new industries

| Rank | Pain | Industries | Cost range seen (per month) | Evidence (label) |
|---|---|---|---|---|
| 1 | **Calls and inquiries not answered fast** | 15 of 18 (all but accounting, car wash and staffing) | $500–$19,050, computed, mostly gross; median base $4,380 | Invoca 2026: 52% of home-services and 53% of senior-care callers reach a person (vendor-biased); SmartMoving: 38% of movers reply within 5 minutes (vendor-biased); EliseAI: one-third of leasing offices never replied (vendor-biased); Moneypenny 2026 (2,000 consumers): 83% choose the first business to respond (vendor-biased) |
| 2 | **Hiring and keeping staff (gap G1)** | 14 of 18 | $6,060–$14,740 gross per unfilled seat or turned-down case (computed) | NPMA, AICPA and NAEYC (verified); Landscape Management (trade press); Activated Insights and Housecall Pro (vendor-biased) |
| 3 | **Quotes and proposals not followed up** | 8 of 18 (electricians, landscaping, pool, garage door, painters, remodelers, moving, event venues) | $240–$26,940 (assumption-based uplift; remodelers and venues are gross contract value) | PCA 33% close benchmark (verified); SmartMoving 39% close, 2.5 days to book (vendor-biased); everything else assumption |

Recurring-revenue leaks (failed payments, cancels) appear in 4 (pest, pool, childcare, car wash), all with vendor-biased or assumed rates.

## 6. What was blocked or not verified

- **Census County Business Patterns API** now requires a key (redirects to `missing_key.html`); the zip downloads were not fetched (file download). The BLS QCEW open-data API was used instead.
- **Reddit** is blocked for both fetch and search; **LawnSite** sits behind a TollBit bot paywall. No owner-forum evidence for these 18 industries except one BiggerPockets thread list (landlords: lost tenant requests, time on tenant communication). Interview 10 owners per top-5 industry before treating rankings as final.
- **Blocked or 404:** EC Magazine 2026 electrical contractor profile (403); NATP 2026 press release and blog (403; the ~80% figure is a search summary only); Angi cost pages (403; HomeAdvisor used instead); Paint Magazine challenges article (404); Lawn & Landscape State of the Industry (empty page); DASMA Local Services Ads PDF (image only, unreadable); SmartMoving 2025 PDF (over the size limit).
- **Paywalled or form-gated (summaries only):** NIADA Used Car Industry Report ($450), Buildium 2025 report, Activated Insights benchmarking report, Financial Cents 2025 report, Skimmer full report, Specialty Consultants pest report.
- **Not usable as US evidence:** the Lawn & Landscape "46.1% / 40.8%" figures are Canadian (Landscape Trades); the Houzz "33% difficulty finding customers" figure is Houzz UK.
- **Suspect statistics seen and NOT used:** "Accounting Today 2025: 6.2 / 14.8 hours a week on document requests" and "AICPA 2025: 18.5% of hours on documents" appeared only on AI-generated vendor blogs with no primary page; "50% of couples book the first vendor to reply"; "78% of homeowners hire the first contractor to respond"; 411 Locals' "62% of calls unanswered" (85 businesses, vendor).
- **Still assumptions everywhere:** calls per month, quotes per month, follow-up uplift, churn rates, jobs per day, hourly staff costs (except QCEW-derived wages), home-care hourly rate, dealer gross per unit, car-wash membership price. Replace them with the client's own numbers in the audit.
- **Not re-checked here:** NYC Local Law 144 scope, the 2025 vacatur of the FTC click-to-cancel rule, state public-adjuster rules for restoration, Google's extra verification for garage-door listings.

## Sources

Government and associations (verified unless noted):
- BLS QCEW open data, 2024 annual averages: `https://data.bls.gov/cew/data/api/2024/a/industry/<NAICS>.csv` (codes 23821, 561710, 561730, 561790, 23832, 236118, 236115, 48421, 531311, 541211, 541213, 541219, 62161, 624120, 62441, 611691, 81291, 44112, 811192, 711310, 561320, 561311, 562910)
- [NPMA: pest industry 2025](https://www.npmapestworld.org/your-business/latest-news/us-pest-control-industry-sustains-steady-growth-with-6-increase-in-2025/)
- [AICPA PCPS 2024 top issues (Journal of Accountancy)](https://www.journalofaccountancy.com/news/2024/jun/finding-qualified-staff-tops-ranking-of-cpa-firm-top-issues.html)
- [NATP 2026 press release (403; search summary only)](https://www.natptax.com/news-insights/press-center/tax-professionals-say-missing-documents-not-complexity-drove-filing-challenges-this-season/) · [NATP 2022 via Accounting Today](https://accountingtoday.com/news/tax-season-wasnt-as-bad-as-some-expected-natp-survey)
- [NAEYC Jan 2024 survey (Highland County Press)](https://www.highlandcountypress.com/index.php/headlines/naeyc-survey-shows-child-care-crisis-worsening-after-federal-funding-expired) · [NAEYC early 2025 (The 74, secondary)](https://www.the74million.org/zero2eight/a-child-care-paradox-families-on-waitlists-centers-underenrolled/)
- [NAA 2024 Voice of the Property Manager](https://naahq.org/node/6515)
- [PCA: what's holding your business back](https://www.pcapainted.org/blog/how-to-figure-out-whats-holding-your-business-back/)
- [ASA staffing statistics](https://americanstaffing.net/staffing-research-data/fact-sheets-analysis-staffing-industry-trends/staffing-industry-statistics/)
- [NALP industry check-in (qualitative)](https://blog.landscapeprofessionals.org/industry-check-in-lawn-and-landscape-companies-weigh-in-on-current-challenges/)
- [NIADA dealer count article (report paywalled)](https://niada.com/dashboard/how-many-dealers-are-there-really/)
- [IRS §7216 information center](https://www.irs.gov/tax-professionals/section-7216-information-center) · [FTC Safeguards Rule](https://www.ftc.gov/business-guidance/resources/ftc-safeguards-rule-what-your-business-needs-know) · [FTC auto dealer FAQ](https://www.ftc.gov/business-guidance/resources/automobile-dealers-ftcs-safeguards-rule-frequently-asked-questions) · [49 CFR 375.403 (Cornell LII)](https://www.law.cornell.edu/cfr/text/49/375.403) · [CARS Rule vacated (Seyfarth)](https://www.seyfarth.com/news-insights/5th-circuit-vacates-ftc-new-car-dealer-rule.html)

Cost guides (secondary; HomeAdvisor pages checked unless marked search summary):
- [Electrician](https://www.homeadvisor.com/cost/electrical/hire-an-electrician/) · [panel upgrade (search summary)](https://www.homeadvisor.com/cost/electrical/upgrade-an-electrical-panel/) · [generator (search summary)](https://www.homeadvisor.com/cost/electrical/install-a-generator/) · [pest control](https://www.homeadvisor.com/cost/environmental-safety/hire-an-insect-control-service/) · [lawn care](https://www.homeadvisor.com/cost/lawn-and-garden/maintain-a-lawn/) · [pool maintenance (search summary)](https://www.homeadvisor.com/cost/swimming-pools-hot-tubs-and-saunas/maintain-a-swimming-pool/) · [garage door repair](https://www.homeadvisor.com/cost/garages/repair-a-garage-door/) · [garage door replacement (search summary)](https://www.homeadvisor.com/cost/garages/install-a-garage-door/) · [interior painting](https://www.homeadvisor.com/cost/painting/paint-a-home-interior/) · [kitchen remodel (search summary)](https://www.homeadvisor.com/cost/kitchens/remodel-a-kitchen/) · [movers](https://www.homeadvisor.com/cost/storage-and-organization/hire-a-moving-service/) · [water damage](https://www.homeadvisor.com/cost/disaster-recovery/repair-water-damage/)
- [Child Care Aware 2024 price (Fox, secondary)](https://www.fox13news.com/news/child-care-costs-daycare-america-2024) · [The Knot 2025 venue spend (KTVU, secondary)](https://ktvu.com/news/average-wedding-cost-2025-the-knot)

Trade press:
- [Landscape Management 2024 State of the Industry](https://www.landscapemanagement.net/lm-state-of-the-industry-something-to-smile-about/)
- [EC&M Top 50 (large firms)](https://www.ecmweb.com/industry-viewpoint/blog/55404512/breaking-revenue-records-while-testing-limits)
- [Cleanfax 2025 restoration survey](https://cleanfax.com/2025-restoration-survey/)
- [Home Health Care News on Activated Insights 2024](https://homehealthcarenews.com/2024/08/caregiver-turnover-referral-rejections-continue-to-increase-in-home-care/)
- [Pool Magazine on Skimmer 2025](https://www.poolmagazine.com/features/skimmers-state-of-pool-service-2025-key-findings-and-trends/)
- [Professional Carwashing on Rinsed Q2 2025](https://www.carwash.com/car-wash-membership-revenue-q2-2025-report/)
- [Auto Remarketing on Pied Piper 2025](https://www.autoremarketing.com/ar/retail/dealerships-responsiveness-to-internet-leads-hits-record-high-again)
- [HR Dive on Indeed ghosting 2019](https://hrdive.com/news/employer-ghosting-problems-grow/561819)
- [Contracting Business on Moneypenny 2026](https://www.contractingbusiness.com/industry-news/news/55380706/fast-response-times-drive-home-services-customer-loyalty-survey-shows) · [PM Magazine on Scorpion 2024](https://www.pmmag.com/articles/105538-consumers-expect-single-day-responses-to-their-inquiries-scorpion-data-finds)

Vendor-biased (the source sells the fix or the software):
- [FieldRoutes 2025 pest report](https://www.fieldroutes.com/blog/pest-control-industry-insights-report) · [Invoca home services 2026](https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026) · [Invoca senior care 2026](https://www.invoca.com/reports/the-invoca-senior-care-lead-conversion-benchmarks-report-2026) · [SmartMoving 2026 benchmarks](https://www.smartmoving.com/blog/2026-moving-company-sales-benchmarks) · [EliseAI mystery shop 2023](https://www.eliseai.com/blog/the-5-top-insights-from-a-nationwide-mystery-shop) · [Buildium 2025 (landing page)](https://www.buildium.com/resource/2025-property-management-industry-report/) · [Houzz US 2025](https://pro.houzz.com/pro-learn/blog/want-to-strategize-better-in-2025-this-2024-indust) · [Procare 2025 tuition](https://www.procaresoftware.com/blog/ach-leads-in-how-families-pay-daycare-tuition/) · [Financial Cents 2025 (CPA Practice Advisor)](https://www.cpapracticeadvisor.com/2025/04/16/third-annual-state-of-accounting-workflow-automation-report-released/159243/) · [QuickBooks 2025 late payments](https://quickbooks.intuit.com/r/small-business-data/small-business-late-payments-report-2025/) · [Tripleseat responsiveness](https://tripleseat.com/blog/venue-responsiveness-reigns-supreme-why-lightning-fast-communication-is-your-venues-secret-weapon/) · [The Knot 2025 venue report](https://pros.weddingpro.com/report/the-knot-real-weddings-2025-venue-report/) · [PoolDial pool-company count](https://pooldial.com/resources/articles/business/how-many-pool-service-companies-us) · [MoeGo no-shows (search summary)](https://www.moego.pet/blog/reduce-no-shows-pet-grooming) · [Elevarus garage-door CPL (search summary)](https://elevarus.com/garage-door-google-ads-cpl-benchmarks-by-job-type/)

Owner community: [BiggerPockets property management forum](https://www.biggerpockets.com/forums/52) (thread titles only).
