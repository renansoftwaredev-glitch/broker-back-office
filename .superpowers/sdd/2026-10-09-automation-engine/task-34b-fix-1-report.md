# Task 34b fix round 1 report (task-34b-review.md, fix-round list 1–6)

**Status: DONE_WITH_CONCERNS.** All 8 items are fixed with tests. The full gate ran; the only red is 1 test of 364 in the full e2e run (below).

Checkout: lane 2, `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch feat/lane2e. Files were staged by path only and nothing was pushed. These were not touched:
- send_gate, call_record, health_check;
- payment_effects, payment_record;
- any committed migration.

## Commits
- d6b834f9 fix(db): late fees only on invoices sent after the policy, a late fee's draft is voided not removed, no tax on a fee invoice, one bad row never stops the late-fee run (I-1, I-2, I-4, M-3)
- e7f55cd2 fix(payments): a coupon is put on an invoice only once its use is recorded, a late fee's draft has no Remove, a fee invoice offers no tax, Used N leaves out void invoices, the single-amount change points to the editor, recipes.test reads CRLF (I-2, I-3, I-4, M-1, M-2, M-7)

## Fixes

New migration `supabase/migrations/20261015074739_invoice_money_fixes.sql`, made with `npx supabase migration new`. Each function is re-created from its newest body, with grants restated and the same signature, so there are no overloads.

### I-1: a late-fee policy applies only to invoices sent after it took effect
- **The server sets `since`.** `private.payment_settings_money_guard` (newest body: 20261015062201) stamps `late_fee.since = now()` when a policy is turned on or its terms change, and keeps it when only the tax rates change. A `since` sent by a member is ignored.
- **Existing policies:** they were stamped `now()` by an `update … set late_fee = late_fee`.
- **The hourly run:** `private.invoice_late_fees` (newest body: 20261015062201) adds `i.sent_at is not null and i.sent_at >= (s.late_fee ->> 'since')::timestamptz`.
- **Settings → Late fees** now says "It applies to invoices sent on or after <date>. A new or changed late fee applies only to invoices sent after you save it." (`LateFeePolicy.since`).
- **Not done (optional in the review):** the policy sentence on the `/i/` page and in the editor. Putting it on `/i/` would mean re-creating `invoice_view` once more.

### I-2: a late fee's draft is voided, never removed
- `public.invoice_remove_draft` (newest body: 20261014082621) refuses it with "This draft is a late fee. Void it instead; it is not charged again."
- `removeDraftInvoice` refuses it before any provider call.
- The Remove button is hidden when `parent_invoice_id` is set.
- The contact and deal pages now load `deal_fee_id` and `parent_invoice_id`.

### I-3: a coupon goes on an invoice only once its use is recorded
- **Held coupons** are now read from `coupon_redemptions` for that invoice (`heldCoupons`), not from `invoices.coupon_id`.
- **Order of steps:** the draft is written without a coupon it does not already hold; then `coupon_redeem` runs; only when that returns true are the coupon columns written.
- **When the call fails or the coupon is used up:** the draft is still saved, without the coupon, and `couponDropped` comes back. The editor says "could not be used just now, so it was left off. Add it and save again to try once more." The editor keeps the draft's id, so saving again changes the same draft.
- Uses freed by a changed or removed coupon are deleted, as before.

### I-4: no tax on a fee invoice
- `private.invoices_money_guard` (newest body: 20261015062201) refuses a row with `deal_fee_id` and any tax: 22023 "A fee invoice is not taxed."
- `saveInvoiceDraft` gives a field error first.
- The editor shows "A fee invoice is not taxed." in place of the Tax checkboxes and sends no tax labels.

### Minor fixes
- **M-1:** `recipes.test.ts` turns CRLF into LF when it reads the doc.
- **M-2:** "Used N" on Settings counts uses through `coupon_redemptions(invoices(status))` and leaves out void invoices, the same way the limit counts.
- **M-3:** in `invoice_late_fees`, each invoice runs in its own `begin … exception when others then raise warning … end`, so one failure no longer stops the run.
- **M-7:** `editInvoice` on an invoice with lines answers "Change it in the invoice editor."

## Tests seen failing first
- **New pgTAP file `invoice_money_fixes.test.sql` (10 tests):** run before the migration, it ran 0 and failed, because the old guard refused `since`.
  - It covers: `since` is the server's own; a tax change keeps `since`; an invoice sent before the policy gets nothing while one sent after gets a fee; removing a late fee's draft is refused; void, then the run makes nothing and nobody is told again; a fee invoice refuses tax; it keeps its untaxed lines.
- **`invoice_money.test.sql`:** its late-fee fixture invoice now has `sent_at` (I-1). It failed 4 tests without it.
- **Integration `invoice-money.test.ts`:**
  - New test: "a coupon call that fails leaves the draft without the coupon, and saving again uses it once". The member session's `coupon_redeem` fails once; the retry records one use and puts the coupon on; a third save keeps one use. It also checks the M-7 words.
  - The late-fee test gained: an invoice sent before the policy gets no fee (I-1), and Remove on the late fee is refused (I-2).
  - Run against the round's starting `payments.ts`, both tests failed (2 of 7). With the fixed code, 7 of 7 pass.
- **recipes.test:** its 4 failures from the first gate now pass.
- **Written with the code:** the UI edits (hidden Remove, the fee note in place of Tax, the Used N count, the "since" line).

## Gate (lane-2 stack; never unit and e2e together)
- `npx supabase db reset` + `npm run seed:packs` + `npm run demo:seed`: done, to prove both migrations from scratch.
- `npm run gen:types`: no diff (no new column; signatures unchanged).
- `npm run test:db`: **115 files, 5637 tests, PASS.**
- Unit (`npx vitest run`): **218 files, 5145 tests, PASS**, recipes.test included.
- Integration (`npm run test:int`, NODE_OPTIONS 4096): **64 files, 581 tests, PASS.**
- `npm run typecheck`: clean.
- `npm run lint`: 0 errors. The 1 warning is in an untracked `.superpowers/…/partners.mjs` in the lane-2 folder.
- `npm run build`: compiled, 33/33 pages.
- **Full e2e suite** (`npx playwright test`, 364 tests, 29.8 min): **363 passed, 1 failed.**
  - The failure is `partners.spec.ts:746` "an owner sends a sign-in link to all active partners at once". After Escape it expects focus back on the "Send a sign-in link to all active partners" button, and the button was not focused (line 763).
  - That is Task 94e's Partners page, which this task does not touch.
  - Rerun of `partners.spec.ts` alone: **5/5 passed**, :746 included. It failed only under the full run's load.
  - A run of :746 by itself cannot pass, because it needs the partners its spec's earlier tests create.
- `npm run demo:reset`: done, after the last test run.

## Notes
- The full e2e run left an untracked folder `.superpowers/sdd/2026-10-09-automation-engine/design/built/33/` inside the lane-2 checkout; a spec writes its shots to a relative ledger path. It was not staged.
- **Carries, not this round, as the review ruled:**
  - M-4 (the words at send when the default provider is not connected);
  - M-5 (the customer's name in the editor heading; a sticky total at 390);
  - M-6 (cap a fee's `paid_cents` at the total minus tax, at the next `payment_effects` change);
  - the chaser templates moving to `{{invoice.link}}` (Task 35);
  - Stripe invoice lines (Task 35 or 92);
  - matching a refund made in Stripe to an `in_…:paid` payment (Task 92).
- **Migration order:** 20261015074739 follows 20261015062201. Re-stamp both at the cherry-pick if lane 1 lands a later migration.

## Final message
DONE_WITH_CONCERNS.

Commits: d6b834f9, e7f55cd2.

Gate (after db reset + seed:packs + demo:seed):
- pgTAP 5637/115;
- unit 5145/5145 (218 files);
- integration 581/581 (64 files);
- typecheck and lint clean, build OK, gen:types no diff;
- full e2e 363/364;
- demo:reset done.

The one e2e failure is `partners.spec.ts:746`, a focus check on Task 94e's Partners page that this task does not touch. Its spec passes 5/5 when rerun alone.

Fixed: I-1, I-2, I-3, I-4, M-1, M-2, M-3, M-7. Not done: the optional late-fee policy sentence on the `/i/` page and in the editor (Settings now says the policy applies only to invoices sent after it is saved).

The run left an untracked `design/built/33/` folder in the lane-2 checkout; it was not staged.
