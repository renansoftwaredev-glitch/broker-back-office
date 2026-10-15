# Task 37 review: subscriptions (reminders, Cancel Subscription, failed-payment retry for every provider)

Reviewed on 2026-10-15 at feat/lane2e 6c8ecb58 (10ef294b, e824a5ea, 47928246, bbdb9368, 6c8ecb58 on 5412db0d) in the lane-2 checkout. This was a
read-only review. I ran no tests and made no DB changes. Skills loaded: security-review, stripe-best-practices, impeccable (critique only).

## Verdict: Changes needed

The base is solid. The Connect webhook checks the signature on the exact bytes and dedupes by event id. The client comes from `event.account`
→ `connections.account_ref`, and every write goes through `scopedDb`, so one client's Stripe events cannot land in another client. The mirror
re-fetches each subscription instead of trusting the payload, and `canceled` never reverts. RLS is `payment_reader_ids()` (EN10) with no
member writes. `subscription_cancel_begin` raises 42501 "client not found", then CR007 for staff, with aal2 required. Both the request and
the cancel are audited (actor null for the engine). The sweep is an EN190 materialized CTE claim with a cap, `skip locked`, on the client's
local date, and runs once per renewal (`reminded_for`). No function is re-created and there are no overloads; send_gate, call_record and
health_check are untouched. All 13 packs are bumped. Integer cents throughout. The Task 36 hosted_url carry is done in both createLink and
payment.retry.

Five items need a fix round: EN230 is not built yet, three are money-path bugs, and one is a layout defect at 390 px.

## Critical
None.

## Important

**I-1 (EN230): our retry charges the card while Stripe is still retrying the invoice itself.**
- Where: `src/lib/automation/step.ts:801` → `executors.ts:537` → `stripe.ts:125`.
- `chargesSavedCard()` looks only at `subscription_id` and the provider's capability. `retryCharge` calls `invoices.pay` right away. Nothing
  reads the invoice's `next_payment_attempt`.
- Failure: a renewal fails on day 0. Smart Retries is on (Stripe's default) and has the next attempt set for day 1–3. The failed_payment
  template's day-1 step charges the card as well. The customer's card is tried twice in about a day, with two declines on their statement
  history and more issuer risk flags. If both attempts race, one fails with a lock error and the step fails.
- Also: when the invoice was paid at Stripe but `invoice.paid` has not reached us yet, `invoices.pay` gets Stripe's 400 "already paid", so
  the step fails instead of finishing as ALREADY_PAID.
- Fix (EN230):
  - Before deciding, retrieve the invoice at Stripe (a GET, no key needed).
  - `status` paid → done, code ALREADY_PAID.
  - `next_payment_attempt` not null → Stripe will retry, so take the pay-link path (`RETRY_TEXTS.pay` with the kept `hosted_url`, through
    sendMessage and the send gate; a funding client's goes by email).
  - Only when `next_payment_attempt` is null and the invoice is open: `invoices.pay` under `${key}:pay`.
  - Keep the decision stable on resume: if `stepAt` exists, follow the kind of step that was started.
  - Tests:
    - next_payment_attempt set → no pay call, one email with the hosted page.
    - null → one pay call with the step's key.
    - Stripe says paid → ALREADY_PAID, no call.
- Source: Stripe invoice object, `next_payment_attempt` ("null for invoices where collection_method=send_invoice"). Also the report's own
  fact that manual attempts do not move Stripe's schedule.

**I-2: a subscription seen for the first time after go-live counts as "started", and can end a real customer's other plan.**
- Where: `supabase/migrations/20261015152456_subscriptions.sql:103-110` and `executors.ts:521`.
- `subscription.created` is emitted the first time a mirrored row is running (`started_at is null`), whatever Stripe's own start date is.
  Every subscription that existed before go-live gets mirrored at its next `customer.subscription.updated` (each renewal sends one), and then
  emits subscription.created.
- `older_active` picks "mirrored before" (`.lt("id", sub.id)`), not "started before".
- Failure: Ana has had a membership (since 2024) and an add-on (since 2025). The client switches on "Plan change ends the old plan".
  1. The membership renews: it is mirrored and emits created. Nothing is older, so nothing happens.
  2. A week later the add-on renews: it is mirrored and emits created. plan_change cancels the membership at period end.
  A paying customer loses a plan nobody asked to cancel. Any "Subscription started" welcome workflow also writes to long-time customers at
  their next renewal.
- Fix:
  - Pass Stripe's `start_date` (or `created`) into `subscription_from_provider` and store it as `started_at` (the provider's start).
  - Emit subscription.created only when that start is within 2 days [A] of now. Otherwise mark the row started silently (a backfill).
  - Make `older_active` mean "started before this one at the provider" (`started_at <`), not row id.
- pgTAP:
  - An active row first seen with a start 30 days ago emits nothing.
  - A new one emits once.
  - older_active ignores a sibling that started later.

**I-3: a second cancel after the customer un-cancels at Stripe silently does nothing and says "cancelled". A crash leaves it stuck forever.**
- Where: `src/lib/payments/subscriptions.ts:45-49`, `src/lib/actions/payments.ts:1551-1560`.
- The once-guard key is `subscription-cancel:<sub>:<period_end|now>`, and `provider_request_begin` keeps `done` forever
  (`20261014090131_authorize_net.sql:95-118`). The Stripe idempotency key `subscription:<client>:<id>:<when>` is also fixed for 24 h.
- Failure: an owner cancels at period end. Ana keeps her plan from Stripe's customer portal (`cancel_at_period_end` goes back to false; the
  mirror shows it running and offers "Cancel subscription" again). The owner cancels again: `begun.data === "done"`, `cancelAtProvider`
  returns false, and the action returns ok. The screen says "Gold membership ends on Nov 4. Nothing more is charged." Nothing was sent to
  Stripe, and Stripe keeps charging. The engine step has the same no-op (ALREADY_CANCELLED).
