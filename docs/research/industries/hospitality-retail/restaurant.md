# Restaurant industry pack (full service, quick service, fast casual, cafes, bars; 1 to ~50 locations)

Archetype: hospitality / retail (base pack: [_shared.md](_shared.md)). Build priority: **#10 of 23**. Compliance: **Medium** (alcohol SMS age gates, PCI for phone orders, loyalty privacy). Integration: **Medium** (Square and Clover are self-serve OAuth; Toast is partner-gated and its CRM API is retired).

Start with QSR, fast casual and pizza, where missed calls are highest. Then full service and bars for reservations, events and reviews. Cafes are lower-ticket and likely price-sensitive.

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US establishments | NAICS 7225: 450,319 firms, **606,091 establishments**, 10.87M employees, $253.5B payroll (CBP via aggregator; reference year not stated). A commercial database counts 739,234 establishments | Mewayz; Infobel Pro |
| Industry size | $1.55T projected 2026 restaurant / foodservice sales, real growth 1.3%; 15.8M jobs; 1M+ outlets | National Restaurant Association (Feb 2026) |
| Typical revenue | Not in the notes (no 2024+ independent-restaurant revenue figure) | — |
| Profitability | 42% of operators said they were not profitable; 60% saw softer traffic; 9 in 10 cite food, labor, insurance, energy and swipe-fee costs. Margins: full service 3–6%, QSR 6–10% (vendor blogs) | NRA; Lightspeed; Toast |
| Average ticket | No current US average check by segment. Toast's "date night" average was $121 (2023). Tip rates: FSR 19.2%, QSR 15.8% (Q3 2025) | Toast via Business Wire / Barchart |
| Guest lifetime value | Not in the notes. Regulars: up to 50% of order volume from 7% of guests. 83% of regulars' visits are booked ahead (vs 48%). Regulars buy 46% more event tickets, and 77% of diners tip more where they are regulars | Resy / Toast Regulars Report 2026 |
| POS leader | Toast ~180,000 locations (June 30, 2026), +22% YoY; record ~9,500 net adds in Q2 2026 | Toast Q2 2026 results |

## 2. What they need and why

| Module | Fit | Pain it solves for a restaurant |
|---|---|---|
| 1 Core CRM | Core | Knows who the regulars and VIPs are from POS data, and who has gone quiet. |
| 2 Conversations inbox | Core | Campaign replies, web chat, Instagram DMs and review responses in one place. |
| 3 AI agents | Core (voice is the hero) | QSR misses 40% of calls and fast casual ~25% (Revmo, vendor). Callers give up after ~5.5 rings. The AI answers 100%, sends order links and books tables through the reservation platform. |
| 4 Campaigns | Core | Loyalty enrollment lifts return rate from ~7% to ~30% (Toast, vendor). Also win-back, birthday, slow-night promos, review requests and 3P-to-direct conversion. |
| 5 Attribution | Core | Matching campaigns to POS revenue proves the fee. |
| 6 Website + forms | Optional | Sites usually come from Toast / Square / Popmenu / BentoBox / Owner.com. Catering and event intake forms are the must-have. |
| 7 Calendar | Optional | Tables stay in OpenTable / Resy / Tock / SevenRooms. Use it for site visits, tastings and cooking classes. |
| 8 Billing | Optional | Catering and event deposits and invoices on Stripe; coffee or wine clubs. |
| 9 Integrations | Core | POS sync (Toast / Square / Clover) is the backbone; reservation sync second. |

## 3. Money it saves or earns

