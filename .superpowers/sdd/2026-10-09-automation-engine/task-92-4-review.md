# Task 92-4 review: money matching (C03, C57, C87), lane 1

Reviewed: `dabd848a..af173f7b` on `feat/automation-engine` (`C:\Users\Renan\Desktop\AI CRM Platform Automations`), with plan rows C03/C57/C87, the report (concerns included) and `task-92-4-package.diff`. The checkout was left as found: the two source mutations below were reverted with `git checkout -- <file>`, the SQL mutations and the probe ran inside `begin ... rollback` through `docker exec ... psql` on lane 1's DB (`supabase_db_AI_CRM_Platform_Engine`), and `npm run demo:reset` ran at the end. `git status` shows only the `.superpowers/` files that were already modified. Lane 2 was not touched.

1. **Spec Compliance:** ❌.
   - C57 ✅. C87 ✅.
   - C03 ❌: the plan row is built, but the daily check turns a voided held payment that was recorded as failed into a refunded "Payment received" (I1). Re-enabling our webhook is not logged (m2).
   - ⚠️ Not verified:
     - Real Authorize.net list shapes, status names and paging (report concern 1). Also whether a held "authorized, pending review" payment that the merchant voids at review reads `voided`. I1 assumes it does: Authorize.net's review offers Approve or Void for those payments.
     - Real latency for the first 30-day check: about 31 list calls in a row inside a 35 s tick (m1).
     - Stripe's live `GET /v1/invoice_payments?payment[type]=payment_intent` filter. Only the mock answers it here.
     - No e2e was run and no full suite was re-run (the report's gate counts are its own).

2. **Strengths**
   - **C57 is a minimal, correct change.** `payout_void` is copied from its newest body (20261015010912). The diff touches only the R1 selection and the cancel update. `search_path=''`, `require_money`, both locks, the "already voided" check and the grants (authenticated only) are unchanged. Live grants were checked on lane 1. `commission_lines_earned_key`/`_reversal_key` (one each per referral) and `referrals (client_id, opportunity_id)` mean that the wider cancel (`kind in (earned, reversal) and status open`) can only reach the one deal's two lines. I traced both void orders: net 0, no two open lines. Mutation M-a fails test 135.
   - **The C87 re-key is safe under concurrency and scoped to the client.** It runs only for `stripe`, a `pi_` key, and an invoice of this client. It runs only when no row already holds the PaymentIntent. A second event waits on the row lock, then misses the old key and takes the update path, so it is recorded once. Partial refunds use Stripe's cumulative `amount_refunded`, with `greatest()` in `payment_record`. A refund that arrives twice is stopped by `stripe_event_seen`, and the repeat check returns early. M-b (old body) fails pgTAP 65 and 66. M-e (stripe.ts sends no invoice) fails the new integration test. A refund that arrives before its `invoice.paid` now lands too, and the later paid event counts as older news.
   - **One apply path.** `applyAnetEffect` is the route's old block, byte for byte. The route and the check now apply effects the same way. Each apply is idempotent in the database:
     - a payment on `(client, provider, id)` with `on conflict`;
     - a refund on `refund:<id>` under the payment's row lock;
     - a void as an absolute full refund.
     So even two overlapping checks could not count a transaction twice. The 120 s poll lease, inside the 60 s `maxDuration`, keeps two ticks apart.
   - **Only our own, matched transactions.**
     - A payment needs a T-ref in the list, a re-fetch, and an invoice of this client (`scopedDb`).
     - Refunds and voids touch only a payment this client recorded (`payment_refund_once` and `recordedPayments` are client-scoped).
     - Declines, errors and held payments are never recorded. The test covers another tool's sale, a look-alike reference and a decline.
   - **EN230 holds:** the new code only reads (batch list, transaction lists, details) and calls the webhook REST API. It sends no `createTransactionRequest`.
   - **No card data.** The list's masked `accountNumber` is dropped. Logs carry only codes and ids. The Health problem names `transaction:<id>`.
   - **EN240.** A failure every retry repeats (class 22/23) opens one Health problem and the check goes on. Contention (40001) fails the check and keeps the cursor. Both are tested with real SQLSTATEs.
   - **`AUTHORIZENET_BASE_URL` now defaults to the dead port** in the integration config, which closes a real leak to Authorize.net.

3. **Issues**

   **Critical:** none.

   **Important**

   - **I1. A void reaches a payment recorded as failed: it becomes "refunded" and emits `payment.received`.**
     - Where: `src/lib/payments/providers/authorizenet.ts:345-353` (`applyAnetEffect` void branch) and `:447` (`reconcileAnet`).
     - Cause: the void branch checks only that a row with that id exists (`amount_cents` truthy). It never reads the row's status. `recordedPayments` (`:397`) has no status filter either. A row with status `failed` has `refunded_cents = 0`, so `paid.refunded >= paid.amount` is false, and the check applies a void to it.
     - Trigger: a payment held as "authorized, pending review" that the merchant voids at review.
       - `fraud.declined` records it as `failed (ANET_DECLINED)`.
       - The list then reads `voided`.
       - The next daily check (and the webhook's own `void.created`, if it comes) sends `payment_record` a full refund.
     - Probe P1 (rolled back), on a `failed` Authorize.net payment of $40.00 followed by the void effect:
       - the payment became `refunded`, `refunded_cents` 4000, `failure_code` cleared, `paid_at` set;
       - events went from `{payment.failed}` to `{payment.failed, payment.received, payment.refunded}`;
       - the timeline read "Payment received: $40.00 (Authorize.net)".
     - Effect: a "payment received" or "refund" workflow can text the customer about money that never moved, and the timeline shows a payment that never happened.
     - Before this task the webhook path had the same hole, but only on a one-off `void.created`. The daily check now applies it to every such row within 30 days.
     - Fix, once in the shared function: in the void branch, select `status, amount_cents, refunded_cents` and go on only for `succeeded`/`partially_refunded` with refunds below the amount. Optionally return the status from `recordedPayments` and skip failed rows there.
     - Test: in `payments-authorizenet.test.ts`, a held payment (`responseCode 4`), then `fraud.declined`, then status `voided`, then `dailyCheck`. The payment must stay `failed` and no `payment.received` may be emitted.

   **Minor**

   - **m1. A check cut off by the deadline has no test, says nothing, and may never finish.**
     - Where: `authorizenet.ts:431, 435, 495` (and `:372, 391`).
     - **No test:** mutation M-d (save the cursor even when the check is incomplete) leaves all 3 new tests green. Without this rule, a check cut off by the deadline would skip transactions forever.
     - **Nothing is applied until every list is read.** The first check after a connect lists about 30 settled batches one call at a time, inside a 35 s tick. A cut-off check saves no code and logs nothing. It is tried again only 24 h later (`run.ts:176`), from the same days, so the window grows to 30 days and the check may never finish, invisibly.
     - **The 20-page cap counts as complete:** a full 20th page ends the loop as if the list were complete, and the cursor moves past what was not read.
     - Fix:
       1. a test that calls `anetPoll.run` with `deadline: Date.now() - 1` and expects the old cursor;
       2. a full 20th page returns `null` (incomplete);
       3. log a code when cut off.
       Better, as the `ponytail:` note says: apply each batch as it is listed and keep the settlement time of the last batch applied as the cursor.
   - **m2. Re-enabling our webhook is not logged** (`authorizenet.ts:143-156`, `:489-494`). `ensureAnetWebhook` returns void, and `anetPoll` logs only a failure. So the app switching a client's webhook back on, or making it again, leaves no trace. That matters most where the client switched it off on purpose (report deviation 3). Fix: return `"made" | "switched_on" | "ok"` and log `{ clientId, what }` when it is not `"ok"`.
   - **m3. A reconnect or Disconnect during a running check can put our webhook back in an account the client left.**
     - Where: `src/lib/actions/connections.ts:1931` (connect clears `poll_locked_until`), `:1298` (Disconnect removes the webhook without taking the lease), `authorizenet.ts:490`.
     - `anetPoll` uses keys read when the check started. After a connect to another account, or after a Disconnect, it can re-make our webhook in the old account, which then keeps posting refused notifications.
     - Calendly closed the same race with its lease (92-1 C79, R1-m2).
     - Fix: just before `ensureAnetWebhook`, re-read the row and go on only if it is still connected, has the same `account_ref`, and `poll_locked_until` still equals the claim's lease.
   - **m4. "Webhook inactive" throws away a complete check's cursor, and a failed reconcile skips the webhook check** (`authorizenet.ts:487-495`).
     - The throw comes before `return { cursor }`. So a connection whose webhook was added by hand (report concern 3) re-reads up to 30 days every day.
     - `ensureAnetWebhook` runs only after the reconcile succeeds. While the reconcile keeps failing (a timeout, for example), the card reads "Connected" even if the webhook is off.
     - Fix: run the webhook step whatever the reconcile does, and let the poll result carry an error code with its cursor (or save the cursor before throwing).
   - **m5. `payment_record`'s "no payment already holds that PaymentIntent" guard has no test** (`supabase/migrations/20261016111104_stripe_refund_rekey.sql:64`). Mutation M-c removes it and every pgTAP test stays green. Without it, an invoice that has both a `:paid` row and a `pi_` row would fail with 23505 on its next PaymentIntent event. Fix: a pgTAP case with both rows and then a refund. It must raise no error and land on the `pi_` row.
   - **m6. A refund that names an invoice is matched by that invoice only.**
     - Where: `src/lib/payments/providers/stripe.ts:307-311` with `src/app/api/hooks/stripe/connect/[hookKey]/route.ts:141-145`.
     - The route's "ours" check looks only at the invoice when the refund names one. A PaymentIntent we recorded whose invoice is not in `invoices` would now be skipped where it used to match. For example, a payment link whose owner turned on Stripe's post-payment invoice. Trifecta's links set no `invoice_creation`, so this is unlikely.
     - Fix at the route's next change (92-1 owns it): ours = the invoice is ours, or a payment with that PaymentIntent is recorded.
   - **m7. An Authorize.net refund of our own unrecorded payment is dropped without a word.** This can happen when the original is older than the window, or its recording opened a Health problem. `payment_refund_once` returns null, and the check moves on (`authorizenet.ts:450-458`). EN240's intent is that money is never silently unrecorded. Fix: when it returns null, read the original once (`refTransId`). If it carries our T-ref and one of this client's invoices, open the EN240 problem for `transaction:<refund id>`.
   - **m8. Pre-existing carry (not this task's diff): a voided refund stays counted.** `void.created` for a refund transaction looks up a payment by the refund's own id and finds none. The check skips refunds whose status is `voided`. Carry to the next Authorize.net change.
   - **m9. Existing connections are never checked until they reconnect** (report concern 2; `next_poll_at` is null). This relies on release note 2. A one-line data migration (`update connections set next_poll_at = now() where provider = 'authorize_net' and status = 'connected' and next_poll_at is null`) would remove that dependency.
   - **m10 (report concern on Calendly, called "concern 4" in the dispatch). `CALENDLY_BASE_URL` is not defaulted** (`vitest.integration.config.ts:27-36`).
     - **Risk today: low.** There is no CI workflow in the repo. `connectors-calendly.test.ts` stubs the URL and cleans up.
     - **But real:** `engine_claim_polls` is cross-client, so any `tick` in any file polls every due connection in the shared DB. A connected Calendly row left by a crashed run or by e2e then sends a bearer token to `api.calendly.com`. It can also add a 10 s timeout inside a tick (a flake once CI exists).
     - **Smallest fix:** one line, `CALENDLY_BASE_URL: "http://127.0.0.1:9"`.
     - **Drift guard:** a unit test that every `TEST_OVERRIDES` key with vendor origins is in the config's `env`. A `setupFiles` fetch wrapper that refuses any host other than loopback would cover future connectors too.

4. **Tests and mutations run (lane 1)**

   | Run | Result |
   |---|---|
   | pgTAP `payments.test.sql`, `partner_commissions.test.sql` | 205/205 pass |
   | unit `tests/unit/payments/authorizenet.test.ts`, `tests/unit/automation/describe.test.ts` | 45/45 pass |
   | integration `payments-authorizenet.test.ts`, `connectors-stripe-connect.test.ts` | 41/41 pass (112 s) |
   | M-a: `payout_void` old body (20261015010912) | test 135 fails ✓ |
   | M-b: `payment_record` old body | tests 65, 66 fail ✓ |
   | M-c: re-key without the `not exists` guard | all pass: survived (m5) |
   | M-d: `anetPoll` saves the cursor when incomplete | 3/3 pass: survived (m1) |
   | M-e: `stripe.ts` refund with `providerInvoiceId: null` | the C87 integration test fails ✓ |
   | P1 probe: a failed Authorize.net payment, then the void effect | refunded, with `payment.received`, `payment.refunded` and "Payment received: $40.00" (I1) |
   | `npm run demo:reset` | done |

5. **Assessment**

   **Task quality:** Needs fixes

   **Reasoning:** C57 and C87 are correct and their tests catch regressions. C03 is idempotent, scoped to the client and charges nothing. But its void path now turns a voided held payment that was recorded as failed into a "Payment received" with workflow events (I1), which must be fixed and tested before money is trusted to it. The minors (cut-off check, webhook log and race, guard tests, Calendly default) are cheap to close in the same round.

## Re-review 1 (fix round 1: `af173f7b..5d28cd02`, `task-92-4-fix-1-package.diff`)

Scope: I1, m1-m7, m9, m10. m8 is carried to the next Authorize.net change.

Method:
- Lane 1 only.
- Each source mutation was made with `sed`. A guard checked that the file had changed, the named tests ran, then `git checkout -- <file>` reverted it, and `git diff` confirmed the revert.
- The SQL mutation ran inside `begin ... rollback`.
- `npm run demo:reset` ran at the end. `git status` shows only the `.superpowers/` files that were already modified.

1. **Spec Compliance:** ✅. Every finding in scope is fixed and tested. No regression was found.
   - ⚠️ Not verified: Authorize.net's real list shapes and the "voided at review" status, which is still the sandbox check from report concern 1. No e2e was run.

2. **Findings closed**
   - **I1 closed.**
     - `applyAnetEffect` (`authorizenet.ts:343-366`) now reads `status, amount_cents, refunded_cents`. It voids only a payment whose money was taken: `voidable`, `:333`, `succeeded`/`partially_refunded` with refunds below the amount.
     - The webhook and the daily check both go through it. The check also skips such rows itself (`:464`).
     - Two new integration tests, one through the webhook and one through the daily check, show the failed row staying `failed`, the invoice staying open, and no `payment.received` or `payment.refunded`.
     - MI1-shared fails the webhook test. MI1-listed alone survives, because the shared guard still protects the check: it is a redundant early skip, not a gap. MI1-both fails both tests.
   - **m1 closed.**
     - Batches are applied oldest first. Each one's settlement time becomes the progress point (`:500-518`).
     - A deadline (`ANET_CHECK_CUT_OFF`) or a full 20th page (`ANET_CHECK_TOO_MANY`) stops the check, which logs the code and keeps its cursor.
     - Mm1-cut and Mm1-many each fail their new test.
   - **m2 closed.** `ensureAnetWebhook` returns `made | switched_on | ok`, and a change is logged with the client. Mm2 fails the test.
   - **m3 closed.** `putWebhookRight` (`:524-540`) re-reads the row. It touches the webhook only if the row is still connected, on the same `account_ref`, under this check's lease. Mm3 fails the new test. The read is scoped to the client and adds no new answer to the outside.
   - **m4 closed.**
     - The webhook step runs whatever the reading did. Only an auth refusal skips it.
     - The cursor reached is saved under the lease before an error is thrown. `engine_poll_done` keeps the database's cursor on an error, so the save stands.
     - Mm4-cursor and Mm4-webhook each fail the test.
   - **m5 closed.** pgTAP 67-70 cover an invoice with both a `:paid` row and a `pi_` row. Mutation M-c (guard removed) now fails 69 and 70.
   - **m6 closed.** The Stripe Connect route (`route.ts:144`) falls back to the payment recorded by PaymentIntent when a refund names an invoice Trifecta does not keep. Succeeded events are unchanged. Mm6 fails the new test.
   - **m7 closed.** A refund that matches nothing is checked against its original (`ourOwnPayment`, `:442`). If the original is our T-ref on one of this client's invoices, the EN240 Health problem `ANET_REFUND_UNMATCHED` opens for `transaction:<refund id>`. Mm7 fails the new test.
   - **m9 closed.** The data-only migration `20261016121723_authorize_net_daily_check_due.sql` sets `next_poll_at = now()` on connected Authorize.net rows that have none. It is applied on lane 1. Demo agencies stay excluded by `engine_claim_polls`.
   - **m10 closed.**
     - `CALENDLY_BASE_URL` and `A2P_SITE_BASE_URL` now default to the dead port in the integration config. The unit config gets every override.
     - `tests/unit/test-config-overrides.test.ts` checks that every `TEST_OVERRIDES` key is a loopback address in the unit, integration and e2e configs.
     - Mutations Mm10 each fail the guard: dropping Calendly from the integration config, dropping A2P from the unit config, dropping Calendly from `playwright.config.ts`, and pointing Stripe at `https://api.stripe.com`.
     - The A2P integration test stubs its own address, and the full integration suite stays green.

3. **Issues**
   - **Critical:** none. **Important:** none.
   - **Minor**
     - **r1. The per-batch progress point has no test** (`authorizenet.ts:513`). Mutation Mm1-batch (`progress.at` no longer moves after each batch) leaves all 6 daily-check tests green. If it regressed, a long first check would again restart from the same days each day (the cut-off test has no settled batch). Fix: in the cut-off test, settle one batch, cut off during the unsettled list, and expect the cursor to equal that batch's settlement time.
   - **Notes (no action):**
     - Under m7, a refund the check cannot match costs two detail reads each time it is listed, and nothing is remembered. That is about two or three checks per refund, so it is negligible.
     - The m3 re-read leaves one REST round trip between the read and the webhook call. That is acceptable.

4. **Runs (lane 1)**

   | Run | Result |
   |---|---|
   | unit, full (`npx vitest run`) | 232 files, 5357/5357 pass |
   | integration, full (`npm run test:int` equivalent, `--max-old-space-size=4096`) | 71 files, 704/704 pass (792 s) |
   | pgTAP `payments.test.sql` | 70/70 pass |
   | `npx tsc --noEmit` | clean |
   | MI1-shared / MI1-listed / MI1-both | webhook test fails / survives (redundant) / both fail |
   | Mm1-cut, Mm1-many | each fails its test ✓ |
   | Mm1-batch | survives (r1) |
   | Mm2, Mm3, Mm4-cursor, Mm4-webhook, Mm6, Mm7 | each fails its test ✓ |
   | M-c (m5 guard, SQL) | pgTAP 69, 70 fail ✓ |
   | Mm10 x4 (Calendly int, A2P unit, Calendly e2e, Stripe remote) | the guard fails each ✓ |
   | `npm run demo:reset` | done |

5. **Assessment**

   **Task quality:** Approved

   **Reasoning:** I1 and every minor in scope are fixed. The tests catch a regression of each, except the per-batch progress point (r1). That is a small test gap, not a defect, and can close at the next touch.
