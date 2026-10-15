# Task 35 review: deposits, installments, recurring invoices and invoice reminders (lane 2, feat/lane2e, f51337f8 … 8244ae37 on e7f55cd2)

**Verdict: Changes needed.** No Critical findings. The money core is sound: the split math, parent-paid-when-all-paid under concurrency, commission once on the full fee, per-installment late fees, the recurring sweep, Stripe items and coupon durations all hold. The three Important findings are all in the new `deposit_on_won` template chain. Fix them before the cherry-pick.

Read: brief, plan "### Task 35" (l.3193–3211), the report, the commits in the lane-2 checkout (both migrations in full; `schedule.ts`, `send.ts`, `payments.ts` plan, send, void and repeat paths, `run.ts`, `stripe.ts`, `executors.ts`, `spec.ts`, `invoice-plan.tsx`, the packs diff), 34b review and re-review, 94d report, EN10, EN190, mocks and built screenshots. Read-only: nothing was run, edited or committed, and Stripe docs were not re-fetched. Skills: security-review and impeccable (critique only; the impeccable context launcher was not run, and I read the screenshots directly).

## Checked and holding
- **Split math.** `splitInstallments` (schedule.ts:16-29) and `private.installment_rows` (085339:92-108) are the same algorithm:
  - the deposit is `floor((total·bp + 5000)/10000)`, which is half up for non-negative values;
  - the rest is split evenly, and the remainder goes to the last payment;
  - the sum is the total by construction.
  - pgTAP covers 31375 with a 30% deposit and 10000 in 3. The integration test compares the database rows with the TS preview.
  - Each payment must be at least $0.01, checked in both places. 2–24 payments are allowed. The deposit is 0.01–99%, also checked by the guard regex.
- **Parent paid only when every child is, including under concurrency.**
  - `installments_sync` locks the parent row first (085339:194), then sums.
  - Two transactions paying two children: the second waits on the parent lock. Its next statement (READ COMMITTED, a volatile plpgsql function) sees the first child's commit, so the parent becomes `paid` exactly once.
  - One statement paying several children: AFTER ROW triggers run at the end of the statement. The first call sees every child paid and pays the parent. The rest see `v_parent.status = 'paid'` and return (085339:205).
  - No lock cycle: the order is always child then parent.
- **Commission once, on the full fee.**
  - The fee line is marked paid only in `installments_sync`: `least(v_paid, total − tax)`, `status = 'invoiced'` only.
  - The parent takes no payment of its own (`payments_installment_guard`).
  - Installments carry no `deal_fee_id`, so `payment_effects`' fee update (`f.invoice_id = <installment>`) matches nothing.
  - 94d's `commission_from_fee` fires on that one status change, and it is unique per referral.
  - pgTAP: half paid makes no line; fully paid makes one line at 10% of the full fee.
- **Deal value is not double counted.** It is the sum over paid invoices with that `opportunity_id`. Installments have none, and the parent carries the full amount. `invoice_totals` and the payment-based totals also count each dollar once.
- **Late fees are per installment, and the 34b since-rule still holds.**
  - `invoice_late_fees` (074739) is unchanged. The parent has `due_on = null` (085339:151), so it is skipped.
  - Installments get `sent_at` when they are opened (payments.ts:807), so `sent_at >= since` applies to each one.
  - pgTAP: one late fee per late installment, none on the parent.
- **Recurring sweep.**
  - EN190 claim: a materialized CTE with `limit` and `for update of ri skip locked` (085339:354-362).
  - It uses the client's local date and skips Deleted clients.
  - Each period is made once: unique `(client_id, recurring_invoice_id, recurring_seq)` with `on conflict do nothing`, and the rule still advances. A rerun the same day finds nothing (pgTAP).
  - It stops after `max_count` or past `ends_on`.
  - Monthly on the 31st: `make_interval(months => interval·n)` from the anchor every time, which equals `issueDate`. The year is handled the same way, so Feb 29 → Feb 28.
  - Each rule runs in its own exception block.
- **Stripe items.**
  - They are sent only when the items add up to our total (stripe.ts:79); otherwise one item with the total goes, under the old `:item` key.
  - Lines go as quantity × `unit_amount_decimal`. Lines are whole 1–9999 (invoice-math.ts:7).
  - Discount and coupon go as negative amounts. Taxes are left out when prices include tax.
  - Each item has its own key, and the invoice is finalized only after all items.
  - For a split, every installment is made at the provider before any message goes. A failure stops the send, the parent stays a draft, and "Send again" finishes it with the same keys. Nothing goes half-sent.
  - The legacy-key concern is moot: before 34b invoices had no lines, and 34b and 35 ship together.
