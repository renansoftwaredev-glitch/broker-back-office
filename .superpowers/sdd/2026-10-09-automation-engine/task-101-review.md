# Task 101 review: template engine gaps (lane 2, feat/lane2w 23c3942d, f40044ee, cce6d3c4 on 9955905e)

Reviewer: opus, 2026-10-18. Read-only. Package diff `task-101-package.diff` read in full. Code checked in the lane-2 checkout.
**No tests were run.** `Worktrees\e2e.lock` was held for the whole review ("lane 1 R4b-3 implementer, R4b-3 fix 2 full gate", from
17:46:02), so the pgTAP and unit results below are the implementer's claims, not checks I ran. Docs checked live: Stripe Smart Retries
hard-decline list, Stripe flat-rate pricing model, Authorize.net `responseCodes.json`.

**Verdict: Needs fixes.** 0 Critical, 2 Important, 7 Minor.

## 1. Spec Compliance: ❌ (items 1 and 10 do not yet do what the brief asks in every case; the other eight do)

⚠️ What I could not verify:
- No pgTAP, unit or integration run (the lock was held). That covers the template lint (Task 100 Q-rules) too: "clean" is the report's claim.
- Whether Authorize.net's getTransactionDetails returns `responseReasonCode` (concern 4). The mocks do not carry it.
- The order of the Stripe `invoice.payments` list (concern 6).

## 2. Strengths

- **Function bodies match their newest versions.** I diffed each re-created function against its newest body on lane2, local feat (57a1d809,
  which includes R4b-3 fix rounds 1 and 2) and `origin/feat/lane1-r4b3`. None of those branches has a later body.
  - `engine_match_events` (newest: 20261014041844): only the three catch-up changes.
  - `payment_effects` (20261015160231): only `and not v_inv.deposit` on the deal move. The deal-fee/commission, recovered-by,
    activity and emit paths are byte-identical. `installments_sync` is untouched, so split parts behave as before.
  - `engine_appointment_events` (20261012224119): only the `late` match key.
  - `client_daily_digest` (20261013004845) and `subscription_from_provider` (20261015162211): only the new columns or argument.
- **Grants and overloads.** Grants are restated exactly. No overloads: the old `subscription_from_provider` and `client_daily_digest`
  are dropped first. `send_gate`, `call_record` and `health_check` are untouched (grep of the diff).
- **The catch-up cannot touch other runs.**
  - `invoice.catch_up` is not in `GOAL_EVENTS` or any event-wait list, so step 1 of the matcher never patches another run.
  - It starts only the workflow named in `match.workflow_id`, through the same gate as `manual` and the stale catch-up.
  - EN39 still holds: `e.created_at >= wf.enabled_at`. A switch off/on gives a new `external_id` (keyed on `enabled_at`).
  - The invoice's existing run blocks a second one, and `reentry: never` backs that up.
  - `params - 'include_open' <@ match` is safe. The trigger schema allows only `include_open: true`, the key is never a match key, and
    a stored `false` would be stripped as well.
  - pgTAP `invoice_catch_up` covers a plain workflow, another run's event wait left alone, a real invoice.sent starting both workflows,
    and a second switch-on.
- **Deposit flag.** Only the service role writes `invoices` (20261013222233: authenticated has select only). The flag is set by
  staff actions (draft only, `provider_tried_at is null`) and by the engine's `createLink`. No customer path writes it.
- **estimate.viewed.**
  - The page records a view with a POST from a server action; rendering writes nothing.
  - Malformed or unknown tokens return nothing, and the action returns void, so it is no oracle.
  - `viewed_at is null` in the update gives once-only.
  - It emits only while the estimate is open and not expired; never for a deleted client, a draft or a void estimate.
- **Hard-decline codes match the docs I fetched.**
  - Stripe: the nine Smart Retries hard codes plus `expired_card`, plus the advice code `do_not_try_again`.
  - Authorize.net: 4 (pick up), 6/37/315 (invalid number), 8/317 (expired); 2/3/27/44/45/65/250–254 stay soft.
  - A failed PaymentIntent read counts as soft.
  - `payment_record` returns early on a repeat or older event, so a redelivered webhook never rewrites `failure_code`.
- **Digest.** It holds counts only, with no names. Amounts are dropped for status-only clients (`!ctx.statusOnly`). `collected_cents`
  is net of refunds. `replies_waiting` is unarchived conversations whose last message is inbound.
- **Agency payment.**
  - One event per Stripe invoice (`paid:<in_…>`), only in the alert client and only for its billing contact (the join requires
    `k.client_id = a.alert_client_id`).
  - The event's vars are the invoice id only, and the inputs are regex-checked.
  - The trigger is AGENCY_ONLY. The event exists nowhere else, so a copy of it elsewhere never fires.
