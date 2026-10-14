# Task 34a re-review 1 (fix round 1, 86fba10..8928538, Ruling EN191)

### Finding Verdicts
- **I1: ADDRESSED.**
  - `supabase/migrations/20261014082621_invoices_run_fixes.sql`:
    - :18-23: `invoices.deal_fee_id` is a composite FK with set null, indexed and backfilled.
    - :41-53: `fee_invoice` refuses a void fee and a typed reference with no invoice here. It allows `invoiced` only when its own `invoice_id` is a void invoice (the old check let `invoice_id` null through).
    - :63-65: the new invoice names its fee line.
    - :91-95: `invoice_remove_draft` refuses a fee's draft, checked both by `deal_fees.invoice_id` and by `invoices.deal_fee_id`.
  - `src/lib/actions/payments.ts`:
    - :197-206: Make a copy of a fee invoice goes through `fee_invoice` under the member session, so it is refused while the fee's invoice is live and the copy stays the fee's.
    - :241, :247: removal is refused before any provider call.
  - `src/components/funding/money-section.tsx:110`: the button shows for `to_invoice` with no typed reference, or `invoiced` with a void linked invoice. The deal page reads the linked invoice's status at `opportunities/[opportunityId]/page.tsx:182`.
  - Tests: pgTAP `invoices_run_fixes.test.sql` covers void → invoice again → paid → fee paid, "no second invoice while the first is not void", both typed-reference refusals, the refused fee-draft removal, and one live invoice per fee.
- **M1: ADDRESSED.** `payments.ts:265-273`: `invoice_void` returning false re-reads under the member session. It answers ok when already void, the payment words when part-paid, else "paid or closed".
- **M2: ADDRESSED.** `invoice-actions.tsx:105`: the accessible name is "Copy link to {number}", which contains the visible "Copy link".
- **M3: ADDRESSED.** `invoices/export/route.ts:58-59`: when rows remain past the cap, the last line says "The export stopped at 9,990 invoices. Choose dates to export the rest." The line has no formula prefix.
- **M4: ADDRESSED.** `20261014082621_invoices_run_fixes.sql:11-13` records the true source (20261013144804_signing.sql). The committed migration is untouched.
- **M5: ADDRESSED.** `payments.ts:438-465` (`markInvoiceSent`):
  - Checks run in this order: `requireClientAdmin`, then `requireMoney` (so money access cannot be skipped), then a Manual draft with no provider call started.
  - It then issues the link through the service-role issue step (refused for void), and moves `draft → open` with `sent_at` (invoice.sent) under a status guard.
  - No message goes out. The button shows only for admins on an editable Manual draft (`invoice-actions.tsx:110`).
- **M7: ADDRESSED.**
  - `20261014082621_invoices_run_fixes.sql:133-136`: a void invoice answers only `{status, business.name}` and returns before any view record. The Deleted-client check still runs first.
  - `src/app/(public)/i/[token]/page.tsx:30-38` and `invoice-view.ts:67-72`: the page shows only the business name and "This invoice was voided."
  - pgTAP pins the keys to `['business','status']`.
- **e2e carry: ADDRESSED.** `tests/e2e/signing.spec.ts:94` sets `test.setTimeout(90_000)`.
- Carried by EN191 and not judged here: M6, concerns 3 and 4.

### New Breakage in the Fix Diff
- **Function bodies:** I diffed all three re-created functions (`fee_invoice`, `invoice_remove_draft`, `invoice_view`) against their newest bodies in 20261014070602. The only differences are the EN191 changes. Grants are restated as before: `fee_invoice` to authenticated only, the other two to service_role only. Signatures are the same, so there are no overloads. No later migration re-creates any of them. send_gate and call_record are untouched.
- **Double-billing paths checked (none open):**
  - A copy while the fee's invoice is live: refused.
  - A copy of an old void invoice while a newer one is live: refused, because the check reads the fee's current `invoice_id`.
  - Two concurrent re-invoices: the fee row is locked `for update`, so the second sees a live invoice and is refused.
  - A typed reference with no invoice here: refused.
  - A hand-marked `invoiced` line with no reference: refused as "already invoiced".
  - `deal_fee_id` is set only by `fee_invoice`; the app's other inserts never name it and members write no invoices.
- **Minor, new: Label in Name.** `src/components/invoice-actions.tsx:111`: the new button's accessible name "Mark {number} as sent" does not contain its visible label "Mark as sent" (WCAG 2.5.3, the same class as M2). Fix: `aria-label={\`Mark as sent: ${name}\`}`.
- **Minor, new: misleading refusal words.** `20261014082621_invoices_run_fixes.sql:45-46`: the typed-reference refusal tells the member to "Clear it under Change the fee line first". That works for a `to_invoice` line. For a line already `invoiced` from another tool, clearing the reference only leads to "This fee is already invoiced." (the guard forbids a step back), so the words point to a dead end. It is reachable only by a direct RPC, since the button is hidden for both cases. Fix: for status `invoiced`, say "This fee was invoiced in another tool."

### Out-of-Scope Observations
- The fee form can still set a fee line to `paid` or `void` by hand while its in-app invoice is live (the guard allows `invoiced → paid` and `→ void`). The invoice then stays payable, and its payment no longer moves the fee (`payment_effects` moves only `invoiced` lines). This is older behaviour, not this round's, and is suited to the "fee unpaid" ruling (concern 3).

### Verdict
**Task quality:** Approved

**Reasoning:** I1 and M1–M5 and M7 are fixed with correct SQL guards and tests, no path bills one fee twice, Mark as sent keeps the money check, and the voided page shows only the business name. The two new items are minor wording and label fixes that can ride with 34b.
