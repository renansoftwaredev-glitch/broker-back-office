# GoHighLevel (HighLevel / LeadConnector): payments and integrations, as of 2026-10-08

Purpose: factual baseline for the Trifecta automation engine plan. Trifecta is building its own CRM to replace GHL.

## 0. Method and caveats (read first)

- **Check date:** every source below was checked on **2026-10-08**. "Page updated" is the "Last updated" stamp the page itself shows.
- **Basis tags:**
  - `V` = page fetched and read.
  - `S` = search excerpt only.
  - `3P` = third-party page.
  - `unverified` = claim seen but not confirmed.
- **How "V" was obtained:** the fetch tool returns a model-written extract of each page, not raw HTML. Treat V as "read through an extractor". Where an extract looked thin or contradicted another page, that is noted.
- **Blocked or unreadable (not bypassed):**
  - G2 and Capterra review pages returned HTTP 403.
  - `marketplace.gohighlevel.com` (home and `/docs/oauth/Overview`) returned only the page title (JS-rendered). Developer docs were not read.
  - `gohighlevel.com/payments` returned 404.
  - The help-center PayPal setup article (`48001204158`) returned no body.
  - The help-center SaaS full setup guide (`48001184920`) returned 404.
- **Help-center base URL:** `https://help.gohighlevel.com/support/solutions/articles/`. Article slugs are shortened to their numeric ID where the full URL is long. The ID alone resolves.
- **"LeadConnector Payments" / "HighLevel Payments":**
  - No page found describes a GHL-owned card processor or merchant-of-record.
  - The one official use of the phrase is Text2Pay requiring "Active HighLevel Payments (Stripe) connection" (see A2).
  - Every processor article read describes a connect-your-own-account model. Treat "GHL's own processing" as **not found**, not as proven absent.

---

## Part A. Payments

### A1. Processors and gateways

Product-area matrix source (V, updated 2026-02-17):
`https://help.gohighlevel.com/en/support/solutions/articles/155000006075`
It maps providers to 15 areas: order forms, form payments, survey payments, email direct checkout, ecommerce store, invoices, recurring invoices, payment links, courses, communities, contact page charge, SaaS mode, calendar/services, service menu, POS.

| Processor | Account model | What works (from matrix and provider article) | Stated limits | Source URL | Basis | Page updated | Checked |
|---|---|---|---|---|---|---|---|
| Stripe | Connect your own Stripe via OAuth (Payments > Integrations). One Stripe account per sub-account. Stripe is the default processor. | Cards plus 19 methods incl. Apple/Google Pay, ACH, SEPA, BACS, BECS, Affirm/Klarna/Afterpay/Zip, iDEAL, Bancontact, Amazon Pay, Revolut Pay, CashApp. Matrix marks Stripe cards Y in all 15 areas. | Pre-existing Stripe payments do not import. Methods vary by country/currency/checkout type. ACH Direct Debit only on invoices (one-time and recurring). BNPL not on recurring invoices, courses, communities, SaaS mode, POS. Apple/Google Pay not on contact page, service menu, POS. | `.../155000005073-getting-started-connect-stripe`; `.../155000002377-manage-payment-methods-displayed-with-stripe-integration`; matrix above | V | 2026-08-18; 2025-02-26; 2026-02-17 | 2026-10-08 |
| PayPal | Connect own PayPal with Client ID + Secret Key. | Matrix Y: order forms, form payments, email direct checkout, ecom store, invoices, recurring invoices, payment links, courses, communities. Pay Later depends on PayPal eligibility. | Matrix N: survey payments, contact page, SaaS mode, calendar/services, service menu, POS. Subscription trigger fires only on subscription creation. No bump products with recurring on order forms. Coupon limits: month-limited subscription coupons and 100%-off with subscriptions fail. | `.../155000004254-adding-paypal-buttons-to-payment-elements`; `.../155000002213-subscription-refund-trigger-for-payments`; `.../155000007524-getting-started-with-coupons`; `.../155000000559-selling-products-on-order-forms-with-available-payment-providers` | V | 2025-09-02; 2024-04-11; 2026-09-18; 2025-02-24 | 2026-10-08 |
| Authorize.net | Connect own merchant account with API Login ID + Transaction Key. US, AU, CA merchants. | Cards only. Invoices, order forms, subscriptions, recurring billing, FDS filters, in-app refunds. Matrix Y in all 15 areas incl. SaaS mode and POS. | Cards only ("more methods coming soon"). Refund needs 24 h wait. The article says memberships and SaaS links keep using Stripe if Authorize.net is default, while the matrix says SaaS mode Y. Conflict between pages, not resolved. | `.../48001231144-authorize-net-integration-for-processing-payments`; matrix | V | 2025-10-06; 2026-02-17 | 2026-10-08 |
| NMI | Connect own NMI account (Gateway ID, Security Key, Public Key). Who underwrites the merchant account is not stated. | Cards (3DS added Sep 2025), recurring and subscriptions, customer vault, order forms, invoices, Text2Pay. ACH on NMI for eligible US/CA accounts via invoices, recurring invoices, subscriptions (up to 5 business days to settle). Matrix Y except service menu and POS. | Setup article: no Apple/Google Pay, one recurring product per checkout, and no in-app refund (portal required). It conflicts with the 2023 refund article that lists NMI as refundable in-app. Mobile POS with NMI is public beta. | `.../48001235741-how-to-set-up-the-nmi-integration-`; `.../155000007497-ach-bank-transfer-support-on-nmi`; `.../155000005576-accepting-in-person-payments-with-nmi-and-authorize-net-in-the-mobile-pos` | V | 2026-06-19; 2026-07-27; 2025-06-23 | 2026-10-08 |
| Square | Connect own Square via API keys, per location. | One-time and subscription payments, order forms, invoices, stores, forms, memberships, payment links. Card reader works in POS only (matrix). 3DS added. Matrix Y except service menu and POS. Failed-payment retries supported. | Jan 2025 article says unavailable for SaaS and rebilling. Matrix (Feb 2026) says SaaS mode Y. Conflict. | `.../155000003314-how-to-connect-and-use-square-payment-processor-in-highlevel`; matrix | V | 2025-01-22; 2026-02-17 | 2026-10-08 |
| Adyen | Bring your own Adyen merchant account (test and live). No HighLevel-managed option mentioned. | Cards, 3DS, full/partial refunds, invoices, payment links, stores, order forms. EU/UK, US, CA. | No wallets (Apple/Google Pay), no BNPL, no terminal at launch. | `.../155000007032-how-to-set-up-the-adyen-integration-` | V | 2025-11-28 | 2026-10-08 |
| Razorpay | Install marketplace app and authenticate with own API keys. India-focused. | One-time, custom-amount and recurring (fixed schedule). Order forms, invoices, links, forms, contact page. Matrix: no communities, contact page, SaaS, service menu, POS. | No SaaS mode or wallet recharge, no off-session saved-card charging. Domain whitelisting required. | `.../155000002559-how-to-integrate-razorpay-within-the-crm` | V | 2025-12-12 | 2026-10-08 |
| Mercado Pago | Own Mercado Pago account, production credentials, CVV-less enabled. | Colombia, Argentina, Chile, Mexico, Uruguay, Peru, Brazil. Subscriptions and off-session payments if CVV-less enabled. | One checkout element per page. No currency conversion. Min card payment 100.00. | `.../155000007562-how-to-integrate-with-mercado-pago-for-accepting-payments-` | V | 2026-09-10 | 2026-10-08 |
| Custom provider (marketplace) | Developer builds a Marketplace app with `queryUrl`, `paymentsUrl` (checkout iframe) and webhook. | One-time and recurring, saved methods, off-session charges, manual subscription schedules, partial and multiple refunds, trials. | HighLevel does not run recurring cycles; the provider must store schedules and charge on each date. Saved cards not shown in Contact > Payments > Manage Cards. | `.../155000002620-how-to-build-a-custom-payments-integration-on-the-platform` | V | 2025-12-29 | 2026-10-08 |
| White-label NMI / Authorize.net provider | Marketplace app that acts as a payment provider. Merchant-account ownership not stated. | Works where NMI/Authorize.net work (order forms, stores, invoices, payment links). | No fee or revenue-share info in article. | `.../155000002747-white-label-payment-provider-solution-for-nmi-authorize-net` | V | 2024-10-07 | 2026-10-08 |
| Manual / offline payments | No gateway. Owner marks orders paid ("Collect Payment"). | Ecommerce store and order forms; invoices allow manual payment recording. Payment Received trigger has a "Manual Payment" source. | Not on payment links. Not for orders with recurring products. "Paid" cannot be reverted. | `.../155000003198-how-to-use-the-manual-payment-method-in-your-ecommerce-store`; `.../155000002177-payment-links`; `.../155000003534-trigger-payment-received` | V | 2024-08-26; 2026-02-01; 2026-04-15 | 2026-10-08 |
| Other (title level) | Pricing page lists Stripe, PayPal, NMI, Authorize.net, Square, Adyen, Razorpay. Help center also has Mercado Pago. Ideas board shows Paystack and Payfast as third-party marketplace apps (R99/month per app). | n/a | Ideas board: SaaS-mode support for custom providers was pending as of July 2024. | `https://www.gohighlevel.com/pricing`; `https://ideas.gohighlevel.com/invoice/p/payment-solutions-for-countries-not-supported-by-stripe` | V | none shown | 2026-10-08 |

