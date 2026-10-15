# Task 35 re-review 1 (fix round 1: 3be2a0d5, e22dd615 on 8244ae37; migration 20261015103454; lane 2, feat/lane2e)

**Verdict: Approved.** I-1, I-2, I-3, M-1, M-2, M-3, M-5, M-6 and M-7 are addressed, and nothing new is broken. The three new Minors below are optional; carry any not done.

Read: task-35-fix-1-report.md and the commits in the lane-2 checkout. I diffed the new migration's three functions against their newest bodies, and read the TS, pack and test diffs. Read-only: nothing was run, edited or committed.

## Each item
- **I-1: ADDRESSED.**
  - Where: `createLink` (executors.ts:390-395). For a `deal_percent_bp` amount it reads the run deal's invoices first. Any that is not void and has `amount_paid_cents > 0` ends the step `done` with `DEPOSIT_NOT_NEEDED` and `end: true`, before any provider call or email.
  - `runExecutor` then passes `node_id: null` (step.ts:1029). That is the same completion path the last node takes.
  - The run log words are in `REASON_TEXT` (describe.ts:237).
  - A part payment counts. A split invoice counts too: its installments carry no deal, but the parent (which has the deal) has `amount_paid_cents` synced from them. Workflow payment links are `invoices` rows with `opportunity_id` (executors.ts:425), so they count as well.
  - The race: a payment that lands between this read and the link is ordinary ordering, not a bypass. The window is one provider call, and no money check is skipped. Accepted.
- **I-2: ADDRESSED.**
  - `roofing.json` overrides `deposit_on_won` with the same steps, ending `create_deal {delivery, deposit_collected, value: deal_balance}`.
  - The pack test (content.test.ts:1164-1191) now checks `create_deal` stages and a kind-only trigger's pipeline. The report says it failed on roofing before the override.
- **I-3: ADDRESSED.**
  - `create_deal` takes `value: "deal_balance"`, not together with `value_cents` (catalog.ts:373-377).
  - `loadRecord` (effects.ts:100-113) reads the run's own deal: `run.subject_id`, only when the subject is a deal. It takes that deal's value less `amount_paid_cents` over its non-void invoices, with `Math.max(…, 0)` so it is never negative.
  - No value for a contact's run or a status-only client's run (EN159).
  - No double count: installments carry no `opportunity_id`, and the parent carries their sum once.
  - The paid deposit link leaves the won deal's value alone. `payment_effects` moves only open deals.
  - Integration: $3,000 job → $900 deposit → Scheduled at $2,100 → completion link $2,100.
- **M-1: ADDRESSED.**
  - `installments_sync` (103454:81-87): the parent is locked first. When every installment is void and nothing was paid, it voids a draft or open parent and emits `invoice.voided` once.
  - Concurrency: two voids in parallel are serialized on the parent lock. The second one sees `v_count = 0` and voids; a later call returns at the top because the parent is void. There is one event.
  - In the member's Void path the parent is now voided by the last installment's sync. `invoice_void(parent)` then returns false, the action reads `void` and answers ok, so there is no second event.
  - `invoice_view`: `due_cents` is 0 on a paid invoice. `waived_cents = total − paid` only when it is paid and short. The /i/ page shows "Waived" between Paid and Amount due, and the lines add up: Total = Paid + Waived, Due 0.
- **M-2: ADDRESSED.** `periodDays` (schedule.ts:63) and the guard (103454:30-33) both use 7·n, 28·n, 365·n and n, with `>=` refused. `planColumns` gives the words on `plan.send_days_before`.
- **M-3: ADDRESSED at save** (`planColumns`, the client's local today). See N-2 for a draft sent later.
- **M-5: ADDRESSED.** `sendIssuedInvoice` returns `dropped` for a void invoice (send.ts:158). `invoiceSends` then calls `done(false)` with no log and no notice. The `run.ts` code needed no change, only its comment.
- **M-6: ADDRESSED.** The problem line has `id="plan-problem"`. The field it names gets `errorId`, and `TextField` sets `aria-invalid` and `aria-describedby` from it (text-field.tsx:14-21). The word mapping covers all five `splitProblem` messages.
- **M-7: ADDRESSED.** The coupon list reads "on a repeating invoice: first invoice only / every invoice / for N months".

## Newest bodies, grants, packs
- **`invoices_plan_guard` and `installments_sync`:** diffed against 085339. The only changes are the M-2 and M-1 additions.
- **`invoice_view`:** diffed against 094342. The only changes are `due_cents` and `waived_cents`.
- **Grants and signatures:** restated (private ones revoked; `invoice_view` service_role only). Same signatures, so no overloads. The triggers are kept.
- **Untouched:** payment_effects, payment_record, send_gate, call_record and health_check are not in the diff.
- **Packs:** job-estimate, hvac, plumbing and roofing 6 → 7. The version test covers them. seed:packs is needed.
- **Migration order:** at the cherry-pick, re-stamp 062201, 074739, 085339, 094342 and 103454 after feat's 20261015095943, keeping their order.

## New Minors (optional, carry if not done)
- **N-1. The parent's void loses its actor.**
  - In `voidInvoice` the parent is now voided by `installments_sync`, so `invoice_void(parent)` returns false. The member's `invoice.void` audit line (with `p_actor`) is written for each installment but not for the invoice itself. Only `audit_money`'s status change remains, under the service role.
  - Fix: when the action finds the parent already void after its installments, write the `invoice.void` audit with the member. Or have `invoice_void` accept an already-void parent whose installments are all void, and audit it.
- **N-2. M-3 can be bypassed by sending an old draft.**
  - `planColumns` checks the first due date at save only. `keepRepeat` (and `markInvoiceSent`) do not check it again.
  - Failure: a monthly repeat draft is saved Oct 15, due Oct 15, then sent Jan 20. Its rule's next date is Nov 15, and the sweep bills Nov 15, Dec 15 and Jan 15, one per hour, all past due.
  - Fix: in `sendInvoice` and `markInvoiceSent`, refuse a repeat whose `due_on` is before the client's today, before any provider call: "The first due date has passed. Change it, then send."
- **N-3. A paid late fee lowers the balance.** The late-fee job copies the late invoice's `opportunity_id`, and `deal_balance` sums every non-void invoice of the deal. Exclude late fees (`parent_invoice_id is not null`) from "collected" (effects.ts:105).

## Housekeeping
- seed:packs at the merge and on staging.
- Carries stay as ruled: M-4 (enroll open invoices due 3+ days away when reminders are turned on) and a consult copy of `deposit_on_won` when overlays can drop a base template.