- **Coupon durations on repeats.**
  - `once`: the rule has no `money_coupon`.
  - `months`: `coupon_until` is the anchor plus N months, exclusive. N monthly invoices get it, which matches Stripe's `duration_in_months`.
  - `forever`: `infinity`.
  - The preview (invoice-plan.tsx:83-87) uses the same rule. A deleted coupon is left off, and the money guard does not re-check the coupon's validity.
- **invoice_view and invoice_totals come from the newest bodies.**
  - Diffed 062201 → 085339: only `v_late`, `late_fee`, `installments` and `installment` were added. 085339 → 094342 changes only the late-fee condition. `invoice_totals` 070602 → 085339 only adds the parent exclusion.
  - feat/automation-engine has re-created neither function since 20261014082621. Its later migrations (calendly, lead_scoring, connect_invites) do not touch them.
- **Money grant, audit and untouched functions.**
  - `invoice_installments_make` returns 42501 "client not found" (has_client_access + payment_reader_ids) before the lock, and is granted to authenticated only. `invoice_send_claim` and `invoice_send_done` are service_role only. Private functions are revoked. Grants are restated on `invoice_view` and `invoice_totals`.
  - `recurring_invoices`: SELECT through payment_reader_ids (EN10). Only the service role writes, after `requireMoney`.
  - Audit: `invoice.split`; `audit_money` on `recurring_invoices`; coupon `duration` and `duration_months` were already audited by 34b.
  - send_gate, call_record, health_check, payment_effects and payment_record are not in the diff.
- **Funding by text.**
  - `sendInvoice` refuses SMS for a status-only client's split or repeat (payments.ts:744). Installments cannot be sent alone. Repeats go by email only, with the amount masked (EN10).
  - `invoice_reminders` sends email only. `deposit_on_won` is absent from funding (unit test).
- **Packs.** All 13 are bumped and the seed:packs note is in the release notes. Templates install switched off.
- **UI.**
  - Matches the mocks at 1440 and 390. Amounts and dates show before sending (usability acceptance met).
  - Fieldset and legend for "How it is paid" and "It ends"; tables have captions and `scope=col`; the summary is announced politely.
  - At 390, the customer page and the invoice list do not scroll sideways. The words are plain.

## Important

**I-1. `deposit_on_won` also fires when a payment wins the deal, and asks for a deposit on a job that is already paid.**
- Where: `packs/base/job-estimate.json:190-205`. The trigger is `opportunity.stage_entered {sales, won}`.
- `payment_effects` (20261014070602) and the new `installments_sync` (085339:218-231) move a deal to won when its invoice is paid. The stage change emits `opportunity.stage_entered` (20261011050739_engine_events.sql:112).
- Failure: an HVAC owner sends a $3,000 invoice linked to a Sales deal, and the customer pays it. The deal moves to Sold, the template starts, and the customer gets "please pay the deposit here" with a $900 link (30% of the deal value, which is now the paid total). A customer who pays it is charged twice.
- Fix: skip the deposit when the deal already has money in. For example, `createLink` with `deal_percent_bp` ends the step as skipped, in words, when any invoice of the run's deal has `amount_paid_cents > 0`. Or add a first condition node on that fact.
- Test (integration): "a deal won by its paid invoice gets no deposit link".

**I-2. Roofing's copy of `deposit_on_won` can never finish: roofing's Delivery has no `scheduled` stage.**
- Where: `packs/overlays/roofing.json:21-33`. The stages are `deposit_collected`, …, `production_scheduled`, …. The template's last step is `create_deal {delivery, scheduled}`.
- Failure: every roofing client that turns it on gets the deposit paid, then the step fails into a task, and the job never reaches the board.
- The pack test "every template's trigger stage and move-to stage exist" (tests/unit/packs/content.test.ts:1160-1181) checks `move_stage` only, so it passed.
- Fix:
  - Override `deposit_on_won` in `roofing.json`, as it already overrides `payment_link_on_complete`, using `delivery/deposit_collected`, which is the stage named for it.
  - Extend that test to `create_deal` nodes.

**I-3. The Delivery job the template makes has no value, and `payment_link_on_complete` bills the deal's full value when the job is Completed.**
- `create_deal` takes only a fixed `value_cents` (catalog.ts:372), so the new job's value is $0.
- Failure: the owner turns on both job-estimate templates. When the job reaches Completed, either:
  - the link fails with NO_AMOUNT (a task); or
  - the owner has typed the job's price into the Delivery deal, and the customer is billed the full price with the 30% deposit not taken off, an overcharge of the deposit.
