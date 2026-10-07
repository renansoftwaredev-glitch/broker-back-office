# Independent retail industry pack (boutiques, specialty retail, local shops)

Archetype: hospitality / retail (base pack: [_shared.md](_shared.md)). Build priority: **#19 of 23**. It reuses most of the restaurant engine. Compliance: **Low** (except wine, spirits, CBD, vape and tobacco shops). Integration: **Low difficulty** (Shopify, Square, Lightspeed R-Series and Clover all have public OAuth APIs).

Build order inside the pack: boutiques with e-commerce (Shopify-led) first, then stores without e-commerce (Square / Clover-led, clienteling + SMS).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US businesses | Small specialty retail stores (IBISWorld category, not all independent retail): 264,251 businesses in 2025 (+6.6%; +11.8%/yr 2020–25), 476,870 employees, $68.8B market | IBISWorld |
| Independent share | Independents are 73.5% of retail stores in Michigan; 69.4% in Los Angeles and 67.9% in San Francisco (2024) | FashionUnited |
| Typical revenue | Average monthly store revenue $22,340.88; 482 transactions a month (**2018 global benchmark**) | Vend / Lightspeed via PaymentsNext |
| Average ticket | Average transaction value $53.98 (2018 global). No current US boutique AOV | PaymentsNext |
| Margins | Clothing and accessories stores net ~2%. North American independents' gross margin 53.46% (2018) | ProjectionHub; Inside Retail |
| Customer lifetime value | No US boutique CLV. Repeat customers are cited as 70% more likely to buy and spending 30% more (secondary, original study unknown). Recommended churn 5–7% a year (Endear, vendor opinion) | Small Business Trends; Endear |
| E-commerce | Average cart abandonment 70.22% (Baymard, mean of 50 studies, Sept 2025). 64% of retailers plan to invest in online stores (Square, Jan 2025) | Baymard; Square |

## 2. What they need and why

| Module | Fit | Pain it solves for a shop |
|---|---|---|
| 1 Core CRM | Core | Sizes, favorite brands and past purchases on file (clienteling), plus special orders. |
| 2 Conversations inbox | Core | Boutiques sell by text and DM: new arrivals, holds, "do you have this in a 6?" |
| 3 AI agents | Core (text / chat); voice optional | Answers availability, hours, order status and special-order requests so the owner is not stuck in DMs. No retail call-volume data exists, so voice is optional. |
| 4 Campaigns | Core | ~70% of online carts are abandoned. Cart recovery, post-purchase, new arrivals matched to preferences, VIP events, win-back, reviews. |
| 5 Attribution | Core | Ties SMS and email to POS and online orders. |
| 6 Website + forms | Optional | E-commerce usually lives on Shopify / Square Online. Forms for special orders, consignment and styling requests. |
| 7 Calendar | Optional | Personal styling, fittings, workshops and classes (craft, yarn, plant, wine-tasting shops). |
| 8 Billing | Optional | VIP clubs, subscription boxes, layaway / deposits, wholesale invoices. |
| 9 Integrations | Core | Shopify / Square / Lightspeed / Clover customer and order sync; Klaviyo import. |

## 3. Money it saves or earns

One independent boutique with a Shopify (or Square) online store.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Online checkouts started per month | 300 | 300 | assumption |
| Cart abandonment rate | 70.22% | 70.22% | Baymard (mean of 50 studies, Sept 2025) |
| Abandoned carts recovered | 3% | 6% | assumption |
| Average order value | $54 | $75 | Vend/Lightspeed 2018 global ATV $53.98 (pre-2024); base $75 (assumption) |
| First-time buyers per month | 80 | 80 | assumption |
| Extra first → second purchase conversion | 3% | 6% | assumption |
| Lapsed customers | 500 | 500 | assumption |
| Share won back per month | 1% | 2% | assumption |
| Owner hours saved per month (DMs, availability questions) | 8 | 16 | assumption |
| Cost per hour | $20 | $25 | assumption |
| Software replaced per month | $30 | $45 | Klaviyo ~$30 email / ~$45 email+SMS at 1,000 contacts (third-party pricing guide) |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Abandoned-cart recovery | carts × abandonment × recovery × AOV | $340 | $950 |
| Second-purchase conversion | first-time buyers × extra conversion × AOV | $130 | $360 |
| Win-back | lapsed × win-back rate × AOV | $270 | $750 |
| Hours saved | hours × hourly cost | $160 | $400 |
| Software consolidation | replaced subscription | $30 | $40 |
| **Total per month** | | **$930** | **$2,500** |
| Suggested Growth tier price (inference, see §4) | | $397 | $397 |
| **Net gain per month** | | **$533** | **$2,103** |
| Return on Growth price | | 2.3x | 6.3x |

