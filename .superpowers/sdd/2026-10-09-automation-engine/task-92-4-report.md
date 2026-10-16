# Task 92-4 report: money matching (C03, C57, C87), lane 1

**Status: DONE_WITH_CONCERNS.** All three carries are built and tested. Every required gate step is green. The concerns are things only a real Authorize.net sandbox can confirm, plus one e2e flake that is already on the list.

Checkout: `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine. Started on dabd848a; lane-1 stack (553xx, app 3100).
- Files were staged by path only. Nothing under .superpowers/ or .claude/ was staged, and nothing was pushed. Lane 2 was not touched.
- No subagents were used and no messages were sent.
- `health_check`, `send_gate` and `call_record` were not re-created. `payment_effects` and `payment_refund_once` were not re-created either, so the M-6 ride-along does not apply.
- No committed migration was edited. The two new migrations were made with `npx supabase migration new`.
- The hook routes keep 92-1's behaviour. The Authorize.net route only hands its effect to the shared `applyAnetEffect`, which does what the route did before.

## Commits
| Hash | Subject |
|---|---|
| f2cb10ba | fix(partners): a chained payout void cancels the earned line and its reversal on a voided fee (Task 92-4, C57) |
| 070ecfee | fix(payments): a Stripe refund finds a payment recorded from a snapshot (Task 92-4, C87) |
| ef2735ad | feat(payments): Authorize.net daily check applies what the webhook missed; "Webhook inactive" on the card (Task 92-4, C03) |
| af173f7b | test(engine): ANET_WEBHOOK_INACTIVE is a connection code, never a run's reason (Task 92-4 gate) |

## C57: a chained payout void (T94d re-review 2, o1)

**The case.**
1. An earned line L (+$300) is paid in payout P1.
2. The fee is voided, which makes a reversal R (−$300).
3. R is paid in payout P2.
4. P1 is voided. L comes back approved, because R's payment took the $300 back.
5. P2 is voided. R comes back approved while L is still open.

Before this fix, both lines stayed open on a voided fee. The net was right, but two lines cancelled each other out.

**`supabase/migrations/20261016111001_partner_payout_void_chain.sql`**
- `public.payout_void` is re-created from its newest body (20261015010912). Signature, `require_money`, locks and checks are unchanged, and grants are restated.
- The R1 selection now also takes a reversal that came back from this payout while its referral's earned line is open (pending or approved) and the fee is void.
- The cancel step voids the referral's open earned line and unpaid reversal with "The fee was voided." `commission_lines_earned_key` allows only one live earned line per referral.
- R1's existing case (a) gives the same result as before.
- The net owed does not change. Only the two lines that cancel out are gone.

**Test.** `supabase/tests/partner_commissions.test.sql` gains 4 tests (plan 135 to 139), run after the existing Deal 6–8 block:
- Deal 7's later payout ("Check 2002") is voided too.
- Both of Deal 7's lines are now void with "The fee was voided.".
- Nothing is open on Deal 7.
- The +$400 adjustment from that payout stays approved.

## C87: a Stripe `charge.refunded` never matched an `in_…:paid` payment (T34a M6, T34b)

**Why it failed.** An invoice paid while the client's account could not be read is recorded from its snapshot under the key `<invoice>:paid`. A later refund made in Stripe arrives keyed by its PaymentIntent. The Connect route found no payment with that key, so it skipped the refund and the refund was never recorded. If the event had named the invoice, `payment_record` would have inserted a second row beside the first.

**`src/lib/payments/providers/stripe.ts`** (`connectEffects`, `charge.refunded`):
- After the charge is re-fetched, `stripe.invoicePayments.list({ payment: { type: "payment_intent", payment_intent }, limit: 1 })` is read on the account. Since basil, a Charge no longer names its invoice.
- The refunded event now carries `providerInvoiceId` when the PaymentIntent paid an invoice, and null for a payment link's charge.
- The route's "ours" check then finds the invoice Trifecta made.

**`supabase/migrations/20261016111104_stripe_refund_rekey.sql`**:
- `public.payment_record` is re-created from its only body (20261013222233), with the grants restated.
- One new block: for a Stripe `pi_…` event that names one of the client's invoices, a payment of that invoice keyed `<invoice>:paid` is re-keyed to the PaymentIntent before the insert or update. This only happens when no payment already holds that PaymentIntent.
- A second event waits on the row lock and then finds the new key.

**Tests:**
- pgTAP `payments.test.sql` gains 4 tests (plan 62 to 66): a snapshot payment followed by a refund keyed on the PaymentIntent gives one row, `(pi_snap, partially_refunded, 10000)`, and the invoice's amount paid is 20000.
- Integration `connectors-stripe-connect.test.ts` gains "a refund in Stripe of an invoice payment recorded from its snapshot lands on that payment". The invoice is paid while the connection is stopped, the access comes back, and `charge.refunded` arrives. The result is one payment keyed on the PaymentIntent, refunded, with the invoice's amount paid at 0 and `payment.refunded` emitted.
- The Stripe mock gains `GET /v1/invoice_payments`, filtered by PaymentIntent from each invoice's `payments`.

## C03: Authorize.net reconciliation on reconnect and daily, plus "Webhook inactive" (T41 review C3, EN193)

"In Health" is built as Authorize.net's own daily account check on the engine's poll seam, the same pattern as Twilio's and Calendly's daily checks. `health_check` is SQL and cannot call Authorize.net. A missed payment that cannot be recorded uses EN240's Health problem.

**`src/lib/payments/providers/authorizenet.ts`**
- **`applyAnetEffect(db, clientId, effect)`** is moved here unchanged from the webhook route, so the route and the check apply effects the same way:
  - a payment only for our own invoice or link, through `recordProviderPayment`, with the overpaid or void-invoice alert;
  - a refund through `payment_refund_once`;
  - a void as a full refund of a payment we recorded.
- **`reconcileEffect(tx)`** handles only money that moved:
  - captured or settled on our reference is paid, including after a held review;
  - a void names the voided payment;
  - a refund names its original through `refTransId`;
  - a decline, an error, a held payment or a missing reference does nothing, so no late "payment failed" workflow runs.
- **`reconcileAnet(db, clientId, creds, since, now, deadline)`**:
  - Reads `getSettledBatchListRequest` from `since` to now, then `getTransactionListRequest` for each batch, then `getUnsettledTransactionListRequest`. Lists are paged 1000 at a time, oldest first, up to 20 pages per list; a `ponytail:` comment marks this cap.
  - Asks for details only where something may need applying:
    - our-reference captured transactions not yet recorded;
    - our-reference voided transactions whose recorded payment is not fully refunded (no details call is needed for these);
    - refunds whose `refund:<id>` key is not yet counted (`provider_event_seen`).
  - Payments are handled before refunds, so a refund of a payment recorded in the same pass finds it.
  - A failure that repeats on every retry (SQLSTATE class 22 or 23) is sent to `recordWebhookFailure("authorize_net", client, "transaction:<id>", code, "payment")`, the EN240 Health problem, and the check goes on. Any other failure throws.
  - Returns false when the deadline comes first.
- **`anetPoll`** (registered in `src/lib/automation/polls.ts`; runs every 24 h plus up to 1 h jitter):
  - It reads the keys first. Refused keys are an auth failure, so the connection is marked invalid, as a payment step would mark it.
  - It reconciles from `cursor − 1 day`, or 30 days back when there is no cursor, never more than 30 days.
  - Then it calls `ensureAnetWebhook`, which switches our webhook back on or makes it again. If that fails, it logs the cause code and throws `ANET_WEBHOOK_INACTIVE` (409, not auth), so the connection stays connected with that `last_error_code`.
  - The cursor moves to the check's start time only after a complete check.
- **`src/app/api/hooks/authorizenet/[hookKey]/route.ts`:** its inline effect block is replaced by `applyAnetEffect`, with the same behaviour.
- **`src/lib/actions/connections.ts`** (`connectAuthorizeNet`):
  - Marking the connection connected now also sets `next_poll_at: now`, `poll_cursor: null` and `poll_locked_until: null`.
  - So every connect and reconnect runs the 30-day check at the next engine tick.
  - A check already running under an old lease saves nothing.
- **`src/lib/connectors/authorizenet/spec.ts` and `src/components/connections-panel.tsx`:**
  - A connected Authorize.net row with `ANET_WEBHOOK_INACTIVE` shows the chip "Webhook inactive" (warning tone).
  - The card then says: "Authorize.net has the webhook to this app switched off, or the app could not check it, so payments show here up to a day late, when the daily check finds them. In Authorize.net, under Account, Webhooks, set Trifecta payments to Active, or press Connect again."
  - Any other code from a check (a timeout, for example) still reads Connected.
- **`vitest.integration.config.ts`:** `AUTHORIZENET_BASE_URL` now defaults to the dead port, as Stripe's and Twilio's do. Without it, a connection left behind by another file could make a tick call the real Authorize.net.
- **`tests/integration/mocks/authorizenet.ts`:**
  - The unsettled list now returns its transactions.
  - New: `getSettledBatchListRequest` (refuses a range over 31 days), `getTransactionListRequest`, both paged, and `settle(account, at)`.

**Tests:**
- **Unit** (`tests/unit/payments/authorizenet.test.ts`, +4 tests):
  - three `reconcileEffect` cases;
  - the card: "Webhook inactive" with its words and Disconnect still shown; ANET_TIMEOUT still reads Connected.
- **Integration** (`payments-authorizenet.test.ts`, +3 tests; each check runs through the engine's `tick`, as the cron runs it):
  1. **Connect, then a missed payment, void and refund.**
     - Connect leaves the check due now with no cursor.
     - One check records the never-notified payment and applies the void and the $50 refund done in Authorize.net. It ignores another tool's sale, a reference that looks like ours with no invoice, and a declined card.
     - The cursor is set and the next check is due in about 24 h.
     - A second check changes nothing and asks for only one more details read (the look-alike reference).
     - A late notification of the same refund counts nothing more.
  2. **Recording fails.**
     - Under contention (40001) the check fails: `last_error_code DB_40001`, no cursor, no Health problem.
     - Under a failure every retry repeats (23514), the check completes, nothing is recorded, and one Health problem opens: "A payment notification from Authorize.net for … could not be recorded (code 23514)", whose to-do names `transaction:<id>`.
  3. **Webhook off.**
     - An inactive webhook is switched back on.
     - A webhook that is gone, while REST answers 500, gives `ANET_WEBHOOK_INACTIVE` on a connection that stays connected. The payment made meanwhile is still recorded, and a link can still be made.
     - The next check makes the webhook again and clears the code.

## TDD evidence (seen failing first)
- **C57:** pgTAP test 135 failed before the migration (have `{earned:approved:,reversal:approved:}`). It passed after, 139/139.
- **C87:**
  - pgTAP tests 65–66 failed before the migration: two rows, and the invoice's amount paid was 50000.
  - The integration test failed before the `stripe.ts` change: the payment stayed `in_…:paid` and succeeded, with the refund skipped.
  - Both passed after.
- **C03:** written after the code, then proven by putting the old `src/` back (git stash) with the new tests kept.
  - Unit: 4 failed (`reconcileEffect is not a function`, plus the card test).
  - Integration: the 3 new tests failed and the other 18 passed.
  - With the code back: 16/16 unit and 21/21 integration.
- **The gate found:** `describe.test.ts` "every code the engine's source can write has words" flagged the new literal `ANET_WEBHOOK_INACTIVE`. It went into `NOT_REASONS`, next to `CALENDLY_WEBHOOK_DISABLED`: it is a connection code and never a run's reason (af173f7b).

## Gate (lane-1 stack; each step once, except where noted)
| Step | Result |
|---|---|
| `npx supabase db reset`, `seed:packs`, `demo:seed` | OK ("Seeded 13 new pack(s); 0 already up to date") |
| `npm run test:db` | **127 files, 6145 tests, PASS** |
| unit (`npx vitest run`) | First run: 1 failed of 5354 (the describe.test code list, above). After af173f7b: **231 files, 5354 tests, all passed** |
| integration (`npm run test:int`, NODE_OPTIONS=--max-old-space-size=4096) | **71 files, 697 tests, all passed** (786 s) |
| typecheck (`next typegen && tsc --noEmit`) | clean (exit 0) |
| lint | 0 errors; 2 warnings, both in the untracked controller mocks under .superpowers (`fee`, `CSS`), as at Merge 92 |
| `demo:reset`, then e2e payments, invoices, connections, hq (+ partners, because C57 changes `payout_void`) | **45 passed, 1 failed of 46** (4.2 min). The four required specs passed in full. The one failure is `partners.spec.ts:792` (`toBeFocused`, received "inactive"): the known load flake C128, unrelated to payouts. It was not rerun. |
| `npm run demo:reset` | done at the end |

gen:types and build were not run, because they are not on this part's gate. No function signature changed: `payment_record(bigint, jsonb)` and `payout_void(bigint, bigint, text)` are the same.

## Deviations and choices
- **"In Health"** is Authorize.net's own daily check on the poll seam, not a change to `health_check` (SQL, which cannot call the API). Health still gets the EN240 problem when a missed payment cannot be recorded.
- **The check runs at the next engine tick, not inside the Connect action.** A 30-day reconcile is one call per settled batch, roughly 30 or more calls, which is too long for a form submit. The tick runs every minute in production.
- **The check re-activates our webhook itself** (`ensureAnetWebhook`, the same call Connect makes). It shows "Webhook inactive" only when it cannot. A client who switched the webhook off on purpose gets it switched back on daily; Disconnect is the way to stop it.
- **Declines and held payments are never recorded by the check.** Late "payment failed" workflows days afterwards would mislead.
- **C87 makes one extra Stripe GET (`invoicePayments.list`) per `charge.refunded`.** A refund of a Trifecta invoice whose payment was never recorded is now recorded as a refunded payment on that invoice, which is the truthful net. Before, it was skipped.

## Concerns
1. **Sandbox check (release notes):**
   - the real shapes of `getSettledBatchList`, `getTransactionList` and the unsettled list (`transactions[].invoiceNumber`, `transactionStatus`, the paging and sorting element order, the date format `YYYY-MM-DDTHH:mm:ssZ`);
   - whether voided transactions are listed (unsettled list or batch) with status `voided`;
   - what getTransactionDetails reports for a payment approved after review (the check pays on captured or settled status, as `fraud.approved`).

   Mocks only so far.
2. **Connections made before this change** have `next_poll_at` null and are never checked until they connect again. Merge 92's release note 4 already asks every Authorize.net client to press Connect again, and that schedules the 30-day check, which also brings in what was missed between the deploy and the reconnect. **No data migration was added.** If Renan wants it without a reconnect: `update connections set next_poll_at = now() where provider = 'authorize_net' and status = 'connected' and next_poll_at is null` on each deployment.
3. **A connection whose webhook had to be added by hand** (REST refused at Connect) will show "Webhook inactive" daily if REST keeps refusing, even when the hand-made webhook works. The words say "or the app could not check it".
4. **Caps** (ponytail): 20 pages of 1000 per list per check, and a 30-day first look-back. A check cut off by the tick deadline keeps its cursor and starts over from the same days, so a very busy account could never finish. Add a cursor per batch if that appears.
5. **Other test gaps:**
   - `CALENDLY_BASE_URL` is still not defaulted to the dead port in `vitest.integration.config.ts`. That is the same gap I closed for Authorize.net, and was not changed here.
   - e2e flake C128 (`partners.spec.ts:792`) again; it belongs to 92-12.

## Release notes for Renan
1. **Database:** two migrations after 20261016094508, in order: `20261016111001_partner_payout_void_chain`, then `20261016111104_stripe_refund_rekey`. There is no pack change and no seed.
2. **Authorize.net:** after the deploy, every Authorize.net client presses Connect again (already required by Merge 92 step 4). Within a minute, the daily check records any payment, void or refund from the last 30 days that never reached the app.
   - Afterwards, check that client's Payments against its Authorize.net transactions.
   - The card shows "Webhook inactive" if the app cannot switch its webhook back on.
3. **Stripe:** the platform key needs read access to invoice payments (the same Invoices read permission it already uses). Otherwise `charge.refunded` answers 500 and Stripe retries.
4. **Partner payouts:** voiding a second payout in a chain now cancels both lines on a voided fee. Totals owed do not change.

## Final message
Status: DONE_WITH_CONCERNS. Commits f2cb10ba, 070ecfee, ef2735ad, af173f7b.

Tests:
- pgTAP 6145/127;
- unit 5354/231 (after af173f7b);
- integration 697/71;
- typecheck and lint clean (0 errors);
- e2e 45/46: the four required specs all passed; the 1 failure is the known flake C128 in partners;
- demo:reset done.

## Fix round 1 (task-92-4-review.md: I1, m1–m10)

**Status: DONE.** One commit: **5d28cd02** fix(payments): Task 92-4 fix round 1 (I1, m1-m7, m9, m10). Staged by path; nothing under .superpowers/ or .claude/; not pushed; lane 2 untouched; no subagents, no messages.

### Fixes
- **I1 (void of a held or failed payment):** `applyAnetEffect` (shared by the webhook and the daily check) now voids only a payment whose money was taken: `succeeded` or `partially_refunded`, refunds below the amount (`voidable`). A held payment voided at review, recorded as `failed`, gets no change: no `payment.received`, no `payment.refunded`, no timeline line. The check's prefilter uses the same rule, with the status now read by `recordedPayments`. `applyAnetEffect` also returns whether it matched anything (used by m7).
- **m1 (cut-off check):** `reconcileAnet` now applies settled batches one by one, oldest first, then the unsettled list, and moves `progress.at` to each batch's settlement time as it finishes it (to `now` at the end). The poll's cursor is that progress (never earlier than the old cursor).
  - A deadline stops it with `ANET_CHECK_CUT_OFF`, logged.
  - A list whose 20th page is full is not complete: `ANET_CHECK_TOO_MANY`, logged; the `ponytail:` note names the ceiling.
  - What was finished is kept; the next check goes on from there.
- **m2:** `ensureAnetWebhook` returns `"made" | "switched_on" | "ok"`. The check logs `{ what, clientId }` when it made or switched on our webhook.
- **m3:** before putting the webhook right, the check re-reads its connection and goes on only if it is still connected, has the same `account_ref`, and `poll_locked_until` still equals the claim's lease. A connect (which clears the lease) or a Disconnect (the row is gone) meanwhile wins. A small window remains between that read and the REST call; Disconnect still takes no lease.
- **m4:** the webhook step runs whatever the reading did. Keys refused (auth) still throw at once. On an error (reading failed, or webhook inactive), the check saves its own progress to `poll_cursor` under its lease first, because `engine_poll_done` keeps the old cursor on an error. `ANET_WEBHOOK_INACTIVE` wins as the code (the card shows it); the reading's failure code is then logged.
- **m5:** pgTAP (`payments.test.sql`, +4, plan 66 to 70): an invoice with a `<invoice>:paid` row and a PaymentIntent's own row; a refund of that PaymentIntent naming the invoice lands on its own row, and the snapshot row keeps its key.
- **m6:** `src/app/api/hooks/stripe/connect/[hookKey]/route.ts`: a refund that names an invoice Trifecta does not keep is still ours when a payment with its PaymentIntent was recorded. Events with no invoice are checked as before.
- **m7:** in the check, a refund that `payment_refund_once` could not match is read back once more: when its original carries our reference for one of this client's invoices, the EN240 Health problem opens for `transaction:<refund id>`, code `ANET_REFUND_UNMATCHED`.
- **m8 (a voided refund stays counted):** **not fixed; carried**, as the review states ("carry to the next Authorize.net change"). Taking a refund back needs a new SQL path that lowers `refunded_cents` and moves the status back, which `payment_record` never does.
- **m9:** migration `20261016121723_authorize_net_daily_check_due.sql` (data only): connected Authorize.net connections with no `next_poll_at` get their first check now. No function re-created. A pgTAP test cannot see a one-shot update on a fresh database. It was checked by hand: inside `begin … rollback` on lane 1, an inserted connected row with no `next_poll_at` is made due by the statement (UPDATE 1, due = t).
- **m10:**
  - `vitest.integration.config.ts` gains `CALENDLY_BASE_URL` and `A2P_SITE_BASE_URL` (the dead port).
  - `vitest.config.ts` gains an `env` with all eight overrides on the dead port.
  - New `tests/unit/test-config-overrides.test.ts` checks every `TEST_OVERRIDES` key is a local address in the unit, integration and e2e (`playwright.config.ts`, via the mock URLs in `tests/e2e/app-url.ts` / `mock-ghl.ts`) configs.
  - `test-override.test.ts`'s production case now clears every override first, since the unit config sets them all.

### Seen failing first
- Against the old code (before 5d28cd02), with the new tests in place:
  - **Integration:** 8 failed of 48. Those were I1 webhook, I1 check, m1 cut-off, m1 too many, m3 lease, m7 refund unmatched, m6 Stripe refund naming another invoice, and the webhook-off test (m2 log, m4 cursor kept, m4 webhook put right after a failed read).
  - **m10 unit test:** unit config missing all 8, integration config missing CALENDLY and A2P_SITE.
- **Mutations after the fix:**
  - M-c (`payment_record` without the `not exists` guard, applied by psql, then the real migration re-applied): pgTAP 69 died with 23505.
  - M-d (cursor saved even when incomplete): the cut-off and too-many tests fail.
  - Page cap returning the list as complete: the too-many test fails.
  - All were restored and the files checked clean.

### Gate (each once; no db reset in this round; the new migration applied with `supabase migration up`)
| Step | Result |
|---|---|
| `npm run test:db` | **127 files, 6149 tests, PASS** |
| unit (`npx vitest run`) | **232 files, 5357 tests, all passed** |
| integration (`npm run test:int`, NODE_OPTIONS 4096) | **71 files, 704 tests, all passed** (805 s) |
| typecheck | clean (exit 0) |
| lint | 0 errors; the same 2 warnings in the untracked .superpowers mocks |
| `demo:reset`, then e2e payments, invoices, connections, hq | **41 passed** (3.0 min) |
| `npm run demo:reset` | done |

### Release notes (adds to the list above)
- Third migration, after the two above: `20261016121723_authorize_net_daily_check_due` (data only). Existing Authorize.net connections are checked at the next tick without a reconnect. Those still on the old numbered webhook address keep that webhook active until they connect again (Merge 92 step 4).
- Logs to expect: `authorize.net: the daily check put the webhook right` (what: made or switched_on), `the daily check stopped before the end` (`ANET_CHECK_CUT_OFF` / `ANET_CHECK_TOO_MANY`). A Health problem with code `ANET_REFUND_UNMATCHED` means a refund in Authorize.net of a Trifecta payment that was never recorded here: check both by hand.

### Final message (fix round 1)
DONE. Commit 5d28cd02. pgTAP 6149/127, unit 5357/232, integration 704/71, typecheck and lint clean, e2e 41/41, demo:reset done. m8 carried as the review states.

## Fix round 2 (re-review 1, r1)

**Status: DONE.** One commit: **bc919d72** test(payments): the daily check's per-batch progress point moves when it is cut off (Task 92-4 fix round 2, r1). Staged by path; nothing under .superpowers/ or .claude/; not pushed.

- **Test:** the cut-off test in `tests/integration/payments-authorizenet.test.ts` now also settles one batch (the first missed payment), adds an unsettled missed payment, and delays the batch's details read by 1.5 s with a 1 s deadline. It expects:
  - the check to return the batch's settlement time as its cursor (`progress.at`);
  - the batch's payment recorded and the unsettled one still open;
  - the next check to apply that unsettled payment and move the cursor past the batch.
- **Mock:** `tests/integration/mocks/authorizenet.ts` gains `delays` (answer the next request with a given root element late, once).
- **Seen failing without the rule:** with `progress.at = new Date(batch.at)` in `reconcileAnet` removed, the test fails (`{ cursor: <old cursor> }` instead of the batch's settlement time). The line was put back and the file checked clean.
- **Runs:** unit suite **232 files, 5357 tests, all passed**; `npm run test:int` on `payments-authorizenet.test.ts`: **27/27 passed**. Lint clean on the two files.
