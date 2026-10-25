# R6 lead engine spec, revision 6: independent re-score (2026-10-25)

Reviewer: the same independent agent as critiques 1 (revision 2, 6.5/10) and 2 (revision 5, 8/10). Read-only.

What I read:
- the revision 6 spec (842 lines): every section revision 6 touched, plus the Data, Testing and self-review sections;
- the text of all 8 mocks, scanned again for stale content.

I did not score against the three display items still being finished: the gate wording in `todays-sends`, and the intro condition in `to-review` and `leads`. Line numbers ("L123") refer to revision 6.

## Verdict

**Overall: 8.5 / 10.** The spec scores itself 9 and predicts 8.5.

Every item I left open in critique 2 is closed, and the new Poisson table is arithmetically exact (below). Two things keep it from 9:
1. **The Florida-only pilot rests on a Florida statute the spec has not read.** Moving the pilot out of Texas made Florida carry all of it, and Florida has its own telemarketing licensing law. It has the same "an email followed by a call" structure as Texas ch. 302, and a $1,500 licence plus $50,000 security.
2. **Gate 2's 93% assumes every lead behind the first 1,000 sends has had time to reply and book.** If the gate is checked at the moment of the 1,000th send, the pass rate at base falls to about 80–89%.

| # | Dimension | Rev. 2 | Rev. 5 | **Rev. 6** |
|---|---|---|---|---|
| 1 | Legal and terms safety | 6 | 8 | **8.5** |
| 2 | Deliverability realism | 7 | 8.5 | **9** |
| 3 | Writing pipeline | 7 | 8.5 | **9** |
| 4 | Buildability | 6 | 8.5 | **9** |
| 5 | Product value | 5 | 7.5 | **8** |
| 6 | Honesty | 7 | 8 | **9** |
| 7 | Completeness | 7 | 8.5 | **8.5** |

## Critique 2 items

| Item | Status | Where |
|---|---|---|
| Item 4 / N1, Texas ch. 302 | **Closed** | The purchaser-response sentence is quoted, and the email reading is labelled a counsel question (L64, L93). The Texas setting is off by default and refuses with `OB017` and `OB016` (L388–392). Registration is required before Texas runs (Renan-first item 12, L738). The pilot is Florida-only (Q7, L749). Packet item 7 asks (a)–(d) (L762). The packet and L389 agree that Texas test calls are off too. |
| Item 6 / N2, gates | **Closed** (one timing refinement, M2) | Gate 1 is deliverability only (L257). Gate 2 is "≥ 2 positive and ≥ 1 booked" (L258). The Poisson table and method are at L262–271. The strength-4 fallback is costed at 24 person-hours (L283). |
| Item 6 / N6, person time in the cost per booked call | **Closed** | L287–299, with an owner-set rate (default $25 [A]). `results.html` shows both figures ($11.65 and $121.65), and its arithmetic is right. |
| Item 14 / N3, stale mocks | **Mostly closed** | The listed items are gone from `new-run`, `leads`, `lead-drawer` and `results`: no OpenStreetMap source, no website-search cost or row, no "board we don't bring in yet". `new-run` now shows "Dallas, TX: Unavailable: Texas needs registration first". One unlisted item remains (M3). |
| N4, answers to positive replies | **Closed** | Screen decision 7 (L662): free sentences follow the draft rule, and a failure blocks the send. There is a fixture for the invented-number answer (L473). |
| N5, phrase truth | **Closed** | Company facts with source, confirmer and expiry (L440). `intro` and `intro_local` are written out, and each is offered only when its fact exists (L442–445). Offers need an `offers:` fact (L444). Packet item 5 covers them (L760). There is one small implementation gap (M4). |
| N7, small items | **Closed** | The self-review's cost figures are corrected (L782). `place_records` is readable only by Trifecta's own account (L694, L707, `OB018`, pgTAP at L716). |

## The Poisson table, recomputed

I recomputed every figure independently (Poisson for positive replies; each positive books with probability p; 1,000 sends ÷ 2.8 = 357.1 leads):

| Row | Spec | Mine |
|---|---|---|
| Base expectations | 5.7 positive, 2.9 booked | 5.71 and 2.86 |
| Gate 2 now, base (λ 5.71, p 0.5) | about 93% | **0.933** |
| Gate 2 now, low rates (0.6% positive, p 0.4; λ 2.14) | about 47% | **0.475** |
| "A third of base passes about half the time" | — | **0.472** |
| Revision 4's gate 1 (≥ 2 positive; 70–130 leads, λ 1.12–2.08) | 30–62% | **0.308–0.615** |
| Revision 4's gate 2 (≥ 4 positive and ≥ 2 booked) | about 71% | **0.714** |
| Gate 1 bounces (≤ 10 of 200 at 3%) | about 96% | **0.960** binomial, 0.957 Poisson |

The surrounding arithmetic is also right:
- person hours: 35 and 65 min × 22 days = 12.8 and 23.8;
- money plus person time: $121, $105 and $115–$129;
- the fallback: 71 leads × 20 min ≈ 24 hours.

## New problems

**M1. Florida's telemarketing licensing law has not been read, and the pilot is all Florida.** Today I read Florida Statutes ch. 501 Part IV (the Florida Telemarketing Act):
- **501.603(1):** a "commercial telephone solicitation" includes, besides an unsolicited call, "Other communication with a person … which represents a price, quality, or availability of consumer goods or services and which invites a response by telephone or which is followed by a call to the person by a salesperson".
- **501.603(3):** "consumer goods or services" covers property "normally used for personal, family, or household purposes" **"or any property of any nature which is solicited for the purpose of providing a profit or investment opportunity"**.
- **501.605:** a commercial telephone seller must be licensed "Before doing business in this state". The fee is "$1,500" (501.605(5)(b)), plus security of "a minimum of $50,000" (501.611(2)).
- **501.604(10):** the business-to-business exemption is narrow. It needs 3 years under the same name and 50% repeat sales to existing businesses, or a buyer who resells or manufactures. 501.604(1) exempts an "isolated transaction".

