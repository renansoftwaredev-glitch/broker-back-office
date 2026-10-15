# Task 94d re-review 1: fix round 1

Reviewer, 2026-10-14. Lane 2, `feat/lane2d`: commits d069cafd and c4964013, on a80d237a. This was a read-only review. I read `task-94d-fix-1-report.md`, `task-94d-fix-1-package.diff`, the new migration `20261015002441_partner_commissions_fixes.sql`, and the screenshots for cancel and void at 390 px. I ran no tests.

## Verdict: Changes needed

Items 1–7 are fixed, and nothing else broke. One Important finding remains, R1: report deviation 5, which the coordinator asked about as "deviation 3". When a payout is voided after its fee was voided, the remedy the report gives staff (cancel the line) is right in only one of three cases, and the app gives no hint which case applies. The fix is a few lines in `payout_void`.

## Checks

| Item | Result |
|---|---|
| 1. I1 payout void | **Pass.** The money check comes first, and an unknown payout or another client's payout gets 42501 (`20261015002441:225-229`). It locks the partner, then the payout `for update` (`:230-231`), the same order as `payout_record`. **Void vs. a new payout of the same lines:** both take the partner lock first, so they run one after the other. If the void goes first, the lines are approved and a new payout of the same ids passes the count and sum checks. If the payout goes first, the lines are still `paid`, so it is refused. **Void twice:** the second call waits on the partner lock, re-reads `voided_at`, and gets 22023 "already voided" (tested). **Invariant:** `payouts_void_check` holds; the lines get `approved` with `payout_id` null, so `commission_lines_paid_check` holds; and "a payout not voided has total = its lines" is tested. **Left out of every paid total:** `partner_earnings_read` reads `paid` (`voided_at is null`) for both the year total and the list (`:264-280`). Also excluded: the Commissions "Paid in" figure, the year-end CSV (`year-end/route.ts:21`) and the partner card. The partner sees the lines as Approved again and never sees the payout (deviation 4, accepted). The void is audited (`voided_at`, `~void_reason`). |
| 2. I2 catch-up and adjustment | **Pass.** `private.commission_amount` (`:58-65`) is now the only formula, used by both the trigger (`:86`) and the catch-up (`:174`). **No doubled line:** the unique index (`:32`, live earned lines only) is the guard. Two concurrent catch-ups also wait on the partner lock (`:157`); the second hits the conflict and gets "already has a commission line". **Catch-up vs. trigger:** a catch-up needs a fee that is already committed as paid, and the trigger fires only in the transaction that moves the fee to paid, so whichever runs second meets the index. The trigger skips silently; the catch-up raises 22023. **Adjustment signs:** not zero, within ±1e11, and a note is required (`:24-28`, `:205`). `referral_id` is null only for adjustments (`commission_lines_referral_check`). **PD010:** both refuse a No partner (`:161`, `:202`), tested. **Partner keys:** unchanged (tested). An adjustment has `business` null, and `lineName` shows "Adjustment". No note or void reason reaches the partner, on the page or in the CSV. |
| 3. I3 cancel with a reason | **Pass.** The reason is required in SQL (`:130`) and in zod. The confirm names the partner, the business and the amount. Focus moves to the field, and "Keep it" puts focus back on the button. Cancelled lines are left out of the earned index, so a catch-up works after a cancel (tested). |
| 4. m1 owed total | **Pass.** It is now a separate query over every open line. |
| 5. m3 42501 tests | **Pass.** `commission_rule_clear` and `commission_line_void` are tested, plus the three new definers, each as a member without the grant, another agency's owner, and an unknown id. |
| 6. m4 help sentence | **Pass.** It sits under To approve. |
| 7. m2 screenshots | **Pass.** `staff-commissions-ready-390`, `partner-earnings-empty-390`, and cancel, catch-up and void at 1440 and 390. The confirm forms fit at 390 px with no overflow. |
| 42501 first everywhere | **Pass.** `require_money` is the first statement in `commission_line_void`, `commission_line_catch_up`, `commission_line_adjust` and `payout_void`. P0002 in `adjust` is reachable only by a money holder of that client, the same as `payout_record`. |
| Newest bodies, grants, no overloads | **Pass.** `commission_from_fee` and `partner_earnings_read` are rebuilt from their 233331 bodies. `commission_line_void(bigint, bigint)` is dropped before the 3-argument version is created, and the pgTAP signature registry was updated. Grants are restated: staff definers go to authenticated only, `partner_earnings_read` to service_role only, and `commission_amount` and `commission_from_fee` are revoked from everyone. Every function has `search_path = ''`. send_gate, call_record and health_check are not touched. |
| Audit and sensitive text | **Pass.** `audit_money` records `~note`, `~void_reason` and `voided_at`. All three new text columns go through `reject_sensitive` (tested with CR020). |

