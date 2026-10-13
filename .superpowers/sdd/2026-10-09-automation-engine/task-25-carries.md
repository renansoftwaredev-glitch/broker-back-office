# Task 25 carries (controller, 2026-10-13)

Connector task: facts from task-25-verify.md (rows marked DIFFERS / NOT FOUND win over the brief's wording). Exact values stay in task-25-brief.md.

1. **First item (EN155, Task 85b minors):**
   - N1: a concurrent repeat of one engine signing step must not email an unstored link. Make signing_send_from_template tell a repeat apart (return the id plus a `repeated` flag, or a distinct code); the executor then returns SIGNING_ALREADY_SENT without emailing. Add one test that runs the step twice with the same key and asserts one request and one email.
   - N2: `initialsOf` (fields.ts) and the sign route's `name.slice(0, 1)` fallback cut by code points: `Array.from(...).slice(0, 5).join("")`. Add a unit test with an astral first letter.
   - N3: run the WHOLE e2e suite once at the end and report any signing failure with its output.
2. **No real Stripe in development or tests:** everything runs against `tests/integration/mocks/stripe.ts` via `STRIPE_BASE_URL`; never call api.stripe.com; never read or write .env.local (pc-context.md). Renan's Stripe setup (account, restricted key, webhook, portal) is a release step, not this task.
3. **Webhook route safety:** read the raw body with a hard size cap (refuse above 1 MB before reading further; the 48 GB runaway lesson), verify the signature on that exact text, dedupe on event id, re-fetch the object, bounded work per event.
4. **Stripe 409/423 (ledger l.165):** `idempotency_key_in_use` (409) and 423 are transient: retry with the engine's backoff or map to reached:false; never a permanent failure.
5. **FR66 / PR6:** flat prices only; nothing metered; the "no price Trifecta creates is metered" test stays.
6. **Proposal pay (Task 24 seam):** `checkout.session.completed` records through the NEWEST `payment_record` (20261013233401_payments_fixes.sql). If it creates an invoice, look up by provider and provider invoice id before inserting, so a retried event uses no invoice number (EN160a).
7. **Money and access:** agency billing rows are Trifecta's own data — owners/admins of the agency only; nothing from `client_billing` reaches client members, run vars or history.
8. **Newest bodies:** any function re-created starts from its NEWEST body (grep migrations); grants restated; changed signatures by drop + create (no overloads).
9. **GHL study (ghl-api/rea-set-billing.md):** cancel and downgrade go through Stripe's customer portal; do not build our own cancel flow here.
10. **Skills:** load `stripe-best-practices` before writing Stripe code.
11. **Machine/memory/rules:** LEDGER\pc-context.md; integration and e2e with NODE_OPTIONS=--max-old-space-size=4096; `npm install --save-exact stripe` is allowed (stage package.json and package-lock.json by path); every loop bounded; facts only in UI copy (the $50/$97 AI add-on prices are Renan's Stripe data, never hard-coded in copy); WCAG; never touch C:\Users\Renan\Desktop\AI CRM Platform Worktrees\ or ports 543xx/3000.

## From task-25-verify.md (VERIFIED 36, DIFFERS 8, NOT FOUND 5) — rulings EN161–EN164
12. **Ruling EN161 (version and client):** `npm install --save-exact stripe` (23.x); pin `apiVersion: "2026-09-30.endive"`; the client is `new Stripe(key, { apiVersion, host, port, protocol })` from the default import (no `StripeClient`). Release note: the webhook destination uses the same version and the **Snapshot** payload.
13. **Ruling EN162 (proposal payment):** create the Payment Link with `line_items[].price_data` (one-time `unit_amount`, product_data name) and `restrictions.completed_sessions.limit = 1`, one idempotency key `proposal:<id>:v<n>:link`; record the payment only when `payment_status === 'paid'`, and also on `checkout.session.async_payment_succeeded`; key the payment on the Checkout Session id so two events for one payment record once. Keep the "no metered price" test (the mock records price_data too).
14. **Ruling EN163 (statuses and duplicates):** `incomplete` → no change (null; the status stays as it was until Stripe resolves it), `incomplete_expired` → `canceled`; dunning is keyed on the Stripe invoice id (two events for one failure start one dunning run); read an invoice's subscription from `parent.subscription_details.subscription`.
15. **Ruling EN164 (dunning link):** portal session URLs are short-lived, so the dunning email uses the failed invoice's `hosted_invoice_url` (pay and update the card there). The action becomes `stripe.invoice_pay_link` "Get the failed invoice's pay link" (writes `vars.pay_link`; agency client only). Release notes for Renan: switch off Stripe's own failed-payment customer emails (or clients get two); the restricted key also needs Products write; test the key in the sandbox and add any permission that returns 403.