- Ruling on concern 3 (crash between begin and finish): both cancel ways have the same effect if sent twice. Setting the flag twice is
  harmless, and Stripe refuses a DELETE of a canceled subscription. So "unknown" must not be final.
- Fix:
  - Put the renewal in both keys: request key `subscription-cancel:<sub>:<way>:<next_charge_on>`, and the Stripe key the same way.
  - On `unknown` (a crash or a run in flight), or on any provider failure (including a lost DELETE answer), re-fetch the subscription at
    Stripe:
    - If it already shows the requested state, call `provider_request_finish('done')`, record it (`subscription_cancelled_here` and the
      mirror) and return true.
    - Otherwise free the request (`finish('failed')`) and send again.
  - The member action says "Nothing to change: it is already cancelled" (or "already ends …") when nothing changed, never a success
    sentence.
- Tests:
  - Cancel, then the mirror shows un-cancelled, then cancel again → one more Stripe update.
  - A begun-but-unfinished request where Stripe shows the flag → done without a second call.
  - A lost DELETE answer → the next try ends done, not "did not cancel".

**I-4: a credit-repair client's failed renewal makes the Connect webhook answer 500 for that event until Stripe stops retrying.**
- Where: `20261015152456_subscriptions.sql:144-150` and `connect/route.ts:115-125`.
- `subscription_invoice_keep` inserts into `public.invoices`. The `refuse_credit_repair_invoice` trigger (`20261013222233_payments.sql:131-142`)
  raises PY002 for a credit-repair client.
- Failure: a credit-repair client bills monthly through a Stripe subscription (common for credit repair, which is billed after the work).
  A renewal fails:
  1. `invoice.payment_failed` → keep raises PY002 → `DbError` → reply 500.
  2. Stripe re-delivers the event for about 3 days, failing each time.
  3. The health check shows "webhooks failing" for the shared Connect endpoint. Stripe warns about, and can eventually disable, an endpoint
     that keeps failing, and that endpoint serves every client.
- Fix: `subscription_invoice_keep` returns null for a credit-repair client (as it does for an unmirrored subscription). Nothing is kept, so
  there is nothing to chase; the funding-only demo is unaffected. Add a pgTAP check.

**I-5: at 390 px the Payments page's Plan column breaks one letter per line.**
- Where: `src/app/(app)/clients/[clientId]/invoices/page.tsx:211`.
- `[overflow-wrap:anywhere]` inside an `overflow-x-auto` table lets the Plan column shrink to one character. The built screenshot
  `design/built/37/payments-subscriptions-390.png` shows "Fa / mil / y / pla / n" and "Gol / d / me / mb / ers / hip". The mock
  (`mock-subscriptions-payments-390.png`) wraps by word.
- Fix: `break-words` and `min-w-[9rem]` (or `whitespace-normal` with a min width) on that cell, then take the 390 shot again. The Amount
  cell can wrap like the mock ("$49.00 / a month"). The contact page (390 and 1440) and the cancel confirm match the mocks.
- Impeccable critique of that confirm:
  - The question in words, a safe default, "Keep it" next to a destructive button, 44 px radio rows and the focus moves are good Operate work.
  - The chips carry words plus a dot, so they do not rely on color alone.

## Minor

