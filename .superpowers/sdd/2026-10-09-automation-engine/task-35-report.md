# Task 35 report: Deposits, installments, recurring invoices and invoice reminders (lane 2)

**Status: DONE_WITH_CONCERNS.** Every gate step ran and is green (counts below). The concerns are design calls and two plan deviations for
the reviewer.

Checkout: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch feat/lane2e, started on e7f55cd2. Files were staged by path
only. Nothing was staged from `.superpowers/`, `.claude/`, `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts`,
`docs/design/slogan-options.png`, `docs/screenshots/`, `scripts/walkthrough/` or `design/built/` (the untracked `design/built/33/` folder
in the checkout is left as it was). Nothing was pushed; no subagents; no message to another session.

Not touched: send_gate, call_record, health_check, payment_effects, payment_record, any committed migration.

## Commits
- f51337f8 feat(payments): installments that add up exactly and repeating dates that keep the month's last day (Task 35, part 1)
- d80a58c2 feat(db): installments as their own invoices, the parent paid when every one is, repeating invoices on the client's local date, the engine's send queue, the late fee on the customer's page (Task 35, part 2)
- ca7449aa feat(payments): deposits and installments, recurring invoices on Trifecta's scheduler, reminders; Stripe shows the invoice's lines; the chaser links the invoice's page (Task 35, part 3)
- a90f1fd6 feat(payments): Split into payments and Repeat in the invoice editor show the amounts and dates before sending; payments listed under their invoice; Stop repeating; a coupon's repeating-invoice duration; the late fee on the invoice (Task 35, part 4)
- 4bff521f fix(payments): the split's fields in one row and its dates on one line, Send each one with its days as a hint; a split invoice's page says its late fee too (Task 35, design round)
- c18894aa fix(payments): a repeating invoice the provider did not make yet is tried again before its owners are told (Task 35)
- 8244ae37 test(payments): the pack version and the template gallery count after Task 35's pack bump

Note: ca7449aa alone does not typecheck (plan-rows.ts imports a type that a90f1fd6 adds); the head and a90f1fd6 onward do. Cherry-pick
the seven together.

## Verify first: Stripe invoice items (checked 2026-10-15)
Source: https://docs.stripe.com/api/invoiceitems/create (read 2026-10-15).
- `amount`: "Passing in a negative amount will reduce the amount_due on the invoice."
- `quantity` (whole) with `unit_amount_decimal` ("multiplied by the quantity to get the full amount"); `amount` and the unit price are
  alternatives.
- Up to 250 items per draft invoice; items are added to a draft only.

**Result (34b carry, done):** Stripe's hosted invoice now gets one item per line (quantity × unit price), the invoice discount and the
coupon as items below 0, and each tax as an item (none when prices include tax), each with its own idempotency key
(`invoice:<client>:<id>:item:<n>`). They add up to our total exactly; if they ever do not, or the invoice is one amount, the single item
with the total goes as before, under the same key as before (`:item`), so a draft first tried before this change is never doubled. Our
lines are at most 100, plus discount, coupon and up to 10 taxes: 112 items, under Stripe's 250. Authorize.net Accept Hosted keeps one
amount (not researched; the carry named Stripe only).

## Built

### Database: `20261015085339_payment_schedules.sql` (+ `20261015094342_invoice_view_plan_late_fee.sql`, design round)
**Split into payments — each installment is its own invoice (works on every provider).**
- `invoices` gains `split_plan` (`{deposit_bp?, count, first_due, every_days}`), `repeat_plan`, `installment_of` (composite FK, cascade),
  `installment_seq` (unique per parent), `recurring_invoice_id`, `recurring_seq` (unique per rule). Checks: one plan at most; installment
  pair; `private.invoices_plan_guard` (definer) checks the shapes, refuses a plan on a late fee, an installment or a repeating invoice's
  own invoice, and a repeat on a fee invoice.
- `private.installment_rows(total, plan)` (immutable): the same split as `splitInstallments` (deposit half up, the rest even, remainder on
  the last). pgTAP checks the same three cases as the unit test; the integration test checks the database's rows equal the TS preview.
- `public.invoice_installments_make(invoice)`: **money definer, 42501 "client not found"** (has_client_access + payment_reader_ids),
  granted to authenticated only. Only a draft with a plan and no payment; idempotent (a second call answers the count made). Each
  installment: one untaxed line ("Deposit on INV-0012", "Payment 2 of 3 on INV-0012"), the parent's contact, provider, title and terms,
  its own due date, **no deal** (the parent carries it, so the deal moves once). The parent loses its due date (no chase, no late fee, no
  reminder on it) and is marked tried at the provider (no more changes). Audited `invoice.split`.
