# Hospitality + retail base pack (shared by restaurants and independent retail)

Both industries are **visit / transaction-driven, not pipeline-driven**. The restaurant and retail files list only their differences. Field lists and thresholds are design recommendations grounded in the cited sources.

## The shared business model

- The primary CRM object is the **contact with a computed lifecycle stage**, recalculated nightly from POS and e-commerce transactions (visit count, last visit, rolling spend). Staff never drag it by hand.
- **Revenue concentrates in a few regulars.** Up to 50% of restaurant order volume can come from just 7% of guests (Toast + Resy Regulars Report 2026, vendor data). The lifecycle must surface Regular / VIP / At-Risk automatically.
- **Recognition beats points.** Nearly half of diners say being remembered by staff makes them feel most valued, but only 30% consistently get it (Resy). 83% of consumers value knowledgeable staff more than any technology (Square). The pack pushes guest notes and preferences to staff.
- **Deal pipelines exist only for discrete, quotable deals:** catering, private events, large groups, wholesale, special orders, consignment.

Lifecycle thresholds are configuration:

- **Regular** = 3+ visits in a rolling 12 months (adapted from Resy's definition).
- **VIP** = top ~7% by spend or frequency.
- **At Risk** = no visit in 2x the guest's own median gap, with a fixed fallback: 60 days for restaurants, 120 days for retail.
- **Loyalty enrollment** is a tracked milestone. Toast reports it lifts return rate from ~7% to ~30%.

## Base module fit

| Module | Base call | Why |
|---|---|---|
| 1 Core CRM | Core | Computed lifecycle and segments; pipelines only for quotable deals |
| 2 Inbox | Core | SMS replies to campaigns, web chat, Instagram / Facebook DMs, review-response queue |
| 3 AI agents | Core (restaurants: voice is the hero; retail: text / chat core, voice optional) | Missed calls (restaurants); product / availability questions (retail) |
| 4 Campaigns | Core | Win-back, birthday, loyalty, review requests, cart recovery |
| 5 Attribution | Core | Campaign → POS revenue matching justifies the fee |
| 6 Website + forms | Optional | Sites usually come from POS or e-commerce vendors. Forms for catering, special orders and consignment are the must-have pieces |
| 7 Calendar | Optional | Reservations stay in OpenTable / Resy / Tock / SevenRooms; use it for events, tastings, styling appointments, classes |
| 8 Billing | Optional | Deposits, invoices, clubs, subscription boxes; gift cards usually stay in the POS |
| 9 Integrations | Core | POS / e-commerce sync is the data backbone |

## Shared pain points

- Weak retention and no guest data.
- Reviews and reputation.
- SMS-first marketing with heavy compliance exposure (alcohol, CBD, quiet hours).
- **Thin margins and high closure rates.**
  - Five-year survival: retail 54.2%, food services 52.8% (BLS BED via aggregator).
  - Clothing store net margins ~2%.
  - Restaurant margins: full service 3–6%, QSR 6–10%.
- **Competition from bundled POS marketing.** Toast, Square, Clover and Shopify bundle marketing, loyalty and email cheaply. Win on AI voice / chat, unified inbox, cross-system attribution and done-for-you campaigns, not on basic email.

## Shared custom fields (computed from POS / e-commerce unless noted)

| Field | Record | Type |
|---|---|---|
| first_visit_date / first_purchase_date | Contact | Date (computed) |
| last_visit_date / last_purchase_date | Contact | Date (computed) |
| visit_count / order_count | Contact | Number (computed) |
| average check / AOV | Contact | Currency (computed) |
| lifetime_spend | Contact | Currency (computed) |
| median_days_between_visits | Contact | Number (computed; drives At-Risk) |
| lifecycle_stage | Contact | Dropdown (computed) |
| loyalty_member / loyalty_points / loyalty_tier | Contact | Boolean / number (synced) / dropdown |
| home_location / preferred_store | Contact | Dropdown |
| birthday / anniversary | Contact | Date (month / day; year optional) |
| sms_consent / email_consent | Contact | Boolean + consent_timestamp + consent_source (POS receipt, Wi-Fi portal, web form, keyword, reservation platform) + consent_text_version |
| age_verified_21 + age_verified_date + dob | Contact | Boolean + date + date (only where alcohol messaging is used) |
| last_review_rating / platform / feedback_flag | Contact | Number / dropdown / boolean |
| acquisition_source | Contact | Dropdown |

## Shared ROI drivers (formulas)

- **Recovered calls / carts** = volume × missed or abandoned share × actionable / recovery rate × order value
- **Loyalty / second purchase** = new enrollees or first-time buyers × extra return rate × check
- **Win-back** = lapsed × win-back rate × check
- **CLV for the dashboard** (from the notes) = average check × visits per year × expected active years (or × 1 / annual churn) × gross margin, computed from each tenant's own POS data. No reliable independent-restaurant or boutique averages exist.

## Base offer tiers

| Tier | Modules | Job it does |
|---|---|---|
| **Starter** | 1 (POS-synced contacts and lifecycle), 2, 3 (restaurants: AI voice; retail: chat), 4 (review requests), 9 (POS / e-com sync) | Answer every guest and capture their data |
| **Growth** | Starter + 4 (win-back, birthday, loyalty, cart recovery), 5 (campaign → POS revenue), forms for catering / special orders | Bring guests back and prove it |
| **Complete** | Growth + deal pipelines (catering / events / wholesale), 8 (deposits, clubs), back-office agent (VIP digest, review summaries), done-for-you campaigns, multi-location reporting | Run guest relationships across locations |

Price benchmarks:

- Restaurant agencies: $499–$3,500/mo band overall. Single location starter retainer **$1,500–$3,000**; growth retainer incl. paid media, local search, CRM and reporting $4,000–$8,000. Small restaurants $1,500–$3,000, medium groups $3,000–$7,000, national chains $7,000–$15,000 (Stackmatix; ClicksGeek; Financial Models Lab).
- E-commerce email / SMS (Klaviyo) agencies: **$2,500–$8,000/mo**. One package at $2,500/mo includes 2 new flows, 6 campaigns and 2–5 SMS campaigns (EightX; Contra).
- Klaviyo software: free up to 250 profiles; ~$30–$45/mo at 1,000 contacts; $360–$510 at 25,000.
- The notes' inference:
  - Restaurants: price per location, below the $1,500 starter retainer, for software + AI voice, with done-for-you as an upsell.
  - Retail: price per store plus contact tiers, against Klaviyo + agency ($2.5k+).

Setup fees and per-location price lists were not found.

## Base AI agent script

**Jobs:**

- Answer questions: hours, menu or inventory, parking, order status.
- Capture opt-in with compliant wording.
- Route complaints to the manager before they become reviews.
- Send review requests to **every** customer.
- Draft review responses.
- Send win-back and birthday offers.
- Produce a pre-shift VIP digest for staff (back-office agent).

**Must never:**

- **Hear, read or store a card number.** Send a secure pay link (Stripe Checkout / POS checkout) by SMS, or hand off to a PCI-certified DTMF / tokenizing IVR. Never record or transcribe card digits.
- Gate review requests on sentiment, condition incentives on positive reviews, or hide negative reviews.
- Send alcohol content to contacts without DOB age verification.
- Text outside quiet hours (8pm cutoff for FL / MD; 9pm federal and in OK).

## Base compliance flags

| Flag | Rule | Source |
|---|---|---|
| A2P 10DLC / CTIA SHAFT | Alcohol campaigns need a robust 21+ age gate with **date-of-birth entry** (yes / no is not enough). Twilio rejects with error 30956 otherwise. Cannabis cannot send US SMS at all; carriers do not allow CBD messaging. T-Mobile Sev-0 fines $500–$2,000 per violation since Feb 15, 2024 | Klaviyo; SimpleTexting; Twilio; SendHub; Talkdesk |
| TCPA revocation | Opt-out by any reasonable method, honored within 10 business days (April 2025). STOP, QUIT, END, REVOKE, OPT-OUT, CANCEL, UNSUBSCRIBE. The "revoke-all" portion was delayed (see the cross-cutting compliance file for the current Jan 31, 2027 date) | Vida; Kixie; Hunton |
| Quiet hours | Federal 8am–9pm local; Florida and Maryland 8am–8pm, Oklahoma 8am–9pm; 12+ states have mini-TCPAs | Vida; Referrizer; Byte Back; [LeadGen Economy](https://www.leadgen-economy.com/blog/state-mini-tcpa-laws-ftsa-otsa/) |
| PCI DSS | AI bots handling card data are in scope. Tokenization or pay-links keep the CRM out of scope. PCI DSS v4.0.1 future-dated requirements mandatory since March 31, 2025 (vendor sources) | Hostie; Shuttle; Revmo |
| Loyalty privacy | CCPA treats loyalty programs as "financial incentives" needing a notice. Colorado's "bona fide loyalty program" rules require separate consent for selling or targeted-ad use of loyalty data | BakerHostetler; IAPP |
| Reviews | FTC 16 CFR Part 465: no fake reviews, no sentiment-conditioned incentives, no undisclosed insider reviews, no suppression | FTC; Hogan Lovells |

Most single-location independents are probably below CCPA thresholds, but multi-state groups and loyalty-data sales can cross them. This was unverified in the hospitality notes; see cross-cutting/compliance-and-hosting.md §7.

## Sources

- https://blog.resy.com/newsroom/the-regulars-report-2026-resy-toast/
- https://pos.toasttab.com/zh-us/blog/data/restaurant-loyalty-program-return-rate
- https://squareup.com/us/en/press/future-of-commerce-us
- https://founderreports.com/business-failure-statistics/
- https://www.projectionhub.com/post/9-boutique-financial-statistics
- https://www.lightspeedhq.com/blog/complete-guide-to-restaurant-profit-margins/
- https://www.stackmatix.com/blog/restaurant-marketing-agency
- https://clicksgeek.com/local-marketing-services-pricing/
- https://financialmodelslab.com/blogs/business-insights/restaurant-marketing-agency
- https://eightx.co/blog/klaviyo-hidden-fees-esp-invoice
- https://contra.com/s/mONUmAco-ecommerce-email-marketing
- https://www.moengage.com/blog/klaviyo-pricing/
- https://www.klaviyo.com/glossary/what-is-shaft
- https://simpletexting.com/sms-compliance/prohibited-content-shaft/
- https://www.twilio.com/docs/api/errors/30956
- https://support.sendhub.com/hc/en-us/articles/4409175834260-Prohibited-message-content-for-SMS-and-MMS
- https://support.talkdesk.com/hc/en-us/articles/53171947872283-Talkdesk-Guide-to-SMS-Compliance-Forbidden-Content-for-A2P-10DLC-Toll-Free-US-and-Canada
- https://vida.io/blog/tcpa-2026-what-changed
- https://www.kixie.com/sales-blog/tcpa-2026-changes/
- https://hunton.com/privacy-and-information-security-law/burdensome-portion-of-tcpa-rule-delayed-through-april-2026
- https://support.referrizer.com/en/category/text-campaigns/article/tcpa-quiet-hours-and-state-specific-rules-for-text-campaigns
- https://www.bytebacklaw.com/2026/07/looking-back-on-the-last-year-of-state-level-tcpa-updates/
- https://hostie.ai/resources/ai-phone-agent-pci-compliance-2025-checklist-card-payments-voice
- https://www.shuttleglobal.com/guides/voice-ai-ordering-payments/
- https://revmo.ai/blog/pci-compliance-voice-ai
- https://www.bakerlaw.com/insights/privacy-vs-perks-comparing-the-ccpas-notice-of-financial-incentive-and-the-colorado-privacy-acts-bona-fide-loyalty-program-rules
- https://iapp.org/resources/article/comparison-ccpas-notice-of-financial-incentive-and-colorado-privacy-acts-bona-fide-loyalty-program-rules/
- https://www.hoganlovells.com/en/publications/ftc-publishes-final-rule-banning-fake-consumer-reviews-and-testimonials


## Corrections (2026-10-07 fact-check)

- Quiet hours: "Florida and Oklahoma 8am–8pm" → Florida and Maryland 8am–8pm, Oklahoma 8am–9pm (federal is 8am–9pm).