- If the shop pays a Klaviyo agency ($2,500–$8,000/mo, EightX), consolidation is far larger than shown.
- Not counted: special orders, wholesale, reviews. No retail missed-call data exists in the notes.

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price per store (inference) |
|---|---|---|
| Starter | POS / Shopify-synced contacts, DM + web chat agent, review requests, inbox | $149/mo, self-serve setup |
| Growth | Starter + cart / browse recovery, second-purchase and win-back flows, new-arrival matching by size and style, revenue attribution, Klaviyo import | $397/mo + $500 setup |
| Complete | Growth + special-order / wholesale / consignment pipelines, styling appointments, VIP club billing, associate-assigned outreach, done-for-you campaigns | $997/mo + $1,000 setup |

Benchmarks:

- E-commerce email / SMS agencies charge **$2,500–$8,000/mo** (e.g., $2,500/mo for 2 new flows, 6 campaigns and 2–5 SMS campaigns). That is above what most small boutiques can pay.
- Klaviyo itself costs ~$30–$45/mo at 1,000 contacts and $360–$510 at 25,000.
- The notes' inference: price per store plus contact tiers, positioned on cost against Klaviyo + agency.

## 5. Pipelines

- **Customer lifecycle (computed):** Subscriber → First Purchase → Second Purchase (key milestone) → Repeat (3+ orders) → VIP / Top Client (top decile spend) → At Risk → Lapsed (120+ days, category-dependent) → Win-Back Sent → Reactivated. Online-only state: Abandoned Cart / Browse (timed; auto-exits on purchase).
- **Special / custom order:** Request → Sourced & Quoted → Deposit Paid → Ordered from Vendor → Arrived → Customer Notified → Picked Up / Shipped / Cancelled.
- **Wholesale, B2B and corporate gifting:** Inquiry → Samples / Catalog Sent → Quote → PO Received → Fulfilled → Reorder Due / Lost.
- **Personal shopping / styling:** Booked → Pre-pull Prepared → Appointment Held → Purchased / Follow-up.
- **Consignment / resale intake:** Items Submitted → Appraised → Accepted → Listed → Sold → Payout Sent / Returned to Consignor.
- **Events / trunk shows / workshops:** RSVP handled by the calendar, not a pipeline.

## 6. Custom fields

Base fields are in `_shared.md`. Retail adds:

| Field | Record | Type |
|---|---|---|
| channel_mix | Contact | Dropdown: in-store only, online only, omnichannel |
| return_count | Contact | Number |
| last_abandoned_cart_value + abandoned_cart_date | Contact | Currency + datetime |
| sizes (tops, bottoms, dress, shoe, ring) | Contact | Per-category dropdowns |
| preferred_brands | Contact | Multi-select |
| style_preferences / color_preferences | Contact | Multi-select |
| category_affinity | Contact | Multi-select (computed from orders) |
| wishlist | Contact | Text / product references |
| preferred_associate | Contact | User lookup |
| gift_recipients | Contact | Long text (names, occasions, sizes) |
| vip_flag | Contact | Boolean |
| requested_item | Deal | Text |
| vendor | Deal | Dropdown |
| quoted_price / deposit | Deal | Currency |
| eta_date | Deal | Date |
| quantity | Deal | Number |
| payment_terms | Deal | Dropdown: prepaid, Net 15 / 30 |
| po_number | Deal | Text |
| reorder_date | Deal | Date |
| consignor_payout_pct | Deal | Percent |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Shopify (POS + e-commerce) | Most common for boutiques with e-commerce; 68.64% of a retail-specific POS category (low-quality web-detection method). Offline GMV +26% in a recent Q4 (secondary) | Admin GraphQL (2026-10): Customer exposes `numberOfOrders`, `amountSpent`, `lastOrder`, tags, addresses, email / SMS marketing consent states + consent-update mutations. Needs `read_customers`; protected customer data only for apps with a legitimate use | Build first; sync consent states both ways |
| Square | SMB retail | 20+ free self-serve REST APIs (catalog, inventory, orders, customers, loyalty); OAuth 2.0; sandbox; webhooks | Build early |
| Lightspeed Retail (R-Series) | ~146,000 total locations, ~92,000 in "growth engines" (Sept 2025; not US-only) | Public OAuth2 API (Customer, Sale, Item, Shop, Order, Inventory, Employee, Vendor); documented rate limits. X-Series (ex-Vend) has a separate API (unverified) | Direct API |
| Clover | SMB | REST API (inventory, orders, payments); OAuth 2.0 | Direct API |
| Klaviyo | Incumbent for e-commerce email / SMS | Public REST API believed to exist (unverified) | Import profiles and consent; displacement target |