## Findings

### Critical
None.

### Important

**R1: voiding a payout after its fee was voided puts the earned line back to Approved. The right net depends on the reversal's state, and the report's remedy is wrong in two of three cases.**
- Where: `20261015002441_partner_commissions_fixes.sql:238` (all lines go back to approved, unconditionally), and report deviation 5 ("Staff can cancel the line").
- Setup: line L (+$250) is paid in payout P1. The fee is voided, so the trigger adds reversal R (−$250). Then P1 is voided (the check bounced). The partner was never paid, and the fee was refunded, so the truth is that **L should net to $0**.

| R's state when P1 is voided | What the app has after the void | What staff are told to do | Result |
|---|---|---|---|
| (a) R pending or approved | L approved +$250 and R −$250, net $0 | cancel L | R still takes off $250, so the partner is **under-paid by $250**. Even without a cancel, L and R alone total $0, and `payout_record` refuses a total below 1, so both lines sit open for good. If R is still pending, "Ready to pay" offers L alone for $250, and an **over-payment** follows until R is approved. |
| (b) R already paid in a later payout P2 (R took $250 off P2) | L approved +$250, which correctly gives back what R took | cancel L | the partner is **under-paid by $250** |
| (c) R cancelled ("We forgive the amount", the tested path) | L approved | cancel L | correct |

- The app shows staff none of this: the line just reads Approved for a business whose fee is void.
- Fix, inside `payout_void`, after the lines are locked. Use a statement that runs after the update, so a reversal committed by a concurrent fee void is seen. For each returned **earned** line whose deal fee is `void`:
  - If its reversal is `paid`, L stays `approved`. That is case (b): it repays the deduction.
  - Otherwise, set L to `void` with "The fee was voided.", and void an unpaid reversal (pending or approved) the same way. That covers cases (a) and (c).
- Tests: pgTAP for (a), (b) and (c), each ending with the partner's net owed equal to the truth. Then remove the "cancel the line" advice from the report and spec.
- **Concurrency:** if the fee void commits before `payout_void`, the reversal is present and the new rule applies. If `payout_void` commits first, L is approved and the trigger's approved branch voids it with no reversal, which is already correct.

### Minor

- **n1:** After a void, the `?paid=` banner still says "Payout of $250.00 to Northgate Growth recorded." The page keeps the query string after `router.refresh()` (`commissions/page.tsx:79, :101-103`; seen in `staff-commissions-void-390`). Fix: show the banner only when `justPaid.voided_at` is null. *Fix round 2* (one condition).
- **n2:** "Paid fees with no commission line" (`commissions/page.tsx:85`) keeps listing a referral whose line staff cancelled on purpose (for example "Wrong partner"), with "Add the line", and it never clears. *Carry → Task 92:* show the cancel reason there, or leave out referrals whose last line was cancelled by staff.
- **n3:** That list's inputs are capped at 1,000 referrals and 1,000 paid fees (`:63-64`), with no "more" note. *Accept* at today's volume; add it to Task 92's list of caps.

## Deviations

- **1: catch-up is an `earned` line.** Accept; the trigger stays idempotent because a fee becomes paid only once.
- **2: no event for a catch-up.** Accept.
- **3: partners see an adjustment's status.** Accept.
- **4: voided payouts are hidden from the partner.** Accept.
- **5:** see R1.

The report's concerns 1–2 (unit timeout under load, a stale `.next` cache) are environmental: accept. Concern 3 (release order 233331 → 002441 after 215625, plus the m5 release note): carry unchanged.

## Fix round 2 list

1. **R1:** in `payout_void`, an earned line whose fee is void goes back to approved only if its reversal is paid; otherwise void it (and any unpaid reversal) with "The fee was voided.". pgTAP for cases (a), (b) and (c), checking net owed. Drop the "cancel the line" advice from the report and spec.
2. **n1:** hide the "recorded" banner for a voided payout.

**Carry → Task 92:** n2, plus the earlier m6, m7 and m8. **Accept:** n3, deviations 1–4, and concerns 1–2.
