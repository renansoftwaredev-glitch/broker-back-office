### Task 41: Authorize.net

**Credit repair hold (EN7):** this task's credit-repair charge test is deferred (marked in Steps); the provider itself is built now.

**Renan first:** an Authorize.net sandbox account (developer.authorize.net, free) for tests; per client, the merchant's API Login ID, Transaction Key and Signature Key pasted by an owner (GP A1). Renan's own production account can be the first real client.

**Verify first:** https://developer.authorize.net/api/reference/features/accept-hosted.html (the hosted payment page, its token lifetime, the return and cancel URLs); whether a reusable payment-link product exists in the API (if it does, prefer it); https://developer.authorize.net/api/reference/features/webhooks.html (`X-ANET-Signature`, HMAC-SHA512 with the Signature Key; event names); refunds versus voids before settlement (GP: "Refund needs 24 h wait").

**Files:** Create `src/lib/payments/providers/authorizenet.ts`, `src/app/(public)/pay/[token]/route.ts` (links built with `appUrl("/pay/<token>")`, EF14; when no link product exists: a no-store page that asks Authorize.net for a fresh hosted-page token at click time and posts the customer straight to Authorize.net's page; the page holds no card field), `src/app/api/hooks/authorizenet/[connectionId]/route.ts`, `tests/integration/mocks/authorizenet.ts`, `tests/integration/payments-authorizenet.test.ts`; Modify capabilities, catalog card, allow-list, `src/proxy.ts` and its test (exclude `pay/`).

**Key and users (A7, GHL row M2):** the provider key is `authorize_net`, the key `CREDIT_REPAIR_PROVIDERS` (Task 24, `src/lib/funding/thresholds.ts`) uses; it is the default for Trifecta Funding and Trifecta Credit Solutions (F decision 8; "Authorize.net is connected and default", `ghl-seen-in-app.md`). The `/pay/` page names the business only, never a tool (F rule 12).

- [ ] Steps: as Task 39, plus `the pay page makes a fresh hosted token at click time and contains no card input` and, **deferred (EN7, credit repair on hold):** `a credit-repair client invoices a payable charge through Authorize.net and the charge becomes paid` waits for credit repair to resume (carry in F's `task-30-carries.md`); commit `feat(payments): Authorize.net provider through its hosted payment page`.

