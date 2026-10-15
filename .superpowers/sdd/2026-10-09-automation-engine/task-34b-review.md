# Task 34b review: Invoice money (lane 2, feat/lane2e, 40002416..cef07914 on 1f66e239)

**Verdict: Changes needed.** There are 4 Important findings and no Critical ones. The math, the surcharge lock, the tips call, the carries and the /i/ page are right. The 4 fixes are small.

Read: brief, plan "### Task 34", report, package diff (checked against the commits in the lane-2 checkout), the 34a review and re-review, the 41 review and re-review, the 94d report (commission_from_fee), EN190 (progress.md:1041), the mocks and the screenshots. Read-only: nothing was run, edited or committed.

## What was checked and holds
- **Math** (`src/lib/payments/invoice-math.ts:41-57`):
  - integer cents in exact BigInt;
  - the discount first, then the coupon on what is left, each capped so the result is never below 0;
  - each rate applied to taxed × after / subtotal, rounded half up once;
  - the inclusive formula is base × r / (1 + R), and the total is not raised.
  - I checked the e2e figures by hand: taxed base 300 × 287.50 / 325 = 265.3846, giving 23.55 + 2.65, total $313.70. They match.
- **The server recomputes.** `saveInvoiceDraft` takes lines, the discount input, a coupon code and tax labels. Rates come from the settings by label, the coupon from the database, and totals from invoice-math (`payments.ts:370-461`). Members cannot write invoices. `invoices_money_guard` (migration:59-102) refuses parts that do not add up.
- **Surcharging is off:**
  - `processing_fee_cents ... check (= 0)` carries the plan's comment;
  - no control or "surcharge" text exists in src;
  - pgTAP checks 23514.
- **Tips:** the Verify-first rows cite the provider docs, `tips` stays false, and `tip_cents` is reserved. Leaving a payment above the total as an overpayment is **right**. Calling it a tip would record money the customer never chose to give as a gratuity. The team is told on both providers (`record.ts`).
- **Coupon race:** `coupon_redeem` locks the coupon `for update` and counts in a new statement, so under READ COMMITTED the second caller sees the first one's use. Two uses at the limit make one. Void invoices are not counted. The per-contact limit, the dates (client's local day) and on/off are all applied. 42501 "client not found" covers has_client_access and payment_reader_ids. Granted to authenticated only; no overload.
- **Late-fee batch cap (EN190):** not violated. The cap is a loop counter (`exit when v_n >= p_limit`), not a `limit` inside a re-run subquery. Each fee is unique per (client, parent, seq), so `on conflict do nothing` makes an overlapping run harmless, and a notification is sent only on insert. Every candidate row is still scanned each hour; the ponytail comment names this.
- **Newest bodies:** I diffed each re-created function against its newest body.
  - `fee_invoice` (vs 20261014082621): only the "invoiced in another tool" branch is new.
  - `deal_fees_guard` (vs 20261010103427): only the live-invoice check is new.
  - `invoice_view` (vs 20261014082621): only lines and money are new.
  - Grants are restated, signatures are the same, and no later migration re-creates them.
  - payment_effects, payment_record, send_gate, call_record and health_check are untouched. No committed migration was edited.
- **94d commission trigger:** it still fires. `payment_effects` sets the invoice to paid before it updates `deal_fees`, so the new guard (which refuses paid/void by hand while the invoice is draft, open or part paid) does not block it. Late-fee invoices carry no `deal_fee_id`, so **no commission is earned on a late fee**. Tax is the exception: see I-3.
- **Carries:**
  - Mark as sent name `Mark as sent: <number>` (invoice-actions.tsx:117): done.
  - Typed-reference words: done, with pgTAP and integration tests.
  - Fee set paid/void by hand while its invoice is live: done (and it resolves 34a concern 3).
  - `{{invoice.link}}`: only for a sent invoice; missing app URL or secret holds the step; stored copies are masked.
  - M6: the workflow refund says "refund it in Stripe".
  - 41 C1/C2: the alerts moved to `recordProviderPayment`, used by both Stripe paths and Authorize.net.
  - Tasks carry `opportunity_id`.
  - C6: the old webhook is removed after the store and update.
- **Audit:** `audit_money` on every money or status column of invoices, coupons and saved items; `audit_settings` covers tax_rates and late_fee.
- **/i/ page:** lines, coupon code and tax labels are rendered as React text (escaped, no `dangerouslySetInnerHTML`), and a draft never shows. At 390 px the table and totals fit (customer-invoice-390.png).
- **WCAG and plain words:**
  - modal `<dialog>` with focus return; fieldsets and legends; every line control has a name, and the visible phone labels are inside the names;
  - only the total is announced; errors use `role="alert"`;
  - "Turn off SAVE5", "Remove State tax"; the coupon chip's ✕ is 24 px (2.5.8 met);
  - the 390 shots have no horizontal scroll.
- The built editor matches the mock's structure.

## Critical
None.

## Important

