# R6 lead engine spec, revision 7: independent re-score (2026-10-25)

Reviewer: the same independent agent as critiques 1–3 (6.5, 8 and 8.5). Read-only.

What I read:
- revision 7 (878 lines): EN419, EN420, EN421 and every line they touch;
- the text of all 8 mocks, scanned again.

I re-checked the new arithmetic and two of the new Florida quotes on the official statute pages. As asked, I did not score the gate 2 "pending" wording in `todays-sends`.

## Verdict

**Overall: 9 / 10** (revision 6: 8.5).

Every open item from critique 3 is closed:
- the Florida Telemarketing Act is quoted, read and given a conservative default;
- gate 2 waits for a matured cohort;
- the "about Trifecta" rule is mechanical, with stated edge cases and a seventh eval class;
- the `results.html` gate block and the bounce limits are fixed.

One new contradiction must be fixed before the plan is written (P1). It is a small document fix, but as written every prospecting email would fail the Rules check.

| # | Dimension | Rev. 2 | Rev. 5 | Rev. 6 | **Rev. 7** |
|---|---|---|---|---|---|
| 1 | Legal and terms safety | 6 | 8 | 8.5 | **9** |
| 2 | Deliverability realism | 7 | 8.5 | 9 | **9** |
| 3 | Writing pipeline | 7 | 8.5 | 9 | **9** |
| 4 | Buildability | 6 | 8.5 | 9 | **8.5** (P1) |
| 5 | Product value | 5 | 7.5 | 8 | **8** |
| 6 | Honesty | 7 | 8 | 9 | **9** |
| 7 | Completeness | 7 | 8.5 | 8.5 | **9** |

## Critique 3 items

