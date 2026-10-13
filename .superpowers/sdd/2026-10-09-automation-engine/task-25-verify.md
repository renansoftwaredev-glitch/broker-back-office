# Task 25 verification: Stripe agency billing checked against Stripe's own docs

Checked on 2026-10-13. Sources: docs.stripe.com only (pages downloaded with curl as `.md` and read as text), except where a row says otherwise: rows on the Node SDK's options also cite Stripe's own `stripe-node` repository (github.com/stripe/stripe-node, README and CHANGELOG) and the npm registry, because docs.stripe.com does not document those options; those rows stay NOT FOUND for docs.stripe.com and the note says what the official repo says. The GHL row uses GoHighLevel's own help centre. No API was called. VERIFIED = a page says it; DIFFERS = a page says something different; NOT FOUND = no official page I read says it. Quotes are copied from the pages (each under 15 words).

Short names (all `https://docs.stripe.com/` unless noted): WH = `webhooks`; WHSIG = `webhooks/signature`; VER = `api/versioning`; SETVER = `sdks/set-version`; SDK = `sdks/server-side`; CL = `changelog`; ENDIVE = `changelog/endive`; RAK = `keys/restricted-api-keys`; PL = `payment-links/api`; PLC = `api/payment-link/create`; PLPOST = `payment-links/post-payment`; CSO = `api/checkout/sessions/object`; FUL = `checkout/fulfillment?payment-ui=stripe-hosted`; IDEM = `api/idempotent_requests`; ERRLOW = `error-low-level`; ERRS = `api/errors`; ERRC = `error-codes`; SUB = `api/subscriptions/object`; INV = `api/invoices/object`; EVT = `api/events/types`; BPC = `api/customer_portal/sessions/create`; BPS = `api/customer_portal/sessions/object`; BPI = `customer-management/integrate-customer-portal`; RECOV = `billing/revenue-recovery/customer-emails`; AUTOWH = `automated-testing/webhooks`. Off-site: NODE-README = `https://github.com/stripe/stripe-node/blob/master/README.md`; NODE-CL = `https://github.com/stripe/stripe-node/blob/master/CHANGELOG.md`; NPM = `https://registry.npmjs.org/stripe/latest`; GHL = `https://help.gohighlevel.com/support/solutions/articles/155000001156-highlevel-pricing-guide`.

Counts: see the last section.

## A. Webhooks

