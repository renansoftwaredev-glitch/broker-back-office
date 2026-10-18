# Task 101 fix round 1 report (lane 2, feat/lane2w)

**Status: DONE_WITH_CONCERNS.** All nine fixes are in, and the gate is green. Not rebased. Migrations not re-stamped (M-4 waits for the
controller). Concern: one EN268 breach, described below.

## Commits (on cce6d3c4, unpushed)

| Commit | What |
|---|---|
| 926c5754 | fix(db): the catch-up sweep (I-1, EN332, M-7) and the card_unusable trigger (M-1), with their pgTAP cases |
| 10112e92 | fix(engine): plan change (I-2), Stripe's newest attempt and unread declines (M-3, M-1), the estimate-view guard (EN333), the go-live checks |

**Migrations edited in place.** `20261018180724_invoice_reminder_catch_up.sql` and `20261018181008_card_unusable.sql` are unpushed and
have never been shared. HANDOFF's hard rules allow editing such a migration in place, and this keeps the 8 Task 101 files as they are for
the M-4 re-stamp. No new migration, and no function re-created beyond these two files' own bodies (`private.invoice_catch_up_sweep`,
`private.payment_card_unusable`; their grants are unchanged).

## Fixes

1. **I-1: the catch-up can no longer starve.**
   - `candidates` (invoice kind only, open, sent before the switch-on, due today or later, with no run of the workflow) is filtered with
     "event already exists" *before* `picked` applies `order by id limit 500`.
   - pgTAP: 501 invoices whose events exist already, then one more. The sweep emits 1, for the newest invoice.
2. **I-2: "The plan this one replaces" never fails silently.**
   - New `replacedPlan(sub, older)` in `src/lib/payments/subscriptions.ts`:
     - no older running plan: null, which the step reports as NO_OTHER_SUBSCRIPTION;
     - exactly one older plan of the same product: that plan is cancelled;
     - anything else: PLAN_UNCLEAR. That covers another product (Basic to Premium), two plans of the product, and a null `plan_ref` on
       the new plan or any older one. `on_fail: task` then asks a person.
   - An add-on of another product beside one matching plan stays (as before).
   - Words updated in three places:
     - describe.ts: "it is not clear which older plan this one replaces…";
     - goals.ts (gallery): "…of the same product … otherwise your team gets a task to choose";
     - the field help in spec.ts.
   - Unit: 7 cases in task-101.test.ts. Integration: "a plan change from Basic to Premium cancels nothing and makes a task". The two-plans
     test now expects the new words.
3. **M-1: an unread decline is its own code.**
   - Stripe's `declineKind` returns hard, soft or unread. A failed PaymentIntent read is recorded as `STRIPE_DECLINE_UNREAD`.
   - The trigger returns early for codes ending in `DECLINE_UNREAD`, so it neither sets nor clears the flag.
   - pgTAP: hard decline, then an unread one; the flag stays set and the payment keeps its code.
4. **M-3: the newest attempt by `created`.**
   - `declineKind` sorts the unpaid payment-intent attempts by `created`, newest first, whatever the list order.
   - Unit: the same two attempts in both list orders, a paid attempt ignored, a read that throws gives "unread", no payments gives "soft".
   - The mock's InvoicePayment type carries `created`.
5. **EN332 (M-2): the 10-runs cap.**
   - `open_invoices` numbers each contact's candidates per workflow and counts that contact's runs of the workflow in the last 24 hours.
     `picked` keeps `n + used <= 10`, so the matcher's RUNS_PER_DAY never refuses a catch-up.
   - pgTAP: a contact with 10 runs in the last hour gets no event. With those runs 25 hours old, the next sweep gives 1.
6. **EN333 (M-6): the estimate-view guard.**
   - `EstimateViewBeacon` arms only when `document.visibilityState` is "visible". A hidden tab waits for its first visibilitychange to
     visible.
   - It then records the view after `VIEW_AFTER_MS` = 2000 [A]. The timer is cleared on unmount.
7. **M-7: payment links.**
   - The SQL now selects `kind = 'invoice'` only, and the migration's header says why.
   - The task-101-report wording is corrected (item 1).
   - The sidecar (template-sources.json) never mentioned payment links; nothing to change there.
   - The header also notes that the catch-up re-checks a contact's condition waits, as any event does, and never resumes them (the review's
     note).
8. **go-live checks (docs/go-live.md section 12).**
   - (a) Stripe 4: a hard decline in test mode, and the `invoice.payments` `created` order.
   - (a) Stripe 5: the platform's `invoice.paid` after a failure ends the dunning.
   - (b) Authorize.net 4: a sandbox decline with reason 4, 6 or 8 carries `responseReasonCode` and reads `ANET_CARD_UNUSABLE`. The
     GoHighLevel release note is now item 5.
9. **EN331 (M-5): the funding digest stays counts only.** No change.

## Tests

**Seen failing first.** With the old sweep and trigger bodies applied to the database, the new pgTAP cases failed:
- invoice_catch_up 17, 18 and 20 failed. Case 19 passed only because the old sweep was starved.
- engine_gaps 9 failed.

With the new bodies they pass.

Not run red:
- `replacedPlan` and `declineKind` did not exist before.
- The Basic to Premium integration test was not run on the old code; on the old code the step ended NO_OTHER_SUBSCRIPTION with no task.

**Gate** (lock held 18:15–18:3x EDT):

| Check | Result |
|---|---|
| db reset, seed:packs, demo:seed | OK |
| gen:types | no diff |
| test:db (whole suite) | 139 files, 6795/6795 PASS |
| typecheck | clean |
| lint | 0 errors, 2 warnings (.superpowers mock-src) |
| focused unit: tests/unit/automation, payments, packs (template-quality included), docs | 59 files, 1715/1715 |
| focused int: templates-101, payments-subscriptions, connectors-stripe-platform | 3 files, 40/40 |
| demo:reset | done after the int runs |

## Concerns

1. **EN268 breach.** At about 18:00 EDT, while lane 1 held the lock for "R4b-3 fix 2 full gate", I ran a db reset, seed:packs, demo:seed,
   gen:types and two focused pgTAP files. I had not checked the lock first. Everything after that ran under my own lock.
2. **The estimate-view guard is not covered by a browser test.** There is no component test setup, and this round's gate has no e2e.
   estimates.spec does not check the first view.
3. **Plan change asks a person more often.** Clients whose mirror rows predate Task 101 (`plan_ref` null until their next Stripe sync) now
   get a task on every plan change until the rows sync. That is intended: it is never silent.

## Ruling proposals (unnumbered)

- Accept editing the two unpushed Task 101 migrations in place (never shared, re-stamped later at M-4). Cost: none.
- Accept the 2-second visible delay before a first view counts [A]. Cost: a person who closes the page within 2 seconds is not counted.