- `private.payments_installment_guard`: a parent with installments takes no payment of its own (22023 in words).
- `private.installments_sync` (definer, after update of status/amount_paid on an installment): the parent's amount paid is its
  installments'; it is **paid only when every installment is**, part paid when money came in. When it becomes paid: its funding fee line is
  marked paid with `least(paid, total − tax)` (so **commission is earned once, on the full paid fee** — pgTAP: half paid makes no line,
  fully paid makes one line of 10% of the full fee), its open deal moves to won as payment_effects does (newest body 20261014070602; never a
  funding pipeline; CR024 quiet; status-only value left alone), and `invoice.paid` is emitted for it. Neither ever rolls a payment back.
- **Late fees are per installment, never the parent** (the existing hourly job reads `due_on`; the parent has none). pgTAP: two late
  installments get one late fee each, the parent none.

**Repeat — Trifecta's own scheduler.**
- `public.recurring_invoices`: contact, the source invoice (unique), title, terms, description, lines, `tax_inclusive`, the money parts as
  the server worked them out (`money`; `money_coupon` and `coupon_until` when a coupon lasts beyond the first invoice), `frequency`,
  `interval`, `anchor_on`, `ends_on`, `max_count`, `issued_count`, `send_days_before`, `next_issue_on`, `active`. Members read through
  payment_reader_ids (EN10); only the service role writes (after the action's money check). reject_sensitive on lines and terms;
  audit_money on every change.
- `private.recurring_date(...)`: the n-th date counted from the anchor each time (monthly on the 31st → each month's last day), as
  `issueDate` in TS.
- `private.recurring_invoice_sweep(p_limit 100)`, cron `recurring-invoices` at `11 * * * *`: **the CTE claim with a batch cap (EN190)** — a
  materialized CTE picks at most p_limit active rules whose `next_issue_on − send_days_before` is on or before the client's **local date**
  (client not in Deleted), `for update of ri skip locked`. Each makes a draft due on `next_issue_on` (with the coupon while it lasts and the
  coupon still exists), unique per (rule, seq) so a period is never issued twice; queues it; emits `invoice.created` (no amount, EN10);
  advances `issued_count` and `next_issue_on`; stops after `max_count` or past `ends_on`. One rule's failure stops that rule and tells its
  owners and admins (no amount); the run goes on.
- `private.invoice_send_queue` + `public.invoice_send_claim(p_limit)` (CTE claim, 2-minute lease, a try counted) and
  `public.invoice_send_done(client, invoice, failed, retry_at)` — service role only.
- `public.invoice_totals` (newest body 20261014070602): a parent with installments is left out; its installments are counted.
- `public.invoice_view` (newest body 20261015062201, then 085339): `late_fee` (the policy without `since`) when it applies to the invoice
  (not a late fee, sent at or after `since`, and with a due date or installments — the 34b carry); `installments` (each payment's label,
  number, due date, amount, paid, status, Pay link while open); `installment` (parent number, seq, count).

pgTAP: new `payment_schedules.test.sql` (49 tests). `access`, `rls`, `schema` updated for `recurring_invoices` (fixture rows, SELECT
policy, grant matrix); an index on its coupon FK.

### TypeScript
- `src/lib/payments/schedule.ts`: `splitInstallments`, `splitProblem` (2–24 payments, deposit 0.01–99%, 1–365 days, each ≥ $0.01),
  `issueDate`, `nextIssueDate` (the plan's signatures).
- `src/lib/payments/send.ts` (new, server-only; not a "use server" file, so nothing in it is a server action): `hostInvoice` (moved from
  payments.ts, now with the items), `invoiceItems`, `invoiceMessage`/`messageValues` (plan words), and `sendIssuedInvoice` — the engine's
  own send of a repeating invoice: the provider's page first (default provider), the /i/ link, then email through the send gate with
  `userId: null`, `sendAnyway: false` (a closed day holds it), a request id named by the invoice (a retry is the same message), the
  amount masked for status-only clients (EN10) and the link masked (EN14).
- `src/lib/automation/run.ts`: a new tick phase `invoiceSends()` (batch 10): sent → done; held → retried when it may go; refused → done and
  owners told; a failure is retried up to 3 claims, then owners told. `invoice_send_claim` added to the cross-client list (admin-client
  guard test, polls test).
- `src/lib/actions/payments.ts`:
  - `saveInvoiceDraft` takes `plan` (one / split / repeat), checks it (`splitProblem`; a repeat's end after its second date; no repeat on a
    fee; one payment for a late fee or a repeating invoice's own invoice); a split draft has no due date of its own.
  - `sendInvoice`: an installment is refused; **a funding (status-only) client's plan is email only** (the funding offer policy); a split
    draft is split (`invoice_installments_make` in the member's name), each installment made at the provider, the message names the plan
    ("$3,000.00 in 3 payments; the first, $900.00, is due Oct 15, 2026") and links the parent's page; once it went, the installments are
    opened and sent (each its own `invoice.sent`, so its own reminder), then the parent. A repeat's rule is kept off before the message and
    turned on once it went.
  - `markInvoiceSent` handles both plans; `voidInvoice` voids a split invoice's payments first (at the provider and here) and refuses one
    payment alone; `removeDraftInvoice` voids made installments at the provider, removes a never-started rule; `copyInvoice`,
    `recordPayment` refuse installments / parents in words; `stopRepeating` (money rule).
  - Coupons: `duration` / `duration_months` (once / forever / 1–36 months) saved; `checkCoupon` returns them.
  - `invoiceEditorOptions` returns the late-fee policy and the client's time zone.
- `src/lib/payments/spec.ts`: pay amount `{ deal_percent_bp }` (a deposit; `percentOf` rounds half up); trigger `invoice.created`
  ("Repeating invoice made"). `executors.ts` uses it. `step-card.tsx`: "A percent of the deal's value (a deposit)".
- `goals.ts`, `trigger-picker.ts`, `audit/labels.ts` (`invoice.split`, `money.recurring_invoices.*`).
- `providers/stripe.ts` + `provider.ts` (`InvoiceItem`): the items above.

### Packs (seed:packs needed: every pack bumped)
- shared `invoice_chaser`: `{{invoice.pay_link}}` → `{{invoice.link}}` (6 places; "You can see and pay it here"). It needs no payment
  provider now (the page works under Manual).
- shared `invoice_reminders` (new): trigger `invoice.sent`; goals payment.received and invoice.voided; wait record `invoice.due_on` −3 days
  [A] (`if_passed: exit`, max 365 days); email "Invoice {{invoice.number}} is due soon" with `{{invoice.link}}`, no amount. The chaser
  takes over after the due date.
- job-estimate `deposit_on_won` (new; hvac, plumbing, roofing inherit): trigger `opportunity.stage_entered {pipeline_key: sales,
  stage_kind: won}`; `payment.create_link` for 30% of the deal value; email with `{{invoice.pay_link}}`; wait `payment.received` 7 days
  (else a task, then exit); then `create_deal` "{{contact.first_name}} job" in `delivery/scheduled`.
- Versions: appointment, b2b, consult, job-estimate, membership, visit, credit-repair, hvac, law-firm, plumbing, roofing 5 → 6;
  ai-agency 8 → 9; funding 6 → 7. Templates install switched off (as before).

### UI (impeccable, Operate; mock first)
- Mocks first: `LEDGER\design\mock-src\invoice-35.mjs` (+ `invoice-35-render.mjs`), HTML `mock-invoice-split.html`,
  `mock-invoice-repeat.html`, `mock-coupon-duration.html`, PNGs at 1440 and 390 in `design\mocks\35\`.
- `src/components/invoice-plan.tsx` (new): "How it is paid" — One payment / Split into payments / Repeat (segmented radios). Split:
  Take a deposit, Deposit (%), Payments after it, Deposit due, Days between, and the table "The payments the customer sees" with each
  amount and date and "In all"; a plan that cannot be made says why (role=status). Repeat: Every N week/month/year/days, Send each one
  (days before it is due), It ends (never / after N invoices / on a date), and "The next invoices" (due, sent, amount, with the coupon's
  duration), with the end in words.
- `invoice-editor.tsx`: the plan section; the due date hides for a split ("First due date" for a repeat); a one-line summary in the totals
  column, announced politely; a funding client's plan shows "Sent by email"; the late-fee sentence ("If it is paid late, a late fee is
  charged: …. The customer sees this on the invoice.").
- `invoice-list.tsx` + `plan-rows.ts`: a split invoice lists its payments under it (each with Record a payment / Pay link); "in 3
  payments" on the parent; "Repeats every month · next due …" with **Stop repeating** (confirm, notice focused). The deal page loads the
  installments too (they carry no deal).
- `invoice-actions.tsx`: an installment has only Copy link; a funding client's plan sends by email only.
- `/i/` page: "Payment 2 of 3 of invoice INV-0012"; "Due: In 3 payments"; a Payments table with each Pay button (accessible name says
  which payment); the late-fee line while it is payable.
- Settings → Coupons: "On a repeating invoice: First invoice only / Every invoice / For a number of months" (+ Months); the list says it.
- The impeccable detector reports nothing (`[]`) on the changed UI files.

## Gate (lane-2 stack; unit and e2e never together)
- `npx supabase db reset` + `npm run seed:packs` (13 new packs) + `npm run demo:seed`: done.
- `npm run test:db`: **116 files, 5686 tests, PASS.**
- Unit (`npx vitest run`): **219 files, 5154 tests, PASS.**
- Integration (`npm run test:int`, NODE_OPTIONS 4096): **65 files, 587 tests, PASS.**
- `npm run typecheck`: clean. `npm run lint`: 0 errors (1 warning in the untracked `.superpowers/…/partners.mjs`, not this task).
- `npm run build`: compiled, 33/33 pages.
- `npm run gen:types`: no diff.
- e2e (one run each; never alongside unit): payments 9 + invoices 8 + funding-money 8 + funding-hq 4 + partners 5 = **34 passed**; design + workflows: the first run had **2 failures**, both stale expectations from the pack bump (design.spec:502 "HVAC pack v5", workflows.spec:2098 gallery count 14), and 11 tests of those serial specs did not run; after updating them (8244ae37) design + workflows ran again: **89/89 passed**. Total 123/123 after the fix.
- `npm run demo:reset`: done, after the last e2e run.

## Tests seen failing first
- Unit `schedule.test.ts`: no module, then 5/5.
- pgTAP `payment_schedules.test.sql`: run before the migration, it stopped at the first test (`private.installment_rows` missing), 0 of 40
  run; after it, it found two fixture errors of mine (rate, method) and one real bug: a repeating rule whose coupon was deleted would fail
  the money guard every hour — the sweep now leaves a deleted coupon off. The 49th test (the parent's page says the late fee) failed until
  migration 094342.
- `labels.test.ts` failed on `invoice.split` until its label was added.
- Integration mutants (each restored after): the installments trigger switched off → "the parent is part paid" fails; no items sent to
  Stripe → the items test fails; the engine's send phase removed → the repeating-invoice test fails.
- Written with or after the code: the other integration tests, the e2e tests, and the updated pack/registry/gallery/goals/polls/
  stripe-card/build tests (they failed on the pack change and were brought to the new templates).

## Usability acceptance
`invoices.spec.ts` "an owner splits an invoice into a deposit and two payments": one form; before sending, the table shows
Deposit (30%) $900.00, Payment 2 of 3 $1,050.00, Payment 3 of 3 $1,050.00 with their dates and "In all $3,000.00", and the summary
"In 3 payments: $900.00 due …, then 2 of $1,050.00."; after sending, the three payments are listed under the invoice and on the
customer's page. axe clean. "an owner repeats an invoice every month…" shows Jan 31 → Feb 28 (sent Feb 21) and "6 invoices in all, the last
due Jun 30, 2027", then Stop repeating.

## Screenshots: `LEDGER\design\built\35\`
`editor-split-{1440,390}`, `editor-split-table-390`, `editor-split-summary-390`, `editor-split-error-{1440,390}`,
`editor-repeat-{1440,390}`, `invoice-list-{1440,390}`, `customer-split-{1440,390}`, `coupon-duration-{1440,390}`. The temporary spec is
kept as `design\mock-src\shots-35.spec.ts.txt` (not committed). One review round fixed: the split's inputs wrapping onto two rows at 1440
(now one row; two columns at 390), dates and amounts wrapping in the tables at 390, an awkward "Send each one, days before due" label
(now "Send each one" with the hint "Days before it is due"), and the split invoice's own page leaving out the late-fee line (migration
094342).

## Deviations (with reasons)
1. **No `payment_schedules` table.** Each installment is an `invoices` row (`installment_of`, `installment_seq`). The brief asks that each
   installment be its own provider link or invoice on every provider; as an invoice it gets that, plus its own /i/ page, reminder, chase,
   late fee and payment recording through the paths that already exist, and its status cannot drift from a second copy. The plan's
   `provider_invoice_id`/`hosted_url`/`status` are the installment invoice's own columns.
2. **`deposit_on_won` is in job-estimate only (hvac, plumbing, roofing), not consult.** Overlays cannot drop a base template, so the consult
   base would also give it to credit-repair (no fee may be taken before the service is done; EN7) and law-firm (a retainer belongs in a
   trust account — a counsel question, parked for the lawyer packet; plan line 231 holds LawPay deposits for the same reason). Consult's
   pipelines also have no stage after "signed".
3. **The deposit's "next stage" is a new Delivery deal, not move_stage.** `move_stage` moves within the deal's own pipeline, and "won" is
   the last stage of Sales. The template makes "{{contact.first_name}} job" in `delivery/scheduled` once the deposit is paid. The integration
   test is "a paid deposit puts the job on the Delivery board as Scheduled".
4. **`invoice_reminders` goals are payment.received and invoice.voided** (`invoice.paid` is not an event a goal may wait for). The reminder
   is an email only (no text): low urgency, and nothing about a funding client's plan goes by text.
5. **The e2e tests are in `invoices.spec.ts`**, not `payments.spec.ts`, as Task 34b's were (that spec has the Resend mock and the editor).
6. **Recurring money is a snapshot.** The rule keeps the money parts worked out when it starts (with and without the coupon), so a tax
   rate changed later in Settings does not change a running repeat (as a Stripe subscription keeps its rates). A coupon lasting beyond the
   first invoice is not counted again per invoice (one use per repeating invoice, as Stripe counts one redemption per subscription).
7. **`invoice.created`** is emitted for a repeating invoice's next invoice only (the trigger reads "Repeating invoice made").

## Concerns for the reviewer
- **Reminders cover invoices sent while the workflow is on.** The plan's trigger is `invoice.sent`, so an invoice sent before the owner
  turns the template on gets no before-due reminder (the chaser still covers every open invoice after the due date). Covering older open
  invoices would need a sweep-style trigger.
- **Repeating invoices go by email only.** A contact with no email (or no email consent) gets nothing, and the owners and admins are told
  to send it themselves.
- **A split invoice's parent keeps `opportunity_id`; installments carry no deal.** The deal moves to won once, when the last payment
  is in (not at the deposit), and its value is the paid total. The payment timeline lines appear on the contact.
- **The parent of a split invoice is listed with its payments nested,** and its own actions (Send again, Copy link, Make a copy, Void)
  follow the nested list. Voiding one payment alone is refused (the plan is voided whole).
- **Shared functions re-created in lane 2:** `invoice_view` (twice) and `invoice_totals`. At the cherry-pick, check lane 1 has not
  re-created them since 20261015062201; if it has, re-create from lane 1's newest body with these changes.
- **Migration order:** 20261015085339 and 20261015094342 follow 34b's 062201 and 074739. Task 71's 075808 on feat is already later than
  074739: re-stamp all four together at the cherry-pick, keeping their order.
- **seed:packs needed** at the merge and on staging (every pack bumped).
- The untracked `design/built/33/` folder is still in the lane-2 checkout (not this task's).

## Release notes
- Apply migrations 20261015085339 and 20261015094342: invoices' plan columns and installments, `recurring_invoices`, the send queue, the
  `recurring-invoices` cron job (:11 each hour), and the re-created `invoice_totals` and `invoice_view`.
- Run `npm run seed:packs` (all 13 packs new versions; new templates install switched off).
- No new environment value. The engine route (already on cron) sends the repeating invoices.

## Final message
DONE_WITH_CONCERNS.

Commits: f51337f8, d80a58c2, ca7449aa, a90f1fd6, 4bff521f, c18894aa, 8244ae37 (cherry-pick together; re-stamp migrations 085339 and 094342 with 34b's after Task 71's 075808).

Tests (after db reset + seed:packs + demo:seed): pgTAP 5686/116 PASS; unit 5154/219 PASS; integration 587/65 PASS; typecheck and lint clean (1 warning in untracked .superpowers mock), build OK, gen:types no diff; e2e payments+invoices+funding-money+funding-hq+partners 34/34, design+workflows 89/89 (2 stale pack expectations fixed first); demo:reset done.

Verify first (2026-10-15, https://docs.stripe.com/api/invoiceitems/create): negative items and quantity × unit_amount_decimal are supported, 250 items a draft; Stripe's hosted invoice now shows the lines, discount, coupon and taxes.

Concerns: no payment_schedules table (installments are invoices); deposit_on_won only in job-estimate packs (credit repair, law-firm trust question) and it ends by creating the Delivery job, not move_stage; reminders cover invoices sent while the workflow is on; repeating invoices go by email only and keep their money snapshot; the deal moves to won at the last payment; invoice_view (twice) and invoice_totals re-created in lane 2; seed:packs needed (all 13 packs bumped).