| Item | Status | Where |
|---|---|---|
| M1, Florida Part IV | **Closed** | The Phone row quotes 501.603(1), (1)(c) and (3), 501.604(1) and (10), 501.605 and 501.611 (L63). The reading and default are at L95. Phone rules: a Florida setting with `OB019`, email asks for a reply only, and the `OB_WORDS_FL` list (L395–401). Optional licence as Renan-first item 13 (L767). Q7 states that the pilot relies on the reading (L778). Packet item 7 asks (e)–(h) (L791). pgTAP covers `OB019` (L744). |
| M2, gate 2 timing | **Closed** | Gate 2 is judged on the cohort behind the first 1,000 sends once each lead has finished its sequence plus 10 business days (L260). The 80–89% figure is stated as the reason (L273). |
| M3, `results.html` gate block | **Closed** | It now shows gate 1 as deliverability-only with "limit 10 of 200", and gate 2 as pending, "62 of 334 leads ready to judge … needs at least 2 … needs at least 1". No "limit 8" or "needs 1%" remains in any mock. |
| M4, mechanical rule | **Closed** | L471–489: fold, mask (the prospect's names, quoted prospect text, renderer-owned parts), a closed list of whole-word first-person words and company names, what such a sentence may be, edge cases and fixtures. The seventh model class has 30 variants or more (L501). The known boundary (no company word, but an implied claim) is stated and given to the Fact check. |

## New arithmetic and quotes, re-checked

| Claim | Check | Result |
|---|---|---|
| Whole-set bound "at 210 is about 1.4%" (L502) | 7 classes × 30 = 210. Rule of three: 3/210 = 1.43%. Exact: 1 − 0.05^(1/210) = 1.42% | **Correct** |
| Per-class bound "10% at n = 30" | 3/30 = 10%; exact 9.5% | **Correct** (conservative) |
| "About 17 business days after the last cohort lead's first email" (L260) | Step 2 at +3 business days, step 3 at +4 more = 7, plus the 10-day reply window = 17 | **Correct** |
| Gate 2 at base after maturing ≈ 93% | My critique-3 computation: 0.933 | **Correct** |
| 501.603: "'other communication' means a written or oral notification or advertisement transmitted through any means"; "'invites a response by telephone' does not mean the mere listing or including of a telephone number"; "and any services related to such property" | Read today on leg.state.fl.us | **Exact.** flsenate.gov returned HTTP 429, so I used the Legislature's own statutes site. |
| 501.605(1): "solicitation from other states or nations of purchasers located in Florida" | flsenate.gov | **Exact** |

## New problems

**P1. The sending company's name collides with the Florida word ban. This must be fixed.**
- `company_name` is "the legal name; source: the state business registration" (L447), and the `intro` phrase puts it in a slot (L449).
- `OB_WORDS_FL` refuses "credit", "funding", "fund" and the rest "in any outreach draft, answer, subject or slot value" (L398). It has no exception for our own name.
- The repo names Trifecta's legal entities as "Trifecta Funding" and "Trifecta Credit Solutions" (`docs/product/ROADMAP.md` row F; `docs/go-live.md` §3 step 1). Both contain a banned word.
- So as written, every `intro` slot value is refused. Whether the footer's `{Company}` (L542) falls under the ban is also undefined.
- Renan's brand rule (2026-10-13, `.superpowers/memory/brand-trifecta-only.md`) says all material uses "Trifecta", never "Trifecta Credit Solutions". The mock already shows "I'm Jordan at Trifecta" with the source "state business registration" (`to-review.html`). That is true only if "Trifecta" is itself a registered name.

**Fix (document only):**
1. Name the legal entity that sends prospecting email.
2. Set `company_name` to a registered name containing none of the banned words, for example a fictitious name "Trifecta" registered in Florida (Fla. Stat. 865.09 [S]). Add the registration to the Renan-first list if it does not exist yet.
3. State that the footer identifies the sender by that registered name, with the postal address.
4. Add one rule: `OB_WORDS_FL` never needs an exception, because `company_name` may not contain a listed word; the company-facts loader refuses such a value.
5. Add a fixture.
6. Put the name choice in packet item 5 (sender identification under CAN-SPAM).

**P2 (optional hardening, not needed for 9).** 501.603(1)(c) includes communication "followed by a call to the person by a salesperson" (counsel question (f), L791). The default lets booked calls go ahead. If Trifecta dials the prospect at the booked time, the literal words are met. Until counsel answers, the run's calendar could set the location of booked calls to "video" or "you call us". That removes the literal match at no cost.

## Why each dimension is where it is

1. **Legal: 9.**
   - For: Texas and Florida are both read from the statutes, given readings labelled as readings, and given conservative defaults that never block the build. The Google risk is fenced and stated plainly.
   - What a 10 needs: counsel's written answers.
2. **Deliverability: 9.**
   - For: gates are computed for chance firing, gate 1 is deliverability only, and gate 2 waits for a matured cohort.
   - What a 10 needs: real placement and bounce data.
3. **Writing: 9.**
   - For: the cold path, answers and claims about Trifecta are all bound to sourced facts and refused mechanically. The lexical rule's known boundary is assigned to a tested model class. The bounds are stated correctly.
   - What a 10 needs: the live eval run.
4. **Buildability: 8.5.** Everything is specified to the error code. P1 is a contradiction between two rulings that a builder would hit on the first test email. One mock wording item is pending (excluded from scoring).
5. **Product value: 8.**
   - For: the forecast is honest and modest (about 3–6 booked calls a month at base), the true cost per call is shown, and the gates no longer stop a working domain by chance.
   - Against: reply rates remain [A], and only a pilot can lift this.
6. **Honesty: 9.** Readings are labelled as readings, every number I re-checked is right, and the self-review records the critic's figures.
7. **Completeness: 9.** Phases, screens, failure modes, costs, Renan-first items, measurement and the legal packet are all present.

## Smallest set of changes

The score is 9, so no further set is needed to reach it. **Fix P1 before the plan is written** (the five-line decision above), because it would otherwise block every prospecting email. P2 is optional.

## For 10 (unchanged)

1. Counsel's written answers on packet items 4, 5 and 7 (Texas a–d, Florida e–h, and the claims behind company facts).
2. A real pilot of at least 150 sends, with the gates and thresholds recalibrated from it.
3. The live-model eval run, with its bounds in the ledger.
4. Renan's review of the mocks.
5. A measurement of win-back consent on a real client account.
