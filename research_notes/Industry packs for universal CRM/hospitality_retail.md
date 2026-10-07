# Hospitality (Independent / Small-Chain Restaurants, Cafes, Bars) and Independent Retail: CRM + AI Industry Packs (US, as of Oct 2026)

Scope note: Two industries. (A) Restaurants: full service (FSR), quick service (QSR), fast casual, cafes, bars, 1 to ~50 locations. (B) Independent retail: boutiques, specialty retail, local shops with or without e-commerce. Both are transaction/visit-driven, not pipeline-driven. Research was capped by a session web-search budget; items marked "unverified this session" come from general knowledge and must be checked before going into a pack. Vendor-published stats (AI phone vendors, POS vendors, agencies) are flagged as such because they have an interest in the numbers.

## 1. Pipeline / lifecycle

### Takeaway
For both industries the primary CRM object is the contact with a computed lifecycle stage (from POS/e-commerce transactions), not a manual deal pipeline. Revenue is concentrated in a small set of regulars (Toast/Resy: up to 50% of order volume from 7% of guests), so the lifecycle must surface Regular/VIP/At-Risk automatically. Deal pipelines still apply to catering, private events, large group bookings, wholesale/B2B, special orders and consignment.

### Cited Findings
#### Restaurants
- Toast + Resy "Regulars Report 2026": up to 50% of restaurant order volume can come from just 7% of guests (Toast Q1 2026 aggregated transaction data). Resy defines a "regular" as a user with 3 or more visits to the same venue between 1/1/2023 and 12/31/2025 (7 major cities). — [Resy/Toast Regulars Report 2026](https://blog.resy.com/newsroom/the-regulars-report-2026-resy-toast/)
- Regulars book ahead: 83% of regulars' visits were booked in advance vs 48% for less frequent guests; regulars buy 46% more restaurant event tickets; 77% of surveyed diners say they tip more where they are regulars (survey of 1,500 US adults, fielded April 2, 2026). — [Resy/Toast Regulars Report 2026](https://blog.resy.com/newsroom/the-regulars-report-2026-resy-toast/)
- Toast Loyalty data (Q1 2026): enrolling a guest in a loyalty program moves the return rate from a ~7% baseline to nearly 30% (~4x); at restaurants with active loyalty programs, members were retained at ~2x the rate of new customers and 1.5x the general guest base. — [Toast blog: restaurant loyalty program return rate](https://pos.toasttab.com/zh-us/blog/data/restaurant-loyalty-program-return-rate) (vendor data; via search summary)
- Nearly half of diners say being remembered by staff makes them feel most valued (more than double those prioritizing points/rewards), yet only 30% say they consistently get that recognition. — [Resy/Toast Regulars Report 2026](https://blog.resy.com/newsroom/the-regulars-report-2026-resy-toast/)
- Full-service reservation behavior is shifting: reservations for one up 22% YoY in Q3 2025; Tuesday bookings up 15% YoY. — [Toast data via Barchart](https://www.barchart.com/story/news/36180697/toast-data-how-reservation-and-full-service-restaurant-dining-trends-shifted-in-the-last-year)
#### Retail
- Repeat customers are cited as 70% more likely to purchase and spending 30% more on average than first-time customers (secondary source, original study not identified). — [Small Business Trends](https://smallbiztrends.com/customer-retention-rate-tips-advice/)
- A clienteling case study reported repeat customers up 33%, a 1000%+ increase in outbound associate communications, and a 9% increase in total sales while new-customer acquisition fell 12% (2016, vendor case study; flag: older than 2024). — [Mi9 Retail "The Power of Clienteling" (2016)](https://mi9retail.com/wp-content/uploads/2016/10/The-Power-of-Clienteling-Case-Study.pdf)
- Clienteling vendor guidance: keep retail customer churn at 5-7% per year; double digits signals a broken clienteling process (vendor opinion). — [Endear](https://endearhq.com/blog/clienteling-metrics-to-obsess-over)

### Inferences
#### How the CRM should model visit/transaction businesses (applies to both packs)
- Lifecycle stage = computed field driven by POS/e-commerce sync (visit_count, last_visit_date, rolling spend), recalculated nightly; not dragged manually. Use the Opportunity/pipeline module only for discrete, quotable deals.
- Use Resy's "3+ visits" as the Regular threshold (adapted to a rolling 12 months) and a top-~7%-by-spend/frequency rule for VIP, because that 7% drives up to half of volume (cited above).
- At-Risk should be relative to each guest's own cadence (e.g., no visit in 2x their median inter-visit interval), with a fixed fallback (e.g., 60 days restaurant, 120 days retail). Thresholds are configuration in the pack, not code.
- Loyalty enrollment is itself a lifecycle accelerator (7% → ~30% return rate per Toast), so "Enrolled in loyalty" should be a tracked milestone/tag and a KPI.
- Recognition matters more than points (Resy survey): the pack should push guest notes/preferences to staff (POS/reservation sync or a pre-shift VIP digest via the back-office agent).

#### Restaurant guest lifecycle (computed stages)
`Subscriber (opted in, no visit)` → `First Visit` → `Returning (2 visits)` → `Regular (3+ visits / 12 mo)` → `VIP (top 7% spend or frequency)` → `At Risk (overdue vs own cadence)` → `Lapsed (90+ days)` → `Win-Back Sent` → `Reactivated` (re-enters Returning). Side states: `Do Not Contact`, `Bad Experience Flag` (negative review/complaint, suppress promos, route to manager).

#### Restaurant deal pipelines
- Catering: `New Inquiry` → `Qualified (date, headcount, budget, address)` → `Menu & Quote Sent` → `Tasting Scheduled` (optional) → `Deposit Paid / Contract Signed` → `Final Headcount Confirmed` → `Fulfilled` → `Invoiced / Paid` → `Review & Rebook Requested` → `Won-Recurring` / `Lost`.
- Private events / buyouts: `Inquiry` → `Call / Site Visit` → `Proposal Sent (F&B minimum, room)` → `Contract + Deposit` → `BEO Finalized` → `Event Completed` → `Balance Paid` → `Post-Event Follow-up` / `Lost`.
- Large group reservations (e.g., 8+): `Request` → `Availability Confirmed` → `Set Menu / Pre-order Sent` → `Card Hold or Deposit` → `Confirmed` → `Seated` → `Post-Visit`.
- Wholesale (bakeries, coffee roasters, breweries supplying other businesses) and corporate gift cards: `Prospect` → `Samples Sent` → `Pricing & Terms` → `First Order` → `Recurring Account` → `Churned`.

#### Retail customer lifecycle (computed stages)
`Subscriber` → `First Purchase` → `Second Purchase` (key conversion milestone) → `Repeat (3+ orders)` → `VIP / Top Client (top decile spend)` → `At Risk` → `Lapsed (120+ days, category-dependent)` → `Win-Back Sent` → `Reactivated`. Online-only state: `Abandoned Cart / Browse` (timed, auto-exits on purchase).

#### Retail deal pipelines
- Special / custom order: `Request` → `Sourced & Quoted` → `Deposit Paid` → `Ordered from Vendor` → `Arrived` → `Customer Notified` → `Picked Up / Shipped` / `Cancelled`.
- Wholesale, B2B and corporate gifting: `Inquiry` → `Samples / Catalog Sent` → `Quote` → `PO Received` → `Fulfilled` → `Reorder Due` / `Lost`.
- Personal shopping / styling appointment: `Booked` → `Pre-pull Prepared` → `Appointment Held` → `Purchased` / `Follow-up`.
- Consignment / resale intake: `Items Submitted` → `Appraised` → `Accepted` → `Listed` → `Sold` → `Payout Sent` / `Returned to Consignor`.
- Events / trunk shows / workshops: RSVP flow handled by the calendar module rather than a pipeline.

### Gaps
- No independent (non-vendor) source found for typical restaurant or retail repeat-visit / repeat-purchase rates by segment (QSR vs FSR vs boutique). Toast's 7% baseline return rate is vendor data without a stated time window in the summary.
- No source found for the share of independent restaurant revenue coming from catering or private events.

## 2. Key custom fields

### Takeaway
Fields split into (a) computed transaction metrics synced from POS/e-commerce (visit count, last visit, average and lifetime spend), (b) preference/profile data captured by staff, forms or AI conversations (dietary, sizes, favorites, birthday), and (c) compliance fields (consent with timestamp/source, age-verified 21+). Source systems already expose some of these natively (e.g., Shopify's Customer object has numberOfOrders, amountSpent, lastOrder, tags and SMS/email consent).

### Cited Findings
- Shopify Admin GraphQL `Customer` object exposes `numberOfOrders`, `amountSpent`, `lastOrder`, `tags`, addresses, default email/phone with marketing state, plus `customerEmailMarketingConsentUpdate` / `customerSmsMarketingConsentUpdate` mutations; requires `read_customers` scope, and Shopify restricts protected customer data to apps with a legitimate use. — [Shopify.dev Customer object](https://shopify.dev/docs/api/admin-graphql/latest/objects/Customer)
- Toast Standard API scopes include `orders:read`, `guest.pi:read` (exposes extra fields in the Orders API `Customer` object), `delivery_info.address:read`, `menus:read`; no loyalty-specific scope appears in the standard list. — [Toast API access scopes](https://doc.toasttab.com/doc/devguide/devApiAccessScopes.html)
- Alcohol SMS programs must capture an age gate where the subscriber enters date of birth (a yes/no "are you 21?" is not sufficient), denying under-21. — [SimpleTexting SHAFT guide](https://simpletexting.com/sms-compliance/prohibited-content-shaft/); [Klaviyo SHAFT glossary](https://www.klaviyo.com/glossary/what-is-shaft)
- Revocation of consent must be honored by any reasonable method within 10 business days (TCPA rule effective April 2025), so opt-out state and timestamp must be tracked. — [Vida: TCPA in 2026](https://vida.io/blog/tcpa-2026-what-changed)

### Inferences
#### Restaurant contact fields (name: type)
- `first_visit_date`: date (computed) · `last_visit_date`: date (computed) · `visit_count_lifetime`: number (computed) · `visits_last_90d`: number (computed) · `avg_check`: currency (computed) · `lifetime_spend`: currency (computed) · `median_days_between_visits`: number (computed, drives At-Risk)
- `lifecycle_stage`: dropdown (computed; values from Section 1) · `loyalty_member`: boolean · `loyalty_points`: number (synced) · `loyalty_tier`: dropdown
- `home_location` / `locations_visited`: dropdown / multi-select (multi-location groups)
- `primary_channel`: multi-select (dine-in, takeout, own online ordering, DoorDash/Uber Eats/Grubhub, catering, reservation platform)
- `favorite_items`: multi-select (from menu sync) or text list · `dietary_preferences`: multi-select (vegetarian, vegan, gluten-free, dairy-free, halal, kosher, pescatarian) · `allergies`: long text (treat as sensitive; restrict visibility)
- `birthday`: date (month/day; year optional) · `anniversary`: date
- `typical_party_size`: number · `seating_preference`: dropdown (patio, bar, booth, quiet) · `server_preference`: user lookup · `guest_notes`: long text (VIP notes for staff)
- `age_verified_21`: boolean + `age_verified_date`: date + `dob`: date (only when alcohol messaging is used)
- `sms_consent` / `email_consent`: boolean + `consent_timestamp`: datetime + `consent_source`: dropdown (POS receipt, Wi-Fi portal, web form, keyword, reservation platform) + `consent_text_version`: text
- `last_review_rating`: number (1-5) · `last_review_platform`: dropdown · `feedback_flag`: boolean
- `acquisition_source`: dropdown (walk-in, Google, Instagram, OpenTable/Resy/Tock, 3P delivery, referral, event)
#### Restaurant deal fields (catering / events / groups)
- `event_date`: date · `event_time`: time · `event_type`: dropdown (corporate lunch, wedding, birthday, holiday party, meeting) · `headcount` / `party_size`: number · `service_style`: dropdown (drop-off, buffet, family style, plated, food truck) · `budget`: currency · `fnb_minimum`: currency · `room_space`: dropdown · `deposit_amount`: currency · `deposit_paid`: boolean · `balance_due_date`: date · `delivery_address`: address · `dietary_counts`: long text · `menu_selected`: multi-select · `beo_document`: file/url · `tax_exempt`: boolean · `company`: company lookup · `recurring`: boolean (weekly office catering) · `lead_source`: dropdown
#### Retail contact fields
- `first_purchase_date`, `last_purchase_date`: date (computed) · `order_count`: number · `aov`: currency · `lifetime_spend`: currency · `channel_mix`: dropdown (in-store only, online only, omnichannel) · `return_count`: number · `last_abandoned_cart_value`: currency + `abandoned_cart_date`: datetime
- `sizes`: per-category dropdowns (tops, bottoms, dress, shoe, ring) · `preferred_brands`: multi-select · `style_preferences`: multi-select · `color_preferences`: multi-select · `category_affinity`: multi-select (computed from orders) · `wishlist`: text / product references
- `preferred_associate`: user lookup · `preferred_store`: dropdown · `birthday`, `anniversary`: date · `gift_recipients`: long text (names, occasions, sizes)
- `loyalty_points`: number · `loyalty_tier`: dropdown · `vip_flag`: boolean
- Consent fields as for restaurants; `age_verified_21` for wine/spirits/beer shops; CBD/vape shops flagged as SMS-ineligible (see Section 8).
#### Retail deal fields
- `requested_item`: text · `vendor`: dropdown · `quoted_price`: currency · `deposit`: currency · `eta_date`: date · `quantity`: number · `payment_terms`: dropdown (prepaid, Net 15/30) · `po_number`: text · `reorder_date`: date · `consignor_payout_pct`: percent (resale)

### Gaps
- No published survey found on which guest fields independent restaurants actually collect; field list is a design recommendation grounded in the sources above.
- Square, Clover and Lightspeed customer-object field lists were not fetched this session (only confirmed that customer/order APIs exist, see Section 3).

## 3. Software they use today

### Takeaway
Restaurants: Toast is the category leader (~180,000 locations, mid-2026), with Square and Clover as the main SMB alternatives; reservations split across OpenTable, Resy, SevenRooms and Tock, which are mostly partner-gated for API access. Retail: Square, Shopify (POS + e-commerce), Lightspeed and Clover dominate small retailers; Shopify, Square, Clover and Lightspeed R-Series have public OAuth APIs, making retail a cleaner migration/sync target than restaurants. Toast is the hardest major integration: partner program application or limited Standard API access, and its CRM API has been retired.

### Cited Findings
#### Restaurants: market position
- Toast: ~180,000 locations as of June 30, 2026, up 22% YoY; record ~9,500 net adds in Q2 2026; ARR up 25% to $2.4B. — [Toast Q2 2026 results (Las Vegas Sun reprint of Business Wire)](https://lasvegassun.com/news/2026/aug/04/toast-announces-second-quarter-2026-financial-resu/); [Barchart](https://www.barchart.com/story/news/3645137/toast-announces-second-quarter-2026-financial-results)
- An older claim of "50,000 locations, >20% US market share" for Toast is stale and conflicts with the 2026 count; do not use. — [Built In Dublin](https://builtindublin.ie/company/toast/faq/stability-growth)
- Web-detection share estimate for POS overall (methodology: technology detection, not revenue; 2024 data): Square 28.80%, Toast 25.98%, Lightspeed 8.40%, Clover 6.85%, Shopify POS 0.87%. In a retail-specific POS category the same source shows Shopify at 68.64%. Low-quality methodology; directional only. — [Saleswhale Square market share](https://Saleswhale.com/tech/pos-systems/square-market-share); [Saleswhale Square for Retail](https://www.saleswhale.com/tech/point-of-sale-pos/square-for-retail-market-share)
#### Restaurants: APIs and data export
- Toast API access is granted through the Toast Partner Integrations program (application + certification), giving scoped read/write on behalf of shared customers. — [Toast partner integration overview](https://doc.toasttab.com/doc/devguide/apiPartnerIntegrationOverview.html)
- Toast also documents "Standard API access" credentials (created in Toast Web) with read scopes for orders, guest PI on orders, menus, labor, stock, config, cash management, kitchen; no loyalty scope listed. — [Toast standard API access scopes](https://doc.toasttab.com/doc/devguide/devApiAccessScopes.html)
- Conflict: a third-party API review says Toast's API "is not open" and individual restaurants have no self-serve path to their own transaction data; this contradicts Toast's Standard API access documentation (likely depends on plan/eligibility). — [Supergood Toast API report card](https://supergood.ai/api-report-card/toast); contradicted by [Toast standard API scopes](https://doc.toasttab.com/doc/devguide/devApiAccessScopes.html)
- Toast's CRM API is "no longer functional or available," with no planned replacement, per a Toast developer-community thread (pushing guest data into Toast is not supported). — [Toast developer community](https://developers.toasttab.com/hc/en-us/community/posts/49899844207764-Pushing-guest-data-into-Toast-CRM-via-captive-Wi-Fi-portal-supported-path) (via search summary)
- Square: 20+ REST APIs including catalog, inventory, orders, customers and loyalty; free, self-serve, OAuth 2.0, six SDKs, sandbox, webhooks. — [Supergood Square for Retail report card](https://supergood.ai/api-report-card/square-for-retail)
- Clover REST API exposes merchant inventory, orders and payments; OAuth 2.0 with expiring access/refresh tokens. — [Clover REST API docs](https://docs.clover.com/dev/docs/making-rest-api-calls); [Clover REST API index](https://docs.clover.com/dev/docs/clover-rest-api-index)
- OpenTable: partner-gated; Affiliate API (restaurant data, booking deeplinks) after 3-4 week approval; Partner APIs sync reservations and guest profiles for approved POS/CRM vendors. — [Supergood OpenTable report card](https://supergood.ai/api-report-card/opentable)
- Tock: API and webhooks gated behind Premium plans; key requested by the account owner by email; twice-daily reservation and guest exports, guest-profile ingest API, two real-time webhooks. — [Supergood Tock API docs](https://supergood.ai/docs/tock-api)
- SevenRooms: API and webhooks for bidirectional sync. — [Supergood summary via search](https://supergood.ai/api-report-card/opentable) (low confidence; vendor page not fetched)
- Resy: partner integrations; migrating guestbooks into Resy is done via an implementation specialist before launch. — [Resy data transfer instructions](https://helpdesk.resy.com/en_us/data-transfer-instructions-BkD17zouu.md)
#### Retail: market position and APIs
- Lightspeed: ~146,000 total customer locations; ~92,000 in its "growth engines" (North America retail + Europe hospitality), up 7% YoY, as of Sept 30, 2025 (not US-only). — [Lightspeed Q2 FY2026 results](https://www.lightspeedhq.com/news/lightspeed-announces-second-quarter-2026-financial-results-and-raises-outlook-for-fiscal-2026/)
- Lightspeed Retail (R-Series) API is public, OAuth2, JSON/XML, with Customer, Sale, Item, Shop, Order, Inventory, Employee, Vendor resources and documented rate limiting. — [Lightspeed Retail API docs](https://developers.lightspeedhq.com/retail/introduction/introduction/)
- Shopify Admin GraphQL API (version 2026-10) exposes customers with order counts, spend, tags and consent states (`read_customers` scope). — [Shopify.dev](https://shopify.dev/docs/api/admin-graphql/latest/objects/Customer)
- Shopify's offline (POS) GMV grew 26% in a recent Q4, driven by large multi-location merchants (secondary summary). — [LongPort/Dolphin Research](https://longportapp.cn/en/topics/27141221)
- Klaviyo pricing: free up to 250 active profiles; paid email+SMS from ~$35/month; for Shopify stores roughly $30 (email) / $45 (email+SMS) at 1,000 contacts and $360 / $510 at 25,000 contacts (third-party pricing guides). — [MoEngage Klaviyo pricing guide](https://www.moengage.com/blog/klaviyo-pricing/); [Klaviyo pricing](https://klaviyo.com/uk/pricing)

### Inferences
- Migration/sync priority for restaurants: Square and Clover (self-serve OAuth) first; Toast via partner application early, since approval lead time is the critical path; reservation platforms via partner programs (OpenTable, SevenRooms) or Tock Premium exports; Resy only via CSV/partner.
- Because Toast offers no loyalty scope and has retired its CRM API, the CRM will likely own loyalty itself (or read loyalty via order data) for Toast tenants rather than syncing points both ways.
- Retail sync priority: Shopify (POS + online, most common for boutiques with e-commerce), Square, Lightspeed R-Series, Clover. Klaviyo is the incumbent for e-commerce email/SMS and should be both an import source and a displacement target.
- Unverified this session (check before building): Square Customers/Loyalty/Orders APIs at developer.squareup.com; Lightspeed X-Series (ex-Vend) has a separate public API; SpotOn, Olo, Popmenu, BentoBox and Owner.com API availability; Klaviyo's public REST API for profiles/events (developers.klaviyo.com).

### Gaps
- No reliable, methodology-sound US market share by POS for independent restaurants or independent retailers was found; only Toast's own location count and a web-detection estimate.
- Square, Clover and SpotOn restaurant location counts were not found this session.
- Reservation-platform share (OpenTable vs Resy vs SevenRooms vs Tock) among independents was not found.
- Online-ordering / website vendors (Olo, Popmenu, Owner.com, BentoBox, ChowNow) were not researched due to search budget.

## 4. Top 5 pain points an AI agency can solve

### Takeaway
Restaurants: (1) unanswered phone calls (25-40% missed at QSR/fast casual; ~7-9% FSR), (2) weak guest retention and no guest data, (3) third-party delivery commissions of 15-30% (effective 35-48% for some), (4) reviews/reputation (1 Yelp star = 5-9% revenue for independents, 2011 study), (5) slow catering/event lead follow-up (no stats found). Retail: (1) abandoned online carts (~70%), (2) converting first-time buyers to repeat, (3) no clienteling/preference data, (4) reviews and local discovery, (5) e-commerce marketing cost/complexity (Klaviyo agency retainers $2.5k-$8k).

### Cited Findings
#### Restaurants
- Revmo "State of Calls Report 2026" (12,091 restaurant call recordings; AI phone vendor): QSR misses 40% of inbound calls; fast casual ~25%; full service and pizza ~7-9%; callers give up after ~5.5 rings; full-service average hold time 73 seconds. — [Revmo State of Calls 2026](https://revmo.ai/guides/state-of-calls-report); [Revmo PDF](https://wp.revmo.ai/wp-content/uploads/2026/04/REVMO_STATE-OF-CALLS-REPORT-2026-SS.pdf) (segment split for FSR/fast casual from search summary)
- Maple (AI phone vendor) analysis of 1.2M calls (2024-2025): restaurants miss 33% of incoming calls during peak service hours. — [Maple: 1 million+ calls](https://www.maple.inc/blog/the-state-of-restaurant-phone-communication-insights-from-1-million-calls)
- Other vendor figures: 58% of calls unanswered (Hostie AI); 43% unanswered at restaurants averaging 187 calls/day; the average restaurant misses ~150 calls/month, ~60% actionable, ~$2,250/month (~$27k/yr) lost revenue (GoSnappy). Wide spread across vendors; treat as upper-bound marketing figures. — [Hostie](https://hostie.ai/blogs/missed-connection-over-two-thirds-of-americans-would-ditch-restaurants-that-dont-answer-the-phone); [GoSnappy](https://gosnappy.io/blog/the-cost-of-missed-phone-calls-for-restaurants/)
- Hostie consumer survey: over two-thirds of Americans would ditch restaurants that don't answer the phone (vendor survey). — [Hostie](https://hostie.ai/blogs/missed-connection-over-two-thirds-of-americans-would-ditch-restaurants-that-dont-answer-the-phone)
- Reviews: one-star Yelp increase → 5-9% revenue increase, driven by independent restaurants; no effect for chains (Luca, HBS; Seattle data 2003-2009; flag: 2011, older than 2024). — [Harvard Magazine on Luca study (2011)](https://www.harvardmagazine.com/index%2Ephp/2011/10/hbs-study-finds-positive-yelp-reviews-lead-to-increased-business)
- Third-party delivery: DoorDash tiers Basic 15% / Plus 25% / Premier 30% delivery commission, 6% on pickup; Uber Eats 15-30%; some multi-unit/QSR operators report effective all-in costs of 35-48% of gross order revenue after promos, processing and markups (vendor blog). — [Sauce: DoorDash vs Uber Eats](https://getsauce.com/post/doordash-vs-uber-eats-for-restaurants); [Duck-Hub commission rates 2026](https://www.duck-hub.com/blog/food-delivery-commission-rates); [Unplug Dining](https://unplugdining.com/blog/the-true-cost-of-doordash-and-uber-eats-commissions-in-2026)
- Retention: loyalty enrollment lifts return rate from ~7% to ~30% (Toast Q1 2026); 7% of guests can drive up to 50% of order volume. — [Toast blog](https://pos.toasttab.com/zh-us/blog/data/restaurant-loyalty-program-return-rate); [Resy/Toast Regulars Report](https://blog.resy.com/newsroom/the-regulars-report-2026-resy-toast/)
- Traffic pressure: 60% of operators reported softer customer traffic; 42% reported their restaurant was not profitable; 9 in 10 cite food, labor, insurance, energy and swipe fees as significant challenges. — [National Restaurant Association, Feb 12, 2026](https://www.restaurant.org/research-and-media/media/press-releases/persistent-cost-increases-and-enduring-demand-will-shape-the-restaurant-industry-in-2026)
- Operator appetite for AI: two-thirds of restaurant leaders believe AI/automation will improve their business; top uses marketing & promotions (77%), inventory (77%), payments (76%), menu optimization (76%), staff management (75%); 78% of consumers say they would use a loyalty program (Square Future of Commerce, published Jan 2025). — [Square press release](https://squareup.com/us/en/press/future-of-commerce-us)
#### Retail
- Average documented online cart abandonment rate: 70.22% (Baymard, mean of 50 studies; updated Sept 22, 2025). — [Baymard Institute](https://baymard.com/lists/cart-abandonment-rate)
- 71% of retail leaders say in-store experiences (demos, events) are crucial for growth; 64% of retailers plan to invest in online stores; 83% of consumers value knowledgeable staff more than any technology (Square, Jan 2025). — [Square Future of Commerce press release](https://squareup.com/us/en/press/future-of-commerce-us); [Retail Insider summary](https://retail-insider.com/retail-insider/2025/01/squares-future-of-commerce-report-reveals-2025-business-trends-in-restaurants-retail-and-beauty/)
- Retail store owners report difficulty getting salespeople to actually use CRM. — [National Jeweler](https://www.nationaljeweler.com:443/articles/11791-squirrel-spotting-customer-retention-mindset-the-new-crm)
- Klaviyo-managed agency retainers run $2,500-$8,000/month for flows, campaigns and reporting. — [EightX](https://eightx.co/blog/klaviyo-hidden-fees-esp-invoice)

### Inferences
#### Restaurant top 5 (agency-solvable, ranked)
1. Missed calls / phone orders / reservation calls → AI voice receptionist (answer 100%, take or text-link orders, book via reservation platform, FAQ for hours/menu/parking). Strongest, most measurable ROI; highest at QSR/fast casual/pizza.
2. Guest retention and data capture → POS-synced CRM, loyalty enrollment, birthday/win-back/At-Risk automations, staff recognition digests.
3. Third-party delivery dependency → convert 3P customers to first-party ordering via in-bag inserts/QR + SMS opt-in, then win-back campaigns (commission savings of 15-30% per converted order).
4. Reviews → post-visit review requests sent to every guest (no gating, see Section 8), AI-drafted responses, negative-feedback routing to manager.
5. Catering/private event lead follow-up → web/AI-chat intake form, instant AI reply, quote pipeline, deposit link (Stripe), reminders. No statistic found on lead response times for restaurants.
#### Retail top 5
1. Abandoned cart / browse recovery (SMS + email + AI chat) for shops with e-commerce.
2. First-to-second purchase conversion and lapsed-customer win-back.
3. Clienteling: preferences/sizes captured once, new-arrival alerts to matching customers, associate-assigned outreach via inbox.
4. Reviews and Google Business Profile (local discovery), review requests post-purchase.
5. AI chat/text agent for product availability, hours, order status, special-order requests; reduces owner time on DMs.

### Gaps
- No independent (non-vendor) study of restaurant missed-call rates was found; all phone stats come from AI phone vendors.
- No current (2024+) peer-reviewed study of review impact on revenue; Luca (2011) remains the standard citation.
- No data found on phone-call volume or missed-call rates for independent retail.
- No stat found on catering lead response time or close rates.

## 5. Module fit (1-9)

### Takeaway
Restaurants: core = 1, 2, 3, 4, 5, 9; optional = 6, 7, 8. Retail: core = 1, 2, 3 (text/chat), 4, 5, 9; optional = 6, 7, 8. Neither industry has a "not needed" module, but booking (7) and billing (8) are secondary because reservations and payments live in incumbent systems.

### Cited Findings
- Revenue concentration in regulars and loyalty lift (supports CRM + campaigns as core). — [Resy/Toast Regulars Report 2026](https://blog.resy.com/newsroom/the-regulars-report-2026-resy-toast/)
- QSR misses 40% of calls (supports AI voice as core for restaurants). — [Revmo 2026](https://revmo.ai/guides/state-of-calls-report)
- Reservation platforms (OpenTable, Tock, Resy, SevenRooms) hold reservation and guest data and are partner-gated (supports booking as optional, integration as core). — [Supergood OpenTable](https://supergood.ai/api-report-card/opentable); [Supergood Tock](https://supergood.ai/docs/tock-api)
- 70.22% cart abandonment (supports campaigns as core for retail with e-commerce). — [Baymard](https://baymard.com/lists/cart-abandonment-rate)

### Inferences
#### Restaurants
1. Core CRM: **core**. Contact-centric with computed lifecycle and segments; pipelines used only for catering/events/groups.
2. Conversations inbox: **core**. SMS replies to campaigns, web chat, Instagram/Facebook DMs, review-response queue in one place.
3. AI agents: **core**. Voice receptionist is the lead product (missed calls); text/web agent for catering intake and FAQs; back-office agent for daily VIP/reservation digests and review summaries.
4. Campaigns: **core**. Win-back, birthday, loyalty, review requests, 3P-to-direct conversion, slow-night promos.
5. Attribution/reporting: **core**. Owners need campaign → POS revenue matching to justify retainers.
6. Website + forms: **optional**. Many already use Toast/Square/Popmenu/BentoBox/Owner.com sites; catering/event intake forms are the must-have piece.
7. Calendar/booking: **optional**. Table reservations stay in OpenTable/Resy/Tock/SevenRooms; use for event site visits, tastings, classes (e.g., cooking classes); staff scheduling usually in POS or dedicated tools.
8. Memberships/billing: **optional**. Event/catering deposits and invoices (Stripe); subscriptions for coffee/wine clubs; gift cards often stay in POS.
9. Vendor integrations: **core**. POS (Toast/Square/Clover) sync is the data backbone; reservation platform sync second.
#### Retail
1. Core CRM: **core**. Clienteling profiles, computed lifecycle, special-order pipeline.
2. Conversations: **core**. SMS/DM is how boutiques sell (new arrivals, holds).
3. AI agents: **core for text/web chat**; voice **optional** (no data on retail call volume); back-office agent optional (inventory/new-arrival matching).
4. Campaigns: **core**. Abandoned cart, post-purchase, new arrivals by preference, VIP events, win-back, review requests.
5. Attribution/reporting: **core**. Tie SMS/email to POS + online orders.
6. Website + forms: **optional**. E-commerce typically on Shopify/Square Online; forms for special orders, consignment, styling requests.
7. Calendar/booking: **optional**. Personal styling, fittings, workshops/classes (craft, yarn, plant, wine-tasting shops).
8. Memberships/billing: **optional**. VIP clubs, subscription boxes, layaway/deposits, wholesale invoices.
9. Vendor integrations: **core**. Shopify/Square/Lightspeed/Clover customer+order sync; Klaviyo import.

### Gaps
- No survey found on which of these capabilities independents already pay for (risk of overlap with POS-bundled marketing/loyalty products from Toast, Square, Shopify). Not verified this session.

## 6. KPIs owners track

### Takeaway
Restaurants track traffic (covers/transactions), average check, repeat-guest share, loyalty enrollment, off-premise/3P mix, review rating and profitability under cost pressure. Retail tracks sales, average transaction value, repeat-purchase rate, conversion and cart recovery, gross margin and inventory turns. Pack dashboards should pair these operational KPIs with CRM-attributable ones (recovered calls, win-back revenue, review velocity).

### Cited Findings
- Restaurant operators' top concerns: softer traffic (60%), profitability (42% not profitable), costs (9 in 10). — [NRA, Feb 2026](https://www.restaurant.org/research-and-media/media/press-releases/persistent-cost-increases-and-enduring-demand-will-shape-the-restaurant-industry-in-2026)
- Toast publishes tip-rate benchmarks (FSR average tip 19.2%, QSR 15.8% in Q3 2025), reservation-pattern and breakfast mix (73% dine-in / 27% takeout of same-store breakfast transactions, Q1 2025). — [Toast/Barchart](https://www.barchart.com/story/news/36180697/toast-data-how-reservation-and-full-service-restaurant-dining-trends-shifted-in-the-last-year); [Toast breakfast trends](https://pos.toasttab.com/zh-us/blog/data/omelette-prices-2025-breakfast-trends)
- Loyalty member retention (2x new customers) and return-rate (7% → ~30%) are Toast-reported KPIs. — [Toast blog](https://pos.toasttab.com/zh-us/blog/data/restaurant-loyalty-program-return-rate)
- Clienteling KPIs (vendor): churn, outbound communications, repeat customers; recommended churn 5-7%/yr. — [Endear](https://endearhq.com/blog/clienteling-metrics-to-obsess-over)
- Cart abandonment rate benchmark 70.22%. — [Baymard](https://baymard.com/lists/cart-abandonment-rate)
- Retail benchmark set (global, Vend/Lightspeed 2018; flag: older than 2024): average transactions per store 482/month, average transaction value $53.98, average gross margin 50.96% (North American independents 53.46%). — [PaymentsNext summary of 2018 Global Retail Benchmark](https://paymentsnext.com/2018-global-retail-research-benchmark-results-are-in/); [Inside Retail NZ (2019)](https://insideretail.co.nz/2019/06/20/kiwi-independent-retailers-lead-worldwide/)

### Inferences
- Restaurant KPI set for the pack dashboard: covers/transactions, average check, sales per labor hour, RevPASH (FSR), table turns, repeat-guest % and guest frequency, loyalty enrollment rate, active loyalty members, first-party vs third-party order mix, online order share, average star rating and review count/velocity, missed-call rate and calls answered by AI, catering/event pipeline value and win rate, campaign-attributed revenue, SMS list growth and opt-out rate. Prime cost (food + labor) is a standard owner KPI but no source gathered.
- Retail KPI set: net sales, average transaction value / AOV, units per transaction, conversion rate (in-store traffic and online), sales per square foot, gross margin and GMROI, sell-through and inventory turnover, repeat purchase rate, time to second purchase, customer lifetime value, cart recovery rate and recovered revenue, email/SMS-attributed revenue share, review rating.

### Gaps
- No 2024+ owner survey found that ranks which KPIs independent restaurant or retail owners actually track.
- No US-specific, current retail benchmark for transaction value or margins was found (only 2018 global data).

## 7. Typical agency pricing, average check, customer lifetime value

### Takeaway
Restaurant marketing agencies quote roughly $1,500-$3,000/month for a single location and $3,000-$8,000 for growth or multi-unit scopes; e-commerce email/SMS (Klaviyo) agencies quote $2,500-$8,000/month, which is above what most small boutiques can pay. Setup fees and per-location pricing were not documented in sources found. Average check and CLV for independents are not well published.

### Cited Findings
- Restaurant agency pricing bands (agency-published): $499-$3,500/month band overall; starter retainer for one location $1,500-$3,000; growth retainer incl. paid media, local search, CRM and reporting $4,000-$8,000; small restaurants $1,500-$3,000, medium groups $3,000-$7,000, national chains $7,000-$15,000. Multi-unit groups pay more because of location count, creative variants and reporting. — [Stackmatix restaurant marketing agency](https://www.stackmatix.com/blog/restaurant-marketing-agency); [ClicksGeek local marketing pricing 2026](https://clicksgeek.com/local-marketing-services-pricing/); [Financial Models Lab](https://financialmodelslab.com/blogs/business-insights/restaurant-marketing-agency)
- E-commerce email/SMS agency retainers: $2,500-$8,000/month; one package at $2,500/month includes 2 new flows, 6 campaigns and 2-5 SMS campaigns per month. — [EightX](https://eightx.co/blog/klaviyo-hidden-fees-esp-invoice); [Contra listing](https://contra.com/s/mONUmAco-ecommerce-email-marketing)
- Klaviyo software cost for small lists: ~$30-$45/month at 1,000 contacts; $360-$510 at 25,000. — [MoEngage](https://www.moengage.com/blog/klaviyo-pricing/)
- Toast data: average "date night" at a restaurant cost $121, up more than 75% in 5 years (flag: 2023). — [Business Wire, Toast (2023)](https://www.businesswire.com/news/home/20230302005804/en/New-Toast-data-finds-the-Average-Date-Night-at-a-Restaurant-Costs-121-up-more-than-75-in-5-Years)
- Retail average transaction value $53.98 globally and $22,340.88 average monthly store revenue (flag: 2018 global benchmark). — [PaymentsNext](https://paymentsnext.com/2018-global-retail-research-benchmark-results-are-in/)
- Missed-call revenue loss estimates for restaurants: ~$2,250/month (GoSnappy, vendor); $3.65M/yr for a 50-location QSR chain (Revmo, vendor). — [GoSnappy](https://gosnappy.io/blog/the-cost-of-missed-phone-calls-for-restaurants/); [Revmo](https://revmo.ai/guides/state-of-calls-report)

### Inferences
- Pack pricing hypothesis for the agency (to validate): restaurants per-location monthly fee with a multi-location discount, anchored below the $1,500 starter agency retainer for software + AI voice, with done-for-you campaigns as an upsell tier; retail priced per store plus contact tiers, positioned against Klaviyo + agency ($2.5k+) on cost.
- CLV formula for the pack dashboard: CLV = average check × visits per year × expected active years (or × 1/annual churn) × gross margin. The pack should compute it from POS data per tenant rather than rely on industry averages, because no reliable independent-restaurant or boutique averages were found.
- ROI framing per tenant: (calls missed per month × % actionable × average order) for voice; (abandoned carts × recovery rate × AOV) for retail.

### Gaps
- No published setup-fee or per-location price lists from agencies serving restaurants or boutiques were found; no agency-owner survey (e.g., by HighLevel community or Promethean) was retrieved.
- No pricing found for AI voice receptionist products sold to restaurants (e.g., Slang, Maple, Hostie, Revmo) due to search budget.
- No current US average check by segment (QSR/FSR/cafe/bar) or independent-restaurant CLV found.
- No US boutique average order value or CLV found (2018 global benchmark only).

## 8. Compliance

### Takeaway
SMS is the highest-risk channel: A2P 10DLC registration, CTIA SHAFT rules (alcohol needs a DOB-entry 21+ age gate; cannabis is banned outright and CBD effectively banned), TCPA consent/revocation (any reasonable method, honored within 10 business days) and stricter state mini-TCPAs (Florida, Oklahoma 8am-8pm). AI voice order-taking with cards puts the agent in PCI DSS scope unless card capture is handed off (pay-by-link or tokenized IVR). Loyalty programs trigger CCPA financial-incentive notices and Colorado "bona fide loyalty program" rules. The FTC's fake-reviews rule (16 CFR 465, in force since Oct 2024) bans conditioned incentives, insider reviews undisclosed, and review suppression.

### Cited Findings
#### SMS / A2P 10DLC / CTIA
- Alcohol campaigns: CTIA SHAFT guidance requires a robust 21+ age gate on linked websites and opt-in flows; without verified age-gating, alcohol campaigns cannot be approved for A2P 10DLC. — [Klaviyo SHAFT glossary](https://www.klaviyo.com/glossary/what-is-shaft); [OtterText SHAFT guide](https://ottertext.com/shaft-compliance/)
- Twilio rejects 10DLC campaigns with error 30956 "alcohol content without required age verification detected." — [Twilio error 30956](https://www.twilio.com/docs/api/errors/30956)
- Age gate must require date-of-birth entry; a yes/no "over 21?" question is insufficient. — [SimpleTexting](https://simpletexting.com/sms-compliance/prohibited-content-shaft/)
- Cannabis businesses are not permitted to send US SMS/MMS regardless of content; carriers do not permit CBD messaging. — [SendHub prohibited content](https://support.sendhub.com/hc/en-us/articles/4409175834260-Prohibited-message-content-for-SMS-and-MMS); [Talkdesk forbidden content](https://support.talkdesk.com/hc/en-us/articles/53171947872283-Talkdesk-Guide-to-SMS-Compliance-Forbidden-Content-for-A2P-10DLC-Toll-Free-US-and-Canada)
- T-Mobile Severity-0 fines of $500-$2,000 per violation for prohibited A2P content since Feb 15, 2024; SHAFT violations are often Sev-0. — [SendHub](https://support.sendhub.com/hc/en-us/articles/4409175834260-Prohibited-message-content-for-SMS-and-MMS); [Klaviyo](https://www.klaviyo.com/glossary/what-is-shaft)
#### TCPA and state laws
- FCC revocation-of-consent rule effective April 2025: consumers can opt out by any reasonable method; honor within 10 business days; keywords STOP, QUIT, END, REVOKE, OPT-OUT, CANCEL, UNSUBSCRIBE must be honored. — [Vida](https://vida.io/blog/tcpa-2026-what-changed); [Kixie](https://www.kixie.com/sales-blog/tcpa-2026-changes/)
- The more burdensome part of that rule (revocation applying across all unrelated message types) was delayed through April 2026. — [Hunton](https://hunton.com/privacy-and-information-security-law/burdensome-portion-of-tcpa-rule-delayed-through-april-2026)
- Federal quiet hours for marketing texts 8am-9pm recipient local time; Florida (FTSA) and Oklahoma 8am-8pm; at least 12 states have mini-TCPAs with stricter hours, frequency caps or damages. — [Vida](https://vida.io/blog/tcpa-2026-what-changed); [Referrizer](https://support.referrizer.com/en/category/text-campaigns/article/tcpa-quiet-hours-and-state-specific-rules-for-text-campaigns); [Byte Back: state TCPA updates (July 2026)](https://www.bytebacklaw.com/2026/07/looking-back-on-the-last-year-of-state-level-tcpa-updates/)
#### PCI DSS for AI voice orders
- AI reservation/takeout bots that handle card data are in PCI DSS scope; sensitive authentication data (CVV, etc.) must not be stored after authorization; card data in voice streams must be encrypted; tokenization keeps raw card data out of the merchant systems and reduces scope; PCI DSS v4.0.1 future-dated requirements became mandatory March 31, 2025 (sources are AI phone/payment vendors). — [Hostie PCI checklist](https://hostie.ai/resources/ai-phone-agent-pci-compliance-2025-checklist-card-payments-voice); [Shuttle: voice AI ordering payments](https://www.shuttleglobal.com/guides/voice-ai-ordering-payments/); [Revmo PCI guide](https://revmo.ai/blog/pci-compliance-voice-ai)
#### Privacy (loyalty programs)
- CCPA treats loyalty programs that collect personal information as "financial incentives" requiring a notice explaining material terms, how to opt in and how to withdraw; Colorado Privacy Act defines "bona fide loyalty programs" and treats selling or targeted-advertising use of loyalty data as a secondary use needing separate consent that cannot be a condition of participation. — [BakerHostetler](https://www.bakerlaw.com/insights/privacy-vs-perks-comparing-the-ccpas-notice-of-financial-incentive-and-the-colorado-privacy-acts-bona-fide-loyalty-program-rules); [IAPP comparison](https://iapp.org/resources/article/comparison-ccpas-notice-of-financial-incentive-and-colorado-privacy-acts-bona-fide-loyalty-program-rules/)
- California AG sent CCPA non-compliance notices to businesses operating loyalty programs (flag: Jan 2023 sweep). — [Hunton](https://www.hunton.com/privacy-and-cybersecurity-law-blog/california-ag-issues-ccpa-non-compliance-notices-to-businesses-operating-loyalty-programs)
- Multi-state comprehensive privacy laws now affect loyalty programs (flag: 2023 article). — [Sheppard Mullin](https://www.sheppard.com/insights/blogs/the-comprehensive-privacy-law-deluge-impact-on-loyalty-programs)
#### FTC reviews rule
- FTC final rule 16 CFR Part 465 (announced Aug 14, 2024) prohibits: fake/false reviews and testimonials; buying reviews where the incentive is conditioned on sentiment (incentives allowed if not conditioned on a positive review); undisclosed insider reviews, including those solicited by officers/managers; company-controlled review sites; review suppression; fake social-media influence indicators. — [Consumer Finance Monitor](https://www.consumerfinancemonitor.com/2024/08/20/ftc-issues-final-rule-to-fight-fake-product-reviews/); [Hogan Lovells](https://www.hoganlovells.com/en/publications/ftc-publishes-final-rule-banning-fake-consumer-reviews-and-testimonials); [BCLP](https://www.bclplaw.com/print/v2/content/1547209/part-ii-what-the-ftcs-final-rule-means-for-fake-reviews-testimonials.pdf)
- Effective date conflict: one search summary said Oct 13, 2024; the rule is widely reported as effective Oct 21, 2024 (60 days after Federal Register publication). Verify against the Federal Register before quoting.

### Inferences
- Pack compliance flags (restaurants): `sells_alcohol` → require DOB age gate on every SMS opt-in path, store `dob` + `age_verified_21`, restrict alcohol-content templates to verified contacts; `bar_or_brewery` same; `cannabis_or_cbd_infused` → SMS disabled, email only. Quiet-hours enforcement per recipient state (8pm cutoff for FL/OK). Opt-out across channels within 10 business days.
- Pack compliance flags (retail): `wine_spirits_beer_shop` → age gate; `cbd_vape_tobacco_shop` → SMS disabled (tobacco is also SHAFT); others standard.
- AI voice payments: design so the LLM never hears or stores the card number. Default to sending a secure pay-by-link (Stripe/POS checkout) by SMS, or hand off to a PCI-certified DTMF/tokenizing IVR; never record or transcribe card digits. This keeps the CRM out of PCI scope.
- Reviews: send review requests to all customers (no sentiment-based gating), never condition incentives on positive reviews, disclose staff/owner reviews, never hide negative reviews on owned sites. Unverified this session: FTC's 2023 Endorsement Guides also say selectively soliciting only likely-positive reviewers can be deceptive, and Google prohibits review gating; verify before citing.
- Unverified this session: the FCC's one-to-one consent rule was vacated by the 11th Circuit in January 2025; CCPA applies only above revenue/volume thresholds, so most single-location independents are below it, but multi-state groups and loyalty data sales can cross thresholds. Verify before including in the pack.

### Gaps
- Status of the delayed TCPA revocation provision after April 2026 was not confirmed.
- No source gathered on state-specific age-gating rules for alcohol advertising beyond CTIA/carrier policy (e.g., state ABC rules on happy-hour promotion advertising).
- No source on whether recording AI voice calls triggers two-party consent states (e.g., California, Florida) for restaurants; needs legal check.

## 9. Market attractiveness

### Takeaway
Restaurants are the larger, more urgent market: ~606,000 restaurant establishments (NAICS 7225, Census-derived) and >1M foodservice outlets, $1.55T 2026 sales, high tech adoption (Toast alone ~180,000 locations), and a quantifiable pain (missed calls) that sells AI voice. Downsides: thin margins (FSR 3-6%, QSR 6-10%), 42% unprofitable, ~53% five-year survival, and POS vendors bundling their own marketing/loyalty. Independent retail is smaller per-account but has public, self-serve APIs (Shopify/Square/Lightspeed/Clover), clear e-commerce automations, and similar survival (54%). Recommended order: restaurant pack first, retail pack second (reuse most of the engine).

### Cited Findings
#### Restaurants
- 2026 projected restaurant/foodservice sales $1.55T, real growth 1.3%; 15.8M jobs; more than 1 million restaurant and foodservice outlets. — [National Restaurant Association, Feb 12, 2026](https://www.restaurant.org/research-and-media/media/press-releases/persistent-cost-increases-and-enduring-demand-will-shape-the-restaurant-industry-in-2026)
- NAICS 7225 (Restaurants and Other Eating Places): 450,319 firms, 606,091 establishments, 10.87M employees, $253.5B annual payroll (Census County Business Patterns via aggregator; reference year not stated). A commercial database counts 739,234 establishments (includes non-employer/other methods). — [Mewayz NAICS 7225](https://data.mewayz.com/industry/7225); [Infobel Pro](https://www.infobelpro.com/naics-code/7225/restaurants-and-other-eating-places)
- 42% of operators said their restaurant was not profitable; 60% saw softer traffic. — [NRA, Feb 2026](https://www.restaurant.org/research-and-media/media/press-releases/persistent-cost-increases-and-enduring-demand-will-shape-the-restaurant-industry-in-2026)
- Profit margins: full service 3-6% (2-6% range), QSR 6-10% (vendor blogs). — [Lightspeed restaurant profit margins](https://www.lightspeedhq.com/blog/complete-guide-to-restaurant-profit-margins/); [Toast blog](https://pos.toasttab.com/blog/on-the-line/most-profitable-fast-food-chains)
- Toast ~180,000 locations (June 30, 2026), +22% YoY. — [Toast Q2 2026](https://lasvegassun.com/news/2026/aug/04/toast-announces-second-quarter-2026-financial-resu/)
- Two-thirds of restaurant leaders expect AI/automation to improve their business (Jan 2025). — [Square](https://squareup.com/us/en/press/future-of-commerce-us)
#### Retail
- Small specialty retail stores (IBISWorld category, not all independent retail): 264,251 businesses in 2025 (+6.6% vs 2024; +11.8%/yr average 2020-2025), 476,870 employees, $68.8B market size. — [IBISWorld](https://www.ibisworld.com/industry-statistics/number-of-businesses/small-specialty-retail-stores-united-states/); [IBISWorld market size](https://www.ibisworld.com/united-states/market-size/small-specialty-retail-stores/1106)
- Independent share of retail stores: Michigan 73.5%; among the 20 largest cities, Los Angeles 69.4% and San Francisco 67.9% (2024). — [FashionUnited](https://fashionunited.com/news/retail/top-us-cities-paving-the-way-for-independent-retailers/2024070160717)
- Average net profit margin for clothing and accessories stores ~2%. — [ProjectionHub](https://www.projectionhub.com/post/9-boutique-financial-statistics)
- North American independent retailers' average gross margin 53.46% (flag: 2018 benchmark). — [Inside Retail NZ (2019)](https://insideretail.co.nz/2019/06/20/kiwi-independent-retailers-lead-worldwide/)
- 64% of retailers plan to invest in online stores (Jan 2025). — [Square](https://squareup.com/us/en/press/future-of-commerce-us)
#### Both
- Five-year establishment survival: Retail Trade 54.2%; Accommodation and Food Services 52.8% (all-business median 49.9%), from BLS Business Employment Dynamics via aggregator. — [Founder Reports](https://founderreports.com/business-failure-statistics/)
- BLS: 34.7% of establishments born in 2013 were still operating in 2023 (all industries). — [BLS TED 2024](https://www.bls.gov/opub/ted/2024/34-7-percent-of-business-establishments-born-in-2013-were-still-operating-in-2023.htm)

### Inferences
- Pack build order: (1) Restaurants (QSR/fast casual/pizza first because missed-call rates are highest, then FSR/bars for reservations, events and reviews; cafes are lower-ticket and likely price-sensitive); (2) Independent retail with e-commerce (Shopify-led); (3) Retail without e-commerce (Square/Clover-led, clienteling + SMS).
- Churn risk for the agency: roughly half of new establishments in both industries close within five years, and many restaurants are unprofitable, so monthly contracts need low setup friction, short time-to-value (AI voice live in days) and multi-location groups as the preferred ICP (more stable, higher ACV).
- Competitive risk: Toast, Square, Clover and Shopify bundle marketing, loyalty and email at low cost, so the pack must win on AI voice/chat, unified inbox, cross-system attribution and done-for-you campaigns, not on basic email.
- Unverified this session: owners typically buy via POS app marketplaces (Toast Partner Connect, Square App Marketplace, Shopify App Store), peer referral, and local agency sales; no 2024+ survey confirming buying channels was retrieved.

#### Shared vs different (summary for the report writer)
- Shared: visit/transaction-driven; lifecycle computed from POS/e-commerce; small share of customers drives most revenue; loyalty, birthday, win-back and review-request automations; SMS-first with TCPA/10DLC/SHAFT exposure (bars, wine shops, CBD/vape shops); POS integration is the data backbone; thin net margins and ~50% five-year survival; owners value human recognition over tech (Resy: being remembered; Square: 83% value knowledgeable staff).
- Restaurants differ: phone volume and missed calls (AI voice is the hero module), reservations owned by third-party platforms, third-party delivery dependency, perishable time-of-day demand (slow-night promos), catering/private-event deal pipelines with deposits, Toast's gated API.
- Retail differs: e-commerce cart abandonment (~70%), product catalog and inventory-aware campaigns (new arrivals by size/style), clienteling by associate, special-order/consignment/wholesale pipelines, longer purchase cycles and holiday seasonality, open self-serve POS/e-com APIs, Klaviyo as the incumbent to displace.

### Gaps
- Exact current Census CBP counts for full-service (722511), limited-service (722513), snack/coffee (722515), bars (722410), and for clothing (4581), specialty/gift/hobby (459) retailers were not retrieved (Census API requires a key); the NAICS 7225 figure's reference year is unstated.
- No source on the share of restaurants that are independent vs chain, or that are 1-50 location groups.
- No source on SMB churn of marketing-software/agency clients in these verticals.
- Typical annual revenue per independent restaurant or boutique (US, 2024+) not found.
