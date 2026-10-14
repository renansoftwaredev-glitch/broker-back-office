# Task 26 review (cc46098..8d8e09a)

1. **Spec Compliance:** ✅ (one Important gap in how a failed re-fetch is handled; the other carries and rulings are met)
   ⚠️ Could not verify:
   - Stripe's exact status and code for a call on an account that has deauthorized the platform (401, or 403 `account_invalid`). The code assumes both. No real Stripe call was made.
   - Whether Stripe emails a finalized `send_invoice` invoice by itself. That depends on the client's own Stripe settings and on whether `auto_advance` defaults to true (see Minor 1).
   - The E3 gate after its last app change. 8d8e09a changed `src/components/connection-controls.tsx` (StripeConnect inside a transition) after the whole-suite run. No e2e test clicks Connect Stripe, so only typecheck, lint and build cover that change.
   - I re-ran no tests.

2. **Strengths**
   - The OAuth callback is in the right order. The state is consumed with the member's own session before the code is used. Stripe's refusal is checked next. A funding or credit-repair client is refused before the exchange. The code is exchanged once with `maxNetworkRetries: 0`, and only `stripe_user_id` is kept. The upsert is scoped to the state's client, and PY001 and 23505 are each given their own plain words. The integration test proves that a reload never sends the code twice.
   - The `@accounts` route has a 1 MB raw-body cap, checks the signature on the exact text, checks `livemode` against the key's mode, takes the account from `event.account`, and must find exactly one client's `account_ref`. Event ids are deduped. A deauthorized event is not re-fetched; every other event is re-fetched on the account. Checkout counts as paid only when `payment_status === "paid"` or on the async success event. Only invoices and links that Trifecta made are recorded.
   - Invoices are made in the right order: create (`send_invoice` with a due date), then the item with `invoice=<id>`, then finalize, then read `hosted_invoice_url`. Each call has its own idempotency suffix. No call sets an application fee, and a test checks every recorded create.
   - 409 and 423 are transient (`client.ts`). Voided and uncollectible invoices go through `invoice_closed_by_provider`, which sets the invoice's status (so the sweep's open-only filter skips it) and emits `invoice.voided` (a chaser goal).
   - The SQL is sound:
     - PY001 trigger on `connections`.
     - One Stripe account per client (partial unique index).
     - EN169 `provider_number`, with `invoice_number` always numbering.
     - A bounded sweep keyed per local day.
     - The billing_status guard in the database (carry 21), tested in pgTAP.
     - The three re-created functions match their newest bodies, with grants restated and no overloads.
   - Task 27 review M9 is closed in SQL. PY003 stops a member from calling `connection_disconnect` on a still-connected Stripe row before Stripe is told. `disconnectProvider` deauthorizes first, logs a failure as a code, and still deletes.
   - Carry 20 is met: a paid setup fee is recorded on the proposal's own client when any version offered that link. Otherwise it logs `STRIPE_LINK_UNKNOWN` and throws, so the event can be retried. Carry 12 (M4) is met: the earlier version's link is turned off before the new send, and only when its metadata names this proposal.
   - EN160a: `createLink` looks up the invoice before inserting. EN10: the receipt carries no amount, and status-only clients keep no link in run vars.
   - The disconnect UI is accessible. Focus moves to "Yes, disconnect" and back on Cancel. The sentence shown afterwards is in a focused `role="status"`. The pay link announces that it opens a new tab.
   - The `funding-money.spec.ts` change is a genuine test fix. Task 86 (538d8da) added `owner-form.tsx:57` `<p role="status">` inside the deal's Details region, which caused a strict-mode collision. The new locator still asserts the exact "Moved to …" text, so no regression is hidden.