| # | Fact as the brief states it | What the official page says | URL | Status |
|---|---|---|---|---|
| 1 | Signature is checked on the raw body | WH: "Stripe requires the raw body of the request to perform signature verification." Any change to the body "causes the verification to fail". | WH | VERIFIED |
| 2 | Default tolerance 5 minutes | WH: "Our libraries have a default tolerance of 5 minutes". Also: do not use tolerance `0` (it disables the check); each retry gets a new timestamp and signature. | WH | VERIFIED |
| 3 | Retries up to 3 days | WH: "for up to three days with an exponential back off in live mode." | WH | VERIFIED |
| 4 | (extra) Retries in a sandbox | WH: sandbox deliveries are retried "three times over the course of a few hours". Tests in the sandbox will not see 3 days of retries. | WH | VERIFIED |
| 5 | No ordering guarantee | WH: "Stripe doesn't guarantee the delivery of events in the order that they're generated." Do not use `created` for order. | WH | VERIFIED |
| 6 | Duplicates happen; dedupe on the event id | WH: endpoints "might occasionally receive the same event more than once"; log processed event IDs and skip them. | WH | VERIFIED |
| 7 | (extra) Event-id dedupe catches every duplicate | WH: "In some cases, two separate Event objects are generated and sent." Use the `data.object` id with `event.type` to catch these. The brief's re-fetch-then-write is safe against this; any one-shot side effect (the dunning trigger, the proposal `payment_record`) must also be keyed on the object id, not only the event id. | WH | DIFFERS |
| 8 | (extra) Re-fetch the object instead of trusting the payload | WH: "You can also use the API to retrieve any missing objects." Snapshot handlers may also "retrieve the API resource ... to access the latest". | WH | VERIFIED |
| 9 | (extra) Answer quickly | WH: "quickly return a successful status code (2xx) before any complex logic". The brief re-fetches and writes before answering; keep it short or the delivery times out and is retried. | WH | VERIFIED |
| 10 | Destination scope `@self` | WH (API): `"events_from": ["@self"]`, "Events from resources in your account." The Dashboard wording is "Your account". | WH | VERIFIED |
| 11 | (extra) Payload format | WH (Dashboard step 4): "Choose the payload format: Thin (recommended) or Snapshot. For snapshot destinations, also select the API version." The brief's handler (`constructEvent`, `event.data.object` ids) needs **Snapshot**; a Thin destination needs `parseEventNotification()` instead (WHSIG). The brief does not say which to pick. | WH; WHSIG | DIFFERS |
| 12 | Signing secret starts `whsec_` | WH: "a signing secret beginning with whsec_ appears." | WH | VERIFIED |
| 13 | Event type `customer.subscription.created` | EVT lists it; `data.object` is a subscription. | EVT | VERIFIED |
| 14 | Event type `customer.subscription.updated` | EVT lists it. | EVT | VERIFIED |
| 15 | Event type `customer.subscription.deleted` | EVT lists it. | EVT | VERIFIED |
| 16 | Event type `invoice.paid` | EVT lists it; `data.object` is an invoice. | EVT | VERIFIED |
| 17 | Event type `invoice.payment_failed` | EVT lists it. | EVT | VERIFIED |
| 18 | Event type `checkout.session.completed` | EVT lists it; PLPOST: a completed payment link "sends a checkout.session.completed webhook". | EVT; PLPOST | VERIFIED |
| 19 | (extra) `checkout.session.completed` means paid | FUL: check `payment_status` (`paid`, `unpaid`, `no_payment_required`, CSO); delayed methods (ACH, bank transfer) complete unpaid and later send `checkout.session.async_payment_succeeded` (also in EVT). The brief moves the deal to won on `completed` alone and does not subscribe to the async event. | FUL; CSO; EVT | DIFFERS |
| 20 | (extra) Fulfil once | FUL: the fulfil function "might be called multiple times, possibly concurrently, for the same Checkout Session." Key the `payment_record` on the session id. | FUL | VERIFIED |
| 21 | (extra) Event API version | VER / WH: snapshot events use the API version set on the endpoint, else the account default; the payload shape follows that version, not the client's pinned one. Set the destination's version equal to the SDK's pinned version (row 23). | VER; WH | VERIFIED |