Cross-check: `https://help.gohighlevel.com/support/solutions/articles/155000007377-missing-payment-methods-in-stripe-checkout-element` is listed in the provider folder but was not read.

### A2. Payment features

| Feature | What GHL offers | Provider/surface limits | Source URL | Basis | Page updated | Checked |
|---|---|---|---|---|---|---|
| Invoices (one-time) | Line items, discounts, multiple taxes, email or SMS send, test mode, statuses and filters, drafts. Revamped UI adds payment schedules, late fees, processing fees, tips, terms, attachments. Link to opportunities. CSV import. PDF generation. Templates. | Late fees, tips and partial payments must be enabled in invoice payment settings and depend on provider. Without Stripe/gateway, payments are recorded manually. | `.../155000004042-invoices-new-revamped-ui`; `.../48001208702-how-to-create-invoices-in-highlevel`; `.../155000005621-how-to-link-opportunities-with-invoices-and-estimates` | V | 2026-09-19; 2025-07-21 | 2026-10-08 |
| Recurring invoices | Daily/weekly/monthly/yearly/custom or specific-day schedules. End by date or count. Send N days before due. Auto-pay (see workflow action below). | Fields locked once template is active or scheduled. No native CC to extra recipients. This page (Feb 2026) says no automatic reminders for unpaid invoices, but the reminder article (Dec 2025) describes invoice reminders. Contradictory; reminders apply only to invoices created after enabling. | `.../48001219440-how-to-create-and-manage-recurring-invoices-in-highlevel`; `.../155000002942-how-to-streamline-payments-with-automated-invoice-reminders` | V | 2026-02-10; 2025-12-08 | 2026-10-08 |
| Late fees | Flat or percentage, grace period, cap on total late fees. One-time and recurring invoices. | Provider-dependent. | `.../155000006908-how-to-send-your-first-invoice-using-highlevel-`; `.../155000004042-invoices-new-revamped-ui` | V | 2026-08-13; 2026-09-19 | 2026-10-08 |
| Deposits and partial payments | Payer pays at least a minimum percent of the invoice. Works on one-time and recurring invoices. | Stripe, Authorize.net, NMI only. With auto-pay on recurring invoices, partial applies to the first invoice only. | `.../155000002614-how-to-use-partial-payment-for-invoices` | V | 2024-06-06 | 2026-10-08 |
| Installments / payment plans | Payee splits an invoice into percent or fixed installments, each with a due date and status. Reminders per installment. Invoice is paid only when all splits are paid. | Payer can only pay predefined splits. | `.../155000002911-how-to-set-up-flexible-payment-plans-in-invoices` | V | 2026-02-04 | 2026-10-08 |
| Invoice reminders | Email and SMS. Every X hours/days/months before or after due or sent date, with a max count, custom templates, business hours. | Only for invoices created after enabling. | `.../155000002942-how-to-streamline-payments-with-automated-invoice-reminders` | V | 2025-12-08 | 2026-10-08 |
| Estimates / proposals | Estimates and proposals with templates, multiple signers and CC recipients, signature certificate (IP, location, time). Invoice auto-created for the primary recipient after all sign. Estimates can be created on mobile from templates. | Coupons unsupported on estimates and invoices. | `.../155000003712-multiple-recipient-support-on-proposals-and-estimates`; `.../155000007524-getting-started-with-coupons` | V | 2024-10-07; 2026-09-18 | 2026-10-08 |
| Payment links | Single or multiple products, one-time and recurring, URL pre-fill (name/email/phone), post-purchase redirect, brand colors, bulk personalized links. | Stripe and PayPal only. No manual methods. | `.../155000002177-payment-links`; folder `https://help.gohighlevel.com/support/solutions/folders/155000000903` | V | 2026-02-01 | 2026-10-08 |
| Text-to-pay | From Conversations, pick SMS, click Request Payment, choose a product, set discount/tax/due date, send a link. Test and live mode. Apple/Google Pay supported in Text2Pay links (title-level). | Requires Stripe ("HighLevel Payments (Stripe)"), an active sub-account phone number, and at least one product. SMS only. | `.../48001202185-text-to-pay-links`; `.../155000000080-apple-pay-and-google-pay-in-invoices-and-text2pay-links` (title only) | V; title only | 2025-12-04 | 2026-10-08 |
| Products and price catalog | One-time and recurring prices, variants, bulk CSV import, import from Stripe, manual and smart collections, bulk actions, cost price and margin tracking, product deletion rules. | Title-level for most of these; only coupons article read in detail. | folder `https://help.gohighlevel.com/support/solutions/folders/155000000904` | V (titles) | n/a | 2026-10-08 |
| Subscriptions | Recurring products on order forms, payment links and documents. Modify: add/remove products (same frequency and currency), quantity 1 to 1000, edit start/end dates. Pause/resume, cancel, CSV export, in-app cancel for reselling subscriptions. Failed payment creates an invoice and starts retries. | Modify supports Stripe, Square, NMI, Authorize only. No proration; changes apply at next cycle. Eligible statuses scheduled/trialing/active only. | `.../155000006066-how-to-modify-existing-subscriptions`; `.../155000004507-what-happens-in-case-of-a-payment-failure-for-a-subscription-`; folder `https://help.gohighlevel.com/support/solutions/folders/155000000902` | V | 2026-01-15; 2025-11-26 | 2026-10-08 |
| Failed-payment retries (dunning) | Up to 3 retries, gaps of 1, 3, 5 or 7 days (default 3 x 1 day). After the last failure: keep "Unpaid" or auto-cancel (checkbox). Manual retry article exists. | **Provider support listed as NMI, Authorize.net, Square.** Stripe not listed (see ideas board, A5). | `.../155000004691-subscription-settings-failed-payment-retries`; `.../155000008761-how-to-manually-retry-failed-subscription-payments` (title only) | V | 2026-01-15 | 2026-10-08 |
| Coupons | Percent or fixed. Limits: total redemptions, per product/price/variant, one per customer, start/end dates. Recurring: "forever" or a fixed number of months. Works in funnels, stores, websites, payment links, calendars, services, gift-card sell page, and business-facing "Create Subscription". | Unsupported on invoices and estimates. PayPal subscription limits. | `.../155000007524-getting-started-with-coupons` | V | 2026-09-18 | 2026-10-08 |
| Order forms / funnel checkout | 1-step and 2-step order forms (Funnels v2): primary product, order bump, upsell, one-time and recurring. Direct checkout from email campaigns. | Apple/Google Pay Stripe-only. One recurring product per checkout (upsells instead). Trial products without setup fee charge 0 at checkout. | `.../155000000559-selling-products-on-order-forms-with-available-payment-providers`; `.../155000003108-how-to-implement-direct-checkout-in-email-campaigns` (title only) | V | 2025-02-24 | 2026-10-08 |
| Tap to Pay / mobile POS | Tap to Pay on iPhone/Android: contactless, tip option, Stripe only. Readers BBPOS WisePOS E and Stripe S700 over Wi-Fi: chip/tap/swipe, tip prompts, web refunds. NMI and Authorize.net in mobile POS (saved or new card). Square reader works in POS only. | Tap to Pay: US only for general use (beta elsewhere), iPhone XS+ on iOS 16+, Android 8+ with NFC. Readers: needs mobile app 3.103.4+, public beta enrollment. NMI/Auth.net POS: public beta. Fees not stated. | `.../155000000950-tap-to-pay`; `.../155000005873-support-for-bbpos-wisepos-e-and-stripe-s700-internet-readers-on-mobile-pos`; `.../155000005576-accepting-in-person-payments-with-nmi-and-authorize-net-in-the-mobile-pos` | V | 2024-05-03; 2025-09-16; 2025-06-23 | 2026-10-08 |
| Documents and contracts with payment | Product list block with one-time and/or recurring items, optional items, quantities. Invoice generated per selection; setup fee shown separately. Billing starts at signing or custom schedule; end conditions. Reusable templates. Send via SMS. Decline feature. | Provider specifics not stated. | `.../155000002963-how-to-add-recurring-products-in-documents-contracts`; `.../155000006280-send-highlevel-documents-and-contracts-via-sms` (title only) | V | 2026-09-15 | 2026-10-08 |
| Refunds | Full and partial, multiple partial refunds up to the original amount. Google/Apple Pay and cards. Refund workflow trigger. Stripe-initiated refunds now sync status into GHL (Apr 2026 fix). Adyen full/partial. | 2023 article lists Stripe, Authorize.net, NMI, PayPal. It says no refunds of subsequent recurring transactions and a 24 h wait on Authorize.net. NMI setup article (2026) says in-app refunds unsupported. User-level refund permission not available (2023). | `.../48001238332-how-to-manage-refunds-within-the-crm-`; `.../155000007762-stripe-refund-status-sync-fixed-`; `.../155000002213-subscription-refund-trigger-for-payments` | V | 2023-04-26; 2026-04-25; 2024-04-11 | 2026-10-08 |
| Taxes | Manual multiple tax rates (4 decimal places). Tax-inclusive or exclusive pricing and VAT FAQs (title level). Automatic taxes: computed from configured nexus locations, customer address and product tax categories (Avalara tax codes), on web and mobile (invoices, POS, estimates). | Automatic tax needs prior web setup of nexus and tax IDs. Overview page (Feb 2026) calls a Stripe Tax workaround SaaS-payment-links-only and says a primary solution is in development. Mobile page (May 2026) says it is not Stripe Tax. Both are read; status at the time of reading is unclear. | `.../48001224104-how-to-add-taxes-overview`; `.../155000007929-automatic-taxes-on-mobile`; `.../155000006278-automatic-tax-category-ids-and-names` | V | 2026-02-04; 2026-05-12; 2025-09-10 | 2026-10-08 |
| Processing charges (pass fees to customer) | Percent fee with custom label, added to totals. Base = subtotal - discounts + taxes (plus shipping for stores). Works on stores, invoices and estimates, funnels, forms, payment links, surveys, services. | PayPal and custom providers: invoices only. No per-channel variation. Upsell products excluded. Not on mobile-app invoice payments. | `.../155000005519-adding-processing-charges-or-additional-fees-to-customer-payments` | V | 2026-03-03 | 2026-10-08 |
| Receipts, cards on file, bank transfers | Sales receipts, purchase confirmations, cards on file management, SEPA and ACH bank-only invoices (title level except matrix). | n/a | folder `https://help.gohighlevel.com/support/solutions/folders/48000682654` | V (titles) | n/a | 2026-10-08 |
| Gift cards | Folder of 6 articles. Ideas board: dynamic expiration planned (30 votes). | Not read in detail. | `https://help.gohighlevel.com/support/solutions/folders/155000001419`; `https://ideas.gohighlevel.com/invoice` | V (titles) | n/a | 2026-10-08 |
| Accounting sync | QuickBooks two-way and Xero (see Part B). | n/a | see B | V | n/a | 2026-10-08 |