**I-1. A late-fee policy is applied backwards to every invoice already overdue (concern 1, ruled: change it).**
- Where: `supabase/migrations/20261015062201_invoice_money.sql:357-358` (`private.invoice_late_fees` picks every open or part-paid invoice past due, whenever it was sent).
- Failure: an owner turns on "$25, 5 days of grace, every 30 days, at most 6 times" today.
  - Every invoice sent months ago, with no late-fee term on it, gets a late-fee draft within the hour. One sent 200 days ago gets 6 drafts over 6 hours (one step an hour).
  - Each owner and admin gets one alert per draft, which can mean hundreds.
  - A member who sends them in bulk charges customers fees they were never told about. That is a dispute and chargeback risk, and in many places a late fee is enforceable only when it was disclosed before.
- Fix:
  - Apply the policy only to invoices **sent after it took effect**. `saveLateFeePolicy` (or the settings guard) stamps `late_fee.since` (now(), server-set) when the policy is turned on or its terms change.
  - The job adds `and i.sent_at >= (s.late_fee ->> 'since')::timestamptz`.
  - pgTAP: an invoice sent before `since` gets nothing, and one sent after does.
- Optional, same round: show the policy sentence (`lateFeeWords`) on the /i/ page and in the editor's note so the customer is told up front.

**I-2. Removing a late-fee draft brings it back an hour later, with fresh alerts.**
- Where: `invoice_late_fees` counts `charged_count` from the late-fee invoices that still exist (migration:351). `removeDraftInvoice` (payments.ts:525) and `public.invoice_remove_draft` (20261014082621:77-99) delete any draft that is not a fee draft.
- Failure: an owner waives a late fee by choosing "Remove" on its draft. The row is gone, so the count drops back. At the next :09 run the same fee is made again with the same `late_fee_seq`, which no longer conflicts, and every owner and admin is alerted again. This repeats every hour until someone voids it.
- Fix:
  - Refuse to remove a late-fee draft, as fee drafts already are: "This draft is a late fee. Void it instead; it is not charged again." Put this in `invoice_remove_draft`, re-created from its newest body (20261014082621) with grants restated, and in `removeDraftInvoice`.
  - Hide Remove for it in `invoice-actions.tsx`.
  - pgTAP: removal refused; void, then run the job: nothing new.

**I-3. Coupon: a failure after the invoice is written leaves the discount without a use, and a retry never records one.**
- Where: `payments.ts:414-461`. The new or changed draft is written **with** `coupon_id`/`coupon_cents` first, then `coupon_redeem` is called. "Held" is read from `invoices.coupon_id` (`currentCoupon`, payments.ts:397), not from `coupon_redemptions`.
- Failure:
  1. `coupon_redeem` throws (a lost connection or timeout, or 22023 because another tab sent the draft between the update and the call).
  2. The draft keeps the coupon discount with no redemption row, and the member sees an error.
  3. On a new invoice, `savedId` is not set, so "Save" again makes a **second** draft.
  4. On Change, the next save finds `coupon.id === held.id` and skips `coupon_redeem` for good.
  5. That invoice uses the coupon without counting toward `max_redemptions` or `limit_per_contact`, and a coupon limited to 1 can be used again.
- Fix: write the money columns **without** the coupon, call `coupon_redeem`, and only when it returns true update the coupon columns (or decide "held" from an existing `coupon_redemptions` row for this invoice). Add an integration test that makes the RPC fail once and then retries.

**I-4. Tax on a fee invoice makes the partner commission include the tax.**
- Where:
  - `payment_effects` (20261014070602) sets `deal_fees.paid_cents = v_paid`, the invoice's whole net paid;
  - `commission_from_fee` (20261015010910:182) takes the percent of `coalesce(paid_cents, amount_cents)`;
  - since 34b, "Change" opens a fee draft in the editor (`invoice-actions.tsx:54`), where the Tax checkboxes are offered (invoice-editor.tsx:391).
- Failure: a member opens a $10,000 fee draft and ticks "State tax 8.875%". The customer pays $10,887.50, `paid_cents` = 1,088,750, and a 10% partner rate earns $1,088.75 instead of $1,000. Tax is not fee revenue, so the partner is overpaid and the books are wrong.
- Fix (smallest, no payment function re-created):
  - in a new migration, refuse taxes on a fee invoice: `deal_fee_id is not null and (tax_cents > 0 or jsonb_array_length(taxes) > 0)` → 22023 "A fee invoice is not taxed.";
  - hide the Tax fieldset for a fee draft in the editor (the fee line already starts not taxed);
  - pgTAP: refused.
- The related overpayment case (commission on more than was due) predates 34b. It goes to M-6.

*(I-4 was found while checking the 94d trigger, as the brief asked.)*