Store owners report trouble getting salespeople to actually use a CRM (National Jeweler). Keep associate tasks inside the inbox and mobile flows.

## 8. KPIs for the dashboard

- Net sales.
- Average transaction value / AOV.
- Units per transaction.
- Conversion rate (in-store traffic and online).
- Sales per square foot.
- Gross margin and GMROI.
- Sell-through and inventory turnover.
- Repeat purchase rate.
- Time to second purchase.
- Customer lifetime value.
- Cart recovery rate and recovered revenue.
- Email / SMS-attributed revenue share.
- Review rating.

## 9. AI agent scripts

**Retail-specific jobs:**

- Answer "in stock?", size, hours, order-status and shipping questions from POS / Shopify data.
- Take special-order requests and send a deposit link.
- Place holds per store policy.
- Send new-arrival alerts to customers whose sizes and styles match.
- Run abandoned-cart and browse recovery.
- Book styling appointments.
- Run consignment intake.
- Request reviews after purchase.

**Must never:**

- Promise stock that inventory does not show.
- Take card numbers. Use a checkout link.
- Send alcohol promotions to contacts without DOB age verification (wine / spirits / beer shops).
- Text CBD, vape or tobacco promotions.
- Gate reviews or reward only positive ones.

## 10. Compliance flags

- `wine_spirits_beer_shop`: DOB age gate on SMS opt-in; alcohol content only to verified contacts.
- `cbd_vape_tobacco_shop`: SMS disabled (SHAFT); email only.
- **Shopify protected customer data:** the app must justify its use. Mirror Shopify's consent states rather than overriding them.
- **TCPA:** opt-out by any reasonable method within 10 business days; quiet hours by state.
- **Loyalty / VIP clubs:** CCPA financial-incentive notice; Colorado bona fide loyalty program rules.
- **FTC review rule.**

## 11. Gaps

- No current US retail benchmarks (only 2018 global data for ATV, margins and monthly revenue).
- No US boutique AOV or CLV.
- No retail phone-call volume or missed-call data.
- No reliable independent-retail POS market share.
- Square, Clover and Lightspeed customer-object field lists were not fetched.
- Lightspeed X-Series and Klaviyo APIs were not verified.
- No setup-fee or per-store agency price lists.
- No 2024+ survey of KPIs owners actually track.

## 12. Sources

- https://www.ibisworld.com/industry-statistics/number-of-businesses/small-specialty-retail-stores-united-states/
- https://www.ibisworld.com/united-states/market-size/small-specialty-retail-stores/1106
- https://fashionunited.com/news/retail/top-us-cities-paving-the-way-for-independent-retailers/2024070160717
- https://paymentsnext.com/2018-global-retail-research-benchmark-results-are-in/
- https://insideretail.co.nz/2019/06/20/kiwi-independent-retailers-lead-worldwide/
- https://www.projectionhub.com/post/9-boutique-financial-statistics
- https://smallbiztrends.com/customer-retention-rate-tips-advice/
- https://mi9retail.com/wp-content/uploads/2016/10/The-Power-of-Clienteling-Case-Study.pdf
- https://endearhq.com/blog/clienteling-metrics-to-obsess-over
- https://baymard.com/lists/cart-abandonment-rate
- https://squareup.com/us/en/press/future-of-commerce-us
- https://retail-insider.com/retail-insider/2025/01/squares-future-of-commerce-report-reveals-2025-business-trends-in-restaurants-retail-and-beauty/
- https://www.nationaljeweler.com:443/articles/11791-squirrel-spotting-customer-retention-mindset-the-new-crm
- https://shopify.dev/docs/api/admin-graphql/latest/objects/Customer
- https://www.saleswhale.com/tech/point-of-sale-pos/square-for-retail-market-share
- https://longportapp.cn/en/topics/27141221
- https://supergood.ai/api-report-card/square-for-retail
- https://www.lightspeedhq.com/news/lightspeed-announces-second-quarter-2026-financial-results-and-raises-outlook-for-fiscal-2026/
- https://developers.lightspeedhq.com/retail/introduction/introduction/
- https://docs.clover.com/dev/docs/clover-rest-api-index
- https://eightx.co/blog/klaviyo-hidden-fees-esp-invoice
- https://www.moengage.com/blog/klaviyo-pricing/
- https://klaviyo.com/uk/pricing
