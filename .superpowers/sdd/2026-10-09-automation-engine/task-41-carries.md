# Task 41 carries (controller, 2026-10-14) — LANE 1, R2 (Ruling EN178: the only card route for funding clients)

Connector task. Authorize.net facts in task-41-verify.md (DIFFERS / NOT FOUND rows win over the brief). Steps "as Task 39" = the plan's Task 39 step list (docs/superpowers/plans/2026-10-09-automation-engine.md).

## Ruling EN192 (from task-41-verify.md: VERIFIED 37, DIFFERS 5, NOT FOUND 5)
1. **Pay page:** no payment-link API exists, so `/pay/<token>` (server-issued token, EN153/154 pattern) asks Authorize.net for a fresh Accept Hosted token at click time (15-minute lifetime) and POSTs the customer to `accept.authorize.net` / `test.authorize.net` `/payment/payment`; the page holds no card field; `showBankAccount: false`; `order.invoiceNumber` = our invoice id in at most 20 characters; `refId` = our reference. The return URL never marks anything paid.
2. **Paid only from a verified webhook plus a re-fetch:** dedupe on `notificationId`; answer 200 for every correctly signed event; `getTransactionDetails` for every event, matched through `order.invoiceNumber`; paid only when `responseCode` is 1; responseCode 4 (held for review) waits for `fraud.approved` / `fraud.declined`; declines record a failed payment. Refund events carry no original reference: match through the transaction details.
3. **Signature:** header `X-ANET-Signature: sha512=<hex>`, HMAC-SHA512 over the raw body with the Signature Key used as a plain string, hex compared case-insensitively in constant time (third-party consensus; the official docs are silent). Raw body cap before reading (1 MB). Release note: confirm with one real sandbox notification before going live.
4. **Void vs refund:** choose from the live transaction status at request time (void before settlement — full amount only; refund after settlement, up to 180 days; partial refunds only after settlement). No idempotency key exists: guard retried refunds and voids on our side (a stored request row with status, at-most-once; `unknown` on a lost outcome, never retried automatically).
5. **Credentials:** API Login ID up to 25 characters, Transaction Key 16, Signature Key required before webhooks; checked on connect with `authenticateTestRequest`; stored in Vault per client; JSON element order as the API reference shows. No dispute events exist: disputes are not tracked (say so on the card).
6. **Webhook registration:** through `/rest/v1/webhooks` on connect (or a clear "add this URL" step if registration fails), per connection URL `/api/hooks/authorizenet/<connectionId>`.

## Release notes for Renan (write them in the report)
- A new Transaction Key ends the old one after 24 hours: Renan's GHL connection to Authorize.net breaks unless GHL is updated with the new key the same day (or keep GHL until cutover).
- The "Authorized API IP Addresses" filter must stay off. The Transaction Details API may need turning on (error E00011).
- A Signature Key must exist before webhooks.

## Earlier carries
7. **EN160a:** any path that creates an invoice row from a provider event looks up by provider and provider reference first (no invoice number used on retry).
8. **Task 24 M3 / EN10:** status-only clients' stored message bodies never show the pay link or amount to staff without the money grant (34a built the redaction — reuse it).
9. **Credit repair hold (EN7):** the provider is built; its credit-repair charge test stays deferred.
10. **Health (Task 89, comes onto feat with the lane-2 rebase):** if Task 89's `watched()` wrapper is on the branch, wrap the new webhook route the same way and report a refusal only after the connection is identified and its own signature check failed; if it is not on the branch yet, leave a TODO line the controller will resolve at the cherry-pick.
11. **Newest bodies, grants restated, no overloads;** do NOT re-create send_gate or call_record (lane 2 Task 93).
12. **Machine/rules:** LEDGER\pc-context.md; NODE_OPTIONS=--max-old-space-size=4096; mock only (tests/integration/mocks/authorizenet.ts); never call real Authorize.net; WCAG; plain words (the /pay/ page names the business only, never a tool); never touch C:\Users\Renan\Desktop\AI CRM Platform Worktrees\ or ports 543xx/3000/3200/563xx; don't run unit and e2e at the same time.