## Minor
- **M-1. recipes.test CRLF.** `tests/unit/connectors/recipes.test.ts:7`: normalize with `readFileSync(..., "utf8").replace(/\r\n/g, "\n")`. Those 4 failures are environmental, but the test should not depend on autocrlf.
- **M-2. "Used N" on Settings counts uses on void invoices** (`settings/payments/page.tsx:69`), but the limit does not. Count the same way the limit does (join invoices, status <> 'void'), or the owner sees "Used 3 of 3" while the coupon still works.
- **M-3. One bad row stops the whole late-fee run** for every client: `invoice_late_fees` has no per-row exception block (migration:360-381). Wrap each insert and its alerts in `begin … exception when others then raise warning … end`.
- **M-4. The late-fee job puts the draft on `default_provider` even when that provider is not connected.** `saveInvoiceDraft` fails closed there. Sending will refuse, so no money is wrong, but the words at send time should say why. Note only.
- **M-5. The editor heading lost the customer's name.** The mock's "New invoice for Ana Lima" became "New invoice". Inside a modal that covers the contact page, the name is the only check that this is the right customer. At 390 the total sits below the whole form; a sticky total row would keep it in view while typing. Optional.
- **M-6. Carry to the next payment_effects touch:** a fee's `paid_cents` includes any overpayment, so the commission does too (predates 34b, 94d). Cap with `least(v_paid, v_inv.total_cents - v_inv.tax_cents)`.
- **M-7. `editInvoice` and `createInvoice` are still callable on an invoice with lines.** `invoices_money_guard` refuses the change, but the member gets a generic error. Have `editInvoice` refuse with "Change it in the invoice editor."

## Rulings on the deviations
1. **Separate hourly late-fee function, drafts not sends:** accepted. `invoice_overdue_sweep` stays untouched, and sending needs the provider and the send gate in app code. It is subject to I-1 and I-2.
2. **`limit_per_contact` in place of `once_per_contact`:** accepted (ghl-gaps #19 is the later source). Keeping `duration` and `duration_months` without a control until Task 35: accepted.
3. **Tips as a column only:** accepted; the overpayment handling is right (see above).
4. **Tax-inclusive as a flag on each invoice, with no default in Settings:** accepted.
5. **Signature changes (`lateFeeDue` count/cents; totals return coupon and taxes):** accepted.
6. **e2e in invoices.spec.ts:** accepted.
7. **`createInvoice`/`editInvoice` kept:** accepted, with M-7.
8. **Editor as a dialog:** accepted. The column was too narrow, and the mock was redone first.
9. **Chaser templates still use `{{invoice.pay_link}}`:** accepted for now. Switching the pack templates to `{{invoice.link}}` is a pack change (seed:packs) and belongs to Task 35 (invoice reminders). Carry it there.

## Rulings on the concerns
- **Late fees as drafts:** accepted.
- **New policy applies to old invoices:** **change it** (I-1).
- **Funding clients get late-fee drafts if their owner sets a policy:** accepted. The owner opts in, the customers are businesses, the alerts carry no amount, and no commission is earned (no `deal_fee_id`).
- **"Used N" counts void uses:** fix (M-2).
- **Coupon race covered only by pgTAP:** the lock is correct, and no extra race test is needed. The failure path that matters is I-3, which needs its integration test.
- **Stripe's hosted page shows one line:** accepted for now. Carry: send the lines, discount and tax to Stripe as invoice items when Stripe invoices are next touched (Task 35 or Task 92).
- **M6 only partly closed:** accepted. Carry: match an inbound `charge.refunded` to an `in_…:paid` row by re-keying on the next successful re-fetch (Task 92).
- **A pre-34b fee draft becomes one line "Client fee" on Change:** accepted, with I-4.
- **Full e2e suite not run:** run it in this fix round's gate. Shared InvoiceList, the contact and deal pages, and Settings → Payments changed.
- **Migration order:** re-stamp at the cherry-pick if lane 1 lands a later stamp. Fix-round SQL goes in a **new** migration after 20261015062201.

## Fix-round list
1. I-1: the late-fee policy applies only to invoices sent after `late_fee.since`, with pgTAP (optionally the policy sentence on /i/ and in the editor).
2. I-2: a late-fee draft cannot be removed, only voided. This covers `invoice_remove_draft` (newest body, grants restated), `removeDraftInvoice` and the hidden button, with pgTAP.
3. I-3: redeem the coupon before writing its columns (or decide "held" from the redemption row), with an integration test for a failed RPC and a retry.
4. I-4: no tax on a fee invoice (guard in a new migration, Tax hidden for fee drafts), with pgTAP.
5. M-1: normalize CRLF in recipes.test.ts. M-2: count "Used N" without void uses. M-3: per-row exception block in `invoice_late_fees`. M-7: clear words in `editInvoice`.
6. Gate: db reset, seed:packs, demo:seed; test:db, unit, integration, typecheck, lint, build, gen:types; **the full e2e suite**; demo:reset.
7. Carries, not this round: M-4, M-5 (optional), M-6, deviation 9 → Task 35, Stripe lines → 35/92, M6 refund matching → 92.