3. **Issues**

   **Critical:** none.

   **Important**
   - `src/lib/payments/providers/stripe.ts:179`: `connectEffects` treats **every** 401, 403 and 404 from a re-fetch as "nothing to do". The route then marks the event done (`route.ts:65`), so Stripe never retries it.
     - A 403 permission error from the restricted platform key would permanently drop a paid `checkout.session.completed` or `invoice.paid`. The release notes (item 4) expect such 403s while the key is set up. A rotated or wrong platform key (401) would do the same.
     - Money taken on the client's account would then never be recorded. That breaks the reason given for EN174 ("money taken by Stripe must always be recorded"), and it is broader than carry 3, which only covers an account that was just disconnected.
     - `onAccount` (l.32) already narrows to 401 or 403 `account_invalid`.
     - Fix: return NOTHING only when (a) the error is 403 `account_invalid` or 404 `resource_missing`, or (b) the client's Stripe connection is already `invalid`. Every other error goes through `stripeFailure`, so the route answers 500 and Stripe retries for 3 days.
     - Test: a paid session whose re-fetch answers 403 `permission_error` gives 500, the event is not marked done, and it is recorded on redelivery.

   **Minor**
   1. `src/lib/actions/payments.ts:121`: `hostInvoice` deletes the draft row on **any** failure. That includes an unclear outcome, such as a network timeout during finalize or a DB error after Stripe finished. Stripe's open invoice is then orphaned: its payment is ignored by the route's "only what Trifecta made" check, and a retry gets a new row id, so a new key makes a second Stripe invoice. Fix (carry): on a retryable or unclear failure, either void the Stripe invoice by the same key, or keep the draft with its key and reuse it on retry. Consider setting `auto_advance: false` explicitly so Stripe never emails the customer outside the send gate.
   2. `packs/base/job-estimate.json` / `tests/unit/packs/content.test.ts:783`: roofing installs `payment_link_on_complete`, but roofing's `delivery` pipeline (overlay `packs/overlays/roofing.json`) has no `completed` stage. The template can never start there, which is the implementer's concern 3. Fix now: give roofing its own version keyed on `installed` or `final_inspection`, or leave the template out of roofing, and add a content test that every template's trigger stage exists in the pack's merged pipelines.
   3. `tests/integration/connectors-stripe-connect.test.ts:253`: the livemode case uses an unknown account, so it never reaches the livemode branch on its own (the account check would ignore it anyway). Three tests are missing:
      - event-id dedupe (the same event delivered twice records once);
      - `checkout.session.async_payment_succeeded`;
      - a `payment_status: "unpaid"` session that records nothing.
   4. `src/app/api/oauth/stripe/callback/route.ts:74`: reconnecting with a different Stripe account replaces `account_ref` but never deauthorizes the old account, so Trifecta keeps read_write on an account the owner meant to replace (implementer's concern 5). Carry: before the upsert, if the stored `account_ref` differs, call `deauthorizeStripe(old)` as a best effort. The partial unique index means no other client can hold it. Concern 4 (`stripe_in_use`) is right as built: deauthorizing there would cut off the other client.
   5. `src/app/api/hooks/stripe/connect/route.ts:77`: an `account.application.deauthorized` event delivered late, after the owner has reconnected the same account, marks the new connection invalid. Carry: skip it when the connection was saved after `event.created`.
   6. `supabase/migrations/20261014020655_invoice_sweep.sql:68`: the PY001 trigger also fires on UPDATE. For a client that connected Stripe with no pack and then got `funding` or `credit-repair` through `apply_pack` (null to pack is allowed), the deauthorize update and the disconnect's `STRIPE_DISCONNECTING` update both raise PY001. The card is also hidden for those packs, so the row cannot be removed. This is rare because packs are set at creation. Carry: let an update that only changes the status to `invalid` through.
   7. Implementer's concern 1: `apply_pack`'s version needs leave out the payment connection. Carry to the task that next re-creates `apply_pack`.
   8. Implementer's concern 2: under Manual, the chaser's texts fail into a task because there is no pay link. Templates are installed `enabled = false`, so nothing runs until the owner turns it on. Carry: a send step with no pay link drops that sentence, or the Workflows list says "Connect a payment provider" while the default is Manual.

4. **Assessment**

**Task quality:** Needs fixes

**Reasoning:** The money paths, OAuth, Connect webhook, SQL guards and carries 12, 20 and 21 are built and tested as the rulings require. The one Important issue is that a 401 or 403 re-fetch is swallowed and marked done, which can permanently lose a paid Stripe event; it needs a small fix and one test before the task can be trusted. The E3 gate is accepted as recorded: 288 passed in the whole run, all remaining tests passed in focused reruns, and the only later app change was the Connect Stripe button.
