# R6 lead engine spec, revision 5: independent re-score (2026-10-25)

Reviewer: the same independent agent that wrote `r6-lead-engine-spec-critique.md` (revision 2, 6.5/10). Read-only.

What I read:
- `r6-lead-engine-spec.md` (revision 5, 794 lines);
- `r6-feasibility-sample.md` (all of it);
- `design/mocks/r6/index.md`;
- the text of all 8 mock HTML files;
- the 1440 PNGs of `to-review` and `leads`.

As asked, I did not score against the known stale rows in `results.html`. Line numbers ("L123") refer to revision 5.

## Verdict

**Overall: 8 / 10** (revision 2: 6.5; the spec's own score for revision 5: 8.5).

Revision 5 is a different document. Six things moved it up:
- a real measured sample with intervals;
- Overture as a lawful discovery source;
- the light-audit path decided (EN414);
- a separate outreach tenant;
- phone rules read from the regulations;
- a structured editor with an exact hash, and eight drawn mocks.

Three new problems keep it below 9:
1. **Texas.** The Texas chapter 302 row leaves out the sentence that pulls calls *made in response to* any solicitation into the law. It also treats "email is outside ch. 302" as a fact read today. The first coverage plan sends Texas email that leads to calls.
2. **The reply gates fire too easily.** At the spec's own base rates, gate 1 fails roughly half the time.
3. **The answer path can carry made-up numbers.** Answers to positive replies accept free sentences with no number check, and phrases that make claims about Trifecta are never checked for truth.

| # | Dimension | Rev. 2 | **Rev. 5** |
|---|---|---|---|
| 1 | Legal and terms safety | 6 | **8** |
| 2 | Deliverability realism | 7 | **8.5** |
| 3 | Writing pipeline | 7 | **8.5** |
| 4 | Buildability | 6 | **8.5** |
| 5 | Product value | 5 | **7.5** |
| 6 | Honesty | 7 | **8** |
| 7 | Completeness | 7 | **8.5** |

## The 15 items from critique 1

| # | Item | Status | Where |
|---|---|---|---|
| 1 | Sender-guidelines row and its consequences | **Closed** | The full quotes are at L70–71. "What these mean" is L88–90. Also L451, Q3 (L704), and Apollo §3(d)(iv) and (g)(ii) at L49. |
| 2 | No main-domain sending | **Closed** | Copy and Mark sent are gone (L446). By-hand Send happens in the app (Screen decision 3). See also L17, L459 and safety rule 1. |
| 3 | Tenancy decision | **Closed** | ADR at L392–402; Q2; Renan-first items 1–2. |
| 4 | Phone rules | **Partly closed** | The federal, FTC, Florida and Texas ch. 304 work is done well (L52–63, L357–364), with a phone block, a "Do not call" outcome and a SAN. The Texas ch. 302 reading is incomplete (new problem N1). |
| 5 | Feasibility sample | **Closed** | L155–189 and `r6-feasibility-sample.md`. 200 candidates, intervals, accuracy re-reads and stated limits. Calls and reviews checks were not timed; they stay [A], and the spec says so. |
| 6 | Funnel forecast and pilot gates | **Partly closed** | The forecast, supply, ramp and person time are good (L191–274). The reply gates are not tested for chance firing (N2). Cost per booked call leaves out person time (N6). |
| 7 | Light-audit path to the tiers | **Closed** | EN414 (L376–390): `auto_done`, contract v2, person tiers refuse automatic findings, full audit only on a positive reply, clean-up at L369–372. |
| 8 | Writing pipeline | **Closed** | Structured editor (L429–434), canonical hash with the footer excluded (L414), whole-email pass (L425), offer phrases tied to findings (L411), allowlist (L417), eval sizes and the 3/n bound (L439–440), `claimProblems` scope (L421). New gaps sit next to it (N4, N5). |
| 9 | Contradictions | **Closed in the spec** | Test call 5 min (L177), caps 25, 50 and 100 (L456), one Internal app (L402), Geofabrik in place of public Overpass (L48, L150), CSLB and postal address [R] (L46, L80). The mocks still carry some old text (N3). |
| 10 | Blocks | **Closed** | Free-mail list (L513); Do not contact covers address, domain and phone; paused-mailbox follow-ups (L498, Screen decision 12). |
| 11 | Lawyer packet | **Closed** | L714–726, each item with a default. Item 7 needs the N1 addition. |
| 12 | Deliverability details | **Closed** | 8 seeds including M365 and GoDaddy, and "an alarm" (L481). Counts with chance-firing rates (L483–495). Named warm-up people (L477). The verifier decision with its real reason (L475). |
| 13 | Cost table | **Closed** | L539–558. Nit: the self-review (L743) still says $51 and $97 against the table's $46 and $68. |
| 14 | Mocks | **Closed, with stale text** | 8 screens at 1440 and 390 px, with states. The 6 undrawn screens are listed with their states and will be drawn in the build (L615, L621). Stale text remains in three mocks besides `results.html` (N3). |
| 15 | Dependency graph and owners | **Closed** | Task table with sizes and lanes (L287–309), graph (L311–320), one owner per shared function (L322). The engine changes are named tasks: R6b-2 and R6c-2. |

## Revision 5 claims checked today

I checked these against the official pages today:

| Claim | Page | Result |
|---|---|---|
| Overture: about 88 million places; sources; "known to contain duplicates, a high junk rate, and low property completeness" (L40) | docs.overturemaps.org/guides/places | **Exact.** The page also says joining CDLA data with OSM "may need to carry the Open Database License". This matters only when the OSM backfill arrives. |
| Overture per-source licences (L40, L101) | docs.overturemaps.org/attribution | **Correct.** Places has CDLA Permissive 2.0, Apache 2.0 (Foursquare) and CC0 (AllThePlaces). No Places source is ODbL, and there is no non-commercial or no-marketing limit. |
| Registry fees (L61) | FTC press release, Aug 2026 | **Exact:** $85 an area code, the first five free, $23,425 for all, from October 1, 2026. |
| Workspace Business Starter $7.00 (L75) | workspace.google.com/pricing | **Correct.** The page also shows a 50%-off introductory $3.50 from Nov 8, 2026 for the first 20 users and 12 months. That makes the cost table conservative. |
| Texas ch. 302 (L64, L363, L721) | tcss.legis.texas.gov BC.302 | **Incomplete (N1).** 302.059 and 302.061 are quoted correctly. |

My critique-1 checks still stand for the rows that did not change.

## New problems

**N1. Texas ch. 302 is read too narrowly. This is a legal problem, and it affects the first coverage plan.**
- 302.001(7) has a second sentence the spec does not quote: "The term includes a telephone call a purchaser makes in response to a solicitation sent by mail or made by any other means."
- The first sentence covers "a call or other transmission, including a transmission of a text or graphic message or of an image". Nothing in 302.001 expressly limits "other transmission" to telephone numbers. The spec's "email is outside ch. 302" (L64, L363) is a reasonable reading, but it is an argument, not a fact read today.
- So a Texas prospect who answers a cold email and then calls Trifecta, or takes a booked phone or video call, can fall inside the chapter.
- 302.059(1) helps only if the later presentation is "face-to-face". The packet already asks whether video counts.
- The default lets "Texas email" run (L363, L721), and Q7 puts Dallas–Fort Worth plumbing second (L708).
- **Fix:**
  - quote the second sentence;
  - label the email reading as a counsel question;
  - default: no Texas prospecting runs, email included, until Trifecta registers ($200 plus $10,000 security [R]) or counsel confirms;
  - make the pilot coverage plan Florida-only;
  - move Texas registration from "optional for Phone first" to "required before Texas runs";
  - add calls led by email and the purchaser-response clause to packet item 7.

**N2. The reply gates fire by chance at the spec's own base rates.** The bounce thresholds got a chance-firing analysis; the reply gates did not. At base, positive replies are 4% × 40% = 1.6% of leads (L216).
- **Gate 1** requires "at least 2 positive replies" within the first 200 sends (L257). Those 200 sends reach about 70 leads (at 2.8 sends a lead) to about 130 (front-loaded with first emails), so the expected count is about 1.1–2.1. P(at least 2) is then about 0.3–0.6. **A domain performing exactly at base fails gate 1 roughly 40–70% of the time.** It then switches to strength 4, which costs about 20 person-minutes a lead (L342); 200 sends there is about 70 leads, or about 23 person-hours. The person-time budget (L263–272) does not include this.
- **Gate 2**, ≥ 1% positive and ≥ 2 booked in 1,000 sends (L259), fails about a quarter to a third of the time at base (Poisson: about 18% on positives, about 22% on bookings).
- **Fix:**
  - make gate 1 a deliverability-only gate (bounces, complaints, seeds, Google's spam rate);
  - judge replies at gate 2, with thresholds set so a base-rate run passes at least 90% of the time, and show the numbers as for the bounces;
  - put the strength-4 fallback's person time in the budget.

**N3. Stale mock content beyond the known `results.html` rows.** Screen decision 15 names only the two by-source rows in `results.html`. These also contradict revision 4 and 5:
- `new-run.html`, step 3: OpenStreetMap as an active source ("Fills in missing websites"). The preview cost reads "About $0.90 of website search", but the finder was cut (L135). It also says "Texas plumbers are licensed by a board we don't bring in yet", but TSBPE is imported weekly (L150).
- `leads.html`, Check these: the same TSBPE sentence.
- `lead-drawer.html`: the fact "Website found in OpenStreetMap".
- `results.html`, Costs: a "Website search, Measured $24.10" row.

Either fix them or list each in Screen decision 15, so a builder does not build a cut feature.

**N4. Answers to positive replies can carry invented numbers** (Screen decision 7, L627). Free sentences in an answer pass the Rules check "(tool words, promises, card numbers)". The Fact check only warns. The number, date and name rule (L417) applies only to fact sentences. So "we cut missed calls 40% for a Tampa HVAC company" can reach a prospect with only a warning on screen.
- **Fix:** run free sentences through the same number, date and capitalised-name rule. Claims about Trifecta must come from a code-owned "company facts" list with sources (clients served, trades, cities). Otherwise they are refused.

**N5. Phrases that make claims about Trifecta are never checked for truth.**
- The mock's intro reads "I'm {Jordan Hale} at Trifecta. We work with {HVAC} businesses around {Tampa Bay}." (`to-review`, `leads`). The offer phrases say "We help {trade} businesses …".
- The code check passes library phrases unconditionally, and the counsel list (L411, packet item 5) covers only the offer phrases.
- If Trifecta has no HVAC client around Tampa Bay, the intro implies a client base that does not exist.
- **Fix:**
  - each phrase that says something about Trifecta is enabled only when a matching company fact exists;
  - the intro phrase joins the counsel list;
  - the spec writes out the `intro` text, which today is defined only by the mock.

**N6. Cost per booked call leaves out person time.** The headline is about $11 at full ramp, base (L214, L558). The spec says person time is "the larger cost" but does not price it. 65 min a day × 22 days ≈ 24 hours a month. At an hourly rate Renan sets ([A], for example $30), that adds about $110 per booked call at base. Show both figures.

**N7. Small items:**
- The self-review's stale cost figures (L743).
- `place_records` is "platform-wide" (L653). If any agency other than Trifecta can run prospecting (the BA001 rule is "pack ai-agency and internal"), say that only Trifecta's account may read it; otherwise the "never shared" licence reasoning (L153) changes.

## Why each dimension is where it is

1. **Legal: 8.**
   - For: the reading is thorough and verified, and the risk is now stated plainly ("limit the damage … do not make the mail compliant").
   - For: the tenancy fence, the phone rules and the Overture licences are all in place.
   - Against: N1 is a fact-reading error at the same kind of spot as revision 2's sender quote.
   - The Google AUP risk is accepted on purpose. That is a decision for Renan, not a defect in the spec.
2. **Deliverability: 8.5.**
   - For: counts with chance-firing rates, the MX check, honest seeds, a named warm-up, and caps that agree.
   - Against: the gates in N2, and real placement and bounces stay unmeasured until mail is sent.
3. **Writing: 8.5.** The cold path is closed. The answer path (N4) and phrase truth (N5) are the remaining holes.
4. **Buildability: 8.5.**
   - For: tasks, sizes, lanes, owners, EN414 and the R6a-0 spike.
   - Against: stale mocks (N3) contradict the spec in four files. The Vercel and DuckDB spike is open, but it is placed first.
5. **Product value: 7.5.**
   - For: the forecast is measured and modest (about 3 booked calls a month at pilot pace, 6 at full ramp, base). It is honest that supply is finite per area and that paid data does not raise booked calls under the caps.
   - Against: badly set gates (N2) could stop a domain that works, and reply rates are still [A].
6. **Honesty: 8.**
   - For: [M] labels with intervals, the sample's limits stated, stale mock rows admitted.
   - Against: N1 presents a reading as [R]; the cost headline leaves out person time (N6); the self-review figures are stale; the self-score (8.5) is half a point high.
7. **Completeness: 8.5.**
   - For: everything the first critique asked for is present.
   - Against: N3 and N6.

## Smallest set of changes to reach 9 (all document changes)

1. **Texas (N1).**
   - Quote the 302.001(7) purchaser-response sentence.
   - Mark "email is outside ch. 302" as a counsel reading.
   - Default: no Texas prospecting runs until registration or counsel.
   - Make the pilot coverage plan Florida-only (rewrite Q7).
   - Make Texas registration required before Texas runs.
   - Extend packet item 7.
2. **Gates (N2).**
   - Make gate 1 deliverability-only.
   - Set the reply and booking thresholds at gate 2 so a base-rate run passes at least 90% of the time, and show the Poisson figures.
   - Add the strength-4 fallback's person time to the budget.
3. **Answers and phrases (N4, N5).**
   - Apply the number, date and name rule to free sentences in answers.
   - Add a code-owned "company facts" list for claims about Trifecta.
   - Each phrase that claims something about Trifecta needs a matching company fact and counsel review.
   - Write out the `intro` text in the spec.
4. **Mocks (N3).** Fix or list every stale item: `new-run` (the OSM source, the website-search cost, the TSBPE sentence), `leads` (the TSBPE sentence), `lead-drawer` (the OSM website fact) and `results` (the website-search cost row plus the two known rows).
5. **Costs (N6, N7).**
   - Show cost per booked call with person time at an hourly rate Renan sets.
   - Fix the self-review's cost figures.
   - Say that only Trifecta's account reads `place_records`.

## For 10 (unchanged from critique 1, still open)

1. Counsel's written answers on packet items 4, 5 and 7, now including the Texas email-led calls.
2. A real pilot of at least 150 sends, with the gates recalibrated from it.
3. The live-model eval run, with its bounds in the ledger.
4. Renan's review of the mocks.
5. A measurement of win-back consent on a real client account.