#### A2b. Payment workflow triggers and actions (official)

Payments trigger folder: `https://help.gohighlevel.com/support/solutions/folders/155000000742` (V, checked 2026-10-08).

| Trigger / action | Events, filters, data | Source URL | Basis | Page updated |
|---|---|---|---|---|
| Trigger: Invoice | Paid, Partially Paid, Sent, Viewed, Void. Filters: amount range, tags, custom fields. | `.../155000002835-workflow-trigger-invoice` | V | 2026-05-12 |
| Trigger: Payment Received | Sources: Calendar, External, Form, Funnel, Invoice, Manual Payment, Memberships, Website. Filters: status (success/failed), product, calendar. Data: payment amount, transaction ID. | `.../155000003534-trigger-payment-received` (also `155000003534-workflow-trigger-payment-received`) | V | 2026-04-15 |
| Trigger: Order Submitted | Sources: External, Form, Membership, Order Form, Payment Link, Store, Survey. Filters: product, sub-source, funnel/website, page, submission type (primary/bump/upsell), price. | `.../155000003535-workflow-trigger-order-submitted` | V | 2025-02-12 |
| Trigger: Order Form Submission | Fires on any order-form submit, even without payment. Order Submitted fires only on a real transaction. | `.../155000004303-workflow-trigger-order-submitted-vs-order-form-submission` | V | 2024-12-03 |
| Trigger: Subscription | Created, trial to active, cancelled. Filters: global product, status (Active, Canceled, Expired, Incomplete, Incomplete Expired, Overdue, Scheduled, Trial, Unpaid). | `.../155000003536-workflow-trigger-subscription` | V | 2026-03-23 |
| Trigger: Refund | Success/fail, full/partial, amount and source. Works with Stripe, Authorize.net, NMI. | `.../155000002213-subscription-refund-trigger-for-payments` | V | 2024-04-11 |
| Trigger: Estimates | Sent, Viewed, Accepted, Declined, Invoiced. Filters: status, value, template. | `.../155000003704-workflow-trigger-estimates` | V | 2025-02-13 |
| Triggers: Coupon Code Applied / Redeemed / Redemption Limit Reached / Expired; Product Access Granted / Removed | Titles only in the folder listing. | folder `.../folders/155000000742` | V (titles) | n/a |
| Trigger: Stripe One Time Charge | Works with a default card in Stripe. | `.../48001164254-how-does-the-stripe-one-time-charge-trigger-work-` | V | 2021-09-29 |
| Action: Send Invoice | From user, invoice template, Live or Test mode, channel email/SMS/both. Needs a connected gateway and contact email/phone. No conditional template selection. | `.../155000003494` | V | 2026-02-11 |
| Action: Send Recurring Invoice | Start (action date or fixed), stop (never or after N), frequency, days in advance, channel, test/live. Auto-pay stores the card after first manual payment. | `.../155000005627-recurring-invoices-in-workflows` | V | 2026-02-11 |
| Action: Send Estimate; Void invoice action | Seen in search excerpt (send latest/pending/specific estimate). | `https://help.gohighlevel.com/support/solutions/articles/155000005621` | S | n/a |
| Action gaps | Auto-pay only with Stripe; failed card charges leave the invoice unpaid and need a separate workflow. "Cancel Subscription" action does not exist (A5). | `.../155000005627-recurring-invoices-in-workflows`; `https://ideas.gohighlevel.com/invoice/p/cancel-subscription-action-in-workflows` | V | 2026-02-11 |

