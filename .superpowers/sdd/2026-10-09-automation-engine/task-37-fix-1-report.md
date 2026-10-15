# Task 37 fix round 1 report (lane 2)

**Status: DONE_WITH_CONCERNS.** Every item in the review's "Fix round 1" (I-1 to I-5, M-1 to M-7) is done, and every gate step is green.
The concerns are listed at the end.

Checkout `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, feat/lane2e, on 6c8ecb58.
- One commit: **af765a62** (fix(payments): no second charge while Stripe retries, …, Task 37 fix round 1).
- Staged by path only. Nothing from .superpowers/, .claude/, supabase/config.toml, demo-safety.test.ts or design/built/ was staged.
- Not pushed.
- Committed migration 20261015152456 is untouched. All SQL is in the new **20261015165814_subscriptions_fixes.sql**, made with `npx supabase migration new`.
- send_gate, call_record and health_check were not touched.

## Fixes, item by item

### I-1 (EN230): no second charge while Stripe retries
New provider method `retryState` (Stripe: a GET of the invoice):
- `paid`: the invoice is paid.
- `provider_retrying`: the invoice is open and `next_payment_attempt` is set.
- `chargeable`: the invoice is open with no next attempt.
- `closed`: anything else.

`step.ts` `retryPayment` reads this state before it acts on a subscription renewal at a provider that retries off session:
- **paid:** runs the executor, which re-reads and ends the step with `ALREADY_PAID`, with no call.
- **next attempt set:** sends the pay link through `sendMessage` and the send gate, using `RETRY_TEXTS.pay` with the kept hosted page. A funding client's always goes by email.
- **chargeable:** runs the executor, which re-reads (it ends with `PROVIDER_RETRYING`, with no charge, only if Stripe set a new attempt in between), then calls `invoices.pay` under `${key}:pay`.
- **closed:** the step fails with `INVOICE_CLOSED`.

Stable on resume: `stepAt` now also returns `step_runs.provider`.
- A step begun as the charge has the core connector, so it stays the charge.
- A step begun as a message has a sending provider, so it stays a message.

Two more rules:
- If the first read fails, the step goes the charge's way. The executor reads again, and a failure there is handled as a provider failure (held or retried). It never charges unread.
- A demo client reads nothing at Stripe.

### I-2: Stripe's start time drives "subscription started"
- New column `subscriptions.provider_started_at`, from Stripe's `start_date`.
- `subscription_from_provider` emits `subscription.created` only when that start is within 2 days [A]. An older plan is marked started silently (a backfill).
- `older_active` now means "started at Stripe before this one": `provider_started_at <`, ordered by it, any id.
- The function is re-created from its only body with three new parameters: `p_started_at`, `p_synced_at` and `p_amount_varies`. The old 14-argument signature was dropped first (no overload), and the grants are restated.

### I-3: cancels keyed per renewal, settled from what Stripe shows
- `cancelRequestKey` is `subscription-cancel:<sub>:<way>:<next_charge_on>:<copy read time>`. The Stripe key carries the same renewal and copy.
  - When the customer keeps the plan at Stripe, its copy changes, so a second cancel gets a new key and is sent.
  - A repeated click or run on the same copy asks Stripe once.
- The crash rule:
  - A request left "sending", or one whose call failed or whose answer was lost, is settled by re-fetching the subscription (new `fetchSubscription`).
  - If Stripe already shows the requested state, the request is finished `done` and the cancel is recorded (`subscription_cancelled_here`, then the mirror).
  - Otherwise the request is freed. A request left half done is then sent again.
  - A `done` request whose mirror never followed is settled the same way, or answers `CANCEL_OUT_OF_DATE` in words.
- The action never shows a success sentence when nothing changed:
  - "Nothing to change: this subscription already ends at the end of its period."
  - "Nothing to change: this subscription is already cancelled."

### I-4: no kept invoice for a credit-repair client
- `subscription_invoice_keep` (re-created from its body, grants restated) returns null for a credit-repair client.
- Nothing reaches the PY002 trigger, so the shared Connect webhook no longer answers 500 for that event.

### I-5: the Plan cell at 390 px
- The Plan cell is now `min-w-36 break-words` and the Amount cell `min-w-24`, so both wrap by word.
- New `LEDGER\design\built\37\payments-subscriptions-390.png` (and 1440). The other shots in `built\37\` were retaken with the same spec and look as before.

### Minor items
- **M-1:** new column `subscriptions.synced_at`, the time the copy was fetched (`mirrorOf` sets it).
  - The upsert is skipped when the incoming copy is older than the kept one. A copy fetched at the same moment still writes.
  - `canceled` stays sticky.
- **M-2:** `invoice.payment_failed` re-fetches the invoice's subscription and returns it as `effects.subscription`. `apply()` mirrors it before keeping the invoice.
- **M-3:** reminder words are now true for a trial's end too:
  - text: "your next payment for your plan is on {{event.renews_on}}"
  - email subject: "Your next payment to {{business.name}} is on …"
  - There is still no amount, and the start-page sentence matches.
- **M-4:** new column `subscriptions.amount_varies`, true when a price has no `unit_amount` (metered or tiered). The screen shows "Varies a month".
- **M-5:** the integration test now gives both clients Twilio, a phone in daylight hours, SMS consent and a `channel: "sms"` step.
  - The plain client gets exactly one text and no email; the funding client gets exactly one email and no text.
  - Removing `ctx.statusOnly ? "email"` would fail it.
- **M-6:** the `which` help text, the action comment and the plan_change start-page sentence now say it ends every other running plan of that contact at that provider that started before this one, add-ons too.
- **M-7:** the Payments page now says "Repeating invoices are different: this app sends them, and they are under Invoices."

## Tests seen failing first
- **pgTAP `subscriptions_fixes.test.sql` (16):** before the migration it stopped at the first call (the 17-argument function did not exist), 0 of 16 run. After the migration: 16 of 16 pass. `subscriptions.test.sql`'s 7 calls were updated to the new signature (37 of 37).
- **Integration `payments-subscriptions.test.ts` (14; 7 new):** before the code, 13 of 14 failed (the new signature, plus the new tests). New tests:
  - EN230 next attempt set
  - EN230 stopped retrying
  - EN230 paid already
  - M-2 out of order
  - I-3 second cancel after an un-cancel
  - I-3 half-done cancel
  - I-3 lost DELETE answer
  
  After the code, 12 of 14 passed. The 2 that failed:
  - The half-done test built its key in SQL. It now uses the shared `cancelRequestKey`.
  - The lost-DELETE test counted one DELETE, but the Stripe library itself retries a 500 once. The test now checks that a re-read settled it and that the action answered ok.
- **Unit:** `describe.test` caught missing words for `PROVIDER_RETRYING` and `CANCEL_OUT_OF_DATE`, now added. The new unit check (start, read time, Varies) was written with the code.
- **Not covered by a test:** resume stability (a step keeps the kind it began as). It is built on the step row's provider and reviewed by reading only.

## Gate (after `db reset` + `seed:packs` + `demo:seed`; unit and e2e never together)
| Step | Result |
|---|---|
| `npm run test:db` | **119 files, 5815 tests, PASS** |
| Unit (`npx vitest run`) | **220 files, 5185 tests, PASS.** The run before it had 1 load timeout in the untouched `what-if.test.ts` (as in the task run). |
| `npm run test:int` (NODE_OPTIONS 4096) | **67 files, 619 tests, PASS** |
| typecheck / lint | clean / 0 errors (1 warning, untracked `.superpowers` mock) |
| build | 33/33 pages |
| gen:types | no diff (types in af765a62) |
| e2e payments + invoices + estimates + funding-money + funding-hq | **32/32** |
| e2e workflows + design | **89/89** |
| `npm run demo:reset` | done |

## Deviations
1. **The I-3 key carries the copy's read time as well as the renewal.** The review asked for the renewal only. With the renewal alone, a customer who keeps the plan within the same period would still hit a `done` key.
2. **The I-2 "older_active ignores a later sibling" check is an integration test, not pgTAP.** `older_active` is TypeScript (`executors.ts`). pgTAP covers the 2-day rule and the backfill.
3. **No new pack version for the M-3 template words.** Task 37's own bump (8, 9, 11) has not been released or merged, and a db reset reseeds it. A database already seeded with Task 37's first commits needs a reset: `seed:packs` refuses changed content under the same version ("Pack roofing v9 changed").

## Concerns
1. **When the first retry-state read fails, the step goes the charge's way.** If the executor's second read then finds Stripe retrying, the step ends `PROVIDER_RETRYING` and sends no pay link. That is the safe side: no double charge, at worst no message that day.
2. **The go-live check from the review stays open:** sandbox `invoices.pay` and `invoices.retrieve` (`next_payment_attempt`) on a connected renewal, `expand` on DELETE, and the five `customer.subscription.*` events.
3. **The cherry-pick needs:**
   - 20261015165814 kept right after 20261015152456, both after feat's newest;
   - db reset or seed:packs on any database that already holds Task 37's first version.

## Final message
DONE_WITH_CONCERNS.

Commit: af765a62 on feat/lane2e (lane 2). New migration 20261015165814_subscriptions_fixes.sql; 20261015152456 is untouched. Keep 165814 right after 152456 at the pick.

Tests (after db reset + seed:packs + demo:seed): pgTAP 5815/119 PASS; unit 5185/220 PASS (one earlier run had the usual what-if load timeout); integration 619/67 PASS; typecheck and lint clean (0 errors); build 33/33; gen:types no diff; e2e payments+invoices+estimates+funding-money+funding-hq 32/32, workflows+design 89/89; demo:reset done. New 390 px Payments screenshot in design\built\37\.

Concerns:
- A failed first retry-state read goes the charge's way. It may end with no pay link, but never with a double charge.
- No pack bump for the reminder words: Task 37's bump is unreleased, and a database seeded with the first version needs a reset.
- The I-3 key carries the copy's read time as well as the renewal (deviation 1).
- The I-2 later-sibling check is in integration, not pgTAP.
- The go-live Stripe sandbox check stays open.
