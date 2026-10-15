# Task 94d re-review 2: fix round 2

Reviewer, 2026-10-14. Lane 2, `feat/lane2d`: commit 11751e8a on c4964013. This was a read-only review. I read `task-94d-fix-2-report.md`, `task-94d-fix-2-package.diff` and `20261015010438_partner_payout_void_fee.sql`. I ran no tests.

## Verdict: Approved

R1 and n1 are fixed. When a payout is voided, any line whose fee was voided is now settled in SQL, and the partner's open lines net to what is truly owed in all three cases. Nothing else changed.

## Checks

| Check | Result |
|---|---|
| R1 case (a): reversal unpaid | **Pass.** `20261015010438:36-46`. An earned line returned from the payout, whose fee is `void`, with no paid reversal: the line and its pending or approved reversal are set to `void` with "The fee was voided.". The net is $0. pgTAP covers Deal 6 (both lines void, nothing open). |
| R1 case (b): reversal paid in a later payout | **Pass.** The `not exists … status = 'paid'` check (`:40-41`) keeps the line approved, which gives back the $300.00 the reversal took off the later payout. pgTAP covers Deal 7 (approved/paid, $300.00 open). |
| R1 case (c): reversal cancelled | **Pass.** The line is voided. The reversal is already `void`, so it is outside the `status in ('pending', 'approved')` filter and keeps "We forgive the amount". pgTAP covers Deal 8. |
| Net owed and invariant | **Pass.** pgTAP checks that `owed_cents` equals the open lines, and that every payout not voided equals its lines. The fix 1 Deal 4 tests were updated to case (c), and the owed total is $250.00. |
| Later voids in a chain | **Pass.** I traced this one; there is no test for it. Case (b), then the later payout P2 is voided too: R goes back to approved, so L +$300, R −$300 and the +$400 adjustment are open, and $400 is owed. That is the truth (both checks bounced, the fee was refunded, the bonus stands). In the reverse order (P2 voided, then P1), R is approved when P1 is voided, so L and R are both voided, and $400 is owed. Both orders agree. |
| Concurrency note still holds | **Pass.** The R1 select is a separate statement after the update (`:32-35`), so under READ COMMITTED it sees a fee void and a reversal that committed first. **The fee void locks L first:** the trigger takes `for update` on L, and the payout's `update … where payout_id = p` waits, then re-checks the row and updates it. The next select sees the void fee and the pending R, and voids both. **The payout void commits first:** the trigger's `select … status <> 'void' for update` re-reads L as `approved` and voids it, with no reversal. Both orders end at the same net. |
| Newest body, grants, no overload | **Pass.** It is the 20261015002441 body plus the R1 block. It still runs `require_money` first, then 42501 for an unknown payout, the partner lock, the payout lock, the reason check, and the voided-once check. It uses `create or replace` with the same `(bigint, bigint, text)` signature, so there is no overload. Grants are restated: revoked from public, anon and service_role, granted to authenticated. `search_path = ''`. |
| Audit | **Pass.** The extra line updates go through the existing `audit_money` trigger (status and `~void_reason`). |
| n1 | **Pass.** `commissions/page.tsx:79`: `justPaid` leaves voided payouts out. The e2e test checks that the banner is gone after the void. |

## Findings

### Critical
None.

### Important
None.

### Minor
- **o1:** After the chained void described above, both L (+$300) and R (−$300) stay open on a fee that was voided. The net is right, but staff and the partner see two lines that cancel out. This is cosmetic. *Carry → Task 92*, together with n2. One option: when a reversal returns from a voided payout and its earned line is open, void both.

## Carries

- **Task 92:** o1, n2, m6, m7, m8.
- **Accepted:** n3.
- **Release order:** 233331 → 002441 → 010438, after 215625, plus the m5 release note.
- **Lawyer/accountant packet:** the 1099 rules.

Task 94d is approved for the lane-2 merge.
