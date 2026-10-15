# Task 94d fix round 2 report (task-94d-re-review-1.md: R1, n1)

**Status: DONE**

Lane 2, branch `feat/lane2d`, on top of c4964013. Not pushed.

| Commit | Subject (short) |
|---|---|
| 11751e8a | fix(db): voiding a payout settles a line whose fee was voided, and no "recorded" banner for a voided payout (R1, n1) |

## What changed

### R1: `20261015010438_partner_payout_void_fee.sql`
- Made with `npx supabase migration new`.
- `payout_void` is re-created from its newest body (20261015002441). The signature is unchanged (no overload), and the grants are restated (authenticated only).
- **New rule.** After the lines are locked and put back to approved, it checks each returned **earned** line whose deal fee is `void`:
  - If that line's reversal was **paid** in a later payout (case b), the line stays approved. It gives back what the reversal took off.
  - Otherwise, the line is cancelled with "The fee was voided.". Any unpaid reversal (pending or approved) for the same referral is cancelled the same way (cases a and c).
  - A reversal that staff already cancelled keeps its own reason.
- **Concurrency.** The rule runs after the line update, so a reversal made by a fee void that committed first is seen. A fee void that commits after finds the line approved, and its trigger cancels the line itself, with no reversal.
- **Why this is right.** The partner was never paid by the voided payout, and the fee was refunded. So the open lines now add up to what is truly owed, with nothing for staff to do by hand.
- The "cancel the line" advice is removed:
  - The 94d fix 1 report's deviation 5 now points to this report.
  - Spec §11.5 gains a line saying `payout_void` settles these lines itself.

### n1
- `commissions/page.tsx`: the `?paid=` banner shows only when that payout is not voided.

## Tests
**pgTAP (`partner_commissions.test.sql`, 124 → 135).** The new setup is three fresh referrals for Deals 6–8. Each fee is paid ($300.00 lines) and the three lines are paid in one payout P. Then each fee is voided, which makes three reversals:
- (a) Deal 6's reversal is approved.
- (b) Deal 7's reversal is paid in a later payout, together with a +$400.00 adjustment ($100.00 net).
- (c) Deal 8's reversal is cancelled.

The tests then check, in this order:
- Before P is voided, the open lines of Deals 6–8 add up to −$300.00 (the approved reversal of Deal 6).
- P is voided.
- (a) The line and its reversal are cancelled with "The fee was voided.", and nothing is owed.
- (b) The line is approved and the reversal stays paid, so +$300.00 is owed.
- (c) The line is cancelled, the reversal keeps "We forgive the amount", and nothing is owed.
- P stays, voided.
- The partner's owed total equals their open lines.
- Every payout that is not voided still equals its lines.

**Fix 1 tests updated.** Their earlier Deal 4 path is case (c), so three fix 1 tests now expect the new behaviour:
- The voided payout returns Deal 1 as approved and Deal 4 as cancelled.
- The partner is owed $250.00 (Deal 1 only), not $550.00.
- Deal 4 cannot be cancelled again, and its reason reads "The fee was voided.".

**Seen failing first:** before the migration, three tests failed. In (a) the lines were `earned:approved`/`reversal:approved`; (a)'s owed total was $0.00 only by chance. In (c) the line was `earned:approved` and $300.00 was owed.

**e2e:** after "Void the payout", the "Payout of $250.00 … recorded." banner is gone (n1).

| Gate | Result |
|---|---|
| `npm run test:db` | 107 files, **5393** tests, PASS |
| Unit | 211 files, **5044** tests, all passed (default timeout this time) |
| `npm run test:int` | 56 files, **535** tests, all passed |
| typecheck | clean |
| lint | 0 errors. 1 warning, in the untracked ledger mock `partners.mjs` |
| `npm run build` | OK |
| `gen:types` | no diff (same signature) |
| e2e partners + signing ×4 + design | **62/62** passed |
| `npm run demo:reset` | done at the end |

The screenshots in `design/built/94d/` were refreshed from this run. No new screen was added.

## Deviations
None.

## Concerns
1. **Release order for staging:** push 233331, then 002441, then 010438, after 215625. Add the m5 release note (from the 94d review) as before.
2. **Carried unchanged:**
   - n2 (a referral whose line was cancelled on purpose stays listed in "Paid fees with no commission line"), m6, m7, m8 → Task 92.
   - n3 (the 1,000-row caps): accepted.
   - The 1099 rules → lawyer/accountant packet.

## Final message

Status: DONE

Commit on feat/lane2d: 11751e8a (after c4964013). Not pushed.

Tests:
- test:db 5393/107 PASS (partner_commissions grew from 124 to 135, with cases a, b and c and their net owed)
- unit 5044/211; int 535/56
- typecheck clean; lint 0 errors; build OK; gen:types no diff
- e2e partners + signing ×4 + design 62/62; demo:reset done

Concerns:
- Staging: push 233331 → 002441 → 010438 after 215625, plus the m5 release note.
- n2, m6, m7, m8 → Task 92; the 1099 rules → lawyer/accountant packet.
