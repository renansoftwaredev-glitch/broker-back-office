# Task 34b report: Invoice money (lane 2)

**Status: DONE_WITH_CONCERNS.** Every gate step ran. The only failures are 4 unit tests in `recipes.test.ts`, which also fail without this task: this checkout has CRLF line endings, explained under Gate. The concerns below are design calls for the reviewer.

Checkout: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch feat/lane2e, started on 1f66e239. Files were staged by path only. Nothing was staged from `.superpowers/`, `.claude/`, `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts`, `docs/design/slogan-options.png`, `docs/screenshots/` or `scripts/walkthrough/`. Nothing was pushed, and no message was sent to another session (dispatch-common.md overrides CLAUDE.md here).

These were not touched:
- send_gate, call_record, health_check;
- payment_effects, payment_record;
- any committed migration.

## Commits
- 40002416 feat(db): invoice lines, discounts, coupons, taxes and late fees; surcharging reserved at 0 (Task 34b, part 1)
- a8370f10 feat(payments): invoice lines, discounts, coupons, taxes and late fees; surcharging reserved, off (Task 34b, part 2)
- 3a7df7b2 feat(payments): the invoice editor and the money settings; the customer's page shows each part of the total (Task 34b, part 3)
- cef07914 test(payments): a fee line invoiced in another tool now says so (Task 34b, the 34a re-review words)

## Verify first: tips per provider (checked 2026-10-15)
| Provider | Tip on its hosted page? | Source |
|---|---|---|
| Stripe hosted invoice page | **No.** The customer can view the invoice, pay it with an enabled method, download PDFs, and pay part of it if partial payments are on. There is no tip or gratuity option. | https://docs.stripe.com/invoicing/hosted-invoice-page |
| Stripe Payment Links (our "Request a payment") | **No tip on top of a price.** "Customers choose what to pay" is a separate kind of price. It cannot sit beside other line items, and the quantity is 1. | https://docs.stripe.com/payment-links/create |
| Authorize.net Accept Hosted | **No.** The amount comes from the token request. None of the hostedPaymentSettings options (Return, Button, Style, PaymentOptions, Security, Shipping, Billing, Customer, Order, IFrameCommunicatorUrl) lets the customer change it, and the token keeps the transaction details from being changed. | https://developer.authorize.net/api/reference/features/accept-hosted.html |

**Result:**
- `CAPABILITIES[*].tips` stays false, and the sources are written in `capabilities.ts`.
- No tip is offered anywhere.
- `invoices.tip_cents` exists, defaults to 0, and has a comment. Nothing records a tip until a provider supports one.
- A payment above the total stays an overpayment, and the team is told (see carries).

**Surcharging:** not researched or coded, as the brief says. `processing_fee_cents` is checked to be 0, carries the plan's comment, and has no control anywhere. The e2e test asserts that no "surcharge" text appears on Settings → Payments.

## Built, file by file

### SQL: `supabase/migrations/20261015062201_invoice_money.sql` (made with `npx supabase migration new`)

