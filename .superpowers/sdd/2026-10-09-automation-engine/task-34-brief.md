### Task 34: Invoice money: lines, discounts, coupons, taxes, late fees, tips (surcharging reserved, not built)

**Renan first:** nothing to build on. The surcharging question goes to counsel (see "For Renan"); `docs/product/GHL-PARITY.md` row M23 marks card-fee surcharges **SKIP** for legal risk until counsel confirms.

**Verify first:** each connected provider's support for tips on its hosted page (`tips`), from its own docs (Tasks 26, 39–42 fill the matrix). Surcharge rules are **not** researched or coded here.

**Used by:** invoices and estimates (GP match 3, 5); coupons on invoices and estimates (GP beat 12); late fees as their own invoice (any provider). GP beat 5 (fees by payment method) is **not** built: M23 SKIP.

**Files:**
- Create: `src/lib/payments/invoice-math.ts`, `src/components/invoice-editor.tsx`, `supabase/migrations/<stamp>_invoice_money.sql`, `supabase/tests/invoice_money.test.sql`, `tests/unit/payments/invoice-math.test.ts`
- Modify: `src/lib/actions/payments.ts` (`saveInvoiceDraft`, `sendInvoice`, `saveCoupon`, `saveTaxRates`, `saveLateFeePolicy`), `src/app/(app)/clients/[clientId]/settings/payments/page.tsx`, the `invoice_overdue_sweep` migration function (late fees), `tests/e2e/payments.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- `invoice-math.ts` (pure, integer cents):
  - `type Line = { description: string; quantity: number /* int 1–9999 */; unit_cents: number; taxable: boolean }`; `type Discount = { kind: "percent"; bp: number } | { kind: "fixed"; cents: number }`; `type TaxRate = { label: string; rate_ppm: number }` (8.875% = 88,750 ppm); `type LateFee = { kind: "flat"; cents: number } | { kind: "percent"; bp: number }` with `grace_days` and `cap_cents`.
  - `invoiceTotals(input: { lines: Line[]; discount?: Discount; coupon?: Discount; taxes: TaxRate[] }): { subtotal: number; discount: number; tax: number; total: number }`. Discounts apply to the subtotal (the coupon after the invoice discount); each tax rate applies to the taxable lines after discount, rounded half up once per rate. There is no processing-charge input: nothing adds a surcharge.
  - `lateFeeDue(input: { total: number; dueOn: string; today: string; policy: LateFee & { grace_days: number; cap_cents: number }; alreadyCharged: number }): number`.
  - `couponApplies(coupon: Coupon, ctx: { today: string; redemptions: number; contactRedeemed: boolean }): boolean`.
- SQL: `invoices` gains `lines jsonb not null default '[]'`, `subtotal_cents`, `discount_cents`, `tax_cents`, `tip_cents`, `coupon_id bigint`, `parent_invoice_id bigint` (a late fee is its own small invoice linked to its parent, so it works on every provider), and the **reserved** `processing_fee_cents bigint not null default 0 check (processing_fee_cents = 0)` with a comment "Reserved for surcharging; SKIP until counsel confirms (GHL-PARITY M23). Lifting the check needs a new migration, a counsel answer and a ruling."; `public.coupons` (`code text`, `kind`, `value`, `max_redemptions int`, `once_per_contact boolean`, `starts_on`, `ends_on`, `duration text check (duration in ('once','forever','months'))`, `duration_months int`; `unique (client_id, lower(code))`; owners and admins write) and `public.coupon_redemptions` (`coupon_id`, `contact_id`, `invoice_id`; `unique (coupon_id, invoice_id)`); `public.coupon_redeem(p_coupon_id bigint, p_contact_id bigint, p_invoice_id bigint) returns boolean` (definer, member, `for update` on the coupon so two redemptions at the limit make one); `payment_settings` gains `tax_rates jsonb`, `late_fee jsonb`.
- Tips: offered only where the provider's hosted page supports them; a payment above the total records the difference as `tip_cents`.
- Invoice editor: lines (description, quantity, price), invoice discount, coupon code, tax rates (checkboxes from settings), totals updating as you type, due date, "Send" (by the default provider). Settings: tax rates and the late-fee policy (flat or percent, grace days, cap). No surcharge control appears anywhere.
- **Usability acceptance:** an owner builds a two-line invoice with a coupon and tax and sends it in under a minute; totals update while typing.

- [ ] **Step 1: Write the failing tests.** Unit: `two lines, a 10% discount, a $5 coupon and two tax rates (8.875% and 1%) total exactly`, `tax rounds half up once per rate`, `a late fee waits for the grace days and stops at the cap`, `a coupon past its end date, over its redemptions, or reused by the same contact does not apply`. pgTAP: `two redemptions at the limit make one`, `staff cannot create a coupon`, `processing_fee_cents cannot be anything but 0` (23514). E2E: `an owner sends a two-line invoice with tax and a coupon`.
- [ ] **Step 2: Run** them. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(payments): invoice lines, discounts, coupons, taxes and late fees; surcharging reserved, off"`.

---