- **M-1 Ordering residue** (`subscriptions.sql:95-102`).
  - Re-fetching closes most of it, but two handlers in flight can still finish in the wrong order: one fetched before a cancel writes after
    `cancelAtProvider`'s write. `cancel_at_period_end` goes back to false, and the next sweep reminds "your plan renews on …" to a customer
    who cancelled. It lasts until the next event corrects it.
  - Fix: add a `synced_at timestamptz` (the time the fetch returned, passed in), and update only when `excluded.synced_at >= s.synced_at`.
    `canceled` stays sticky.
- **M-2 A failure that arrives before its subscription is mirrored is dropped** (`stripe.ts:251-258`, `route.ts:115`).
  - Stripe does not guarantee event order. On a renewal, `invoice.payment_failed` can arrive before the `customer.subscription.updated` that
    would mirror a subscription not yet known (any subscription from before go-live). `subscription_invoice_keep` returns null, the failure
    is not recorded, and failed_payment never starts.
  - Fix: in the `invoice.payment_failed` branch, when the invoice has a subscription, also re-fetch that subscription and return it as
    `effects.subscription`. `apply()` already mirrors it before the keep.
- **M-3 Concern 4: a trial's reminder says "renews"** (`packs/shared/workflows.json:774-777`).
  - Ruling: use words true for both cases: "your next payment for your plan with … is on {{event.renews_on}}". There is still no amount.
- **M-4 Metered or tiered prices show $0.00** (`stripe.ts:205`).
  - `unit_amount` is null for tiered and metered prices, so the plan reads "$0.00 a month".
  - Fix: when any item has no `unit_amount`, store a boolean `amount_varies` and show "Varies".
- **M-5 The funding retry test does not prove the rule** (`tests/integration/payments-subscriptions.test.ts:281`).
  - With no SMS provider, a plain client's text also falls back to email, so removing `ctx.statusOnly ? "email"` (`step.ts:802`) would still
    pass.
  - Fix: give the test an SMS sender and a `channel: "sms"` step. Assert the plain client gets a text and the funding client gets an email.
- **M-6 Deviation 7's wording is wrong.**
  - "Two plans bought together do not cancel each other" is not quite true: the later one ends the earlier one.
  - Fix: the plan_change and `which` help text says it ends every other running plan of that contact at that provider, add-ons too (the
    template installs off, which is fine).
- **M-7 Nit** (`invoices/page.tsx`): "Repeating invoices are in the list above" shows even when that list says "No invoices yet". Fix: "under
  Invoices", as the contact page says.

## Rulings on concerns and deviations

**Concerns:**
1. Accepted as the go-live carry already in progress.md (sandbox check of `invoices.pay` on a connected renewal, `expand` on DELETE, and the
   five `customer.subscription.*` events).
2. Fixed by EN230 (I-1).
3. Rule given in I-3: re-fetch on unknown or failure; finished when Stripe shows it.
4. M-3.
5. Accepted (email match only; "No contact" rows on Payments). M-2 covers the related lost failures.

**Deviations:**
1. Key and return value: accepted.
2. Saved card only for subscription renewals: accepted (`send_invoice` invoices have no saved card).
3. Failed renewal kept as an invoice: accepted, with I-4.
4. No setup fee: accepted (Stripe has no such field).
5. No ARB mirror, pay link again for Authorize.net: accepted. Its `hosted_url` is our durable `/pay/` page, so reusing it is safe.
6. Owners and admins only: accepted.
7. older_active: accepted with I-2 (start order) and M-6 (wording).
8. Created only once running: accepted.
9. Two-way once test: accepted, extended by I-3's tests.
10. Email retries with continue on decline: accepted.
11. No empty section: accepted.

## Fix round 1 (one round, then a scoped re-review)
1. I-1 EN230: re-read the invoice before charging (paid → ALREADY_PAID; `next_payment_attempt` set → pay link through the send gate; else
   `invoices.pay` with `${key}:pay`), stable on resume, 3 integration tests.
2. I-2: Stripe's start time drives subscription.created (2 days [A]) and older_active's order; pgTAP.
3. I-3: per-renewal request and Stripe keys; re-fetch on unknown or failure (the crash rule); the action never says "cancelled" when nothing
   changed; tests.
4. I-4: `subscription_invoice_keep` returns null for credit-repair clients; pgTAP.
5. I-5: the Plan cell at 390 px; new `payments-subscriptions-390.png`.
6. M-1 to M-7.

The migration is not on feat yet, so the fix may edit `20261015152456_subscriptions.sql` in place, or add a new migration that re-creates
the touched functions from these bodies with grants restated and no overloads. After that: db reset, seed:packs, test:db, unit, int, the
payments e2e, demo:reset.