**New columns on `invoices`:**
- `lines` (jsonb array, at most 100), `subtotal_cents`, `discount` (the input) and `discount_cents`;
- `coupon_id` (composite FK, set null), `coupon_code` (the code as it was) and `coupon_cents`;
- `taxes` (each rate's label, ppm and cents) and `tax_cents`;
- `tax_inclusive`;
- `tip_cents` (≥ 0);
- `parent_invoice_id` (composite FK, set null) and `late_fee_seq` (unique per parent);
- `processing_fee_cents not null default 0 check (= 0)`, with the plan's comment.

**Triggers on `invoices`:**
- `reject_sensitive_lines` (CR020).
- `private.invoices_money_guard` (definer, before insert/update):
  - Each line must have exactly 4 keys: description of 1–200 characters, whole quantity 1–9999, price in whole cents up to $1B, and taxable.
  - Each tax entry must be valid.
  - The parts must add up: subtotal = sum of the lines; tax_cents = sum of the taxes; discounts ≤ subtotal; a coupon amount needs a coupon; total = subtotal − discount − coupon + tax (0 when prices include tax) + the reserved fee.
  - An invoice with no lines takes no discount, coupon or tax.
- `audit_money` on every money or status change (insert and update).

**`public.invoice_items`** (saved items):
- Columns: name, unit_cents, taxable.
- Read through payment_reader_ids; owners and admins write.
- Has reject_sensitive and audit_money.

**`public.coupons`:**
- Columns: code (2–30 characters, unique per client in any case), kind (percent in basis points / fixed in cents), value, `active`, `max_redemptions`, `limit_per_contact` (ghl-gaps #19; it replaces the plan's `once_per_contact`), starts_on/ends_on, and the plan's `duration`/`duration_months` (for Task 35's repeating invoices; one-off invoices use a coupon once).
- Read through payment_reader_ids; owners and admins insert and update through column grants; audit_money.

**`public.coupon_redemptions`:**
- Unique (coupon_id, invoice_id); cascades with the coupon and with the invoice.
- Members read only.

**`public.coupon_redeem(coupon, contact, invoice)`:**
- Definer; granted to authenticated only.
- Money rule: has_client_access plus payment_reader_ids, otherwise **42501 "client not found"**.
- Only for a draft of that client and contact.
- `for update` on the coupon, so two uses at the limit make one.
- Repeatable on the same invoice.
- Returns false when the coupon is off, outside its dates (client's local day), used up, or used up by this contact. Uses on void invoices do not count.

**`payment_settings` gains `tax_rates` and `late_fee`:**
- Both go through column grants and the existing admin policies.
- `private.payment_settings_money_guard` checks them:
  - tax_rates: up to 10 rates, each with its own name, 1 ppm to 30%;
  - late_fee: flat up to $100k, or percent up to 50%; grace 0–365 days; every_days 1–365, which needs max_count 1–100; cap.
- audit_settings already records each change.

**Late fees:**
- `private.late_fee_due` (immutable) follows `lateFeeDue` in TypeScript line for line.
- `private.invoice_late_fees(p_limit 200)` runs on cron `invoice-late-fees` at `9 * * * *`:
  - It looks at open or part-paid invoices that are not themselves late fees, of clients that have a policy and are not in Deleted, past the due date on the client's local day.
  - The fee due becomes a **draft** "Late fee" invoice: one line "Late fee on INV-…", not taxed, due today, on the client's default provider, linked by `parent_invoice_id`, with `late_fee_seq` making it idempotent.
  - Each owner and admin gets `notification_add` with "Late fee X on Y is ready to send" and no amount (EN10).

**Carries, each re-created from its newest body with grants restated:**
- `public.fee_invoice` (from 20261014082621): an invoiced line with a typed reference says "This fee was invoiced in another tool."
- `private.deal_fees_guard` (from 20261010103427): a fee line whose invoice here is draft, open or part paid cannot be set paid or void by hand. payment_effects still marks it paid, because the invoice is already paid by then.
- `public.invoice_view` (from 20261014082621): returns the invoice's own lines and a `money` object (subtotal, discount and its percent, coupon, each tax, tax_inclusive). Invoices with no lines get one line, as before.

**pgTAP:**
- New `supabase/tests/invoice_money.test.sql` (50 tests).
- Updated `access`, `rls`, `schema` and `sensitive_guard` for the three new tables (fixture rows, policy verbs, grant matrix, the guard list).
- `coupon_redemptions` got `updated_at` and its trigger to meet schema.test's rule.

### TypeScript
- **`src/lib/payments/invoice-math.ts`** (pure, integer cents, exact BigInt math):
  - `invoiceTotals`: the coupon comes off after the invoice discount; the discount spreads over the lines by share; each rate is rounded half up once; tax-inclusive prices give base × r / (1 + R).
  - `lateFeeDue`, `couponApplies`, `couponCode`, `couponDiscount`, `lateFeeWords`, `percentWords`, `rateWords`.
- **`src/lib/actions/payments.ts`:**
  - **saveInvoiceDraft** (new or changed draft):
    - Checks: money rule; contact and deal belong to the client; tax rates by name from the settings.
    - The coupon is pre-checked, then used through `coupon_redeem` in the member's name. If it was used up meanwhile, the draft is saved without it and `couponDropped` says so. A coupon taken off frees its use.
    - `description` is the first line plus "and N more".
    - Fails closed when the provider cannot be used.
  - **checkCoupon** ("Apply") and **invoiceEditorOptions**.
  - Owners and admins: **saveTaxRates**, **saveLateFeePolicy**, **saveCoupon**, **setCouponActive**, **saveInvoiceItem**, **removeInvoiceItem**.
  - `copyInvoice` keeps the lines, discount and taxes, but not the coupon.
  - FEE_REFUSALS gains the new words.
- **`src/lib/payments/record.ts`** (Task 41 carry): `recordProviderPayment` is the one path for provider payments. It calls payment_record, then raises the overpaid / void-invoice task and alerts that were in the Authorize.net route. The task now carries `opportunity_id`, and the alert links to the deal when there is no contact. Both webhook routes (Authorize.net, and Stripe Connect including the snapshot path) use it, so Stripe gets the alerts too.
- **Engine:**
  - `placeholders.ts` adds `{{invoice.link}}` ("Invoice page link").
  - `step.ts` makes it only for a sent invoice (not draft or void) through `issueInvoiceLink`. A missing app URL or secret holds the step like the other links.
  - Stored copies already mask `/i/`.
- **`providers/stripe.ts`** (34a M6): refunding a payment recorded from a snapshot (`in_…:paid`) throws `REFUND_IN_STRIPE`, worded in `describe.ts` as "refund it in Stripe". The id check now runs before the account read.
- **`connections.ts`** (Task 41 C6): when Authorize.net is reconnected to another account, the old keys are read first, and the old webhook is removed only after the new keys are stored and the connection is saved.
- Also changed:
  - `invoice-view.ts` reads `money`;
  - `audit/labels.ts` has words for the 8 new audit codes;
  - `capabilities.ts` records the tips verification.

### UI (impeccable, Operate; mock first)
- **Mocks** (in `LEDGER\design\`):
  - `mock-src\invoice-34b.mjs` and `invoice-34b-render.mjs`; `mock-invoice-editor.html` and `mock-invoice-settings.html`; PNGs in `design\mocks\34b\`.
  - The first mock put the editor inside the contact page's middle column. At 1440 that column is about 430 px, which was too cramped. The mock was redone as a dialog, and that is the direction built.
- **`src/components/invoice-editor.tsx`:**
  - A modal `<dialog>`: it traps focus, Escape closes it, and focus returns to the button that opened it. It is about 64rem wide on a computer and full screen on a phone.
  - Lines: what it is, quantity, price, taxed, the amount, Remove. Each control has a name; quantity and price have visible labels on phones.
  - Add a line; Add a saved item (select).
  - Discount: segmented None / Percent / Amount.
  - Coupon: code plus Apply, then a chip with "Take off the coupon".
  - Tax: the client's rates as checkboxes (a new invoice starts with all of them), and "Prices include tax".
  - Due date with its hint; title; Terms and notes.
  - Side column: the totals update while typing, and only the total is announced (aria-live). Then Send by (Email/Text), the note, **Save and send**, and **Save draft**. Task 38's Outcome gives "Send it by email" after a refused text.
  - Focus moves after React has drawn the change.
- **`invoice-list.tsx` / `invoice-actions.tsx`:** "New invoice" and "Change" open the editor; the old forms are removed. The Mark as sent accessible name is now `Mark as sent: <number>`.
- **Settings → Payments** (`invoice-money-settings.tsx`), one column like the rest of the page:
  - **Tax rates** (list, Remove, Add the rate). The card keeps its own list, so a second add before the reload builds on the first. This bug was found by e2e and fixed.
  - **Late fees**: off / flat / percent, with the policy shown as a sentence while typing.
  - **Coupons**: new coupon form, On/Off chip, Turn on/off.
  - **Saved items**: list, Remove, Save the item.
  - Each card has its own status line.
- **The customer's `/i/` page** shows Subtotal, Discount N%, Coupon CODE, each tax (marked "(included)" when prices include tax), Total, Paid and Amount due.
- **Contact and deal pages:** the invoice query adds the money columns and the coupon (`coupons!invoices_coupon_fkey`).

## Gate (each run once after the last change unless noted; lane-2 stack)
- Start: `npx supabase db reset` + `seed:packs` + `demo:seed`. The reset was repeated after the migration was final, to prove it from scratch, and seed:packs and demo:seed were run again after it.
- `npm run test:db`: **114 files, 5627 tests, PASS** (after the final reset; run again after the last commit, still 5627 PASS).
- Unit (`npx vitest run`): **218 files, 5144 tests: 5140 passed, 4 failed.**
  - The 4 failures are all in `tests/unit/connectors/recipes.test.ts`.
  - Cause: this checkout has `core.autocrlf=true`, so `docs/connectors/recipes.md` is CRLF on disk (it is LF in git), and the test's ```` ```json lead\n ```` pattern does not match.
  - Neither file is touched by this task. This is an environment issue.
- Integration (`npm run test:int`, NODE_OPTIONS 4096): **64 files, 580 tests, PASS**.
  - The first run had 1 failure: `invoices-run.test.ts` expected the old typed-reference words. That is the intended carry, and the expectation was updated in cef07914.
- `npm run typecheck`: clean.
- `npm run lint`: 0 errors. The 1 warning is in an untracked `.superpowers/…/partners.mjs` inside the lane-2 folder, not this task's code.
- `npm run build`: compiled, 33/33 pages.
- `npm run gen:types`: no diff.
- e2e (one run each; never alongside unit):
  - payments + invoices + funding-money + funding-hq + lenders + submissions + partners + connections: **64 passed**;
  - design + navigation: **49 passed**;
  - clients-contacts: **6 passed**.
- `npm run demo:reset`: done.
- `npm ci` was run once at the start: lane 2's node_modules had no `@anthropic-ai/sdk`. No lockfile change.

## Seen failing first
- pgTAP `invoice_money.test.sql`: run with the migration moved away, it ran 17 of 46 planned tests, all 17 failed, and it stopped on the missing tables. It then found real bugs:
  - the Supabase CLI split two statements where a multi-line `case … end` sat inside plpgsql, so the expressions were rewritten;
  - a numeric/bigint argument to `late_fee_due`;
  - one test of mine was wrong.
- Unit `invoice-math.test.ts`: failed with no module, then 11/11.
- The meta pgTAP files (`access`, `rls`, `schema`, `sensitive_guard`) failed on the new tables, then were updated.
- Integration mutants: with the deal removed from the odd-payment task, and with `{{invoice.link}}` switched off, those 2 of the 6 new tests failed. Restored.
- e2e found two real bugs, both fixed:
  - focus did not move to "Take off the coupon" (it was moved before the render);
  - the second tax rate replaced the first.
- Written after the code (not seen red): the other 4 new integration tests, the unit additions in `invoice-list`, `placeholders`, `labels` and `actions/payments` (fixture), and the e2e edits.

## Screenshots: `LEDGER\design\built\34b\`
- `invoice-editor-1440.png`, `invoice-editor-390.png`, `invoice-editor-totals-390.png`
- `invoice-editor-error-1440.png`, `invoice-editor-error-390.png`
- `invoice-list-1440.png`, `invoice-list-390.png`
- `settings-payments-1440.png`, `settings-payments-390.png`
- `customer-invoice-1440.png`, `customer-invoice-390.png`

The spec that took them was temporary and is not committed. It is kept as `design\mock-src\shots-34b.spec.ts.txt`.

One review round was done on the shots, and these were fixed:
- the error row pushed Remove onto its own line;
- quantity and price had no visible labels on phones;
- the note sat below the buttons;
- the settings cards were in a cramped two-column grid.

The impeccable detector reports nothing on the two new components.

## Usability acceptance
The e2e test "an owner sends a two-line invoice with tax and a coupon" asserts:
- the time from opening the editor to "sent" is under 60 s;
- the totals change while typing ($325.00 subtotal, then −$32.50, −$5.00, State tax 8.875% $23.55, total $313.70);
- the customer's page lists each part.

## Deviations (with reasons)
1. **Late fees: a separate hourly function, and drafts instead of sends.**
   - `private.invoice_late_fees` runs on its own cron job instead of re-creating `invoice_overdue_sweep`, so a shared sweep is not touched. health_check watches every cron job generically.
   - A late fee is made as a draft for a member to send. Sending needs the provider's hosted invoice (Stripe) and the send gate, and both live in app code. The team is told at once.
2. **Coupons:**
   - `limit_per_contact int` instead of `once_per_contact` (ghl-gaps #19: on/off plus a per-customer count).
   - `duration` / `duration_months` are kept as the plan specifies, with no control until Task 35's repeating invoices.
3. **Tips:** a column only; no provider offers them (Verify first).
4. **Prices that include tax:** a flag on each invoice, with no settings default.
5. **Signatures:**
   - `lateFeeDue` takes `due`, `chargedCount` and `chargedCents`: repeats need the count, the cap needs the cents.
   - `invoiceTotals` also returns the coupon and each tax.
6. **Where the e2e test lives:** the plan's e2e test is in `invoices.spec.ts`, not `payments.spec.ts`, because that spec has the Resend mock and the customer's page.
7. **`createInvoice` and `editInvoice` are kept** as the single-amount API: the 34a integration tests and the fee flows use it. The UI uses the editor only.
8. **The editor is a dialog,** not an in-column form; the mock was redone to match (see UI).
9. **The packs' chaser templates still use `{{invoice.pay_link}}`.** `{{invoice.link}}` is available, but switching the shared template is a pack change (seed:packs) and was left to a ruling.

## Concerns for the reviewer
- **Late fees:**
  - A late-fee policy saved today applies at the next hourly run to every invoice already overdue past its grace days. Owners may not expect fees on old invoices.
  - Funding clients get late-fee drafts too, if their owner sets a policy.
- **Coupons:**
  - The "Used N" count on Settings counts uses on void invoices too. The limit check does not count them.
  - The `couponDropped` race (used up between the check and the save) is covered only by pgTAP's lock test, not by an integration test.
- **Stripe:**
  - A Stripe hosted invoice still gets one line holding the total. The lines appear on our `/i/` page and in our messages, not on Stripe's page.
  - M6 is only partly closed. A refund made in Stripe for a snapshot-recorded payment arrives as `charge.refunded` keyed by its PaymentIntent and is not matched to our `in_…:paid` row. Only the workflow refund now says "refund it in Stripe".
- **Changing a fee's draft:** "Change" on a fee invoice made before 34b turns its single amount into one line "Client fee". Its total and the fee's paid amount still follow the invoice, as before.
- **The full e2e suite was not run.** Shared InvoiceList, the contact and deal pages and Settings → Payments changed. The affected specs were run (119 tests), but not the other ~30 spec files.
- **Migration order:** stamp 20261015062201 sits after feat's newest (20261015044041). Re-stamp at the cherry-pick if lane 1 (Task 48) adds a later one.

## Release notes
- Apply migration 20261015062201. It adds the invoice money columns, the coupons, coupon uses and saved-items tables, payment_settings.tax_rates and late_fee, the late-fee cron job (`invoice-late-fees`, :09 each hour), and the re-created fee_invoice, deal_fees_guard and invoice_view.
- No pack change and no seed:packs needed.
- No new environment value.

## Final message
DONE_WITH_CONCERNS.

Commits: 40002416, a8370f10, 3a7df7b2, cef07914.

Tests (after db reset + seed:packs + demo:seed):
- pgTAP 5627/114 PASS;
- unit 5140/5144 (the 4 failures are recipes.test.ts, CRLF checkout, not this task);
- integration 580/580 (64 files);
- typecheck and lint clean, build OK, gen:types no diff;
- e2e payments+invoices+funding+partners+connections 64/64, design+navigation 49/49, clients-contacts 6/6;
- demo:reset done.

Verify first (2026-10-15): neither Stripe's hosted invoice page or payment links nor Authorize.net Accept Hosted takes a tip, so tips are not offered. Surcharging is reserved (check = 0) with no control.

Concerns:
- late fees are drafts the team is told about (sending needs the provider and the send gate);
- a new policy applies to invoices already overdue;
- coupon "Used N" counts void uses;
- the coupon race is only pgTAP-tested;
- Stripe's page shows one line;
- M6 is only partly closed (a refund made in Stripe for a snapshot payment is unmatched);
- the full e2e suite was not run;
- the chaser templates still use pay_link;
- re-stamp the migration at the cherry-pick if lane 1 adds a later one.