## B. API version and the Node SDK

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 22 | The current API version is `2026-08-26.dahlia` | VER: "The current version is 2026-09-30.endive." CL: `2026-09-30.endive` follows `2026-08-26.dahlia`. ENDIVE: it "introduces both breaking changes and new features". The Stripe skill's value is one release old. | VER; CL; ENDIVE | DIFFERS |
| 23 | Pin it in the client; the current `stripe` npm major supports it | SETVER: pass `apiVersion` when creating the client; "The TypeScript types reflect the latest API version at the time of release." VER: setting another version "might cause inaccurate Typescript types." NPM: latest `stripe` is 23.0.0; NODE-CL: 23.0.0 "changes the pinned API version to 2026-09-30.endive"; dahlia `2026-08-26` was 22.6.0. So `npm install --save-exact stripe` gives 23.0.0 with endive types; pinning dahlia on it mismatches the types. Pin `2026-09-30.endive` (or install 22.6.x to keep dahlia). | SETVER; VER; NPM; NODE-CL | DIFFERS |
| 24 | (extra) Endive breaking changes that touch this task | ENDIVE breaking list: Checkout Sessions lose `payment_method_types`; billing cycle anchor format unified for Subscriptions and Invoices; Payment/Setup Intents lose `payment_method_types`. The brief uses none of these, so endive is safe for it. | ENDIVE | VERIFIED |
| 25 | `StripeClient` constructor | SDK: "The Node.js SDK has always had the Stripe class". SETVER / NODE-README: `import Stripe from 'stripe'; new Stripe(key, { apiVersion })`. NODE-CL 22.0.0: "Use new Stripe() to create a StripeClient". There is no `StripeClient` import in Node; the class is the default export `Stripe` (type `Stripe`). | SDK; SETVER; NODE-CL | DIFFERS |
| 26 | `host` / `port` / `protocol` options for a mock | Not on docs.stripe.com. NODE-README option table: `host` default `'api.stripe.com'`, `port` 443, `protocol` `'https'` or `'http'` (README strongly discourages `http` against Stripe; fine for a local mock). NODE-CL 22.0.0 removed the per-request `host` override; set it on the client. | NODE-README; NODE-CL | NOT FOUND |
| 27 | `stripe.webhooks.generateTestHeaderString` exists | Not on docs.stripe.com (AUTOWH shows only Ruby's `compute_signature`/`generate_header`). NODE-README: "You can use stripeClient.webhooks.generateTestHeaderString to mock webhook events", called with `{ payload, secret }`, checked by `constructEvent`. | NODE-README; AUTOWH | NOT FOUND |

## C. Restricted key

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 28 | Restricted keys start `rk_` | RAK: "A RAK starts with rk_live_ or rk_test_." Drop-in replacement for a secret key. | RAK | VERIFIED |
| 29 | Each resource is set None, Read or Write; Write includes Read | RAK: "None, Read, or Write"; "Write permissions imply read permissions". GET = read, POST/DELETE = write. | RAK | VERIFIED |
| 30 | Permission names Customers, Prices, Payment Links, Billing Portal, Invoices, Subscriptions | RAK gives examples only ("Payment Intents: Write", "Customers: Read", "Disputes: Read") and says permissions are "grouped into categories"; no page lists the full set of labels. The Dashboard's create-key form is the only list. | RAK | NOT FOUND |
| 31 | Those six are enough | Not stated. Calls the brief makes that the list may not cover: creating the setup-fee Price needs a `product` or `product_data` (PL: "pass the ID of the existing product"), which creates a Product (Products permission); re-fetching a Checkout Session (if done) needs Checkout Sessions read. RAK's method: run in the sandbox and add whatever the request log shows as `403`. | RAK; PL | NOT FOUND |

## D. Payment Links and the proposal seam

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 32 | Payment Links need a Price | PLC / PL: each line item takes a `price` **or** `price_data`; PL: "Use price_data to create a product and price when you create the payment link." A separate Price create is allowed but not required. | PL; PLC | DIFFERS |
| 33 | `metadata.proposal_id` on the link reaches `checkout.session.completed` | PLC: "Metadata associated with this Payment Link will automatically be copied to checkout sessions created by this payment link." CSO: the session also has `payment_link`. | PLC; CSO | VERIFIED |
| 34 | (extra) A link can be paid more than once | PLC: `restrictions.completed_sessions.limit`, "The maximum number of checkout sessions that can be completed". The brief sets none, so the same setup-fee link can be paid twice; set `limit: 1`. | PLC | VERIFIED |
| 35 | Idempotency keys kept 24 h | IDEM: keys can be removed "after they're at least 24 hours old"; ERRLOW: "Stripe retains keys for at least 24 hours". A resend more than 24 h later with the same key may create a second Price and link. | IDEM; ERRLOW | VERIFIED |
| 36 | (extra) Same key, different parameters | IDEM: it "errors if they're not the same". ERRS: error type `idempotency_error` ("re-used on a request that does not match"). ERRC: concurrent reuse gives code `idempotency_key_in_use`. So editing the amount without bumping `v<n>` fails; the key must change with the amount. | IDEM; ERRS; ERRC | VERIFIED |
| 37 | (extra) Key content | IDEM: up to 255 characters; avoid personal data in keys. `proposal:<id>:v<n>:price` fits. | IDEM | VERIFIED |

## E. Subscriptions and invoices

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 38 | Each item's `price.metadata` is on the subscription a re-fetch returns | SUB: `items` is a "List of subscription items, each with an attached price"; the example shows `items.data[].price` as a full Price object with `metadata`. No expand needed. (`price.product` is only an id; product metadata would need expand.) | SUB | VERIFIED |
| 39 | (extra) `items` is a list page | SUB: `items` carries `has_more` and `total_count`. If `has_more` is true, not every item is present; read the rest from `/v1/subscription_items`. | SUB | VERIFIED |
| 40 | Status values | SUB: "incomplete, incomplete_expired, trialing, active, past_due, canceled, unpaid, or paused". The brief's mapping has no `incomplete` (first payment failed; it becomes `incomplete_expired` after 23 hours). `stripeStatusWord` must map it (to `past_due`, or return null and change nothing). | SUB | DIFFERS |
| 41 | `paused` | SUB: only "when a trial ends without a payment method"; not the same as pausing collection (which keeps status). Brief's mapping is right. | SUB | VERIFIED |
| 42 | `past_due` / `unpaid` / `canceled` | SUB: `past_due` on a failed payment; after retries run out it becomes `canceled` or `unpaid` per the account's settings. Brief maps `unpaid` → `past_due`, `canceled` → `canceled`. | SUB | VERIFIED |
| 43 | (extra) Finding the subscription from an invoice | INV: there is no top-level `subscription` field; it is `parent.subscription_details.subscription`. The re-fetch of an invoice must read it there. | INV | VERIFIED |
| 44 | (extra) A payable link for a failed invoice | INV: `hosted_invoice_url`, "allows customers to view and pay an invoice." | INV | VERIFIED |

## F. Billing customer portal

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 45 | Create a session with `billing_portal.sessions.create` | BPC: `POST /v1/billing_portal/sessions` with `customer` and `return_url`; `configuration` optional, else "the session uses the default configuration". | BPC | VERIFIED |
| 46 | The portal must be switched on first | BPI: "Before you integrate the customer portal, use the Dashboard to define what your users can do". Sandbox and live keep separate configurations; configure live again before launch. `return_url` is required unless a default is set in the Dashboard. | BPI | VERIFIED |
| 47 | A portal link can go in a dunning email | BPS: `url` is "The short-lived URL of the session"; no page states the lifetime. Mailing it risks a dead link. Options on the pages: the invoice's `hosted_invoice_url` (row 44), or one shareable portal `login_page` link per configuration (BPI). | BPS; BPI | NOT FOUND |
| 48 | (extra) Stripe can send its own failed-payment email | RECOV: "Failed payment notifications" include a link to update the payment method, switched on in Dashboard settings. If Renan turns it on, the agency gets two emails; pick one. | RECOV | VERIFIED |

## G. GHL AI plan prices

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 49 | GHL AI plans cost $50 and $97 a month | GHL: AI Employee Growth "Available for $50/month per enabled location"; AI Employee Unlimited "$97/month per enabled location" (page modified 22 Aug 2026). Per location, not per account; Unlimited is "subject to fair use". | GHL | VERIFIED |

## Counts and what the build must do differently

Counts: VERIFIED 36, DIFFERS 8, NOT FOUND 5 (49 rows). Counted by script from the tables above.

What the build must do differently (DIFFERS and NOT FOUND rows only):

1. Rows 22 and 23 (DIFFERS): the current version is `2026-09-30.endive`, and `stripe@23.0.0` (what `npm install --save-exact stripe` gives today) pins endive. Pin `apiVersion: '2026-09-30.endive'` and create the webhook destination with the same version. Row 24: endive's breaking changes do not touch this task.
2. Row 25 (DIFFERS): in Node the client is `new Stripe(key, { apiVersion, host, port, protocol })` from the default import; there is no `StripeClient` export. Keep the name `stripeClient()` for the helper; its return type is `Stripe`.
3. Row 11 (DIFFERS): tell Renan to choose **Snapshot** payload (the Dashboard defaults to recommending Thin) and the pinned API version when creating the destination.
4. Row 19 (DIFFERS): only treat the proposal as paid when the session's `payment_status` is `paid`; add `checkout.session.async_payment_succeeded` to the event list and handle it the same way. Rows 20 and 34: key the `payment_record` on the session id and create the link with `restrictions.completed_sessions.limit = 1`.
5. Row 40 (DIFFERS): add `incomplete` to `stripeStatusWord` and its unit table.
6. Row 7 (DIFFERS): two distinct events can describe the same change; make the dunning trigger idempotent on the invoice id (one `agency.payment_failed` per failed invoice attempt), not on the event id alone.
7. Row 32 (DIFFERS): a Price object is not required; `line_items[0][price_data]` with `product_data` is one call and one idempotency key. Either way a Product is created (row 31).
8. Rows 30 and 31 (NOT FOUND): the docs list no permission labels. Build the restricted key in the sandbox, add Products (write) as well, run the tests against the sandbox and add any resource the request log shows as `403`.
9. Row 47 (NOT FOUND): the portal session URL is short-lived with no stated lifetime; for the dunning email use the failed invoice's `hosted_invoice_url` (or a portal `login_page` link), or create the portal session when the client clicks a link to the app. Row 48: decide whether Stripe's own failed-payment email stays off.
10. Rows 26 and 27 (NOT FOUND on docs.stripe.com): `host`/`port`/`protocol` and `webhooks.generateTestHeaderString` are documented only in Stripe's `stripe-node` README; they exist there as the brief uses them. Set `host` on the client (no per-request override since v22).
11. Row 43 (extra): read the subscription id from `invoice.parent.subscription_details.subscription`. Row 39: if `items.has_more`, read the remaining items before deciding the AI add-on.
