# Restaurants: pain → solution → proof

Research date: 2026-10-08. Part of [README.md](README.md). Base research: [../industries/hospitality-retail/restaurant.md](../industries/hospitality-retail/restaurant.md) (numbers corrected per [FACT-CHECK.md](../../offers/starter/FACT-CHECK.md)). Costs are **gross sales** unless marked; independent restaurants run on thin margins (4–6% per the owner testimony below; 3–10% by segment in the pack).

## How this was researched, and the limits

- **Owner voice** comes from the National Restaurant Association (NRA) 2026 State of the Industry and its May 2026 delivery survey of 830 operators (association, both verified), Toast's 2026 operator survey (POS vendor), and **sworn testimony by an independent owner** to the House Small Business Committee (April 2026).
- **Phone and catering pains have no owner-voice source.** Every missed-call figure comes from AI phone vendors (Revmo, Maple). The matrix's #1 pain (missed phone orders) is therefore vendor-evidenced only.
- **Blocked:** Toast's blog (HTTP 403; its survey was read as a search snippet), ezCater's press release on Business Wire (403; read via FSR Magazine), Reddit r/restaurantowners and r/KitchenConfidential (blocked for our fetch and search tools).
- Labels as in [hvac.md](hvac.md#how-this-was-researched-and-the-limits). Quotes are 15 words or fewer, one per source.

## 1. Owner-voice evidence

| # | Source | Type | Pains raised | Quote or summary | Link |
|---|---|---|---|---|---|
| RS1 | NRA 2026 State of the Restaurant Industry (Feb 2026) | Verified (association) | **42% not profitable in 2025**; 60% saw lower traffic; 9 in 10 cite food, labor, insurance, energy and swipe-fee costs; ~30% feel they lag in technology | "42% of operators said their restaurants were not profitable in 2025" | [NRA](https://restaurant.org/education-and-resources/resource-library/report-sales-to-hit-$1-55t-in-2026-despite-challenging-business-environment/) |
| RS2 | NRA Restaurant Delivery Survey, May 2026, 830 responses (in NRA comments to the FTC, May 18, 2026) | Verified (association) | **47% of full-service and 43% of limited-service operators make no profit on third-party delivery orders**; two in three pay 15–29.9% per order; 83% (LSR) and 66% (FSR) charge more on the apps | Operators "do not make a profit on third-party delivery orders" | [NRA (PDF)](https://restaurant.org/getmedia/f925bcf1-9195-401d-9a1f-341e0e1e5b31/National-Restaurant-Association-Comments-FTC-Online-Food-Delivery-05182026.pdf) |
| RS3 | Rosa Thurnher, owner of El Ponce (Atlanta) and Independent Restaurant Coalition board member, testimony to the House Small Business Committee, Apr 21, 2026 | Owner voice (sworn testimony) | Delivery is ~20% of her business and the least profitable part; **no access to delivery customers' data**; costs up 35%+ in a few years; margins 4–6% | "I cannot market to delivery customers, build loyalty or invite them back" | [House testimony (PDF)](https://democrats-smallbusiness.house.gov/UploadedFiles/04-21-26_Ms._Rosa_Thurnher_Testimony.pdf) |
| RS4 | Toast "Voice of the Restaurant Industry 2026", 676 operators | Vendor-biased (POS); **search snippet only (page 403)** | Top-3 challenges: inflation 27%, **hiring 22%**, guest traffic 15%, managing finances 15%; top goal: improve profitability 37% | Summary: inflation and hiring are the top two challenges | [Toast](https://pos.toasttab.com/blog/data/voice-of-the-restaurant-industry-2026) |

Supporting facts (not owner voice):

- **Phones (vendor data only):** restaurants miss 33% of calls at peak; 68% of calls arrive in the lunch and dinner rushes; reasons: reservations 38%, hours and directions 22%, menu 15%, takeout orders 12%, events and large parties 7% (Maple, 1.2M calls at 1,000+ US restaurants, Dec 2023–Nov 2025, vendor-biased; [Maple](https://maple.inc/blog/the-state-of-restaurant-phone-communication-insights-from-1-million-calls)). QSR misses ~40%, fast casual ~25%, full service 7–9% (Revmo, vendor-biased, in the pack).
- **Regulars:** up to 50% of orders come from 7% of guests (Resy / Toast Regulars Report 2026, vendor-biased, in the pack).
- **Catering:** restaurants with catering programs grew revenue 5.1% vs 3.3% (2023→2024); average business order **$420**, 25 people (ezCater, 2,300+ respondents incl. 669 operators, vendor-biased; [FSR Magazine](https://www.fsrmagazine.com/industry-news/ezcater-report-workplace-food-becomes-significant-revenue-source)).
- Independent restaurant locations fell 2.3% (about 9,500) in 2025 (Technomic via Nation's Restaurant News, cited in RS3; secondary).

## 2. How often each pain appears

| Pain | Count | Sources | Cost to the owner |
|---|---|---|---|
| Rising costs and thin margins | 3 | RS1, RS3, RS4 | Not modeled (gap G4, outside a CRM) |
| Fewer guests (traffic) | 2 | RS1, RS4 | **Win-back $500–$1,050 a month** (1,000 lapsed [assumption] × 2–3% [assumption] × $25–$35 check [assumption]; computed) + **loyalty $290–$800** (Toast return-rate data, vendor; computed) |
| Delivery apps: fees and no customer relationship | 2 | RS2, RS3 | **Third-party → direct: $80–$350 a month** in saved commission (400 app orders [assumption] × 5–10% moved [assumption] × order × 15–25% commission; computed). The data-ownership part is new gap V3 |
| Hiring | 2 | RS1 (labor costs), RS4 | Not modeled (gap G1) |
| Calls missed during the rush | 0 (vendor data only) | — | **$680–$2,200 a month gross sales** (600 calls [assumption] × 15–25% missed (Revmo, vendor) × 60% actionable (vendor) × 50–70% completed [assumption] × $25–$35 [assumption]; computed) |
| Catering inquiries not followed up | 0 | — | **$500–$1,600 a month** in the pack (1–2 orders × $500–$800, both assumptions). With ezCater's $420 average order: **$420–$840** [computed; vendor input]. Use the lower figure until the restaurant gives its own |

## 3. Ranked pains

1. **Costs and margins** (3). Outside a CRM. What follows from it for Trifecta: price for fast payback, and show the tools it replaces.
2. **Fewer guests** (2; $790–$1,850 a month combined for loyalty and win-back, assumption-based). Regulars carry the business (Resy / Toast).
3. **Delivery apps own the customer** (2; $80–$350 commission saved). The owner's own words point at the gap: she cannot market to app customers (RS3).
4. **Hiring** (2; G1).
5. **Missed calls in the rush** (0 owner sources; $680–$2,200 gross sales). Vendor-evidenced only; prove it with the restaurant's own call log before pitching.
6. **Catering follow-up** (0; $420–$840 with the vendor average order).

## 4. Solution design per pain

Status key: **Now** = the visit base pack in the core CRM (#1): **Catering, events and special orders** pipeline; segments **Regulars**, **VIPs**, **At risk**, **One-time guests**, **No visit in 90+ days**, **Not in the loyalty program**; flags `quiet_hours`, `a2p_10dlc_shaft_age_gate`, `pci_no_card_data`, `loyalty_privacy_notice`. No restaurant overlay is built yet. POS data: Square and Clover are self-serve OAuth; Toast is partner-gated, its CRM API is retired and it has no loyalty scope (**#10**). Reservations stay in OpenTable / Resy / Tock / SevenRooms.

### P1. Fewer guests: regulars drifting away

| Item | Design |
|---|---|
| What the owner sees | Segments **Regulars**, **At risk** (overdue vs their own cadence) and **No visit in 90+ days** (Now), with each guest's visit count and last visit from the POS. |
| What the AI does | Writes the "we miss you" or birthday message in the restaurant's voice; answers replies; books a table through the reservation link. Suppresses guests with a complaint flag and routes them to the manager. |
| What gets automated | At-risk and win-back sends (marketing consent; alcohol offers only to age-verified contacts); loyalty enrollment at checkout or by QR. |
| Module / status | Segments **Now**; POS visits **#10** (Square / Clover first); campaigns **#5**; loyalty sign-up forms **#7**. |
| Proof metric | At-risk guests who came back within 30 days (POS-matched) · loyalty enrollments · repeat-guest %. |
| Pitch | "Regulars who stop coming get noticed and invited back." |

### P2. Delivery apps own the customer

| Item | Design |
|---|---|
| What the owner sees | App customers converted to direct: QR sign-ups from bag inserts, first direct orders, commission saved. |
| What the AI does | Welcomes a new sign-up, sends a first-direct-order offer and the restaurant's own ordering link. |
| What gets automated | Bag-insert QR → opt-in form (with consent and age gate) → welcome → first-order offer → regular-guest journey. |
| Module / status | Forms **#7**; campaigns **#5**; direct ordering stays in the POS's online ordering (Square, Toast, ChowNow), linked via **#10**. **The insert-to-opt-in flow and its reporting are not described in any sub-project (new gap V3).** |
| Proof metric | Sign-ups from inserts · first direct orders · estimated commission saved (orders × average order × their app commission). |
| Pitch | "Your delivery customers become your customers, with their permission." |

### P3. Calls missed during the rush

| Item | Design |
|---|---|
| What the owner sees | Calls answered by AI during service; reservations handed off, order links sent, catering inquiries captured; a nightly summary. |
| What the AI does | Answers with the AI disclosure; handles hours, directions, menu and allergen questions **only from the restaurant's approved statements**; texts the online-ordering link (never takes card numbers); sends the reservation link or books through the platform where an integration exists; captures catering and large-party requests; routes complaints to the manager. |
| What gets automated | Contact creation with consent captured, summary, catering card on **Catering, events and special orders** (Now). |
| Module / status | **#3**; POS menu and ordering link **#10**. Starter kit today (answering and links). |
| Proof metric | Calls answered during rushes that nobody could pick up · order links sent and orders placed from them (POS) · reservations from calls. Compare with the restaurant's own call log. |
| Pitch | "Every call gets answered during the rush, and nobody takes a card number over the phone." |

### P4. Catering inquiries

| Item | Design |
|---|---|
| What the owner sees | **Catering, events and special orders** (Now): New Inquiry → Details Collected → Quote Sent → Follow-Up → Deposit Paid → Confirmed, with value per order. |
| What the AI does | Replies in a minute; collects date, headcount, budget, address, dietary counts; sends the catering menu and a quote range the owner approved; follows up; sends the deposit link. |
| What gets automated | Instant reply, follow-ups at 24 hours and 3 days, deposit request, day-before confirmation, review and rebook ask. |
| Module / status | Pipeline **Now**; agents **#3**; sequences **#4/#5**; deposits **#9**. |
| Proof metric | Catering inquiries answered within 5 minutes · quotes sent · catering orders booked ($). |
| Pitch | "Catering inquiries get an instant reply and a follow-up, so the $420 office lunch doesn't go to the place down the street." |

## 5. The two-minute demo moment

1. **0:00–0:40.** The owner calls the test line at "6:45 p.m. Friday": "Do you have a table for six at 7:30?" The AI (disclosed) checks the reservation link or offers the waitlist link by text. He asks, "Can I also order two large pizzas for pickup?" and gets the ordering link by text.
2. **0:40–1:05.** He calls again: "Do you cater lunch for 40 people next Thursday?" The AI collects date, headcount, address and dietary needs, quotes the approved range and texts the catering menu and deposit link.
3. **1:05–1:40.** Screen share: the catering card on **Catering, events and special orders**; then the **At risk** segment with 63 regulars who haven't been in for twice their usual gap.
4. **1:40–2:00.** "Each month you see calls answered during service, catering booked and regulars who came back, matched to your POS."

Honest note: answering needs #3 or the Starter kit; POS matching needs #10 (Square and Clover first; Toast needs partner approval); deposits need #9.

## 6. Objections owners raise, with honest answers

| Objection | Honest answer |
|---|---|
| "My margins can't take another subscription." | "Fair: 42% of operators weren't profitable last year (NRA). The proposal lists the tools we replace and shows the break-even in orders; if it doesn't pay back fast, don't buy." |
| "Toast already does marketing and loyalty." | "Then compare. Toast's open API has no loyalty scope and its CRM API is retired, so we don't fight it; we add answering, catering follow-up and win-back." |
| "Callers want a person." | "It says it's an AI, answers in one ring and hands off to a manager on request. The comparison is a phone ringing out during the rush." |
| "Will it get allergies wrong?" | "It reads only your approved allergen statement and tells guests to confirm with staff. It never guarantees an item is safe." |
| "DoorDash is half my takeout." | "Keep it. We help the customers who find you there order direct next time, with their permission." |
| "Guarantee more sales?" | "No. I guarantee calls get answered and catering inquiries get a reply in minutes." (FTC Air AI case.) |
| "Too expensive." | "At a $420 catering order (ezCater average) and a 50% contribution margin, about three catering orders a month cover the $697 Growth tier. Use your own margin." [computed: 697 ÷ (420 × 0.5) = 3.3; the 50% margin is an assumption] |

## 7. Compliance flags that change the solution

- **PCI DSS:** the AI never hears, reads, records or transcribes a card number; pay links or a PCI-certified DTMF hand-off only. Card numbers in recordings pull the phone stack into PCI scope (FACT-CHECK row 82, confirm with a QSA).
- **Alcohol and cannabis:** alcohol promotions only to contacts with verified date of birth (carrier SHAFT rules); cannabis- or CBD-infused promotions never by SMS.
- **TCPA and state rules:** marketing texts need written consent; quiet hours per recipient state (federal 8 a.m.–9 p.m.; FL and MD 8 p.m.; FACT-CHECK row 65); opt-outs honored across channels; the revoke-all rule is delayed to Jan 31, 2027 (FACT-CHECK row 76).
- **Loyalty privacy:** California financial-incentive notice; Colorado bona fide loyalty program rules.
- **Allergens:** only the restaurant's approved statement; no safety guarantees (inference).
- **Price quotes:** California's honest-pricing law requires mandatory service charges to be included or clearly disclosed (SB 478 / SB 1524; **not researched in depth**); the AI quotes catering and menu prices only from approved copy that includes required fees.
- **Recording disclosure** at the start of calls in all-party states.
- **FTC reviews rule:** ask every guest; no rewards for positive reviews.

## 8. What this pack does not fix

- **Costs and margins** (G4; +3 sources: RS1, RS3, RS4).
- **Hiring** (G1; +1 source: RS4; RS1 names labor cost).
- **New gap V3: capturing customers held by delivery apps** (2 sources: RS2, RS3). Suggested feature: a bag-insert QR → opt-in → first-direct-order journey with "commission saved" reporting, built from #7, #5 and #6 plus the POS ordering link (#10). No new infrastructure, but no sub-project names it.
- **Evidence gaps:** no owner-voice source for missed calls or catering; no independent missed-call study; Toast survey read as a snippet. Pull the restaurant's call log and interview 10 owners before ranking phones first.

## Sources

All links are inline above. Pack sources: [Revmo](https://revmo.ai/guides/state-of-calls-report) (vendor); [Resy / Toast Regulars Report](https://blog.resy.com/newsroom/the-regulars-report-2026-resy-toast/) (vendor); [Toast API scopes](https://doc.toasttab.com/doc/devguide/devApiAccessScopes.html); [LeadGen Economy on state quiet hours](https://www.leadgen-economy.com/blog/state-mini-tcpa-laws-ftsa-otsa/) (secondary).