### A3. Agency-side billing

| Topic | Fact | Source URL | Basis | Page updated | Checked |
|---|---|---|---|---|---|
| Plans | Starter $97/mo, Unlimited $297/mo, Agency Pro $497/mo (annual $970/$2,970/$4,970), Enterprise custom. Pro lists "Rebill Phone & Email with Markup" and SaaS Mode. Unlimited lists "Rebill Phone & Email (no markup)". | `https://www.gohighlevel.com/pricing` | V | none shown | 2026-10-08 |
| Wallet | Pre-loaded credit; usage (LC Email, Phone, AI) deducts from wallet. Auto-recharge to the card on file below a threshold. Service stops at $0.00 until payment succeeds. The Agency Wallet is always charged for LC Service usage. | `.../155000002095-rebilling-reselling-and-wallets-explained` | V | 2026-09-30 | 2026-10-08 |
| Rebilling | Agency charges sub-accounts for usage. Without markup: $297 and $497 plans. With markup: $497 only. Sub-account must have a valid card. The **Agency Stripe** charges sub-accounts and "keeps all fees"; failed charges cycle through saved methods. | `.../155000002095-rebilling-reselling-and-wallets-explained` | V | 2026-09-30 | 2026-10-08 |
| Reselling | Agency sells add-ons (Yext, WordPress, WhatsApp and others) at its own price. Direct deployment charges the agency card; reselling charges the sub-account through the agency Stripe. | same | V | 2026-09-30 | 2026-10-08 |
| Unified reselling in wallet (Labs) | One dashboard: Subscription, Usage, Marketplace tabs. Global usage-based markup at agency level with sub-account overrides. Does not override SaaS-plan pricing. Bulk actions. "Rebilling" renamed "Usage-based Reselling". Requires Labs opt-in. | `.../155000008356-unified-reselling-experience-in-highlevel-wallet` | V | 2026-08-05 | 2026-10-08 |
| Email rebilling | $497 plan: custom markup multiplier. $297 plan: fixed 1.05x, only with LeadConnector SMTP. Needs card on file; sub-account cannot change SMTP once active. Mailgun $35/50,000 emails is about $0.0007/email (worked example). | `.../48001188579-email-re-billing-on-the-unlimited-297-2970-and-pro-497-4970-plans` | V | 2026-02-04 | 2026-10-08 |
| Official usage rates | Email $0.675 per 1,000. Email validation $2.50 per 1,000. Workflow premium triggers/actions $0.01 per execution. WhatsApp $10/mo per enabled sub-account plus usage. AI Employee: pay-per-use, $50/mo (Growth) or $97/mo per location (Unlimited). Phone follows Twilio rates. | `.../155000001156-highlevel-pricing-guide` | V | 2026-08-22 | 2026-10-08 |
| SaaS wallet (sub-account) | Auto-recharge threshold and amount set in Company Billing. Three credit types: purchased, per-plan complimentary monthly, one-time bonus. Admin can add, debit, view history. SaaS wallets retry failed charges up to 7 times over a week. Agency wallets retry 12 times over 3 days. | `.../48001207115-saas-wallet-credit-management-sub-account-level` | V | 2026-03-05 | 2026-10-08 |
| Phone rebilling | Charge clients for Phone System usage by the agency's rebilling configuration. Map each location to the correct Twilio sub-account (Account SID) before enabling. | `.../48001179177-what-is-agency-managed-twilio-and-phone-rebilling-in-highlevel-` | V | 2026-09-18 | 2026-10-08 |
| SaaS mode V1 | Stripe is system of record. Stripe only. Proration, coupon/discount deflection, self-service reactivation supported. | `.../155000007968-saas-v1-vs-saas-v2-what-s-the-difference-` | V | 2026-09-28 | 2026-10-08 |
| SaaS mode V2 | Agency sub-account is system of record. Multiple providers (an S excerpt lists Stripe, NMI, Square, Authorize.net, Adyen, Mercado Pago). No proration, no coupon deflection, no self-service reactivation. V1 and V2 can run together. | same; `.../155000008015-getting-started-with-the-saas-configurator` | V (V1/V2 differences); S (provider list) | 2026-09-28; 2026-09-12 | 2026-10-08 |
| SaaS configurator | Plans priced monthly or annually. A plan needs at least one feature. Sub-account is created or linked after payment is confirmed. Plan upgrades and downgrades are allowed. Folder also covers non-USD sales, user and contact limits, pause/resume, cancel (titles). | `.../155000008015-getting-started-with-the-saas-configurator`; folder `https://help.gohighlevel.com/support/solutions/folders/48000676654` | V; V (titles) | 2026-09-12 | 2026-10-08 |
| Marketplace app reselling | Agencies set a "Your Profit" markup on usage-based apps. No restriction on the amount. Same markup for all clients (no per-client rate). Clients see only the marked-up price. | `.../155000005501-app-marketplace-agency-reselling-for-apps-with-usage-based-pricing` | V | 2026-03-24 | 2026-10-08 |