- The step-card fix for unticked trigger ticks is correct and needed: a stored `false` would be a filter.

## 3. Issues

### Critical
None.

### Important

**I-1 The catch-up sweep can starve, across clients.**
`supabase/migrations/20261018180724_invoice_reminder_catch_up.sql:316-324`.

- **What.** `open_invoices` drops only invoices that already have a run, then `order by i.id limit 500`. The "event already
  exists" filter comes later, in `added`. An invoice whose catch-up event was processed but started no run stays in the first 500
  every hour. Reasons for no run: a contact filter on the trigger, RUNS_PER_DAY (more than 10 open invoices for one contact), an event
  set aside with an error, and so on. The limit is global, not per client.
- **Failure scenario.**
  1. Client A turns the reminders on with a trigger filtered to tag "net-30".
  2. A has 700 open invoices, and the lowest 500 ids belong to untagged contacts.
  3. Hour 1 emits 500 events and none starts a run.
  4. Every later sweep selects the same 500, inserts 0, and never reaches A's other 200.
  5. Client B, switched on the same day, gets nothing for the whole 2-day window. This is the R4b-3 R-1 starvation pattern.
- **Fix.** Move the `not exists (select 1 from private.automation_events …)` check into `open_invoices`, before the `limit`. Add a
  pgTAP case: 2 stuck invoices plus `limit` lowered via a test-only constant, or 501 fixture rows, showing the next invoice still gets
  its event.

**I-2 "The plan this one replaces" misses the usual upgrade, silently.**
`src/lib/automation/executors.ts:550-558`, with `packs/shared/workflows.json:1255` switching plan_change to `which: "replaced"`.

- **What.** Stripe models each tier as its own Product. Its flat-rate guide uses Basic, Starter and Enterprise as three products, each
  with monthly and yearly prices. An upgrade by a new subscription therefore almost always changes `plan_ref`.
- **Failure scenario.**
  1. A member on "Basic" checks out "Premium" (a new subscription).
  2. plan_change runs and `targets` filters to `[]`.
  3. The step returns `done` with `NO_OTHER_SUBSCRIPTION`. No task is made and both plans keep charging the card.
  4. The template's title is "End the old plan on an upgrade", so this is its main case.
  5. The same happens for every existing mirror row, whose `plan_ref` stays null until its next sync. For those, "a plan with no product
     named matches nothing" becomes silent here too.
- **Fix.** When `which === "replaced"` and the older running plans list is not empty but none of them has the same product (or either
  `plan_ref` is null), throw `PLAN_UNCLEAR`. The template's `on_fail: task` then asks a person. Keep "exactly one of the same product →
  cancel it".
- **Tests.** Unit: a different product → PLAN_UNCLEAR; no older plan → NO_OTHER_SUBSCRIPTION. Integration: Basic → Premium makes a task
  and cancels nothing. Update the gallery words ("…of the same product; otherwise your team gets a task to choose").

### Minor

**M-1 A failed PaymentIntent read can clear a known hard decline.** `src/lib/payments/providers/stripe.ts:269-279,308`, and
`supabase/migrations/20261018181008_card_unusable.sql:21`.

- **Scenario.**
  1. "Try the payment again" gets a hard decline and sets `card_unusable_at` (executors.ts:586).
  2. Stripe's `invoice.payment_failed` for that attempt arrives. Its `paymentIntents.retrieve` fails, so it is recorded as
     `STRIPE_PAYMENT_FAILED`.
  3. That is a new row for attempt N, so the trigger runs and clears the flag.
  4. The next ladder retry charges a card the issuer refused for good.
- **Fix.** Record a code for "decline not read" that the trigger leaves alone (it neither sets nor clears), or skip the clear when the
  code is that one. Add a pgTAP case: flag set, then an unread failure, and the flag stays.

**M-2 More than 10 open invoices for one contact.** RUNS_PER_DAY (`…180724…sql:200`) blocks the 11th and later catch-ups. Their events
are processed and never sent again, so those invoices get no reminders. After the I-1 fix they no longer cost slots. Either document
it in the gallery words or have the sweep skip contacts already at 10 runs that day so a later hour takes them. A ruling is enough.

**M-3 Which payment counts as "the newest".** `refusedForGood` takes the first non-paid InvoicePayment in list order (concern 6). Pick
the newest by `created` explicitly, so the result does not depend on the list order.

**M-4 Migration order after the rebase.** The report says all 8 migrations sort after feat's newest (20261018172436). Since then, feat
has gained `20261018184723_call_transcripts_switch` (R4b-3 fix 1), so 20261018180724–181012 now sort before it. Re-stamp them past
feat's newest at the rebase, as EN13 did. Otherwise a `db push` after 184723 reaches staging refuses them without `--include-all`.

