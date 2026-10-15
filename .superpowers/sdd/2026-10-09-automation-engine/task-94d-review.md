# Task 94d review: partner portal, commissions and payouts

Reviewer, 2026-10-14. Lane 2, `feat/lane2d`: commits 526e07f3, 037520d5 and a80d237a, on 714f008e. This was a read-only review. I read the brief, the report, the package diff, the review's 94d section, spec §11, EN10/EN181/EN182/EN212b/EN215, the 94c re-review-2 carries, and the built screenshots, and I checked the migrations it depends on (`funding_money*`, `invoices_run`, `partner_*`). I ran no tests. Skills used: security-review and impeccable (critique only).

## Verdict: Changes needed

I found nothing Critical. The SQL core is sound:
- One earned line per referral, enforced by a unique index.
- A line can be in only one payout, and a payout's total must equal its lines.
- Every money definer checks the grant first.
- Partner reads contain amounts and words only.

The fix round is EN215's two items plus I3 and a few cheap Minors.

## Checks

| Check | Result |
|---|---|
| (1) 10% of a $2,500.00 paid fee makes $250.00, and a double event makes one line | **Pass.** The formula is `(coalesce(paid_cents, amount_cents) * rate_bp + 5000) / 10000`, which rounds half up on positive cents (`20261014233331_partner_commissions.sql:182`). Double events: the trigger only fires on a move *to* paid (`:169`). The fee row lock serializes two status updates, and the second update sees `old.status = 'paid'`. A concurrent insert hits `commission_lines_earned_key` and `on conflict do nothing` (`:82`, `:189`). `deal_fees_client_deal_key` allows one fee per deal, and `deal_fees_guard` makes void final, so paid→void→paid cannot happen. pgTAP covers one line, a second update, and a direct duplicate (23505). The concurrency case holds by design and is not tested (pgTAP cannot run two sessions). |
| (2) A flat $300 rate makes $300.00 | **Pass** (pgTAP, the partner's own flat rate). |
| (3) A void after payout makes a −$300.00 reversal | **Pass.** The void branch (`:196-206`) locks the earned line. A pending or approved line becomes void; a paid one gets one pending reversal (unique per referral). A fee voided without ever being paid finds no line and does nothing. A void racing a payout is safe: `payout_record` locks the lines `for update`. If the void wins, the payout's re-checked count fails; if the payout wins, the void makes a reversal. |
| (4) No money grant: no rows, and 42501 "client not found" from every money definer | **Pass in the code.** `require_money` is the first statement in save, clear, approve, void and payout (`:225, :251, :264, :283, :312`). An unknown line returns the same 42501 (`:267, :286`). Reads go through `money_client_ids` policies, and authenticated has select only. P0002 "partner not found" is reachable only by a money holder of that client, so it is not a cross-tenant oracle. **Test gap:** there is no 42501 test for `commission_rule_clear` or `commission_line_void` (m3). |
| (5) A payout's total equals its lines, and a line is in one payout only | **Pass.** The partner row is locked, then the lines in id order. All lines must be this partner's, approved, and unpaid. The sum must equal the shown total and be ≥ 1. `payout_id` is a single column, and `commission_lines_paid_check` ties `paid` to `payout_id`. Paid lines cannot change through any definer or the trigger. |
| (6) No payout while the agreement or W-9 is missing | **Pass.** `partner_on_file` (`:122-140`) uses the same "current person" rule as 94c: the first partner_user, matched to the signer's email and `contacts.email_key`. The agreement must come from the needed template (`agreement_template_id` when the partner earns commission). PD011 is tested before documents, with only the agreement and TIN, for a No partner, and after a change of person. |
| (7) No fee, rate, base or deal value reaches the partner | **Pass.** `partner_earnings_read` returns date, business (as the partner typed it), kind, amount, status, paid_on, and payouts as paid_on, total and method. It returns no reference. The session JSON gains only the `earns` boolean. Server components pass only these fields to client components. The CSV is built from the same lines, and `csvCell` guards against formula injection. The trigger event vars are the partner's name and code only. No notification was added. |
| (8) Every rate, amount and status change is audited | **Pass.** `audit_money` runs on insert, update and delete of all three tables, and the reference is recorded as `~reference`. The rate's old and new values and the actor are tested. |
| EN212b: an Earns commission = No partner never gets a line | **Pass.** The trigger filters on `x.earns_commission` (`:172`). A rule for a No partner is refused with PD010, and payouts to them get PD011. |
| Integer cents | **Pass.** Columns are bigint cents and int basis points. Percents and dollars are parsed from the typed digits (`toCents`/`typedCents`). Floats are used only to display a rate to staff. |
| SECURITY DEFINER hygiene | **Pass.** Every function sets `search_path = ''`. Grants are restated, with service_role revoked from staff definers and anon/authenticated revoked from partner definers. There are no overloads: `partner_session_read` keeps its signature. |
| Newest bodies, and no re-creation of send_gate/call_record/health_check | **Pass.** `partner_session_read` has only one earlier body (205810), and the new one is that body plus `earns`. None of the three is touched. |
| Engine scope | **Pass.** Only the catalog entry, the picker line and the icon changed. |
| 94c carries | **Pass.** The gate counts only an agreement on the current commission template and a W-9 signed by the current email (deviation 6 settles re-review-2 Minor 2). The TIN row shows "Needs a new W-9…" with Reveal hidden. The Documents column is present. |
| WCAG, 390 px, plain words | **Pass, with Minors.** Status is shown by an icon plus a word, never color alone. Buttons have accessible names. A `role=status` line follows a payout. Five equal portal links fit at 390 px, and the screenshots show no overflow. The copy is plain. |

## Findings

### Critical
None.

### Important

**I1 (EN215, report concern 1): a recorded payout cannot be undone.**
- Failure: staff record $550.00 against the wrong partner, or record it twice in spirit (a check that bounced). The lines stay `paid` for good, the partner's "Paid in 2026" and the year-end CSV (the 1099 basis) are wrong, and the app offers no fix.
- Fix: add `payout_void(client, payout, reason)` (money definer, 42501 first). It sets `payouts.voided_at`, `voided_by` and `void_reason` (reject_sensitive), and returns its lines to `approved` with `payout_id` null, under the partner lock. Then:
  - Change the invariant to "a payout not voided has total = its lines". Today `commission_lines_paid_check` would be violated if the payout row kept the lines' link.
  - Leave voided payouts out of: `paid_year_cents` in `partner_earnings_read`, the staff "Paid in" figures, the year-end CSV, and the partner card.
  - The partner should see a voided payout as "Cancelled", or not at all; never its reason.
  - Audit it through `audit_money` (add the void columns).

**I2 (EN215, report concern 2): no line for a fee paid before a claim is credited or before Earns commission is switched to Yes, and no manual line.**
- Failure: a claim is approved the day after its fee is paid, so the partner is owed but no line ever appears. Staff keep a side spreadsheet.
- Fix:
  - Add a catch-up function `commission_line_catch_up(client, referral, reason)`. It reads the deal's **paid** fee and the current rule, with the same formula as the trigger. Extract a shared `private.commission_amount` so the two cannot drift.
  - Add a manual adjustment `commission_line_adjust(client, partner, amount_cents ±, reason)`. Use a new kind `'adjustment'` with `referral_id` nullable for that kind only, and a staff-only `note` (reject_sensitive).
  - Both refuse an Earns commission = No partner (PD010), check 42501 first, and are audited.
  - The partner sees only the word "Adjustment" and the amount, never the reason. The reason could quote the fee ("10% of $2,500").
  - Keep `partner_earnings_read`'s keys fixed and extend the pgTAP key test.

**I3: "Cancel line" is one click, permanent, and blocks recovery.**
- Where: `src/components/funding/commission-forms.tsx:45`, and `commission_line_void` (`:277-293`).
- Failure: a misclick on "Cancel line" voids Northgate's $250.00 line. Nothing can restore it. Because `commission_lines_earned_key` (`:82`) also counts void lines, I2's catch-up line for that referral would fail with 23505. The partner already sees "Cancelled".
- Fix:
  - Ask for a reason, with a confirm step that names the partner, business and amount, and store the reason in the audit row (`note`).
  - Let the catch-up path work after a cancel: either the catch-up writes an `'adjustment'` (not `'earned'`), or the earned unique index excludes `status = 'void'`.
  - The trigger stays idempotent either way, because a fee becomes paid only once (void is final, and the fee row lock serializes updates).

### Minor

- **m1:** The partner card's "Waiting to be paid" sums only the newest 50 lines.
  - Where: `[partnerId]/page.tsx:304, :333`.
  - Failure: with 60 open lines, the card shows less than Commissions and the partner's own page.
  - Fix: sum the open lines in their own query (status in pending or approved), or return the sum from SQL. *Fix round.*
- **m2:** There is no 390 px screenshot of the payout form (`staff-commissions-ready-390`), the most complex phone form. The built set also has no partner empty state, though the mocks do. *Fix round:* add both.
- **m3:** pgTAP has no 42501 test for `commission_rule_clear` or `commission_line_void` (the no-grant member, another agency's owner, an unknown id). The code is right; acceptance (4) says "every money definer". *Fix round.*
- **m4:** A fee's `paid_cents` corrected after it is paid, or a partial refund, does not change the line.
  - Why: the trigger fires only on the move to paid, and `fee_update` can edit `paid_cents` while the fee stays paid.
  - Failure: paid recorded as $2,500.00, later corrected to $1,500.00. The partner's 10% line stays $250.00.
  - A full refund has a path: void the fee, which makes a reversal. *Fix:* the I2 adjustment (negative allowed) is the correction. Note it on the Commissions page help line. *Fix round* (one sentence).
- **m5:** The fee trigger runs inside `payment_effects`' `exception when others` block (`20261014070602_invoices_run.sql:349-353`).
  - Failure: any error in `commission_from_fee` (for example inside `engine_emit`) rolls back the fee's move to paid. The invoice is paid but the fee stays "invoiced", with only a server warning.
  - It is unlikely and reversible by hand. *Accept;* add to the release notes.
- **m6:** `partner.commission_earned` emits with the deal's contact (the referred business owner).
  - Failure: an owner builds "A partner earns a commission → Send email", and the email goes to the referred business, telling them a partner earned a commission on them.
  - This is the same as `referral.received`, but more surprising for money. *Carry → Task 92:* change the picker's "does" text to "…the deal's contact is the business that was referred", or warn when a customer-facing send follows this trigger.
- **m7:** The Commissions gate sentence names `p.partner_users[0]?.email` (`commissions/page.tsx:170`) with no embedded order, while SQL uses the lowest id. They differ only when a partner has two sign-in people. *Carry → Task 92.*
- **m8:** The `?paid=` status line looks only in the newest 50 payouts by `paid_on` (`commissions/page.tsx:68`). A payout backdated past them records fine but shows no confirmation. *Carry → Task 92.*

## Rulings asked for

- **Concern 3** (a partner with only approved reversals, net below zero, cannot be paid): **Accept.** Netting is correct accounting, and the page says so. After I1/I2, staff can settle by adjustment. If a partner leaves while owing, recording a repayment is a later need. *Carry → Task 92 if it comes up.*
- **Concern 4** (Commissions loads at most 500 open lines and 50 payouts; the year total is a separate query): **Accept** at today's volume. Payout totals stay correct because the SQL sums the ids sent. The one place the cap shows a wrong total is m1, which is in the fix round.
- **Deviations 1–8: Accept.**
  - 1: paid only (EN182).
  - 2: no amount in the event (EN10).
  - 3: no pack template.
  - 4: the program rate plus a per-partner rate, which the spec has said since before the code.
  - 5: TIN required (needed for the 1099; already in the accountant packet with concern 6).
  - 6: only the current commission template counts. This settles re-review-2 Minor 2, and a revised agreement is a fair reason to re-sign.
  - 7: partners see cancelled lines but never the reference.
  - 8: one Commissions page.

## Fix round 1 list

1. **I1 (EN215):** `payout_void` with a reason. Lines go back to approved, the payout is kept as voided and left out of every "paid" total, the year-end CSV and the partner's page, and the void is audited. Tests: the invariant, the 42501 set, and a partner's paid-this-year total after a void.
2. **I2 (EN215):** a catch-up line for an already-paid fee (shared amount function with the trigger) and a manual ± adjustment with a staff-only reason. Never for an Earns commission = No partner (PD010). Both audited. The partner sees "Adjustment" and the amount only. Extend the pgTAP key test.
3. **I3:** confirm and reason on "Cancel line", and a cancelled line no longer blocks a catch-up.
4. **m1:** the partner card's owed total from all open lines.
5. **m3:** 42501 tests for `commission_rule_clear` and `commission_line_void`.
6. **m4:** one help sentence on Commissions saying how to correct a changed or partly refunded fee (void the fee, or add an adjustment).
7. **m2:** screenshots `staff-commissions-ready-390`, `partner-earnings-empty-390`, and the new void/adjustment states at 1440 and 390.

**Carry → Task 92:** m6, m7, m8. **Accept:** m5 (add to the release notes), concerns 3 and 4, deviations 1–8. **Carry unchanged:** concern 5 (push 233331 after 215625); concern 6 → lawyer/accountant packet (EN215).