One independent fast-casual or pizza restaurant taking phone orders, with some third-party delivery.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Inbound calls per month | 600 | 600 | assumption |
| Share of calls missed | 15% | 25% | Revmo 2026: fast casual ~25%, QSR 40%, full service 7–9% (AI phone vendor); conservative assumption 15% |
| Missed calls that are actionable | 60% | 60% | GoSnappy (vendor): ~60% actionable |
| Actionable calls the AI completes (order or booking) | 50% | 70% | assumption |
| Average order / check | $25 | $35 | assumption (no current US average check in the notes) |
| New loyalty enrollees per month | 100 | 100 | assumption |
| Extra return rate from loyalty enrollment | 11.5% | 23% | Toast Q1 2026: return rate ~7% → ~30% (vendor); conservative half |
| Lapsed guests in the database | 1,000 | 1,000 | assumption |
| Share won back per month | 2% | 3% | assumption |
| Third-party delivery orders per month | 400 | 400 | assumption |
| Share moved to direct ordering | 5% | 10% | assumption |
| Commission saved per moved order | 15% | 25% | DoorDash Basic 15% / Plus 25% / Premier 30% |
| Extra catering orders per month | 1 | 2 | assumption |
| Catering order value | $500 | $800 | assumption |
| Hours saved per month | 10 | 20 | assumption |
| Cost per hour | $20 | $25 | assumption |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Missed calls recovered | calls × missed × actionable × AI completion × order value | $680 | $2,200 |
| Loyalty enrollment | enrollees × extra return rate × check | $290 | $800 |
| Win-back of lapsed guests | lapsed × win-back rate × check | $500 | $1,050 |
| Third-party → direct | 3P orders × share moved × order × commission | $80 | $350 |
| Catering lead follow-up | extra orders × order value | $500 | $1,600 |
| Staff hours saved | hours × hourly cost | $200 | $500 |
| **Total per month** | | **$2,250** | **$6,500** |
| Suggested Growth tier price (inference, see §4) | | $697 | $697 |
| **Net gain per month** | | **$1,553** | **$5,803** |
| Return on Growth price | | 3.2x | 9.3x |

- Not counted: reviews. Luca (HBS, 2011, Seattle 2003–2009) found one extra Yelp star lifted independent restaurants' revenue 5–9%; it is old and shown only as upside.
- Vendor-biased: all missed-call figures come from AI phone vendors (Revmo, Maple, Hostie, GoSnappy). GoSnappy estimates ~$2,250/month lost from missed calls.
- Restaurants run thin margins (full service 3–6%, QSR 6–10%) and 42% of operators said they were not profitable (NRA 2026). Price for fast payback.

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price per location (inference) |
|---|---|---|
| Starter | AI voice receptionist (FAQs, order and pay links, reservation hand-off), POS-synced contacts, review requests | $297/mo + $500 setup |
| Growth | Starter + loyalty / win-back / birthday / slow-night campaigns, 3P-to-direct program, catering intake with instant AI reply, campaign → POS attribution | $697/mo + $1,000 setup |
| Complete | Growth + catering, events and large-group pipelines with Stripe deposits, VIP pre-shift digest, review-response drafting, multi-location reporting, done-for-you campaigns | $1,297/mo + $1,500 setup |

Benchmarks:

- Restaurant agencies quote **$1,500–$3,000/mo** for a single location (starter retainer) and $4,000–$8,000 for growth scopes. Medium groups $3,000–$7,000; chains $7,000–$15,000.
- The notes' inference: price software + AI voice below the $1,500 starter retainer, per location with a multi-location discount, and upsell done-for-you.
- No AI voice receptionist pricing for restaurants (Slang, Maple, Hostie, Revmo) was found.

## 5. Pipelines

- **Guest lifecycle (computed, not a deal pipeline):** Subscriber (opted in, no visit) → First Visit → Returning (2 visits) → Regular (3+ visits / 12 mo) → VIP (top 7% spend or frequency) → At Risk (overdue vs own cadence) → Lapsed (90+ days) → Win-Back Sent → Reactivated (re-enters Returning). Side states: Do Not Contact; Bad Experience Flag (negative review or complaint → suppress promos, route to manager).
- **Catering:** New Inquiry → Qualified (date, headcount, budget, address) → Menu & Quote Sent → Tasting Scheduled (optional) → Deposit Paid / Contract Signed → Final Headcount Confirmed → Fulfilled → Invoiced / Paid → Review & Rebook Requested → Won-Recurring / Lost.
- **Private events / buyouts:** Inquiry → Call / Site Visit → Proposal Sent (F&B minimum, room) → Contract + Deposit → BEO Finalized → Event Completed → Balance Paid → Post-Event Follow-up / Lost.
- **Large groups (8+):** Request → Availability Confirmed → Set Menu / Pre-order Sent → Card Hold or Deposit → Confirmed → Seated → Post-Visit.
- **Wholesale / corporate gift cards** (bakeries, roasters, breweries): Prospect → Samples Sent → Pricing & Terms → First Order → Recurring Account → Churned.

## 6. Custom fields

Base fields are in `_shared.md`. Restaurant adds:

| Field | Record | Type |
|---|---|---|
| visits_last_90d | Contact | Number (computed) |
| locations_visited | Contact | Multi-select |
| primary_channel | Contact | Multi-select: dine-in, takeout, own online ordering, DoorDash / Uber Eats / Grubhub, catering, reservation platform |
| favorite_items | Contact | Multi-select (menu sync) or text |
| dietary_preferences | Contact | Multi-select: vegetarian, vegan, gluten-free, dairy-free, halal, kosher, pescatarian |
| allergies | Contact | Long text (**sensitive; restricted visibility**) |
| typical_party_size | Contact | Number |
| seating_preference | Contact | Dropdown: patio, bar, booth, quiet |
| server_preference | Contact | User lookup |
| guest_notes | Contact | Long text (VIP notes for staff) |
| event_date / event_time | Deal | Date / time |
| event_type | Deal | Dropdown: corporate lunch, wedding, birthday, holiday party, meeting |
| headcount | Deal | Number |
| service_style | Deal | Dropdown: drop-off, buffet, family style, plated, food truck |
| budget / fnb_minimum | Deal | Currency |
| room_space | Deal | Dropdown |
| deposit_amount / deposit_paid / balance_due_date | Deal | Currency / boolean / date |
| delivery_address | Deal | Address |
| dietary_counts | Deal | Long text |
| menu_selected | Deal | Multi-select |
| beo_document | Deal | File / URL |
| tax_exempt | Deal | Boolean |
| company | Deal | Company lookup |
| recurring | Deal | Boolean (weekly office catering) |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Toast | Category leader, ~180,000 locations | Partner Integrations program (application + certification). "Standard API access" offers read scopes for orders, guest PI on orders, menus, labor, stock, config, cash, kitchen. **No loyalty scope.** **The CRM API is retired**, with no way to push guest data into Toast. **Conflict:** a third-party review says Toast's API "is not open" and restaurants can't self-serve their data, which contradicts Toast's docs (likely plan-dependent) | Apply to the partner program early (lead time is the critical path). Read orders; the CRM owns loyalty for Toast tenants |
| Square | Main SMB alternative; 28.80% web-detection POS share (2024, low-quality method) | 20+ REST APIs incl. customers, orders, loyalty; free, self-serve OAuth 2.0; sandbox; webhooks | Build first |
| Clover | SMB | REST API (inventory, orders, payments); OAuth 2.0 with expiring tokens | Build first |
| OpenTable | Reservations | Partner-gated: Affiliate API after 3–4 week approval; Partner APIs sync reservations and guest profiles for approved POS / CRM vendors | Partner application |
| Tock | Reservations / tickets | API and webhooks on Premium plans; key requested by the owner by email; twice-daily exports; guest-profile ingest API; two real-time webhooks | Premium tenants: API; else exports |
| SevenRooms | Reservations / CRM | Bidirectional API and webhooks (low confidence; vendor page not fetched) | Verify |
| Resy | Reservations | Partner integrations only; guestbook migration via an implementation specialist | CSV / partner |
| Olo, Popmenu, BentoBox, Owner.com, ChowNow, SpotOn | Ordering / websites | Not researched | Verify |

## 8. KPIs for the dashboard

- Covers / transactions.
- Average check.
- Sales per labor hour.
- RevPASH (full service).
- Table turns.
- Repeat-guest % and guest frequency.
- Loyalty enrollment rate and active members.
- First-party vs third-party order mix.
- Online order share.
- Average star rating and review velocity.
- Missed-call rate and calls answered by AI.
- Catering / event pipeline value and win rate.
- Campaign-attributed revenue.
- SMS list growth and opt-out rate.

Prime cost (food + labor) is a standard owner KPI, but no source was gathered.

## 9. AI agent scripts

**Restaurant-specific jobs:**

- Answer every call: hours, menu, parking, dietary questions from the menu sync.
- Take orders by sending an order and pay link.
- Book tables through the reservation platform.
- Run catering and large-group intake with an instant quote range and a deposit link.
- Invite delivery-app customers to order direct.
- Send loyalty, birthday and win-back offers.
- Route complaints to the manager.
- Produce the pre-shift VIP digest.

**Must never:**

- Hear, read, record or transcribe a card number. Pay link or PCI DTMF hand-off only.
- Guarantee allergen safety beyond the restaurant's approved statement (inference).
- Send alcohol promotions to contacts without DOB age verification.
- Text cannabis- or CBD-infused product promotions.
- Send marketing texts after 8pm in FL / MD, or after 9pm federally (OK is also 9pm).
- Gate review requests or offer rewards for positive reviews.

## 10. Compliance flags