### A4. Fees GHL itself charges on payments (official pages only)

- **No official page read states a GHL platform or transaction fee on payments.**
  - Official pricing page: no "platform fee", "transaction fee" or "processing fee" wording. Its "hidden fees" FAQ names only usage-based telecom and AI costs. `https://www.gohighlevel.com/pricing` (V, checked 2026-10-08).
  - Stripe connection article: no fee mention. `.../155000005073-getting-started-connect-stripe` (V, upd 2026-08-18).
  - Official pricing and billing guide: no payment-fee statement. `.../155000001156-highlevel-pricing-guide` (V, upd 2026-08-22).
  - Adyen article: transactions are "processed under your existing Adyen pricing", with no additional transaction fee. `.../155000007032-how-to-set-up-the-adyen-integration-` (V, upd 2025-11-28).
  - PayPal, Authorize.net, NMI and Square articles give no fee info (V).
- **Absence from these pages is not proof of no fee.** A support or legal page could say otherwise.
- **What GHL does charge (official):**
  - Plan prices (A3).
  - Usage items in the A3 pricing guide row.
  - Per-execution fees for premium workflow actions and marketplace triggers/actions, and for the Slack action. `.../155000000571-marketplace-workflow-actions` (V, upd 2025-05-15).
- **Conflicting third-party claims:**
  - A search excerpt (S, unverified) said Starter and Unlimited add a 3% platform fee that drops to 0% on Pro. The page it came from (`https://hlgrowthpartner.com/post/gohighlevel-payments-stripe-invoices-subscriptions-2026`, 3P, 2026-07-25) says GHL "does not add a percentage fee" on standard agency plans when payments run through your own connected Stripe.
  - `https://seedlycrm.com/blog/gohighlevel-transaction-fees` (3P, 2026-07-13) says GHL takes no cut and cites GHL's own pricing documentation.
  - The 3% claim is **unverified**. Do not use it.
