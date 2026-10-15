# Task 37 report: subscriptions — reminders, Cancel Subscription, failed-payment retry for every provider (lane 2)

**Status: DONE_WITH_CONCERNS.** Every gate step ran and is green (counts below). The concerns are things only a real Stripe account can
confirm, plus design calls for the reviewer.

Checkout `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch feat/lane2e, on 5412db0d. Files staged by path only; nothing
under .superpowers/, .claude/, supabase/config.toml, tests/unit/scripts/demo-safety.test.ts, docs/design/slogan-options.png,
docs/screenshots/, scripts/walkthrough/ or design/built/ was staged. Not pushed. send_gate, call_record and health_check were not
touched; no payment function was re-created (no shared function re-created at all); no committed migration was edited.

## Commits (cherry-pick together, in order)
- 10ef294b feat(payments): subscription reminders, Cancel Subscription action, failed-payment retry for every provider (the plan's subject; DB, engine, templates, packs)
- e824a5ea feat(payments): subscriptions on the contact page and Payments, cancelled in words (Task 37, part 2)
- 47928246 test(payments): the demo and pack-template checks know Task 37's steps and templates
- bbdb9368 test(e2e): the pack version and the start page's template count after Task 37's pack bump
- 6c8ecb58 fix(payments): a mirrored plan takes its Stripe product's name when it has no description or nickname (Task 37)

Migration `20261015152456_subscriptions.sql` is newer than lane 2's money migrations; re-stamp it after feat's newest at the pick, after
20261015131633 (Task 36). It re-creates nothing, so no body check is needed beyond its order.

## Verify first (checked 2026-10-15)
| Fact | Source | Used for |
|---|---|---|
| `POST /v1/invoices/:id/pay` pays an open invoice; `off_session` defaults to true; returns the invoice | https://docs.stripe.com/api/invoices/pay | `retryCharge` = pay the open invoice, key `<step key>:pay` |
| Statuses `incomplete, incomplete_expired, trialing, active, past_due, canceled, unpaid, paused`; `incomplete_expired` is terminal; `cancel_at_period_end`, `canceled_at`, `trial_end`; `current_period_end` lives on the subscription items | https://docs.stripe.com/api/subscriptions/object | the mirror (`mirrorOf`), status words, trial |
| Cancel now = `DELETE /v1/subscriptions/:id`; at period end = update `cancel_at_period_end=true`; `customer.subscription.updated` fires for the flag, `customer.subscription.deleted` when it ends; a canceled subscription cannot be reactivated | https://docs.stripe.com/billing/subscriptions/cancel | `cancelSubscription`, the mirror never leaves `canceled` |
| Idempotency keys: POST only (no effect on GET/DELETE), up to 255 chars, kept at least 24 h, same params required | https://docs.stripe.com/api/idempotent_requests | update keyed per step and subscription; DELETE unkeyed, our own once-guard covers it |
| `add_invoice_items` = one-time items on the next invoice (how a setup fee is made); `trial_end` / `trial_period_days` | https://docs.stripe.com/api/subscriptions/create | no setup-fee field exists on a subscription (deviation 4) |
| `billing_reason`, `parent` (subscription details), `hosted_invoice_url`, `attempt_count` (manual attempts after the first do not move Stripe's retry schedule) | https://docs.stripe.com/api/invoices/object | a failed renewal kept as our invoice; our retries beside Stripe's |
| Authorize.net ARB: create / get / status / update / **cancel** / list subscriptions exist; a declined payment sends a failed notice and a first-payment decline suspends; **no documented retry of a failed ARB payment** | https://developer.authorize.net/api/reference/index.html (nav), https://developer.authorize.net/api/reference/features/recurring-billing.html | `authorize_net`: offSessionRetry / cancelSubscription / recurring stay **false** |
| ARB webhooks `net.authorize.customer.subscription.{created,updated,suspended,terminated,cancelled,expiring,expired,failed}` | https://developer.authorize.net/api/reference/features/webhooks.html | recorded for a later ARB mirror (not built) |

Capabilities from those facts: Stripe `recurring`, `offSessionRetry`, `cancelSubscription` = true. Authorize.net: all three false
(Trifecta makes no ARB subscriptions and keeps no card; its retry is the pay link again). Manual: false. Every provider gets a retry.

## Built, file by file
### SQL `supabase/migrations/20261015152456_subscriptions.sql` (made with `npx supabase migration new`)
- `public.subscriptions`: provider, provider_subscription_id (unique per client), customer, status (Stripe's words), description,
  `amount_cents` (integer cents, 0..1e11), interval / interval_count, `next_charge_on`, `trial_ends_on` (client's local dates),
  `cancel_at_period_end`, `canceled_at`, `started_at`, `reminded_for`; composite FK to contacts (set null), covering index; RLS: members
  select through `private.payment_reader_ids()` (EN10); members write nothing; service role full. `invoices.subscription_id` (composite
  FK, index).
- `public.subscription_from_provider(client, …)` (service role, definer): upsert; contact found by the customer's email
  (case-insensitive, kept once found); `subscription.created` once, the first time it is running (trialing/active/past_due — an
  incomplete one that never starts emits nothing); `subscription.cancelled` once when a running one becomes canceled; canceled never
  goes back. Event vars: `subscription_id`.
- `public.subscription_invoice_keep(...)` (service role): a failed renewal of a mirrored subscription kept as an open invoice (our
  INV number, Stripe's in `provider_number` per EN169, its hosted page), once; null when not mirrored.
- `public.subscription_cancel_begin(subscription, at_period_end)` (authenticated): money rule 42501 "client not found"
  (`has_client_access` + `payment_reader_ids`), then `require_client_admin` (CR007 for staff), aal2 through access; refuses a canceled
  one or one already ending; audits `subscription.cancel_requested` with the member.
- `public.subscription_cancelled_here(client, subscription, at_period_end, actor)` (service role): records a cancel the provider
  accepted, audits `subscription.cancel` (actor null = engine step, "System"), emits `subscription.cancelled` for an immediate one;
  false when nothing changed.
- `private.subscription_sweep(p_limit 200)`: hourly cron `subscription-reminders` at :17; EN190 claim (materialized CTE, `limit`,
  `for update of s skip locked`, then update); running (trialing/active), not ending, with a contact, client not in Deleted, next
  charge from today to today + 3 [A] on the client's local date, not yet reminded for that charge → `subscription.charge_upcoming`
  (vars `subscription_id`, `renews_on` in words, "Thursday, November 12"), once per renewal.
- Guards: `access.test.sql` (A, B, C rows), `rls.test.sql` (fixture + SELECT verbs), `schema.test.sql` (read-only grant branch).

### TypeScript
- `src/lib/payments/provider.ts`: `ProviderSubscription` type; `cancelSubscription(ctx, id, atPeriodEnd, key)` returns the
  subscription; `retryCharge` documented.
- `src/lib/payments/capabilities.ts`: the matrix above, with the doc lines.
- `src/lib/payments/providers/stripe.ts`: `retryCharge` (invoices.pay, key `:pay`, a 402 is `PAYMENT_DECLINED`); `cancelSubscription`
  (update with key `:cancel`, or DELETE); `mirrorOf` (amount = Σ unit × quantity, earliest item period end, unknown status refused,
  name = description, else price nickname, else product name via `expand items.data.price.product`, numbers masked, 200 chars);
  `connectEffects`: `customer.subscription.created|updated|deleted|paused|resumed` re-fetched with the customer's email;
  `invoice.payment_failed` carries its subscription (EN163 parent) for keeping.
- `src/lib/payments/subscriptions.ts` (new): `keepSubscription`; `cancelAtProvider` — once per subscription and way through Task 41's
  `provider_request_begin/finish` (`subscription-cancel:<sub>:<period_end|now>`), a refusal or lost answer frees it (the update's
  idempotency key makes the retry safe), then `subscription_cancelled_here`, then the mirror.
- `src/app/api/hooks/stripe/connect/route.ts`: mirror the subscription; keep a failed renewal's invoice before recording the failure.
- `src/lib/payments/spec.ts`: actions `payment.cancel_subscription` "Cancel the subscription" (`{ at_period_end = true, which = "this" |
  "older_active" }`, needs payment_provider, idempotent_key) and `payment.retry` "Try the payment again" (`{ channel = "email" | "sms" }`,
  declared `sends: "sms"` per carry l.67, at_most_once for the message); triggers `subscription.created` "Subscription started",
  `subscription.cancelled`, `subscription.charge_upcoming` "Subscription renews soon" (vars, help); `RETRY_TEXTS` (fixed words, no
  amount; the provider's pay page when the invoice has one, else its /i/ page).
- `src/lib/automation/executors.ts`: `cancelSubscription` (the run's subscription: event var, else the run invoice's, else the
  contact's newest running; `older_active` = the contact's running ones at the same provider mirrored before it), `retryPayment` (the
  charge), `chargesSavedCard`; **createLink reuses an invoice's hosted_url** instead of a second payment link (Task 36 re-review carry).
- `src/lib/automation/step.ts`: `payment.retry` routing — a subscription renewal at a provider with offSessionRetry → the executor
  (idempotent_key); anything else → the pay link again through `sendMessage` (send gate, consent/STOP), a text falling back to the same
  words by email; a funding (status-only) client's always by email.
- `conditions.ts` (RunInvoice.subscription_id), `needs.ts` (retry's channel sender), `test-run.ts`, `describe.ts` (9 reason codes in
  words), `registry.ts` (option words), `trigger-picker.ts`, `step-picker.ts`, `workflow-icons.tsx`, `goals.ts` (4 templates' start-page
  words).
- `src/lib/actions/payments.ts`: `cancelSubscription({ subscription_id, when: "period_end" | "now" })` — reads in the member's session
  (EN10), words for each refusal, `subscription_cancel_begin`, `cancelAtProvider` with the member as actor, provider failures in words.
- UI: `src/components/subscription-list.tsx`, `src/lib/payments/subscription-view.ts`, contact page section "Subscriptions",
  Payments page table "Subscriptions" (see Design).

### Templates (packs/shared/workflows.json; every template installs switched off)
- `subscription_reminder` "Subscription renewal reminder": `subscription.charge_upcoming` → text with email fallback (transactional),
  "your plan renews on {{event.renews_on}}", no amount; a funding client's falls back to email (EF43).
- `failed_payment` "Failed payment recovery": `payment.failed`, subject invoice, reentry never; goals `payment.received`,
  `invoice.voided` → exit; team alert in the app (ghl-gaps #8, no amount) → `add_tag past_due` → wait 1 day → retry → wait 3 days →
  retry → task "Second failed payment: call them" → wait 5 days → retry (days 1, 4, 9 [A]); retries `on_fail: continue`, email.
- `payment_recovered`: `payment.received` → `remove_tag past_due`.
- `plan_change` "Plan change ends the old plan": `subscription.created` → `payment.cancel_subscription { at_period_end: true, which:
  "older_active" }`.
- **Pack versions:** appointment, b2b, consult, credit-repair, law-firm, membership, visit 7 → 8; job-estimate, hvac, plumbing,
  roofing, funding 8 → 9; ai-agency 10 → 11. `npm run seed:packs` needed (13 new).

## Design (impeccable, Operate; mocks first)
- Mocks: `LEDGER\design\mock-src\subs-37.mjs` + `subs-37-render.mjs`; HTML `design\mock-subscriptions-{contact,cancel,payments}.html`;
  PNGs `design\mocks\37\` at 1440 and 390.
- Contact page: "Subscriptions" section (shown when the contact has one): plan name, chip in words (Active, Trial, Past due, Unpaid,
  Paused, Not started, Ends Nov 4, Cancelled), "$49.00 a month · Stripe · renews Nov 4, 2026" / "no charge after …" / "ended …"; a note
  in words that repeating invoices are different and live under Invoices. Owners and admins: "Cancel subscription" opens an inline
  confirm (no modal): "When should Ana's Gold membership end?" — "At the end of the paid period, <day>" (default, "Ana keeps it until
  then. Stripe charges nothing more.") or "Now" ("…refunds nothing on its own"), "This is done at Stripe and cannot be undone here.",
  destructive "Cancel subscription" and "Keep it". Focus goes to the question, back to the button on Keep it, to the status on success.
  A plan already ending offers "End it now".
- Payments page: "Subscriptions" table (Customer → their page, Plan, Amount, Status chip, Next charge, Provider), running first, with
  the same sentence telling it apart from repeating invoices; cancel lives on the customer's page (as invoices' actions do).
- Detector `impeccable detect` on the changed UI: `[]`. Built screenshots `LEDGER\design\built\37\`:
  `contact-subscriptions-{1440,390}`, `contact-cancel-confirm-{1440,390}`, `contact-subscription-ending-{1440,390}`,
  `payments-subscriptions-{1440,390}` (temporary spec kept as `design\mock-src\shots-37.spec.ts.txt`, not committed; the round "N" is
  Next's dev indicator).

## Gate (lane-2 stack; unit and e2e never together)
- `npx supabase db reset` + `npm run seed:packs` (13 new) + `npm run demo:seed`: done.
- `npm run test:db`: **118 files, 5799 tests, PASS.**
- Unit (`npx vitest run`): **220 files, 5183 tests, PASS** (one full run). Two other full runs each had 1 timeout in
  `tests/unit/proposals/what-if.test.ts` (30 s limit under load; 19/19 in 4.6–8.2 s alone; not touched by this task).
- Integration (`npm run test:int`, NODE_OPTIONS 4096): **67 files, 612 tests, PASS** (second full run; the first had 2 stale
  expectations, fixed in 47928246). After 6c8ecb58: the three Stripe integration files 34/34 again.
- `npm run typecheck` clean; `npm run lint` 0 errors (1 warning in the untracked `.superpowers/…/partners.mjs`, not this task).
- `npm run build`: compiled, 33/33 pages.
- `npm run gen:types`: no diff (types committed in 10ef294b).
- e2e: payments + invoices + estimates + funding-money + funding-hq **32 passed**; workflows + design first run **2 failed** (stale
  pack expectations: design.spec:502 "HVAC pack v8", workflows.spec:2098 gallery count 17) and 11 did not run; after bbdb9368 **89/89
  passed**. After 6c8ecb58: payments 10/10 again.
- `npm run demo:reset`: done, after the last e2e run.

## Tests seen failing first
- pgTAP `subscriptions.test.sql` (37): with the migration moved aside and a db reset, it stopped at the first call (function missing),
  0 of 37 run; with it, first runs found my own expectation slips (boolean `t`, the per-client INV number, `actor_user_id`), then PASS.
- Integration `payments-subscriptions.test.ts` (7): **7/7 failed** before the code; then 5/7; the two left were real: the retry's
  sms path sent nothing when the client has no SMS sender (now falls back to email), and the edited migration had not been re-applied.
- e2e "an owner cancels a subscription …" first failed because the mock's subscription had no name, so the mirror (rightly) took
  Stripe's empty name; the mock now carries the description, and 6c8ecb58 reads the product's name too.
- Written with or after the code (not seen red): `tests/unit/payments/subscriptions.test.ts` (5), the registry/gallery/content/goals
  expectation updates, the e2e test.

## Deviations (with reasons)
1. **Interface:** `cancelSubscription` takes a key and returns the provider's subscription (the plan's signature had neither; the rule
   needs a key per subscription, and the mirror is written from the answer).
2. **The saved card is charged only for a subscription's renewal.** Trifecta's own Stripe invoices are `send_invoice`: their customer
   usually has no saved card, so `invoices.pay` would fail; those get their pay link again, like every other provider.
3. **A failed renewal is kept as an invoice** (`subscription_invoice_keep`), so `payment.failed`/`payment.received`, the retry and the
   recovery work through the existing payment path. A renewal paid at once is not copied (no ledger of every Stripe charge).
4. **Setup fee not mirrored** (ghl-gaps #15): Stripe has no setup-fee field; it is a one-time item on the first invoice. Trial is
   mirrored (`trial_ends_on`, chip "Trial", "trial until …").
5. **Authorize.net:** no ARB mirror or cancel (we make no ARB subscriptions); its retry is the pay link again.
6. **Cancel by owners and admins only** (CR007 for staff, even with the money grant); Payments lists, the contact page cancels.
7. **"older_active"** cancels the contact's running subscriptions at the same provider **mirrored before** this one (the value's name),
   so two plans bought together do not cancel each other.
8. **`subscription.created` waits until the plan is running**, so an upgrade whose first payment fails never ends the old plan.
9. **"…calls the provider once even when retried"** is tested two ways: a lost answer is retried with the same Idempotency-Key (2 HTTP
   calls, one change at Stripe), and a second run for the same subscription makes no call at all.
10. The failed-payment template's retries are email (the action offers text; a funding client's is always email); retries continue on
    a decline (the task after the second is the template's own step).
11. Section and table appear only when there are subscriptions to show (no empty section on every contact).

## Concerns
1. **Confirm with one real Stripe sandbox before going live:** `invoices.pay` on a connected account's renewal; `expand` on the DELETE;
   the subscription events reaching the Connect destination.
2. **Stripe's own Smart Retries run beside ours** (manual attempts do not change Stripe's schedule): owners may want Stripe's retries
   off, or ours off, so the card is not tried twice in a day.
3. **A crash between `provider_request_begin` and its finish** leaves the cancel "sending": later tries answer
   CANCEL_IN_PROGRESS for that subscription and way (cancel it in Stripe then). Same pattern as Task 41's refunds.
4. The reminder says "renews on" for a trial's end as well.
5. Contact matching is by the Stripe customer's email only; a subscription whose customer has no matching contact is mirrored with no
   contact (listed on Payments as "No contact"; no workflow runs for it).

## Release notes for Renan
1. Apply migration 20261015152456 (table, functions, the `subscription-reminders` cron at :17 each hour). Run `npm run seed:packs`
   (13 packs; the four new templates install switched off).
2. Stripe Connect destination: add events `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed` (plus `invoice.payment_failed`,
   `invoice.paid` already there).
3. The restricted key needs Subscriptions write and Customers read (connected accounts), and Invoices write (pay).
4. Decide Stripe's own retry settings for clients who switch on "Failed payment recovery" (concern 2).

## Final message
DONE_WITH_CONCERNS.

Commits (lane 2, feat/lane2e, cherry-pick together in order): 10ef294b, e824a5ea, 47928246, bbdb9368, 6c8ecb58. Re-stamp
20261015152456 after feat's newest (after Task 36's 20261015131633); it re-creates no function. seed:packs needed (13 packs).

Tests (after db reset + seed:packs + demo:seed): pgTAP 5799/118 PASS; unit 5183/220 PASS (two other full runs had 1 load timeout in
untouched what-if.test.ts, 19/19 alone); integration 612/67 PASS; typecheck clean, lint 0 errors; build 33/33; gen:types no diff; e2e
payments+invoices+estimates+funding-money+funding-hq 32/32, workflows+design 89/89 (2 stale pack expectations fixed first);
demo:reset done. Screenshots in design\built\37\.

Concerns: Stripe facts only mocked (invoices.pay on a connected renewal, expand on DELETE, Connect events need the five
customer.subscription.* events); Stripe's Smart Retries run beside ours; a crash mid-cancel leaves CANCEL_IN_PROGRESS for that
subscription; the saved card is charged only for subscription renewals (other invoices get their pay link again); no setup fee in the
mirror (Stripe has no such field); Authorize.net gets the pay link again (no ARB mirror); cancel is owners and admins only.