- `sells_alcohol` / `bar_or_brewery`: DOB age gate on every SMS opt-in path; store `dob` + `age_verified_21`; alcohol templates only to verified contacts.
- `cannabis_or_cbd_infused`: SMS disabled; email only.
- Quiet hours per recipient state; opt-out across channels within 10 business days.
- **PCI DSS:** pay-by-link (Stripe / POS checkout) or a PCI-certified DTMF / tokenizing IVR. No card data in LLM, transcripts or recordings.
- **Loyalty:** CCPA financial-incentive notice. Colorado bona fide loyalty program rules: separate consent for sale or targeted-ad use of loyalty data.
- **FTC review rule.**
- **Call recording:** two-party-consent states (e.g., California, Florida) were not checked for restaurants. Apply the platform's default recording / AI disclosure (cross-cutting/compliance-and-hosting.md §5).

## 11. Gaps

- No independent (non-vendor) missed-call study; all phone stats are from AI phone vendors.
- No current US average check or independent-restaurant CLV.
- No share of revenue from catering / events, and no catering lead-response or close-rate data.
- No reliable POS market share for independents; no Square / Clover / SpotOn restaurant location counts.
- No reservation-platform share among independents.
- Online-ordering vendors were not researched.
- No AI voice pricing for restaurants.
- State alcohol-advertising (ABC) rules were not researched.
- The status of the delayed TCPA revoke-all provision after April 2026 was not confirmed in the hospitality notes. The compliance notes give Jan 31, 2027.

## 12. Sources

- https://data.mewayz.com/industry/7225
- https://www.infobelpro.com/naics-code/7225/restaurants-and-other-eating-places
- https://www.restaurant.org/research-and-media/media/press-releases/persistent-cost-increases-and-enduring-demand-will-shape-the-restaurant-industry-in-2026
- https://www.lightspeedhq.com/blog/complete-guide-to-restaurant-profit-margins/
- https://pos.toasttab.com/blog/on-the-line/most-profitable-fast-food-chains
- https://www.businesswire.com/news/home/20230302005804/en/New-Toast-data-finds-the-Average-Date-Night-at-a-Restaurant-Costs-121-up-more-than-75-in-5-Years
- https://www.barchart.com/story/news/36180697/toast-data-how-reservation-and-full-service-restaurant-dining-trends-shifted-in-the-last-year
- https://blog.resy.com/newsroom/the-regulars-report-2026-resy-toast/
- https://pos.toasttab.com/zh-us/blog/data/restaurant-loyalty-program-return-rate
- https://lasvegassun.com/news/2026/aug/04/toast-announces-second-quarter-2026-financial-resu/
- https://www.barchart.com/story/news/3645137/toast-announces-second-quarter-2026-financial-results
- https://revmo.ai/guides/state-of-calls-report
- https://wp.revmo.ai/wp-content/uploads/2026/04/REVMO_STATE-OF-CALLS-REPORT-2026-SS.pdf
- https://www.maple.inc/blog/the-state-of-restaurant-phone-communication-insights-from-1-million-calls
- https://hostie.ai/blogs/missed-connection-over-two-thirds-of-americans-would-ditch-restaurants-that-dont-answer-the-phone
- https://gosnappy.io/blog/the-cost-of-missed-phone-calls-for-restaurants/
- https://www.harvardmagazine.com/index%2Ephp/2011/10/hbs-study-finds-positive-yelp-reviews-lead-to-increased-business
- https://getsauce.com/post/doordash-vs-uber-eats-for-restaurants
- https://www.duck-hub.com/blog/food-delivery-commission-rates
- https://unplugdining.com/blog/the-true-cost-of-doordash-and-uber-eats-commissions-in-2026
- https://squareup.com/us/en/press/future-of-commerce-us
- https://doc.toasttab.com/doc/devguide/apiPartnerIntegrationOverview.html
- https://doc.toasttab.com/doc/devguide/devApiAccessScopes.html
- https://supergood.ai/api-report-card/toast
- https://developers.toasttab.com/hc/en-us/community/posts/49899844207764-Pushing-guest-data-into-Toast-CRM-via-captive-Wi-Fi-portal-supported-path
- https://Saleswhale.com/tech/pos-systems/square-market-share
- https://supergood.ai/api-report-card/square-for-retail
- https://docs.clover.com/dev/docs/making-rest-api-calls
- https://supergood.ai/api-report-card/opentable
- https://supergood.ai/docs/tock-api
- https://helpdesk.resy.com/en_us/data-transfer-instructions-BkD17zouu.md
- https://www.stackmatix.com/blog/restaurant-marketing-agency
- https://clicksgeek.com/local-marketing-services-pricing/


## Corrections (2026-10-07 fact-check)

- Quiet hours: 8pm cutoff "FL / OK" → FL / MD; Oklahoma is 8am–9pm ([LeadGen Economy](https://www.leadgen-economy.com/blog/state-mini-tcpa-laws-ftsa-otsa/)).