- **Third-party processor fees (not GHL's):** Stripe's published card rate (2.9% + 30c US cards) appears in search excerpts (S), not on an official GHL page.

### A5. Known limitations and owner complaints

#### A5a. Official ideas board (user-submitted requests and HighLevel statuses). Source type: **ideas board**.

Board index: `https://ideas.gohighlevel.com/invoice` (Payments) and `https://ideas.gohighlevel.com/invoicing`. All V, checked 2026-10-08.

| Request | Votes | Status as shown | Created | Detail and URL |
|---|---|---|---|---|
| Payment reminders for subscriptions | 385 | In progress (set 2026-05-04) | 2024-07-29 | Wants subscription reminders like invoice reminders. Also asks for more than 3 retry options. `https://ideas.gohighlevel.com/invoice/p/payment-reminders-for-subscriptions` |
| Ability to pass Stripe fees to the customer | 554 | Marked complete; commenters say incomplete | 2024-01-04 | Fee applies to all payment methods, no per-method rates (card vs ACH vs international). `https://ideas.gohighlevel.com/invoice/p/ability-to-pass-stripe-fees-to-the-customer` |
| Access to payments and subscriptions data through the API | 324 | Planned (2025-10-01) | 2023-01-27 | "No way to pull subscription or payment information from the API"; payment data not linked to contacts. `https://ideas.gohighlevel.com/invoice/p/access-to-payments-subscriptions-and-more-data-through-the-api` |
| "Cancel Subscription" action in workflows | 199 | Planned (2026-05-01) | 2025-02-14 | Upgrade flows leave the old subscription active (double billing risk). Wants end-of-cycle cancel and upgrade/downgrade. `https://ideas.gohighlevel.com/invoice/p/cancel-subscription-action-in-workflows` |
| Stripe: retry failed subscription payments automatically or manually | 101 | In progress (2026-05-01) | 2026-03-06 | Submitter says the existing failed-payment-retries feature does not work with Stripe. Matches the help article's provider list (NMI, Authorize.net, Square). `https://ideas.gohighlevel.com/invoice/p/stripe-retry-failed-subscription-payments-automatically-or-manually` |
| Change the receipt template | 93 | Open | n/a | Remove fields such as phone number. `https://ideas.gohighlevel.com/invoice` |
| Custom invoice layouts | 89 | Planned | n/a | PDF upload with dynamic fields. `https://ideas.gohighlevel.com/invoicing` |
| EU reverse charge (automatic taxes) | 76 | Planned | n/a | B2B EU tax. `https://ideas.gohighlevel.com/invoice/p/automatic-taxes-add-eu-reverse-charge` |
| Payment plan vs subscription | 41 | Merged | 2025-08-13 | Every recurring payment is a cancellable subscription; owners want committed payment plans that customers cannot cancel. `https://ideas.gohighlevel.com/invoice/p/option-for-payment-plan-or-subscription-for-recurring-payments` |
| Sync products and services with QuickBooks and Xero | 33 | Planned | n/a | `https://ideas.gohighlevel.com/invoicing` |
| Invoices need to sync to Stripe on creation | 28 | Enhancement, no status | 2025-11-13 | So accounts receivable accrues; commenters say some avoid GHL invoices because of it. `https://ideas.gohighlevel.com/invoice/p/invoices-sync-to-stripe` |
| Different processing fee for CC vs ACH | 13 | Enhancement | n/a | `https://ideas.gohighlevel.com/invoicing` |
| Partially paid invoices do not show balance due | 7 | Enhancement | n/a | `https://ideas.gohighlevel.com/invoicing` |
| Payment received trigger for subscription payments | 68 | Complete (2023-05-04) | 2023-02-25 | Shipped. Example of a closed gap. `https://ideas.gohighlevel.com/invoice/p/payment-received-trigger-for-subscription-payments` |
| Processors for countries Stripe/PayPal/Authorize.net do not cover | 390 | Complete | 2023-02-03 | Closed via third-party marketplace apps (Paystack/Payfast at R99/month per app). SaaS mode support for custom providers pending as of July 2024. `https://ideas.gohighlevel.com/invoice/p/payment-solutions-for-countries-not-supported-by-stripe` |

Board volume: Payments board 1,122 items, Invoicing 572 items (V, `https://ideas.gohighlevel.com`, no date shown).

Dates in this table come from each request page as displayed. A request's "votes" count is a snapshot on 2026-10-08.

#### A5b. Documented limitations (official help center). Source type: **help center**.

| Limitation | Source URL | Basis | Page updated |
|---|---|---|---|
| One Stripe account per sub-account; existing Stripe payments do not import. | `.../155000005073-getting-started-connect-stripe` | V | 2026-08-18 |
| No proration on subscription modification or SaaS V2 plan changes. | `.../155000006066-how-to-modify-existing-subscriptions`; `.../155000007968-saas-v1-vs-saas-v2-what-s-the-difference-` | V | 2026-01-15; 2026-09-28 |
| Custom payment providers: HighLevel does not run recurring billing; saved cards not shown in Manage Cards. | `.../155000002620-how-to-build-a-custom-payments-integration-on-the-platform` | V | 2025-12-29 |
| Dunning provider list excludes Stripe. | `.../155000004691-subscription-settings-failed-payment-retries` | V | 2026-01-15 |
| One recurring product per checkout (order forms; NMI). | `.../155000000559-selling-products-on-order-forms-with-available-payment-providers`; `.../48001235741-how-to-set-up-the-nmi-integration-` | V | 2025-02-24; 2026-06-19 |
| Recurring-invoice template fields locked after activation. | `.../48001219440-how-to-create-and-manage-recurring-invoices-in-highlevel` | V | 2026-02-10 |
| Auto-pay on recurring invoices works only with Stripe; failed charge leaves the invoice unpaid. | `.../155000005627-recurring-invoices-in-workflows` | V | 2026-02-11 |
| Coupons do not work on invoices or estimates. | `.../155000007524-getting-started-with-coupons` | V | 2026-09-18 |
| Processing charges: no per-channel variation; PayPal and custom providers invoices only. | `.../155000005519-adding-processing-charges-or-additional-fees-to-customer-payments` | V | 2026-03-03 |
| Tap to Pay: US only for general use; Stripe only. | `.../155000000950-tap-to-pay` | V | 2024-05-03 |
| Automatic tax: web setup of nexus and tax IDs is a prerequisite. | `.../155000007929-automatic-taxes-on-mobile` | V | 2026-05-12 |
| Help-center pages contradict each other in places (NMI refunds, Square SaaS, Authorize.net SaaS, recurring-invoice reminders). Treat the matrix page as the newest single source, not as infallible. | see A1 and A2 rows | V | various |

#### A5c. Third-party reviews. Source type: **3P review**. Not independently confirmed.

| Source | Claim | Check against official pages | Basis | Date |
|---|---|---|---|---|
| `https://www.ownrops.com/reviews/gohighlevel` (states no affiliate relationship) | Invoicing rated 3/5, "not a priority": no batch invoicing, no job-to-invoice conversion, no automatic overdue reminders, no detailed payment reporting. | The "no automatic reminders" claim is contradicted by the official reminder article (Dec 2025). Other points not verifiable on official pages. | 3P | 2026-03-08 |
| `https://hlgrowthpartner.com/post/gohighlevel-payments-stripe-invoices-subscriptions-2026` (GHL-certified partner, Australia) | Mid-cycle plan changes, complex proration and usage metering are thin. PayPal weaker for subscriptions. No native Xero/MYOB. Manual reconciliation. | "No Xero" is contradicted by the official Xero article (upd 2026-02-09). Proration claim matches official docs. | 3P | 2026-07-25 |
| G2 and Capterra | Not read: HTTP 403, not bypassed. Search excerpts only said complaints about charges after cancellation and refunds are common (S, unverified). | n/a | S, unverified | n/a |

---

## Part B. Integrations (brief)

### B1. Directory and marketplace

- **Official counts (marketing claim):** "500+ Business Tools" in the App Marketplace. Categories shown: general tools (Google Workspace, Calendly, Mailchimp, Zoom, QuickBooks), social and engagement (Facebook, Instagram, Google, TikTok, LinkedIn, Slack, Shopify), custom connections (webhooks, private APIs, custom CRMs). `https://www.gohighlevel.com/integrations` (V, none shown, checked 2026-10-08).
- **Third-party listing count:** 1,273 listings as of 2025-10-25 and 352 ISV partners, from a tracker excerpt. `https://appmarketplace.com/marketplaces/highlevel-marketplace` (S, 3P, unverified).
- **Help-center integration folders:** Google (5 articles), Stripe (3), Facebook (17), Zapier (4), QuickBooks (1), Other (8), Shopify (2), TikTok (3), Private Integrations (1), Jobber (1). `https://help.gohighlevel.com/support/solutions/48000449584` (V, checked 2026-10-08).
- **Integrations page (May 2026):** a card hub with Connect and Manage, unified search, an account modal for multiple connected accounts, error indicators, and a three-dot menu for docs, form mapping, troubleshooting and disconnect. `.../155000007810-integration-ui-ux-revamp` (V, upd 2026-05-06).
- **How the marketplace works (official help center):**
  - Folder structure:
    - Get started: OAuth consent, usage-based pricing, reselling, daily usage limits, App Installer Details API, automated webhook retries, Python and PHP SDKs, earnings dashboard, reviews, multi-OAuth. `https://help.gohighlevel.com/support/solutions/folders/155000000892` (V titles).
    - Install and view: agency-level installation, app permissions under white-label agency control, reselling, uninstall feedback. `https://help.gohighlevel.com/support/solutions/folders/155000000161` (V titles).
    - Pricing: one-time, usage-based, changing plans, refund policy. `https://help.gohighlevel.com/support/solutions/folders/155000001191` (V titles).
  - Developers can set different pricing for agency and per-sub-account distribution. One-time pricing exists for asset-heavy modules (snapshots, widgets). `.../155000003674-one-time-pricing-model-in-the-app-marketplace` (V, upd 2024-10-01). The revenue share or commission HighLevel takes is **not stated** in the articles read.
  - Apps can add workflow **actions** (form fields, API endpoint, validation, multi-branch, custom variables; draft then review) and **triggers** (sample payload, filters, custom variables, subscription URL; review before publish). Both are "LC Premium Triggers & Actions", charged per execution. Contactless execution is possible. `.../155000000571-marketplace-workflow-actions` (V, upd 2025-05-15); `.../155000001024-marketplace-workflow-triggers` (V, upd 2024-08-16).
  - Agencies can resell usage-based apps with an unrestricted markup (A3).
  - **Private Integrations:** static tokens made in the UI with chosen scopes. Up to 20 per agency and per location. 90-day rotation recommended with 7 days overlap. Rate limits not stated. `.../155000003054-private-integrations-everything-you-need-to-know` (V, upd 2026-09-29).
  - Developer docs (`marketplace.gohighlevel.com/docs`) were not readable (see section 0). A search excerpt showed the docs have a Payments module (S).

### B2. What each integration does inside GHL

| Integration | What it does (data and automation) | Limits stated | Source URL | Basis | Page updated | Checked |
|---|---|---|---|---|---|---|
| Google Business Profile | New Google reviews sync into Conversations (reply from GHL). Reputation tab. Optional GBP call tracking. Multiple locations. Messages from connected WhatsApp and text channels flow in. | n/a | `.../48001222899-how-to-integrate-google-business-profile-gbp-with-highlevel` | V | 2026-05-25 | 2026-10-08 |
| Google Lead Ads | Lead form fills become contacts. Field mapping. "Google Lead Form Submitted" trigger. Multiple Google Ads accounts under one login. | Needs admin on the Ads account. Unmapped required fields stop the sync. | `.../155000006989-google-lead-ads-integration` | V | 2026-01-20 | 2026-10-08 |
| Google other (Gmail, Drive media storage, GBP chat sunset) | Gmail for email; Drive in media storage. | Titles only. | folder `https://help.gohighlevel.com/support/solutions/folders/155000000968`; `.../48001235216-connect-google-to-use-gmail-for-email` | V (titles) | n/a | 2026-10-08 |
| Facebook / Instagram | Facebook lead ads sync to contacts with field mapping, a trigger, and historical or new-only sync. Instagram leads if linked. Folder also covers multi-page, Instagram DMs, messaging, domain verification and pixel/CAPI setup (titles). | Messenger, DM and posting behaviour not covered in the page read. | `.../48001157632-step-by-step-guide-to-facebook-integration-in-highlevel`; folder `https://help.gohighlevel.com/support/solutions/folders/48000666319` | V; titles | 2026-05-25 | 2026-10-08 |
| Facebook Conversions API (workflow action) | Sends conversion events (form, survey, booking, order form, lead form, pipeline stage change) server-side. Automatic event deduplication by event ID. Order amount variable works only with the Order Submitted trigger. | Contact must already carry Facebook attribution (fbclid or paid-social attribution). | `.../48001185099-facebook-conversions-api-trigger-in-workflows` | V | 2026-08-13 | 2026-10-08 |
| LinkedIn Lead Ads, TikTok, Jobber | Exist (titles/folders). | Not read. | `.../155000005860-linkedin-lead-ads-integration`; folders `.../48000687441`, `.../155000001233` | V (titles) | n/a | 2026-10-08 |
| QuickBooks | **Two-way.** GHL to QB: customers on activity; sales receipts for order-form, subscription, membership and calendar payments; invoices synced when marked sent. QB to GHL: contacts (about 5 minutes), review request when the first invoice reaches $0 balance, historical invoices if enabled. | Does not sync existing invoices from before setup. Drafts do not sync. Imported QB invoices do not sync changes back. Estimates do not create QB customers. | `.../48001153903-setting-up-quickbooks-integration` | V | 2026-01-27 | 2026-10-08 |
| Xero | Contacts import. Invoices created in GHL post to Xero with line items, discounts, taxes and currency. Status updates (Sent, Partially Paid, Void) sync. | Products are not created in Xero. Payments and receipts not synced (receipts "coming soon"). One Xero org per account. Only post-setup invoices. | `.../155000006078-xero-integration-with-highlevel` | V | 2026-02-09 | 2026-10-08 |
| Shopify | Brings customers (with purchase history and lifetime value), product catalog and collections, orders and transactions into the sub-account. Ecommerce triggers: order received, payment received, abandoned checkout. | Data stays if sync is turned off. No per-field opt-out. Refunded or cancelled orders do not reduce order counts. Draft orders trigger nothing. | `.../48001203620-how-to-use-the-shopify-integration-with-your-account` | V | 2026-09-30 | 2026-10-08 |
| Zapier (LeadConnector app) | Official Zapier app. Login with GHL credentials, then pick the sub-account. Example trigger: Pipeline Stage Changed. | Full trigger/action list and rate limits not stated on the page. | `.../155000005109-how-to-connect-a-highlevel-sub-account-with-zapier` | V | 2025-09-18 | 2026-10-08 |
| Slack | "Slack Message" workflow action: DM, private channel or public channel. | Premium action, charged per execution. | `.../155000003273-workflow-action-slack-message` | V | 2024-09-02 | 2026-10-08 |
| Calendly | **One-way** pull into GHL calendars. Syncs date/time, guest name and email, title, source, calendar, phone. Creates or updates a contact per guest; contacts become eligible for appointment-status triggers. | Excludes cancelled/rescheduled updates, events older than 180 days, attachments, notes and custom fields. One Calendly account per user per sub-account. Standard, Teams and Enterprise plans only. Cannot edit in GHL. | `.../155000005050-how-calendly-syncs-with-highlevel-calendars` | V | 2026-08-13 | 2026-10-08 |
| Zoom | Unique Zoom link per booking on Personal, Round Robin and Collective calendars. | Up to 100 create/update/delete requests per day (UTC). Existing Zoom events do not sync. Cannot import external links. | `.../48001179593-zoom-integration-for-users-calendar-bookings` | V | 2026-02-01 | 2026-10-08 |
| Outlook / Microsoft 365 | Two-way email sync with a personal inbox: emails sent from GHL, replies from existing contacts, BCC for new contacts. | No backfill. Attachments 3 MB. Cold inbound mail does not reliably sync. Automation emails use the sub-account provider. | `.../48001229663-two-way-email-sync-for-outlook` | V | 2026-08-21 | 2026-10-08 |
| Stripe (non-payment effects) | Refund status now syncs from Stripe to GHL. | See A1. | `.../155000007762-stripe-refund-status-sync-fixed-` | V | 2026-04-25 | 2026-10-08 |
| Others in titles | ActiveProspect consent tracking, WebinarKit, ServiceTitan (via Zapier), Mailchimp (marketing page). | Not read. | `https://help.gohighlevel.com/support/solutions/folders/48000677303`; `https://www.gohighlevel.com/integrations` | V (titles) | n/a | 2026-10-08 |

---

## What Trifecta should match, and where it can beat GHL

Each line cites the fact above. "Match" = parity with a documented GHL capability. "Beat" = a gap GHL itself documents or users report on the ideas board. Nothing here is a claim about unread GHL features.

### Match (GHL documents these)

1. **Bring-your-own-account processors.** GHL connects the owner's own Stripe, PayPal, Authorize.net, NMI, Square, Adyen, Razorpay and Mercado Pago accounts. It does not process payments itself in anything read (A1). Trifecta should connect owners' accounts and not become a processor. Stripe is the default, with a gateway interface for the rest. Whether GHL uses Standard, Express or Custom Connect accounts was not stated (unverified).
2. **A published provider-by-feature support matrix.** GHL maps providers across 15 product areas (A1). Trifecta should keep one machine-readable capability table (provider x feature) that the UI reads, so unsupported combinations are hidden or flagged. GHL's own pages disagree with each other on several cells (A5b).
3. **Invoice feature set.** Line items, discounts, multi-tax, email and SMS send, drafts, test mode, late fees (flat or percent, grace, cap), tips, processing charge, installments, partial payment/deposit, reminders, attachments, templates, CSV import, PDF, opportunity linking (A2).
4. **Recurring invoices and subscriptions as separate objects.** Both exist in GHL, with different rules (A2).
5. **Estimates and proposals:** templates, multiple signers, signature certificate, auto-invoice on acceptance (A2).
6. **Payment links, text-to-pay, products with one-time and recurring prices, coupons (percent or fixed, limits, duration), order forms with bump and upsell, documents with payment** (A2).
7. **Refunds:** full, partial and multiple, with a refund trigger and status sync with the processor (A2).
8. **Payment workflow triggers:** Invoice (Paid, Partially Paid, Sent, Viewed, Void), Payment Received (source, status, product), Order Submitted vs Order Form Submission, Subscription (created, trial to active, cancelled, plus 9 statuses), Refund, Estimates (Sent, Viewed, Accepted, Declined, Invoiced), Coupon events, Product Access Granted/Removed. Actions: Send Invoice, Send Recurring Invoice, Send Estimate (A2b).
9. **Taxes:** multiple manual rates, tax-inclusive or exclusive, address and nexus-based automatic tax, tax categories (A2).
10. **Agency billing basics:** prepaid wallet with auto-recharge, usage rebilling to sub-accounts through the agency's own Stripe, add-on reselling, per-sub-account overrides, bulk markup changes, SaaS plans that create sub-accounts after payment (A3).
11. **Accounting sync:** QuickBooks two-way and Xero invoice push (B2).
12. **Marketplace extension points:** third-party apps that add workflow triggers (sample payload, filters, custom variables), actions (fields, endpoint, branching), custom payment providers (checkout iframe, query URL, webhook), per-execution charging, and agency markup on resold apps (B1, A1).
13. **Connectors that do real work, not just connect.** GHL's useful ones create contacts from lead forms (Google, Facebook), pull bookings (Calendly, Zoom links), sync reviews into conversations (GBP), send conversion events (CAPI) and write invoices to accounting (B2). Match at least these data and automation paths for each connector Trifecta ships.

### Beat (documented GHL gaps)

1. **Dunning for every processor, including Stripe, plus subscription payment reminders.**
   - GHL's retry settings list NMI, Authorize.net and Square only (A2).
   - Stripe retry (101 votes, in progress) and subscription reminders (385 votes, in progress) are open requests (A5a).
2. **A "Cancel Subscription" workflow action** with end-of-cycle option and upgrade/downgrade handling. GHL: 199 votes, planned, still absent (A2b, A5a).
3. **Payment plans distinct from subscriptions,** with customer self-cancel blocked (41 votes, merged) (A5a).
4. **Payments and subscriptions readable through the API,** linked to contacts (324 votes, planned since Oct 2025) (A5a).
5. **Fee pass-through by payment method** (card vs ACH vs international). GHL's version applies to all methods (554 votes, "complete" but disputed; 13 votes for CC vs ACH) (A5a).
6. **Invoices that sync to the processor on creation,** not only on payment (28 votes) (A5a).
7. **Proration and coupon/discount deflection in one SaaS billing model.**
   - GHL splits SaaS into V1 (Stripe system of record, proration) and V2 (multi-provider, no proration, no deflection, no self-service reactivation).
   - Modify-subscription also has no proration (A3, A2).
8. **Recurring billing for custom or regional providers.** GHL's custom-provider contract makes the provider store schedules and charge each cycle. A platform-run scheduler would remove that burden (A1).
9. **Markup rules.** GHL gates rebilling markup to the $497 plan, and email rebilling on $297 to a fixed 1.05x with LeadConnector SMTP only (A3). Whether to gate is a pricing decision; the evidence only shows GHL's gating.
10. **Accounting depth.**
    - Xero: sync payments and receipts, and create products. GHL syncs neither (B2).
    - QuickBooks: back-fill pre-existing invoices and sync drafts (B2).
    - Product/service sync with QB and Xero is a planned GHL request (33 votes) (A5a).
11. **Pass-through of tax rules.** EU reverse charge is a planned GHL request (76 votes). Automatic tax needs prior web setup, and GHL pages disagree on its status (A2, A5a).
12. **Coupons on invoices and estimates.** GHL does not support them (A2).
13. **Connector limits GHL documents that Trifecta can avoid:**
    - Calendly: one-way, drops cancellations and reschedules, custom fields, and events older than 180 days.
    - Shopify: no per-field opt-out, and refunds do not reduce order counts.
    - Outlook: no backfill, 3 MB attachments.
    - Xero: no payment sync.
    - Marketplace and Slack actions are charged per execution; Trifecta can choose its own pricing.
14. **Consistent documentation.** GHL's own help pages contradict each other on NMI refunds, Square/Authorize.net SaaS support and recurring-invoice reminders (A5b). A capability matrix generated from code would avoid that.

### Open items (not enough evidence to claim anything)

- Whether GHL takes any platform fee on payments or on SaaS-mode Stripe flows. No official statement found (A4).
- Marketplace developer revenue share and the contents of the developer docs. Not stated in the articles read; docs unreadable.
- G2 and Capterra review themes. Blocked, not read.
- Full list of the actions available in workflows for payments beyond Send Invoice and Send Recurring Invoice. Search excerpts only.
- Details of Gift Cards, Product Access triggers, TikTok, Jobber and LinkedIn Lead Ads. Titles only.