My reading, for counsel: Trifecta sells business services, so it is probably outside "consumer goods or services". The second limb ("profit or investment opportunity") and the email-then-call structure are exactly the questions the spec settled for Texas but has not asked for Florida. The spec cites only 501.059 (L62). For an all-Florida pilot whose booked calls and Phone first fallback are phone calls, this needs:
- a row in "Phone";
- a written reading;
- a default;
- an entry in packet item 7.

**M2. Gate 2 is computed as if every lead behind the 1,000 sends has matured.**
- At the 1,000th send, leads contacted in the last week or two have not finished their 3-step sequence, and bookings lag replies.
- If only 75–85% of those leads have matured, a base-rate domain passes gate 2 about **85–89%** of the time. With booking also lagging (p 0.4), it passes about **80%** (my computation).
- **Fix:** check gate 2 once the leads behind the first 1,000 sends have finished their sequences plus a reply window (for example 10 business days [A]), or count only matured leads. Then the 93% holds.

**M3. The pilot-gates block in `results.html` still shows revision 4's gates.** It is not one of the three items excluded and not in Screen decision 15's list:
- Gate 1 judges "positive replies", with a bounce "limit 8" and "Next 200 sends use strength 4 only".
- Gate 2 shows "needs 1%" and "needs 2" booked.
- A "Gate 1 failed twice … then 9 in the 200 at strength 4" state remains.

The spec's gate 1 is ≤ 10 bounces of 200 with no reply test (L257), and gate 2 is ≥ 2 positive and ≥ 1 booked (L258). The rule at L670 ("the build follows the spec where any remain") contains the risk, but the item should be listed or fixed. It may belong to the gate-wording fix now under way in `todays-sends`.

**M4. The EN418 "about Trifecta" rule needs a mechanical definition** (L450). A pure-TS check cannot judge what a sentence is "about". The rule should be written as a test code can run. For example: a sentence whose subject is "we", "our", "us" or the company's name must be a claim phrase backed by a company fact, or a fact sentence bound to one. The model layer's six classes (L474) should also gain a seventh: "a claim about Trifecta not in its company facts", with 30 variants. Today, a claim such as "Many Tampa contractors already use our booking" (no number) depends on an undefined code rule and an untested model class.

## Why each dimension is where it is

1. **Legal: 8.5.**
   - For: Texas is now handled carefully and conservatively; the Google risk is fenced and stated plainly; the phone rules, licences and data terms are verified.
   - Against: M1 is a real gap in the state that now carries the whole pilot.
2. **Deliverability: 9.**
   - For: gate 1 is deliverability-only with a computed 4% chance of firing by accident; thresholds are counts; the seed and warm-up plans are honest.
   - Against: placement is still unmeasured, as it must be until mail is sent.
3. **Writing: 9.** The cold path, the answer path and claims about Trifecta are all bound to sourced facts, and a failure blocks the send. M4 is a precision gap, not a design gap.
4. **Buildability: 9.**
   - For: tasks, sizes, lanes, owners, settings, error codes `OB001`–`OB018` and the tests are all specified, and the spec wins over the mocks by rule.
   - Against: M3 and M4 are small.
5. **Product value: 8.**
   - For: the forecast is honest and modest (about 3–6 booked calls a month at base); the gates no longer stop a working domain by chance; the true cost per call (about $105–$121 with person time) is shown.
   - Against: reply rates remain [A], and M2 slightly overstates gate 2's pass rate.
6. **Honesty: 9.**
   - For: readings are labelled as readings, the arithmetic checks out, and the self-score anticipates this review.
   - Against: M1 is an omission, not a misstatement.
7. **Completeness: 8.5.** Held back by M1 and M3.

## Smallest set of changes to reach 9 (document only)

1. **Florida telemarketing (M1).**
   - Add a "Phone" row for ch. 501 Part IV, quoting 501.603(1) and (3), 501.604(1) and (10), 501.605 ($1,500) and 501.611 ($50,000).
   - Write the reading: business services, probably not "consumer goods or services"; the "profit or investment opportunity" limb and the email-then-call structure are open.
   - Set a default. For example:
     - the Florida email pilot proceeds, and offer phrases never mention profit, income or investment (true today: no numbers, no promises);
     - booked discovery calls proceed;
     - Phone first sales calls in Florida wait for counsel, or the spec records why they need not.
   - Add Part IV to packet item 7, and make the Florida pilot's reliance on it explicit in Q7.
2. **Gate 2 timing (M2).** Evaluate gate 2 once the leads behind the first 1,000 sends have finished their sequences plus a reply window [A], or count only matured leads. State that checking at the 1,000th send would pass a base-rate domain only about 80–89% of the time.

These two take the legal, product and completeness scores to 9, 8 and 9, which averages to about 9. Two more items cost minutes and remove the last builder ambiguities:
3. Add the `results.html` pilot-gates block to Screen decision 15's stale list (or fix it with the `todays-sends` wording), and align the mocks' bounce "limit 8" with the spec's "≤ 10 of 200".
4. Define the EN418 rule mechanically (the subject pattern), and add the seventh model-layer class with 30 variants.

## For 10 (unchanged)

1. Counsel's written answers on packet items 4, 5 and 7, now including Texas email-led calls, Florida Part IV and the claims behind company facts.
2. A real pilot of at least 150 sends, with the gates recalibrated from it.
3. The live-model eval, with its bounds in the ledger.
4. Renan's review of the mocks.
5. A measurement of win-back consent on a real client account.
