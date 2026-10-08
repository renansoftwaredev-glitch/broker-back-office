# Plumbing: pain → solution → proof

Research date: 2026-10-07. Part of [README.md](README.md). Base research: [../industries/job-estimate/plumbing.md](../industries/job-estimate/plumbing.md), corrected per [FACT-CHECK.md](../../offers/starter/FACT-CHECK.md). Plumbing shares its NAICS code, software and most pains with HVAC; see [hvac.md](hvac.md) for the shared parts.

## How this was researched, and the limits

- Same method and limits as [hvac.md](hvac.md#how-this-was-researched-and-the-limits): Reddit was read only through Brave search snippets, ContractorTalk and PlumbingZone are behind a bot paywall (TollBit) and were not opened, and Brave rate-limited further searches. **Plumbing has the thinnest owner-voice evidence of the four wave-1 trades.** Only one plumbing-specific Reddit thread was captured before the rate limit; r/Plumbing itself could not be searched.
- Labels as in hvac.md: verified / vendor-biased / secondary / assumption / owner voice. Quotes are 15 words or fewer.

## 1. Owner-voice evidence

| # | Source | Type | Pains raised | Quote or summary | Link |
|---|---|---|---|---|---|
| L1 | r/smallbusiness, "Any plumbing service business owners that have answering service recommendations?" (family plumbing business) | Owner voice (snippet) | Phones and dispatch | "we are in need of an answering and dispatcher service" | [thread](https://www.reddit.com/r/smallbusiness/comments/17zxn2w/any_plumbing_service_business_owners_that_have/) |
| L2 | HeatingHelp, "question from a reporter: thoughts?" (June 2023; asked why it is hard to hire a plumber or HVAC pro; full thread read) | Owner voice (pro forum) | Unanswered phones; hiring; marketing skills; price-only buyers | GGross: people around town "wish a plumber would answer the phone". JohnNY (NYC master plumber) says most plumbers market themselves poorly; tim smith says qualified workers are very hard to find | [thread](https://forum.heatinghelp.com/discussion/192762/question-from-a-reporter-thoughts) |
| L3 | PHCP Pros, "How to build a successful plumbing business without burning out," May 4, 2026 | Trade press, owner story (author's father, a plumber) | Always-on phone, burnout | "If the phone rang, he answered it, no matter the hour." | [PHCP Pros](https://www.phcppros.com/articles/23344-how-to-build-a-successful-plumbing-business-without-burning-out) |
| L4 | Plumber magazine, "Is your approach to after-hours calls hurting business?" Sep 9, 2026 | Trade press | After-hours calls lost to voicemail | "whoever picks up the phone gets the job" | [Plumber](https://www.plumbermag.com/online_exclusives/2026/09/is-your-approach-to-after-hours-calls-hurting-business) |
| L5 | PHCC Contractor Confidence Index, Q2 2023 (PHCC members) | Association survey (stale: 2023) | Hiring; costs | "40% of them are not operating with full staff, employees, and technicians" | [PM Magazine](https://www.pmmag.com/articles/104994-phcc-releases-second-quarter-2023-contractor-confidence-index-report-industry-conditions-improve-despite-ongoing-concerns) |
| L6 | ServiceTitan 2025 Residential report (1,000+ contractors incl. plumbing) | Vendor-biased | Labor, overhead, materials; retaining customers; cash flow | See [hvac.md H4](hvac.md#1-owner-voice-evidence) | [ServiceTitan press](https://www.servicetitan.com/press/residential-industry-report-2025) |
| L7 | Housecall Pro Fall 2024 survey (400+ pros) | Vendor-biased | Hiring | See [hvac.md H3](hvac.md#1-owner-voice-evidence) | [HVAC Insider](https://hvacinsider.com/outlook-strong-for-home-services-with-pros-confident-in-2025-growth) |
| L8 | Tuck and Howell Plumbing, Heating & Air (owner Amanda Mahaffey) in ACHR News | Trade press, owner quote | Unsold-estimate follow-up | See [hvac.md H5](hvac.md#1-owner-voice-evidence) | [ACHR News](https://www.achrnews.com/articles/164632-from-surviving-to-thriving-lessons-from-over-1-000-contractors) |

Supporting facts (not owner voice):

- Plumbing callers reach a person about **74%** of the time (a secondary reading of Invoca 2026, [Stealth Agents](https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026), secondary; Invoca's own text only gives a 32–74% range).
- Home services missed **14%** of calls in CallRail's 2025 benchmark (1.1M leads); CallRail says "up to 85%" of unanswered callers don't call back (vendor-biased; [CallRail](https://www.callrail.com/blog/callrail-releases-benchmark-report)). Our model uses 50% [assumption] instead.
- **81%** of 2,300+ US homeowners had a home-repair emergency in the past year; blocked or overflowing toilets were 26% (HomeServe 2025, which sells home-repair plans, vendor-biased; reported by Plumber magazine, L4).
- Google search-ad leads for plumbing cost **$129.02** each (LocaliQ, Apr 2024–Mar 2025, checked; [LocaliQ](https://localiq.com/blog/home-services-search-advertising-benchmarks/)).
- Average plumber visit **$341** (range $182–$501; [HomeAdvisor](https://www.homeadvisor.com/cost/plumbing/hire-a-plumber/), checked in FACT-CHECK row 15).

## 2. How often each pain appears

| Pain | Count | Sources | Cost to the owner |
|---|---|---|---|
| Phones: emergencies and after-hours calls nobody answers; owner always on call | 4 | L1, L2, L3, L4 | **$1,200–$3,030 a month** (400 calls [assumption] × 14–26% missed × 38% leads × 50% lost [assumption] × 45% booked × $250–$341; base recomputed with HomeAdvisor's $341 instead of the pack's $350 proxy; computed) |
| Finding and keeping plumbers | 4 | L2, L5, L6, L7 | Not modeled (gap G1) |
| Rising costs and cash flow | 2 | L5, L6 | Not modeled |
| Large-ticket estimates (water heater, repipe, sewer) not followed up | 2 | L6, L8 | **$620–$2,000 a month** (0.25–0.5 extra jobs × $2,500–$4,000, all assumption) |
| Marketing / business skills | 1 | L2 | Not modeled |
| Price-only buyers | 1 | L2 | Not modeled (gap G2) |
| Keeping customers (memberships) | 1 | L6 | **$110–$330 a month** (150 members [assumption]) |
| Office time | — | (inferred from L3) | **20–40 hours, $400–$1,000 a month** [assumption] |

## 3. Ranked pains

1. **Emergency and after-hours calls** (4; $1,200–$3,030 a month). The plumbing-specific pain: a burst pipe at 2 a.m. goes to whoever answers first [assumption: no source measures this; L4 states it as the norm].
2. **Finding and keeping plumbers** (4). Not solved by Trifecta (gap G1).
3. **Large-ticket estimates** (2; $620–$2,000 a month).
4. **Rising costs and cash flow** (2). Mostly outside a CRM; one-off invoice collection is gap G3.
5. **Memberships and repeat customers** (1; $110–$330 a month).

## 4. Solution design per pain

Status key as in [hvac.md](hvac.md#4-solution-design-per-pain): **Now** = core CRM (#1) with the plumbing pack (pipelines **Service calls**, **Job delivery** (its first stage, **Permit**, is for large jobs and comes after the sale, so it is not in **Large-ticket jobs**), **Large-ticket jobs**, **Maintenance memberships**, **Unsold estimates**; segments **Plan past its renewal date**, **Past customers without a plan**, **Septic customers**). **#n** = roadmap sub-project.

### P1. Emergency and after-hours calls

| Item | Design |
|---|---|
| What the owner sees | A text within a minute for every emergency ("Burst pipe, 14 Oak St, water shut off: yes, callback 555-…"), and a morning list of everything else, booked. |
| What the AI does | Discloses AI + recording. Triage script: leak, clog, no hot water, sewer backup; asks "Is the water shut off?" and, per the owner-approved script, may say "locate your main shut-off if it is safe to do so", nothing more. Pages the on-call plumber and confirms an arrival window only if the owner set that rule. Answers "how much?" with the approved trip or diagnostic fee, never a repair price. Gas smell: leave, call 911 from outside, end the call, text on-call, no transfer. |
| What gets automated | Emergency page to on-call; contact and deal on **Service calls** (**Now**); callback task; missed-call text-back (**on hold for counsel**). |
| Module / status | 3 AI + 2 inbox → **#3**; on-call routing rules → **#4**; dispatch stays in the FSM (**#10**). Deliverable now through the **Starter kit**. |
| Proof metric | Emergency calls answered after hours · time from call to on-call alert · jobs booked from calls the shop missed. |
| Pitch | "The 2 a.m. burst-pipe call gets answered and sent to your on-call plumber, not to the next name on Google." |

### P2. Large-ticket estimates

| Item | Design |
|---|---|
| What the owner sees | **Large-ticket jobs** pipeline (**Now**): water heater, repipe and sewer estimates with value and days open. |
| What the AI does | Drafts follow-ups with options and a financing link (no payment amounts without Reg Z disclosures). Answers "what's the difference between tank and tankless?" from owner-approved copy. |
| What gets automated | Follow-ups at 24 hours, 3 days, 7 days, then monthly; a "water heater installed 10+ years ago" segment for replacement offers (the pack has a **water_heater_install_year** field, and the core can save numeric and date segments **Now**; sending the offer needs #5 and marketing consent). |
| Module / status | Pipeline **Now**; sequences **#4/#5**; FSM estimate sync **#10**. |
| Proof metric | Large-ticket estimates followed up in 24 hours · re-engaged · sold after follow-up ($). |
| Pitch | "Your water-heater and repipe quotes get followed up until the customer says yes or no." |

### P3. Memberships

Same design as HVAC P5 ([hvac.md](hvac.md#p5-plan-renewals-and-repeat-customers)), with annual inspection and water-heater flush reminders. Proof: renewals due vs renewed; flushes booked.

### P4. Office time

Same design as HVAC P2. Proof: hours given back (counts × minutes [assumption, shown]).

## 5. The two-minute demo moment

1. **0:00–0:45.** The owner calls the test line: "Water's pouring through my kitchen ceiling." He hears the disclosure, "Is the water shut off?", the address question, and "I'm alerting our on-call plumber now." His phone (set as on-call) buzzes with the summary text.
2. **0:45–1:10.** He calls again: "How much do you charge to fix a leak?" He hears the approved trip fee and an offer to book, and no repair quote.
3. **1:10–1:40.** Screen share: the emergency contact on **Service calls** in Trifecta; a water-heater estimate on **Large-ticket jobs** with its follow-up dates.
4. **1:40–2:00.** "Every month you get the count: emergency calls answered after hours, and how fast your on-call got the alert."

Honest note: the voice part runs on the Starter-kit stack until #3 ships; automatic follow-ups need #4/#5.

## 6. Objections owners raise, with honest answers

| Objection | Honest answer |
|---|---|
| "We already have an answering service." (L1 shows owners shopping for one) | "Does it book, or just take messages? Does it page on-call with the address and whether the water is off? Run both for 14 days and compare the call logs." |
| "I'm not paying for leads I'd get anyway." | "Plumbing answers more calls than any other trade we measured (about 74%, secondary reading). If your log shows 95%+, don't buy this." |
| "I don't want AI telling people what to do with water or gas." | "It only says your approved script. For water: 'find your main shut-off if it's safe.' For gas: leave, call 911 from outside. You, your lawyer and your insurer sign off on the wording." |
| "I can't find plumbers to send." | "Then use it to book routine work further out and keep the emergencies. It doesn't hire anyone." |
| "Can you guarantee more jobs?" | "No. I guarantee calls that reach our line get answered. The jobs depend on your prices and crew." |
| "Customers just want a price on the phone." | "It gives your trip or diagnostic fee and books. It never quotes a repair it hasn't seen." |

## 7. What this pack does not fix

- Hiring (gap G1), material costs, one-off invoice collection (gap G3).
- **Evidence gap:** owner voice for plumbing is thin (8 sources, 4 plumbing-specific). Before scaling plumbing sales, run 10 owner interviews or re-run the r/Plumbing search when Brave allows it.

## Sources

All links are inline above.
