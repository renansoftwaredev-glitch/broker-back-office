# Task 34b re-review 1 (fix round 1: d6b834f9, e7f55cd2 on cef07914; lane 2, feat/lane2e)

**Verdict: Approved.** I-1, I-2, I-3, I-4, M-1, M-2, M-3 and M-7 are all fixed. Nothing new is broken. The three new Minors below are optional.

Read: task-34b-fix-1-report.md, the fix package diff (checked against the commits in the lane-2 checkout), the new migration `20261015074739_invoice_money_fixes.sql`, `invoice_money_fixes.test.sql`, and the TS and UI diffs. Read-only: nothing was run, edited or committed.

## Each item
- **I-1 (late fees apply only to invoices sent after the policy): ADDRESSED.**
  - The database sets `since`. The guard drops any `since` a member sends (`p := new.late_fee - 'since'`, migration:21). It keeps the stored `since` only when the terms are unchanged, and otherwise stamps `now()` (migration:47-57).
  - **A client cannot move it backwards.** A member who sends an earlier `since` with the same terms gets the stored one back; with changed terms, they get `now()`. The trigger is `before insert or update of tax_rates, late_fee`, and every write path goes through it, the service role included.
  - Policies saved before the migration get the migration's time through `update … set late_fee = late_fee` (migration:64). That statement names the column, so the trigger fires.
  - The job requires `sent_at is not null and sent_at >= since` (migration:92). `sent_at` is set only once (`payments.ts:666` `.is("sent_at", null)`; Mark as sent handles drafts only), so "Send again" cannot make an old invoice eligible.
  - Changing the terms restarts `since`, so invoices sent before the change stop getting further steps. That errs on the safe side, and Settings says so ("A new or changed late fee applies only to invoices sent after you save it").
- **I-2 (a late fee's draft is voided, not removed): ADDRESSED.**
  - `invoice_remove_draft` is re-created from its newest body (20261014082621:77-103). The only change is the late-fee refusal (migration:148-151).
  - Same signature; revoked from public, anon and authenticated and granted to service_role, as before. No later migration re-creates it.
  - `removeDraftInvoice` refuses before any provider call (payments.ts:547), and the button is hidden (invoice-actions.tsx:140). pgTAP covers it: removal refused, then void, then the run makes nothing and nobody is told again.
- **I-3 (coupon order): ADDRESSED.**
  - The held coupon now comes from recorded uses (`heldCoupons`, payments.ts:483-489). The draft is written with a coupon only if it already holds that coupon's use (`kept`). `coupon_redeem` runs next, and the coupon columns are written only when it returns true (payments.ts:459-475).
  - Failure paths:
    - The call fails: the draft has no coupon and `couponDropped` is set. The retry finds no use and redeems.
    - The use is recorded but the answer is lost: the retry finds it and keeps the coupon.
    - The final update fails: the error is shown, and the retry keeps the held use.
  - A changed or removed coupon's use is freed with `.in("coupon_id", freed)`. The integration test makes the call fail once, then checks the retry records one use and a third save keeps one.
- **I-4 (no tax on a fee invoice): ADDRESSED.** The guard is re-created from its newest body (20261015062201). It refuses `deal_fee_id` with any `tax_cents` or `taxes` (migration:172-175), and the trigger fires on inserts, so `fee_invoice` and every path are covered. The action gives a field error first (payments.ts:397). The editor shows "A fee invoice is not taxed." in place of Tax and sends no labels. pgTAP covers taxed (refused) and untaxed (kept). The commission can no longer include tax.
- **M-1: ADDRESSED.** `recipes.test.ts:7` turns CRLF into LF.
- **M-2: ADDRESSED.** "Used N" filters out void invoices (`settings/payments/page.tsx:69-73`), the same way the limit counts.
- **M-3 (one bad row stops the run): ADDRESSED, and the batch cap holds.**
  - Each invoice runs in its own `begin … exception … end` (migration:96-120).
  - The `exit when v_n >= p_limit` check still runs before each block. `v_n` is a PL/pgSQL variable, so a rollback inside a block does not undo it.
  - A row that fails after its insert still counts toward the cap even though its insert is undone. That makes the cap stricter, never looser.
  - `continue when` inside the block applies to the enclosing loop.
- **M-7: ADDRESSED.** `editInvoice` answers "Change it in the invoice editor." for an invoice with lines (payments.ts:183), and the integration test checks the words.

## Nothing new broke
- The new migration edits no committed one, and every re-created function is from its newest body with grants restated and no overload. payment_effects, payment_record, send_gate, call_record and health_check are untouched.
- The contact and deal pages load `deal_fee_id` and `parent_invoice_id`, and the list passes them to the actions and the editor.
- The 94d trigger path is unchanged.
- The full e2e suite ran: 363/364. The one failure is `partners.spec.ts:746`, a focus-return check after Escape on Task 94e's Partners page. 34b does not touch that page, and its spec passes 5/5 when run alone. I accept it as load-related; carry it to the 94e owner.

## New Minors (optional, carry if not done)
- **N-1. A test that cannot fail on the bug it guards.** `invoice_money_fixes.test.sql:48` "a tax change keeps since" compares with `now()` inside the same transaction. A guard that re-stamped `since` on every save would pass it too. Seed an old `since` first (for example with the guard trigger off for one statement), change the tax rates, and assert the old value is still there. Add the same check for "the same terms sent with an earlier `since`".
- **N-2. A recorded use with no coupon on the invoice.**
  - Where: payments.ts:459-475.
  - When `coupon_redeem` succeeds but its answer is lost, the draft keeps no coupon and the member is told "could not be used just now". If they send it without saving again, the use stays counted with no discount on the invoice. That errs on the safe side; nobody gets a discount they should not.
  - The update after a successful redeem also does not check that it changed a row. If another tab sent the draft in that moment, the update changes nothing, and the editor shows a total that includes the coupon.
  - Fix: check the rows changed, and free the use when the update changes none.
- **N-3. Settings loads every use of every coupon** (`coupon_redemptions(invoices(status))`, settings/payments/page.tsx:32) to count them. That is fine at today's volume; switch to a count or view when a coupon passes a few thousand uses.

## Housekeeping
- The full e2e run left an untracked `design/built/33/` folder in the lane-2 checkout. It was not staged; remove it, or leave it out of the cherry-pick.
- **Migration order:** re-stamp 20261015062201 and 20261015074739 together at the cherry-pick if lane 1 lands a later migration.
- **Carries stay as ruled:** M-4, M-5, M-6, the chaser templates moving to `{{invoice.link}}` (Task 35), Stripe invoice lines (Task 35 or 92), and matching a refund made in Stripe (Task 92). The optional late-fee sentence on `/i/` and in the editor: carry it to Task 35 (invoice reminders), with `invoice_view` re-created from its newest body then.
