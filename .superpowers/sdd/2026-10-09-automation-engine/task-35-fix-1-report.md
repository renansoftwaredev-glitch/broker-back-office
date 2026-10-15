# Task 35 fix round 1 report (task-35-review.md: I-1, I-2, I-3, M-1, M-2, M-3, M-5, M-6, M-7)

**Status: DONE.** Every item in the review's list is fixed with tests (M-4 carried as ruled), and the whole gate is green.

Checkout: lane 2, `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch feat/lane2e, on 8244ae37. Files staged by path only;
nothing from `.superpowers/`, `.claude/`, `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts`, `docs/design/slogan-options.png`,
`docs/screenshots/`, `scripts/walkthrough/` or `design/built/` (the untracked `design/built/33/` folder is left as it was). Not pushed; no
subagents; no message to another session. Not touched: send_gate, call_record, health_check, payment_effects, payment_record, any
committed migration.

## Commits
- 3be2a0d5 fix(db): a repeat is sent less than a whole period ahead, every payment void voids the invoice, a paid invoice shows nothing due and the part waived (Task 35 fix round 1: M-1, M-2)
- e22dd615 fix(payments): no deposit on a deal that already has money in, the Delivery job carries the balance, roofing's in its own first stage; a repeat neither in the past nor a period ahead; a voided repeat leaves the queue quietly; the split's problem names its field; the coupon list in the control's words (Task 35 fix round 1: I-1, I-2, I-3, M-3, M-5, M-6, M-7)

New migration `supabase/migrations/20261015103454_payment_schedules_fixes.sql` (made with `npx supabase migration new`), built from the
newest bodies: `private.invoices_plan_guard` and `private.installments_sync` (20261015085339), `public.invoice_view` (20261015094342).
Grants restated, same signatures, no overloads.

## Fixes
- **I-1: no deposit on a deal that already has money in.** `createLink` (executors.ts), for a `deal_percent_bp` amount, first reads the
  deal's invoices: any not void with `amount_paid_cents > 0` ends the step done with code `DEPOSIT_NOT_NEEDED` and **the run complete**
  (a new `end: true` on an executor's result: `runExecutor` advances to no node). No provider call, no email. The code is in words in the
  run log ("the deal already has money in, so no deposit was asked for and the workflow ended").
  Integration: "a deal won by its paid invoice gets no deposit link" — the payment wins the deal, the template starts, no link, no email,
  the run is completed with `DEPOSIT_NOT_NEEDED` in its history.
- **I-2: roofing's copy.** `roofing.json` overrides `deposit_on_won` with the same steps; its job is made in `delivery/deposit_collected`
  ("Deposit / ACV Check Collected"). The pack test "every template's trigger stage, move-to stage and new-deal stage exist" now also
  checks `create_deal` stages and the pipeline of a kind-only trigger; it failed on roofing before the override.
- **I-3: the Delivery job carries the balance.** `create_deal` gains `value: "deal_balance"` (catalog: a select "Or its value from the
  deal", in words "What is left to pay on the deal"; not with `value_cents` at once). `loadRecord` reads the run's deal value less what its
  invoices (not void) collected, never below 0; a contact's run or a status-only client's run gets no value (EN159: a funding deal never
  carries paid amounts). The job-estimate template and roofing's copy use it.
  Integration: "a $3,000 job with a paid 30% deposit is Scheduled at $2,100, and its completion link is $2,100" — the deposit link is
  $900, the Delivery deal is $2,100, and `payment_link_on_complete` on that deal asks for $2,100.
- **M-1.** `installments_sync`: every payment void with nothing paid voids the invoice and emits `invoice.voided` once. `invoice_view`:
  a paid invoice has `due_cents` 0 and `waived_cents` (total less paid when a payment was voided); the /i/ page shows "Waived".
- **M-2.** A repeat is sent fewer days ahead than its shortest period (7 a week, 28 a month, 365 a year, N for every N days): `planColumns`
  gives "Send each one fewer than 7 days before it is due: it repeats every 7 days." on the field, and `invoices_plan_guard` refuses it
  (22023 "Send each one less than a whole period before it is due."). `periodDays` in schedule.ts.
- **M-3.** `planColumns` refuses a repeat whose first due date is before the client's today ("Choose a first due date from today on.", on
  the due date field).
- **M-5.** `sendIssuedInvoice` answers `dropped` for a void invoice; the engine leaves the queue with `done(false)`, no log, no notice.
- **M-6.** The split's problem line has an id; the field it names (deposit, number of payments, due date or days between) gets
  `aria-invalid` and `aria-describedby` through `TextField`'s `errorId`.
- **M-7.** The coupon list says "on a repeating invoice: first invoice only / every invoice / for N months", the control's words.
- **M-4:** carried as ruled.

## Packs (seed:packs needed)
job-estimate, hvac, plumbing and roofing 6 → 7 (the deposit's balance; roofing's override). The other nine stay at their Task 35 versions.

## Tests seen failing first
- pgTAP `payment_schedules.test.sql` +5 (54 now): the two M-2 refusals, M-1's void and its event, the paid invoice's nothing-due and
  waived — all 5 failed before the migration, then passed.
- Unit `content.test.ts`: the extended stage test failed on "roofing/deposit_on_won makes a deal in delivery/scheduled" before the override.
- Integration `payments-schedules.test.ts` +3 and one rewritten: the $3,000/$2,100 chain, "a deal won by its paid invoice gets no deposit
  link", "a repeat is not sent a whole period ahead, nor started before today", "a repeating invoice voided before it is sent leaves the
  queue, and nobody is told" — all 4 failed before the fixes, then passed.
- Written with the fix: the deposit template asserts `value: "deal_balance"` and roofing's `deposit_collected`; registry option words;
  version expectations (unit build test, e2e design).

## Gate (lane-2 stack; never unit and e2e together)
- `npx supabase db reset` + `npm run seed:packs` (13) + `npm run demo:seed`: done.
- `npm run test:db`: **116 files, 5691 tests, PASS.**
- Unit: **219 files, 5154 tests, PASS.**
- Integration (NODE_OPTIONS 4096): **65 files, 590 tests, PASS.**
- `npm run typecheck`: clean. `npm run lint`: 0 errors (1 warning in the untracked `.superpowers/…/partners.mjs`).
- `npm run build`: compiled, 33/33 pages. `npm run gen:types`: no diff.
- e2e (one run, never alongside unit): payments 9 + invoices 8 + funding-money 8 + funding-hq 4 + partners 5 + workflows 49 + design 40 = **123/123 passed**.
- Screenshots re-shot into `LEDGERdesignuilt` (1440 and 390; all of the Task 35 set again, plus `coupon-list-fix1-{1440,390}` for M-7); the temporary spec is kept as `designmock-srcshots-35.spec.ts.txt`, not committed.
- `npm run demo:reset`: done, after the last e2e run.

## Notes for the merge
- Migration order: re-stamp 062201, 074739, 085339, 094342 and now 103454 after feat's 20261015095943, keeping their order.
- seed:packs at the merge and on staging.
- Carry (review): M-4 (enroll open invoices due 3+ days away when the reminders template is turned on); a consult copy of
  `deposit_on_won` when overlays can drop a base template.

## Final message
DONE.

Commits: 3be2a0d5, e22dd615 (new migration 20261015103454; re-stamp it with 062201, 074739, 085339 and 094342 after feat's 095943).

Fixed: I-1 (no deposit link when the deal already has money in; the run ends, said in words), I-2 (roofing's deposit_on_won makes the job in delivery/deposit_collected; the stage test covers create_deal), I-3 (create_deal value "deal_balance"; $3,000 job, $900 deposit, Scheduled at $2,100, completion link $2,100), M-1, M-2 (planColumns and the guard), M-3, M-5, M-6, M-7. M-4 carried.

Tests (after db reset + seed:packs + demo:seed): pgTAP 5691/116 PASS; unit 5154/219 PASS; integration 590/65 PASS; typecheck and lint clean (1 warning in untracked .superpowers mock), build OK, gen:types no diff; e2e payments+invoices+funding-money+funding-hq+partners+workflows+design 123/123; screenshots re-shot; demo:reset done. New tests seen failing first: 5 pgTAP, 1 unit, 4 integration.

Packs: job-estimate, hvac, plumbing, roofing 6 → 7; seed:packs needed.

## After re-review 1 (Approved): N-1, N-2, N-3
Commit 1e349a35. New migration `20261015110549_invoice_void_after_installments.sql`: `public.invoice_void` re-created from its newest
body (20261014070602), grants restated, no overload. Re-stamp it with the other five lane-2 migrations, in order.
- N-1: an invoice already voided by its payments answers true to `invoice_void` and is audited `invoice.void` once, in the member's name.
- N-2: `sendInvoice` and `markInvoiceSent` refuse a repeat draft whose first due date is before the client's today, before any provider
  call: "The first due date has passed. Change it, then send."
- N-3: `deal_balance` leaves out late fees (`parent_invoice_id is not null`) from what the deal collected.
- Tests seen failing first: pgTAP +3 (57 in the file), integration +2 ("a repeat whose first due date has passed is not sent until it is
  changed", "the deal's balance leaves out late fees").
- Run: pgTAP 5694/116 PASS; unit 5154/219 PASS; integration 592/65 PASS; typecheck clean; lint 0 errors (1 warning in the untracked
  .superpowers mock); gen:types no diff; e2e invoices + payments 17/17; demo:reset done.