**M-5 Funding digest amounts, against an earlier ruling.** The funding and credit-repair digest now drops the won-deal amount.
progress.md:663 had ruled that "the funding daily summary may carry won-deal dollar amounts".
- The new behaviour is the safer one: stored team-email copies are readable by members without the money grant (progress.md:114).
- It still needs a ruling, because it reverses a ruled behaviour.
- Recommend: accept, and supersede line 663.

**M-6 Link scanners that run JavaScript.** `src/components/estimate-view-beacon.tsx:11`. Scanners that run JS (Safe Links detonation,
sandboxed URL checks) still fire the POST. They then use up the once-only first view and cause a call task a day later.
- I accept this: it matches the signing and invoice precedent, and it is internal only.
- Cheap hardening: fire only when `document.visibilityState === "visible"` (on the first `visibilitychange` otherwise), after about 2 s.

**M-7 Payment links in the catch-up.** The report says the catch-up covers "invoice or payment link". Payment links carry no `due_on`
(the insert in `requestPayment` and in `createLink`), so `i.due_on >= today` excludes them. Correct the report and sidecar wording.
Behaviour is fine: the reminder waits are on `due_on` anyway.

**Note (no fix).** The catch-up event also wakes the contact's other condition waits for a re-check, as every event does
(`r.wait ? 'conditions'`). That only re-reads conditions, so "no other run is resumed" holds in effect. Say "re-checked, never
resumed" in the migration comment if it is touched.

## 4. Rulings on deviations

| # | Deviation | Ruling |
|---|---|---|
| 1 | payment_effects re-created | **Accept.** Needed for "a paid deposit wins no deal". The body diff is one condition. |
| 2 | "Has a future appointment" as a new plain field | **Accept.** It also fixes `appointment.status` on appointment-subject runs (hvac seasonal_tune_up), which read the run's own visit. |
| 3 | Late = fixed 48 h | **Accept** (EN330). |
| 4 | Catch-up window 2 days, 500 per sweep | **Accept the numbers** (EN330). **The 500 needs I-1.** |
| 5 | Digest research lines not built | **Accept.** The brief named four. |
| 6 | Trigger tick fix in step-card | **Accept.** Correct, and required by include_open and late. |
| 7 | plan_change sends no confirmation email | **Accept.** Beyond the brief. |

## 5. Rulings on concerns

| # | Concern | Ruling |
|---|---|---|
| 1 | e2e gate | Already ruled (EN329). |
| 2 | pdf-pages timeout | Already carried (C159). |
| 3 | partner-referrals test | Already carried (C160). |
| 4 | Authorize.net `responseReasonCode` | **Accept**, with a go-live line: confirm on the Authorize.net sandbox that getTransactionDetails returns `responseReasonCode` for a declined transaction (test card with reason 4/6/8). Until then hard declines there read as soft, which is today's behaviour. |
| 5 | A failed read counts as soft | **Accept**, but see M-1 for the clear it causes. |
| 6 | Stripe `payments` order; platform invoice.paid after a failure | **Accept** with M-3. Add both to the go-live Stripe checks. |
| 7 | A run past its start keeps the soft wording | **Accept.** The next branch point takes the card path. |

## 6. Fix round 1

1. **I-1:** check for an existing event before the `limit`, plus the pgTAP case.
2. **I-2:** PLAN_UNCLEAR when older plans exist but none matches the product (or `plan_ref` is null), plus unit and integration tests
   and the gallery words.
3. **M-1:** an "unread decline" code that neither sets nor clears the flag, plus a pgTAP case.
4. **M-3:** take the newest InvoicePayment by `created`.
5. **M-4:** re-stamp the 8 migrations past feat's newest at the rebase.
6. **M-7:** correct the report and sidecar wording on payment links.
7. Optional: **M-6** visibility guard; **M-2** document it or skip contacts already at 10 runs.

**Decisions for the controller:** M-5 (supersede the line-663 ruling), M-2 (accept or fix).

The gate after the fixes: test:db plus the focused unit and integration files (`invoice_catch_up`, `engine_gaps`, `task-101`,
`templates-101`, `payments-subscriptions`, `template-quality`) under the lock. No full suite is needed for these changes, unless the
re-stamp at the rebase brings the full rebase gate.

## 7. Assessment

**Task quality:** Needs fixes

**Reasoning:** Eight of the ten items are built correctly, with function bodies copied from their newest versions and clean grants. But
the open-invoice catch-up can starve every client behind 500 stuck invoices, and the new "plan this one replaces" silently leaves both
plans charging on the usual Stripe tier upgrade. Both are small fixes.
