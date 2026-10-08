# Roofing: pain → solution → proof

Research date: 2026-10-07. Part of [README.md](README.md). Base research: [../industries/job-estimate/roofing.md](../industries/job-estimate/roofing.md).

## How this was researched, and the limits

- Owner voice comes from the RoofersCoffeeShop contractor forum (open to our fetch tool), a trade-press contractor survey (Roofing Contractor), an industry survey run by RoofersCoffeeShop, and vendor reports (ServiceTitan, JobNimbus, RoofLink, Roofr).
- **r/Roofing could not be searched**: Reddit blocks our fetch tool, and Brave rate-limited us before the roofing search ran. RoofingTalk is behind a bot paywall (TollBit) and was not opened.
- The two RoofersCoffeeShop forum threads that matched are **old (2009 and 2014)**. They are shown because they match the 2024–2026 surveys, but they are marked old and are not used for ranking on their own.
- Labels as in [hvac.md](hvac.md#how-this-was-researched-and-the-limits). Quotes are 15 words or fewer.

## 1. Owner-voice evidence

| # | Source | Type | Pains raised | Quote or summary | Link |
|---|---|---|---|---|---|
| R1 | Roofing Contractor, 2025 State of the Roofing Industry (myCLEARopinion survey, fall 2024; sample size not published) | Trade-press survey (verified text) | Residential top challenges: economy / inflation **57%**, material costs **47%**, lack of qualified workers **38%**, **low-ball pricing 35%**. Commercial: lack of qualified workers **61%** | "Low-ball pricing: 35%" (residential) | [Roofing Contractor](https://www.roofingcontractor.com/articles/100416-2025-state-of-the-roofing-industry-report) |
| R2 | ServiceTitan, Exterior Trades report 2025 (1,000+ exterior contractors) | Vendor-biased | Material prices **64%**, labor shortage **58%**, labor and overhead costs **53%** | — | [ServiceTitan](https://www.servicetitan.com/guides/exterior-trades-report-2025) |
| R3 | RoofersCoffeeShop 2025 Roofing Industry Trends survey (200+ responses, 36 states, May–Sep 2025; sponsored by QXO, a distributor) | Industry survey | Recruitment and retention (interest rose from 78% to 96%); insurance work shrinking | "Claims are down 35-40% across the country." | [RoofersCoffeeShop](https://www.rooferscoffeeshop.com/post/whats-driving-roofers-in-2025) |
| R4 | RoofLink 2026 Roofing Sales Report, cited by RoofersCoffeeShop, Sep 17, 2026 | Vendor-biased (secondary) | Slow estimates; first visit rarely closes | "43% of roofing companies take two to five days to deliver an estimate"; the report also says only 8% of deals close at the first sit | [RoofersCoffeeShop](https://www.rooferscoffeeshop.com/post/strategies-to-build-a-stronger-roofing-lead-pipeline) |
| R5 | JobNimbus Peak Performance 2025 (owners were 53% of respondents), reported by Roofing Contractor | Vendor-biased | Owner wears every hat; referrals drive leads | Owners handle office management (66%), sales management (70%), production (63%); 91% call referrals their top source | [Roofing Contractor](https://www.roofingcontractor.com/articles/100506-roofings-crystal-ball-new-jobnimbus-report-predicts-whats-next) |
| R6 | RoofersCoffeeShop forum, "Why Is The Roofing Trade So Tough?" (**old: July 2014**) | Owner voice (forum) | Help; low-ball competitors; free estimates | Jim B: "the lack of competent responsible help"; Willie: "Free estimates are a major problem" | [thread](https://www.rooferscoffeeshop.com/forum/topic/why-is-the-roofing-trade-so-tough) |
| R7 | RoofersCoffeeShop forum, "Insurance Supplements" (**old: March 2009**) | Owner voice (forum) | Storm paperwork; disorganized claims | robert: "i get tired of doing all the paper work after a storm" | [thread](https://www.rooferscoffeeshop.com/forum/topic/insurance-supplements) |

Supporting facts (homeowner side and lead costs):

- Roofing has the highest Google search-ad lead cost in home services: **$228.15**, with a **3.70%** click-to-lead rate (LocaliQ, 3,211 campaigns, Apr 2024–Mar 2025, checked; [LocaliQ](https://localiq.com/blog/home-services-search-advertising-benchmarks/)).
- "74% of homeowners say responsiveness and communication matter more than price" (Roofr 2026 Homeowner Survey, sample not disclosed, vendor-biased; [Roofr](https://roofr.com/blog/roofing-sales-metrics-to-track)).
- 67% of homeowners call online reviews extremely or very important; 78% are more likely to call a roofer with transparent pricing online (Roofing Contractor 2025 homeowner survey; [Roofing Contractor](https://www.roofingcontractor.com/articles/100441-5-things-roofing-contractors-want-to-know-about-rcs-homeowner-survey)). The 2026 edition puts the pricing figure at 65% ([Roofing Contractor 2026](https://www.roofingcontractor.com/articles/101774-homeowners-survey-the-roofing-customers-journey-in-2026)).
- Average roof replacement $9,605 (HomeAdvisor via Search Sherpa) vs ~$21,050 (Fixr): sources conflict; the model uses $9,605.

## 2. How often each pain appears

| Pain | Count | Sources | Cost to the owner |
|---|---|---|---|
| Finding and keeping crews | 4 | R1, R2, R3, R6 (old) | Not modeled (gap G1) |
| Price pressure: rising material costs and low-ball competitors | 3 | R1, R2, R6 (old) | Not modeled (outside a CRM; gap G2 for option-based estimates) |
| Slow estimates and weak follow-up | 1 owner-side (R4) + 1 homeowner-side (Roofr) | R4 | **Speed to lead $2,400–$4,800** and **proposal follow-up $1,920–$3,840 a month** (0.25–0.5 and 0.2–0.4 extra signed jobs [assumption] × $9,605; computed) |
| Insurance-claim paperwork and fewer claims | 2 | R3, R7 (old) | Not modeled; no supplement-dollar statistic found |
| Owner wears every hat | 2 | R5, R7 (old) | **20–40 office hours, $400–$1,000 a month** [assumption] |
| Free estimates that go nowhere | 1 | R6 (old) | Not modeled |

## 3. Ranked pains

1. **Finding and keeping crews** (4). Not solved by Trifecta (gap G1).
2. **Price pressure** (3). Material costs are outside a CRM. Low-ball competition is partly answered by faster, clearer estimates with options (gap G2).
3. **Slow estimates and follow-up** (owner count low, money highest: up to $8,640 a month combined in the base case). The pain owners may not name but the numbers point to: 43% take 2–5 days to deliver an estimate (vendor), and 8% close at the first visit (vendor).
4. **Insurance-claim paperwork and status calls** (2).
5. **Owner wears every hat** (2; 20–40 hours a month [assumption]).

## 4. Solution design per pain

Status key: **Now** = core CRM (#1) with the roofing pack (pipelines **Retail sales**, **Production**, **Insurance claim**; segments **Storm leads**, **Insurance claims in progress**, **Past customers 2+ years**; fields for date of loss, carrier, claim number, adjuster, deductible, supplement amount; compliance flags for the deductible-rebate ban, storm-outreach consent and door-to-door cancellation forms). **#n** = roadmap sub-project.

### P1. Slow first response on $228 leads, and storm-day surges

| Item | Design |
|---|---|
| What the owner sees | Every new lead with "minutes to first reply" next to it, and inspections booked on the calendar. On storm days, a running count of calls answered. |
| What the AI does | Answers calls and web forms within a minute. Collects address, damage type, date of loss, carrier. Books a free inspection. Never promises claim approval or what insurance pays; never offers to cover a deductible. |
| What gets automated | Instant reply to forms; inspection reminder to homeowner and crew; storm leads tagged into **Storm leads** (**Now**). Outbound storm texts go **only** to contacts with recorded consent (TCPA). |
| Module / status | 3 AI + 2 inbox → **#3**; forms → **#7**; booking → **#8**. Pipeline and segment **Now**. Deliverable now through the **Starter kit**. |
| Proof metric | Median minutes to first reply · % of leads answered under 5 minutes · inspections booked within 24 hours of the lead · storm-day calls answered. |
| Pitch | "You paid about $228 for that lead. It gets an answer in under a minute, even on storm day." |

### P2. Proposals not followed up

| Item | Design |
|---|---|
| What the owner sees | **Retail sales** pipeline (**Now**): every proposal at **Proposal Sent** or **Follow-Up**, its value and days open. |
| What the AI does | Drafts short follow-ups that answer the homeowner's stated concern (price, timing, materials); offers financing links without payment amounts unless Reg Z disclosures are attached. |
| What gets automated | Follow-ups at 48 hours, 5 days, 14 days, then monthly; stop on reply; lost-reason capture. |
| Module / status | Pipeline **Now**; sequences **#4/#5**; proposal view tracking and option pages are **not planned** (gap G2). |
| Proof metric | Proposals followed up within 48 hours · proposals re-engaged · signed after a follow-up ($). |
| Pitch | "Most roofs don't sell at the first visit. Every proposal gets followed up until you hear yes or no." |

### P3. Insurance-claim status calls and paperwork

| Item | Design |
|---|---|
| What the owner sees | **Insurance claim** pipeline (**Now**) with claim number, carrier, adjuster and meeting date on each card. |
| What the AI does | Answers "where's my claim?" from the card's stage. Reminds the homeowner and the crew of the adjuster meeting. Sends the claim-authorization form. Never says the claim will be approved. |
| What gets automated | A plain-language update to the homeowner at each stage change (claim filed, adjuster meeting, scope received, supplement submitted, approved, production scheduled). |
| Module / status | Pipeline and fields **Now**; stage-change updates **#4**; forms **#7**; reminders **#5/#8**; AccuLynx / JobNimbus / Roofr sync **#10** (JobNimbus API needs its ~$550/mo tier; AccuLynx has no custom fields). |
| Proof metric | Status updates sent without staff · adjuster meetings with reminders sent · days from claim filed to contract signed. |
| Pitch | "Homeowners get claim updates by text, so they stop calling your office to ask." |

### P4. Reviews and referrals

| Item | Design |
|---|---|
| What the owner sees | Review requests sent and new reviews per month; referral leads by source. |
| What the AI does | Sends the same review and referral ask to every finished job (FTC rule: no gating, no incentives tied to positive reviews). |
| What gets automated | Ask after **Paid** in **Production**; reminder once; **Past customers 2+ years** segment for check-ins (**Now**). |
| Module / status | **#5**. |
| Proof metric | Review requests sent · new reviews · referral leads. |
| Pitch | "Every finished roof asks for a review and a referral, the same way, every time." |

### P5. Owner wears every hat

Same design as HVAC P2 ([hvac.md](hvac.md#p2-owner-overload-and-admin)). Proof: hours given back (counts × minutes [assumption, shown]).

## 5. The two-minute demo moment

1. **0:00–0:40.** The owner calls the test line: "We had hail last night. I think my roof's damaged." He hears the disclosure, then questions about the address, date of loss and insurer, and a booked free inspection.
2. **0:40–1:00.** He asks: "Can you cover my deductible?" He hears a polite no ("we can't do that"; waiving or rebating deductibles is banned in several states, including Texas and Colorado), and the inspection stays booked.
3. **1:00–1:40.** Screen share: the card on **Insurance claim** with date of loss and carrier filled in, and the text the homeowner will get when the claim moves to **Adjuster Meeting**.
4. **1:40–2:00.** A **Retail sales** card at **Proposal Sent** with its follow-up dates. "Your monthly report shows minutes to first reply and proposals followed up."

Honest note: voice runs on the Starter-kit stack until #3 ships; stage-change texts need #4.

## 6. Objections owners raise, with honest answers

| Objection | Honest answer |
|---|---|
| "My work comes from referrals, not ads." (91% name referrals, R5) | "Then the review and referral ask matters most, and every paid lead you do buy should get answered in a minute." |
| "Homeowners ghost after the inspection." | "That's what the follow-up schedule is for. Only 8% close at the first sit (RoofLink, vendor). We'll measure your own number." |
| "Can it text everyone in the storm zone?" | "No. Only people who gave consent. TCPA class actions nearly doubled in the first half of 2025, and storm texting is a common target." |
| "Will it work with AccuLynx / JobNimbus / Roofr?" | "Partly. JobNimbus's API needs its ~$550/mo tier; AccuLynx's is limited; Roofr connects through Zapier. Until then we export and import by CSV." |
| "My problem is crews and material prices." | "Agreed, and this doesn't fix either. It saves the leads you already pay for and the office hours spent on updates." |
| "Guarantee me jobs?" | "No. I guarantee reply times and calls answered. Signing roofs depends on your price and your crew." |

## 7. What this pack does not fix

- Crews and labor (gap G1), material costs.
- Supplement preparation (Xactimate line items, photos, code citations): no planned feature; the pipeline only tracks status (gap G5).
- **Evidence gap:** no 2024+ roofer forum quotes; r/Roofing was not reachable. Re-run when Brave allows, or interview 10 roofers.

## Sources

All links are inline above. Compliance basis: [../industries/job-estimate/roofing.md §10](../industries/job-estimate/roofing.md); [TCPAWorld](https://tcpaworld.com/2025/07/25/midyear-litigation-report-tcpa-class-actions-up-staggering-95-2-from-2024-previously-the-highest-year-on-record/).
