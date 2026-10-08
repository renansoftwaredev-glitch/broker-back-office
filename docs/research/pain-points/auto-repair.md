# Auto repair: pain → solution → proof

Research date: 2026-10-08. Part of [README.md](README.md). Base research: [../industries/job-estimate/auto-repair.md](../industries/job-estimate/auto-repair.md) (numbers corrected per [FACT-CHECK.md](../../offers/starter/FACT-CHECK.md); the missed-call line already uses the 50% callback assumption).

## How this was researched, and the limits

- **Owner voice** comes from the Ratchet+Wrench industry survey (trade press), PartsTech's survey of 752 shops (parts-ordering vendor), threads on the **AutoShopOwner.com** owners' forum (public threads open without login; moderator "premium" posts were not opened), and an operator quoted in Ratchet+Wrench.
- **Forum threads are old (2012–2018).** They show what owners said then, not current rates. The quotes below are short; where the fetch tool's rendering might be paraphrased, the line is marked "summary".
- **Not read:** the full 2025 and 2026 Ratchet+Wrench reports (the 2026 PDF exceeded our fetch size limit); iATN (members only); Reddit (r/AutoRepair, r/MechanicAdvice) is blocked for our fetch and search tools. Marchex did not disclose its sample.
- In this file "SMS" means text messaging; "shop system" means shop-management software (Tekmetric, Shopmonkey, Mitchell 1).
- Labels as in [hvac.md](hvac.md#how-this-was-researched-and-the-limits). Quotes are 15 words or fewer, one per source.

## 1. Owner-voice evidence

| # | Source | Type | Pains raised | Quote or summary | Link |
|---|---|---|---|---|---|
| A1 | 2024 Ratchet+Wrench Industry Survey (article Sept 9, 2024) | Trade-press survey (sample not stated in the article) | Biggest obstacle: **technician shortage 55%** (down from 2023), rising business costs 15%, access to repair information 8% | "the ability to find and employ auto technicians remains the biggest difficult obstacle" | [Ratchet+Wrench](https://ratchetandwrench.com/running-a-shop/operations/article/55138527/numbers-whats-keeping-shop-owners-awake-at-night) |
| A2 | PartsTech 2025 *State of General Auto Repair Shops* (752 shops, data late 2024; MOTOR, Jul 1, 2025) | Vendor-biased (parts-ordering platform) | Biggest challenge: tech shortage 31% + lack of candidates 7%; training for complex vehicles 20%; parts shortages 15%; repair data 13%; EVs 12%. Only 3% list staff retention as a goal. Digitally approved estimates average 50% higher | Summary: tech shortage is the most-cited biggest challenge (31%) | [MOTOR](https://www.motor.com/2025/07/the-state-of-auto-repair-by-the-numbers/) |
| A3 | AutoShopOwner.com, "Follow Up On Unsold Work" (Jul 2012) | Owner voice (forum); stale | Declined work not followed up; owners call, keep a separate calendar, prefer text over email | "Call call call." (LinconlnAutoRepair) | [thread](https://www.autoshopowner.com/forums/topic/7563-follow-up-on-unsold-work) |
| A4 | AutoShopOwner.com, "Bringing Back Lost Customers" (Mar 2017) | Owner voice; stale | Lost customers; generic reminders (postcards, emails at 5/30/90 days) bring little back; personal calls for regulars | "This yields very little return" (ScottSpec, on mass reminders) | [thread](https://autoshopowner.com/forums/topic/11819-bringing-back-lost-customers) |
| A5 | AutoShopOwner.com, "I Think I Am Finally Done With Phone Shoppers" (Oct 2014) | Owner voice; stale | Phone time lost to price shoppers; split views: stop phone quotes vs patient phone selling | Summary: one owner ends phone estimates; another says phone shoppers still sell work | [thread](https://www.autoshopowner.com/forums/topic/9710-i-think-i-am-finally-done-with-phone-shoppers/) |
| A6 | AutoShopOwner.com, "Price Shoppers And Under-Cutters" (Nov 2014) | Owner voice; stale | Discount competitors; phone quotes; premium shops defending price | Summary (Bob K, Keene Automotive): stopped phone quotes, asks for the appointment instead | [thread](https://autoshopowner.com/forums/topic/9749-price-shoppers-and-under-cutters) |
| A7 | AutoShopOwner.com, "Where To Find Mid Level Techs" (Jul 2018) | Owner voice; stale | Hiring | "literally cannot find anybody" (OTPAuto) | [thread](https://www.autoshopowner.com/forums/topic/13701-where-to-find-mid-level-techs/) |
| A8 | Ratchet+Wrench, "Answering the Call" (Apr 18, 2024): Todd Hayes, COO, Adams Automotive (8 Texas shops, $43M) | Operator voice via trade press | Phone handling decides the sale; advisors say "no" (e.g., refusing a 4:45 p.m. drop-off) or answer in jargon | Phone handling "determines whether or not they'll buy from you" | [Ratchet+Wrench](https://ratchetandwrench.com/running-a-shop/shop-customers/article/55017675/answering-the-call) |

Supporting facts (not owner voice):

- Up to 21% of automotive service calls go unanswered; major operators ~11–14%; ≤10% is healthy (Marchex, vendor-biased, sample undisclosed; in the pack).
- Dealership service departments: 22.4% of promised callbacks never happen; hang-ups 2.5%; more than 60% of calls are routine questions (CallRevu, 88M dealer calls, H1 2026, vendor-biased; [Ratchet+Wrench](https://www.ratchetandwrench.com/news/researchreports/article/55396841/callrevu-releases-mid-year-2026-benchmark-report-3-takeaways-for-auto-shop-owners-can-take-to-reduce-hangups-and-increase-revenue)). Dealer data, not independents.
- "~75% of afternoon calls are status requests" appears on vendor sites without a source; the dealer-software article checked ([Kimoby](https://www.kimoby.com/blog/your-phone-is-losing-you-money)) does not support it. **Do not use.**
- Median repair order ~$650, average ~$704 (Tekmetric via search summary, not independently verified; in the pack).

## 2. How often each pain appears

| Pain | Count | Sources | Cost to the owner |
|---|---|---|---|
| Finding and keeping technicians | 3 | A1, A2, A7 | Not modeled (gap G1) |
| Phone calls: handling, missed calls, phone shoppers | 3 | A5, A6, A8 | **$1,720–$2,960 a month** (400 calls [assumption] × 11–14% missed (Marchex, vendor) × 30% opportunities [assumption] × 50% go elsewhere [assumption] × 40–50% booked [assumption] × $650–$704 ARO; computed) |
| Price shoppers and undercutting competitors | 2 | A5, A6 | Not modeled (gap G2) |
| Rising costs and parts | 2 | A1, A2 | Not modeled (G4, outside a CRM) |
| Repair information, training, complex vehicles | 2 | A1, A2 | Outside a CRM |
| Declined work not followed up | 1 | A3 | **$600–$1,200 a month** (2–4 jobs [assumption] × $300 [assumption]; computed) |
| Lost customers; generic reminders don't work | 1 | A4 | **$1,300–$2,110 a month** (2–3 returning customers [assumption] × ARO; computed) |

## 3. Ranked pains

1. **Technicians** (3). Gap G1. The most-cited pain in every survey.
2. **Phone calls** (3; $1,720–$2,960 a month). Answering during the morning rush and handling "how much?" without giving away a quote.
3. **Price shoppers** (2). Partly G2 (option-based estimates).
4. **Rising costs and parts** (2). Outside a CRM.
5. **Repair information and training** (2). Outside a CRM.
6. **Declined work** (1; $600–$1,200, assumption-based). Digitally approved estimates average 50% higher (A2, vendor), so the digital approval link matters.
7. **Lost customers** (1; $1,300–$2,110). **Owners report that mass reminders yield little (A4).** Design reminders around a specific vehicle and a specific due service, not postcards.

## 4. Solution design per pain

Status key: **Now** = the job/estimate base pack in the core CRM (#1): **Sales** and **Job delivery** pipelines; segments **Past customers 12+ months**, **Repeat customers**, **Served, review not requested**. **No auto overlay is built yet**; the vehicle record needs custom objects (**#4**). Shop-system sync: Shopmonkey's API is public and self-serve; Tekmetric is partner-gated (2–3 weeks approval); Mitchell 1 unverified (**#10**).

### P1. Calls during the rush (and "is my car ready?")

| Item | Design |
|---|---|
| What the owner sees | Calls answered by AI while advisors were busy; appointments booked; status questions answered; each caller on **Sales** with a summary. |
| What the AI does | Disclosure; books drop-offs (never refuses a reasonable time the shop allows, the A8 failure); answers "is my car ready?" from the repair order once synced, otherwise takes the question and texts the advisor; answers hours, loaner and towing questions. |
| What gets automated | Contact and card, summary text to the advisor, callback task, "ready for pickup" text when the RO status changes. |
| Module / status | **#3**; RO status → **#10** (Shopmonkey first); booking → **#8**. Starter kit today (answering and booking only, no RO lookups). |
| Proof metric | Calls answered that nobody could pick up · appointments booked from them · status calls answered without an advisor. |
| Pitch | "Every call gets answered, including 'is my car ready?'" |

### P2. Phone shoppers asking "how much?"

| Item | Design |
|---|---|
| What the owner sees | Price-question calls and how many turned into booked inspections. |
| What the AI does | Never quotes a repair (A6 owners: phone quotes are rarely accurate). Gives only owner-approved fixed prices (oil change, diagnostic fee), explains why the car needs to be seen, offers the next two drop-off times. Courteous with every shopper (A5: some shops sell a lot this way). |
| What gets automated | Booking, confirmation, inspection link after check-in. |
| Module / status | **#3**; approved price list in pack settings (**#1 Now** as a field set, enforcement **#3**). |
| Proof metric | Price-question calls → booked inspections (%). |
| Pitch | "Shoppers get a straight answer and an appointment, not a guess over the phone." |

### P3. Declined work

| Item | Design |
|---|---|
| What the owner sees | A **Declined / Deferred Work** list per vehicle with amount and next reminder (stages from the industry file; configured on the **Sales** pipeline **Now** until the overlay exists). |
| What the AI does | Writes a vehicle-specific text ("Your rear brakes were at 3 mm in March") with the inspection photo link; books. |
| What gets automated | Reminders at 7, 30 and 90 days; stop on reply or booking. |
| Module / status | Pipeline **Now**; vehicle object **#4**; sequences **#4/#5**; declined lines from the shop system **#10** (CSV until then). |
| Proof metric | Declined jobs followed up · rebooked · $ of declined work sold. |
| Pitch | "Work the customer said 'not today' to gets a reminder at 7, 30 and 90 days." |

### P4. Service due and lapsed customers

| Item | Design |
|---|---|
| What the owner sees | Vehicles due by date or mileage; customers not seen in 6, 12, 18 months. |
| What the AI does | Writes a reminder naming the vehicle and the due service; books. |
| What gets automated | Due-service reminders (informational) and win-back offers (**marketing consent** needed). |
| Module / status | Segment **Past customers 12+ months** **Now**; vehicle due dates **#4**; campaigns **#5**. |
| Proof metric | Due-service reminders → bookings; lapsed customers back. Compare against the owner's current postcard response (A4). |
| Pitch | "Customers get reminded about their car's next service, not a generic coupon." |

### P5. Estimate approval by text

| Item | Design |
|---|---|
| What the owner sees | Estimates sent, approved, partially approved; an approval log per RO. |
| What the AI does | Sends the advisor's estimate link; records the customer's explicit "approve" reply; treats silence or "maybe" as not approved. |
| What gets automated | Approval log stored with the RO (California authorization record). |
| Module / status | Usually done in the shop system (Tekmetric, Shopmonkey); Trifecta records it only when the shop has no digital approval (**#4/#10**). |
| Proof metric | Estimates approved within the visit. |
| Pitch | "Customers approve work by text, and you keep the record." |

## 5. The two-minute demo moment

1. **0:00–0:40.** The owner calls the test line at "8:10 a.m.": "Can I drop my Camry off today? The brakes are grinding." He hears the disclosure, questions (year, mileage, symptom), and a drop-off slot booked.
2. **0:40–1:05.** He calls again: "How much for front brakes on a 2019 Camry?" He hears: "I can't quote a repair without an inspection; our brake inspection is [approved price], and I have 10 a.m. or 1 p.m."
3. **1:05–1:40.** Screen share: the contact on **Sales** with the summary; then a declined-work list with 7/30/90-day reminders and a sample vehicle-specific text.
4. **1:40–2:00.** "Each month you see calls answered that nobody could pick up, and dollars of declined work sold after a reminder."

Honest note: RO status lookups need #10 (Shopmonkey first; Tekmetric approval takes weeks); the vehicle record needs #4.

## 6. Objections owners raise, with honest answers

| Objection | Honest answer |
|---|---|
| "I can't find techs; I don't need more cars." | "True, this doesn't hire (55% of owners name techs the top obstacle, R+W 2024). It books work further out and keeps the high-value jobs, and stops your advisors from losing the morning to the phone." |
| "Reminders don't work." | "Mass postcards often don't (owners said so on AutoShopOwner). These name the car and the service due. Judge it on bookings from the first 200 reminders." |
| "AI will quote the wrong price." | "It never quotes repairs. Only the fixed prices you approve." |
| "Steer already does my texting and reviews." | "Steer Essentials is $479 a month. Our Growth tier is priced near it and adds AI answering. If you keep Steer, we connect instead of replacing." |
| "Does it work with Tekmetric / Shopmonkey / Mitchell 1?" | "Shopmonkey: yes, open API. Tekmetric: partner approval takes 2–3 weeks. Mitchell 1: not verified. Until then we work from your exports." |
| "Guarantee more car count?" | "No. I guarantee calls that reach our line get answered and declined work gets followed up." (FTC Air AI case.) |
| "Too expensive." | "At a ~$650 median repair order, about two repair orders a month cover the $697 Growth tier at a 50% margin." [computed: 697 ÷ (650 × 0.5) = 2.1; margin is an assumption] |

## 7. Compliance flags that change the solution

- **California B&P 9884.9 (BAR):** written estimate and authorization before work; further authorization for added work; estimates show the BAR registration number. The AI records explicit approvals only; silence is never consent. **Other states' repair-authorization laws were not researched.**
- **TCPA / CTIA:** service reminders are informational; specials and win-back offers need marketing consent. Missed-call text-back stays on hold pending counsel (FACT-CHECK "Still open"). Quiet hours per state (FACT-CHECK row 65).
- **No card numbers by voice or chat;** pay links only (PCI).
- **FTC reviews rule:** ask every customer.
- **Recording disclosure** at the start of every call (all-party states).

## 8. What this pack does not fix

- **Technicians** (gap G1; +3 sources: A1, A2, A7).
- **Price shoppers** (gap G2; +2 sources: A5, A6): good / better / best estimates would help; not planned.
- **Parts costs, repair information, EV training** (outside a CRM).
- **Evidence gaps:** forum evidence is 2012–2018; no current independent missed-call rate for independent shops; full R+W 2025/2026 reports not read. Interview 10 shop owners.

## Sources

All links are inline above. Pack sources: [Marchex](https://www.marchex.com/up-to-21-percent-of-automotive-service-customer-calls-go-unanswered-creating-significant-revenue-leakage/) (vendor); [Tekmetric](https://www.tekmetric.com/post/the-numbers-that-drive-auto-repair-shop-performance) (vendor); [Steer pricing](https://steer.io/pricing); [Shopmonkey API](https://supergood.ai/docs/shopmonkey-api).