- Deviation 3 (a new deal instead of `move_stage`) is what breaks the chain: the deposit is recorded on the Sales deal, and the final bill reads the Delivery deal.
- Fix (smallest): `create_deal` gains a value option that copies the run deal's value minus what it has collected (`value: "deal_balance"`), and the template uses it.
- Test: integration "a $3,000 job with a paid 30% deposit is Scheduled at $2,100, and its completion link is $2,100".

## Minor
- **M-1. An installment voided outside Trifecta leaves the parent wrong.**
  - Where: 085339:198-201. Stripe's dashboard voids it, the webhook voids our row, and the sum counts only non-void installments.
  - If the rest are paid, the parent becomes `paid` while `due_cents > 0` on its page.
  - If all of them are voided, the parent stays `open` forever with no due date and nothing payable.
  - Fix: void the parent when every installment is void. Show amount due 0 on a paid parent, or record the waived part.
- **M-2. Sending a repeat earlier than its period makes several invoices at once.**
  - A weekly rule with "Send each one 60 days before" passes the check (`next − send_days_before ≤ today`) for about 9 periods. The sweep makes one per hour, so the customer gets 9 invoices in 9 hours.
  - Fix: refuse `send_days_before` of a whole period or more, in `planColumns` and in `invoices_plan_guard`.
- **M-3. A repeat with a first due date more than one period in the past bills the back periods.** The sweep makes one past-due invoice per hour, and late fees follow after the grace days. Fix: refuse a repeat whose first due date is before the client's today (`planColumns`).
- **M-4 (concern 1, ruled).** Reminders cover only invoices sent while the template is on. The plan's "Used by" promises every open invoice (GP match 3; GHL's covers only invoices made after enabling). Accept for this task. Carry: when the template is turned on, enroll open invoices due 3 or more days away.
- **M-5.** A queued repeating invoice voided before the engine sent it returns NO_INVOICE (send.ts:154). The owners are then told "was not sent. Open it to send it yourself". Fix: for a void invoice, call `done(false)` and send no notice.
- **M-6.** The split's problem (role=status, invoice-plan.tsx:151) is announced but not tied to the field it is about. Add `aria-describedby` and `aria-invalid` on the count or deposit field it names.
- **M-7.** The coupon list says "on the first repeating invoice" while the control says "First invoice only" (coupon-duration-390). Use the control's words.

## Rulings on the deviations
1. **No `payment_schedules` table; installments are invoices.** Accepted. Each one gets its own provider invoice, /i/ page, reminder, chase, late fee and payment path, and its status cannot drift from a copy.
2. **`deposit_on_won` only in job-estimate.** Accepted. Credit repair takes no fee first (EN7), and the law-firm trust question is parked for the lawyer packet. Carry: give consult a copy when overlays can drop a base template.
3. **A new Delivery deal instead of `move_stage`.** Accepted on condition of I-2 and I-3.
4. **Reminder goals `payment.received` / `invoice.voided`, email only.** Accepted. A part payment also ends the reminder, which is acceptable.
5. **E2E tests in `invoices.spec.ts`.** Accepted.
6. **Recurring money is a snapshot; one coupon use per repeat.** Accepted (Stripe subscription semantics). The preview shows the amounts.
7. **`invoice.created` for repeats only, labelled "Repeating invoice made".** Accepted.

## Rulings on the concerns
- **Repeats go by email only; with no email or consent, the owners are told.** Accepted.
- **The deal moves to won at the last payment.** Accepted. This is consistent with "the parent is paid when every payment is".
- **The parent's actions sit after the nested payments, and voiding one payment alone is refused.** Accepted.
- **Shared functions:** verified above. The lane-2 bodies are the newest, and feat has not re-created them.
- **Migration order:** feat now also has 084337, 091446 and 095943. At the cherry-pick, re-stamp all four lane-2 migrations (062201, 074739, 085339, 094342) after 20261015095943, keeping their order.
- **seed:packs:** needed at the merge and on staging.

## Fix round 1
1. I-1: no deposit link for a deal that already has money in, with an integration test.
2. I-2: roofing's `deposit_on_won` goes to `delivery/deposit_collected`, and the stage-exists pack test covers `create_deal`.
3. I-3: the Delivery job carries the balance (`create_deal` value from the run deal less what it collected), with an integration test.
4. M-2 and M-3: `planColumns` (and the guard for M-2) refuse a send-ahead of a whole period or more, and a first due date before today.
5. Optional this round, else carry: M-1, M-5, M-6, M-7. M-4 is carried as ruled.
