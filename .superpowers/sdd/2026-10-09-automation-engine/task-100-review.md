# Task 100 review: template quality (EN239), df7bd5b4..dfb0b220

Reviewer: lane 1 task reviewer, 2026-10-16. Checkout read-only; nothing in it was changed (git status as at start). Mutation runs used a
copy of `packs/` in the reviewer's scratch folder.

1. **Spec Compliance:** ❌. The lint, the engine changes and most cadences match the research. Three P1/P2 items are still open: the review
   dedupe can still ask twice, the speed-to-lead stage check, and the Yelp guard. The second-visit ask also goes to people who already booked.

   ⚠️ Could not verify:
   - e2e not re-run: lane 2's Playwright run was active on the machine, and none of the findings needs one. The implementer's e2e counts
     are unverified, and `demo:reset` was not needed.
   - `test:int` and the full unit suite were not re-run.
   - The double-ask race (I1) is reasoned from the node order and the engine's re-entry rule (`after_end` = one live run per subject,
     `20261011050741_engine_steps.sql:790`). It was not executed against a live tick.
   - Source pages were not re-opened. Numbers were checked against the research file, and the sidecar and deposit-cap URLs against its
     appendix.
   - Originality against vendor text was checked by reading only.

## Strengths

- **The lint is real.** In 13 deliberate mutations, each rule fired on its own template and only there: Q1, Q2, Q4, Q5, Q6, Q8, Q9 (twice:
  guarantee and roofing deductible), Q10, Q11, Q12, Q13, Q15, Q19, Q22, Q24 and F1. A control run on the unmutated copy passed.
- **Cadences come from the research.**
  - Speed to lead: calls at 0, 30 min, 2 h, day 1, day 3 and day 7, six in all (S11).
  - Appointment reminders: 3 days plus 1 day before (S5).
  - Invoice chaser: days 1, 7, 14 and 30, with a $500 alert (S42, S45).
  - Due-soon reminder: 3 days before and on the due date (S42).
  - Failed payment: a customer email on day 0 (S6) and a final notice on day 10 (S7).
  - Estimate follow-up: days 1, 2, 3, 5, 7, 14, 30 and 90, exactly the research's 4.11.
  - Win-back by lost reason: 90, 60 and 30 days.
- **Deposit caps are right in the main.**
  - The cap table is in one file with sources, and its URLs match the research's S2, S3 and S4.
  - The math is integers in cents, and the largest value is safe: 1e11 × 1e4 < 2^53.
  - The percent is limited to 1 to 10000 bp, both in the DB and in the form, so a deposit never exceeds the deal.
  - The "no deposit on a deal that already has money in" rule now covers `"deposit"`.
  - The read goes through `ScopedDb`, so it is client-scoped.
  - The balance deal still reads "value less what invoices collected" (`effects.ts:43`), so it does not depend on the percent.
- **The renewal-notice trigger is well built.**
  - It is a new kind, so it cannot match `{}` triggers (sound reasoning).
  - It fires once per subscription, charge date and lead time. The external id outlives the 3-day window, since the queue keeps ids 7 days.
  - Status-only clients get no amount (EN10).
  - The function is a definer with `search_path=''` and execute revoked.
  - The pgTAP file passes, 18/18.
- **Copy passes the claims and tool-name checks.**
  - All 258 distinct template strings pass `claimProblems`.
  - None names an AI or tool: no ai, gpt, bot, automated, Twilio, Stripe or GHL.
  - No shorteners and no typed URLs.
  - Every marketing email carries `{{business.address}}`.
  - Every first text carries the business name and "Reply STOP".
- **Pack versions and seeding.** All 13 packs are one past their version at df7bd5b4, and the DB holds exactly those versions. The seed is
  idempotent: it inserts only new key@version pairs and throws if a stored version changed.
- **Safety rules hold.**
  - No template widens the sending window.
  - `send_anyway` is used only on the missed-call reply, and the gate still applies quiet hours to it (`text_back.sql:4`).
  - No funding offer goes by text, and no financing words appear in other packs.
  - The law intake asks for names and the kind of matter only.
  - A `review_reply` approval timeout ends the run, so an unapproved draft is never posted (`step.ts:379`).
- **Tests I ran:**
  - focused unit tests: 12 files, 731/731;
  - the lint and the deposit-cap tests: 6/6;
  - pgTAP `template_quality.test.sql`: 18/18.

## Issues

### Critical

None.

### Important

**I1. Review, referral and rebook asks can go twice to one person.**
- Where:
  - `packs/shared/workflows.json:444`
  - `packs/base/job-estimate.json:349` and `:400`
  - `packs/base/appointment.json:163` and `:214`
  - `b2b.json:162`, `membership.json:201`, `overlays/ai-agency.json:327`, `overlays/funding.json:327`
- What: every one of these templates checks the asked-once tag at the start but sets it only after its wait.
  - The review requests wait 1 or 3 days; `referral_ask` (job-estimate) waits 14 days; `second_visit_rebook` waits 2 days.
  - Each runs per invoice, opportunity or appointment, and `after_end` allows one live run per subject.
  - So a second paid invoice, a second paid job or a second completed visit inside the wait passes the check too, and both runs text.
  - Typical cases: physical therapy twice a week, a deposit invoice then the balance invoice, two jobs closed together.
  - Research finding 1 ("may fire twice") is not closed.
- Fix: one of these two.
  - Move `add_tag` to just after the check, before the wait. Consult's `referral_ask` (`consult.json:208`) already does this.
  - Or switch these templates to `subject: "contact"`, so `after_end` allows one run per person.
- Also: lint Q15 (`template-quality.test.ts:322-328`) should require that the tag is set before the first wait.

**I2. Speed to lead keeps messaging a lead the team has already reached.**
- Where: `packs/shared/workflows.json:91-172` and `packs/overlays/law-firm.json:186-268`.
- What: only a text or email reply, a calendar booking or a one-off team message ends the run.
  - A phone conversation does not, and neither does moving the deal (no call event exists, and `team.replied` is only a one-off message).
  - The lead then still gets the day-1 text ("Is now a good time to talk about your request?") and the day-3 email ("We have tried to reach
    you…").
  - Staff still get "Call 4 of 6: has not replied yet" tasks, for 7 days.
  - The old template ended within about an hour, so this risk is new.
- Research: 4.1 item 4 says each later touch goes only "if the deal is still in the first stage", using an `if_else` on the stage. The
  engine supports this: on a contact run, `deal.stage_key` reads the contact's latest deal (`conditions.ts:385-393`).
- The report's deviation considered only a stage goal.
- Fix: put an `if_else` on `deal.stage_key` = `new_lead` (law firm: `new_inquiry`), else exit, at the head of each `on_timeout` list.

**I3. "Book the next visit" texts people who already booked at checkout.**
- Where: `packs/base/appointment.json:193-238`.
- What: concern 3 says no "has a future appointment" condition exists. It does. On a contact-subject run,
  `appointment.status` and `appointment.starts_at` read the contact's next booked or confirmed visit (`conditions.ts:278-299`).
  `appointment.completed` accepts the contact subject (`catalog.ts:532-533`).
- As built, the marketing text "Ready to book your next visit?" goes to everyone who completed a visit, including the many who rebooked at
  the desk. It can also go twice (I1).
- Fix:
  - Use `subject: "contact"`.
  - After the wait, add `if_else` on `appointment.status` not empty, then exit.
  - Set the tag before the wait.

**I4. Renewal notices state a wrong amount for metered or tiered plans.**
- Where: `supabase/migrations/20261016055309_template_quality.sql:28-29`.
- What: `private.subscription_vars` takes `amount_cents` whatever `amount_varies` is. Ruling M-4 (`20261015162211_subscriptions_fixes.sql:9`)
  says such a plan shows "Varies", never $0.00.
- Effect: the 30-day notice and the 3-day email and text tell the customer "$0.00", or a stale unit amount, in a notice whose content the
  law sets (CA AB 2863, S10).
- Fix: when `amount_varies`, emit the words "an amount based on your use", or leave the amount out so the step fails closed. Add a pgTAP
  case.

**I5. Storm check-in tells staff to cold-call every tagged contact.**
- Where: `packs/overlays/roofing.json:470-475` and `packs/template-sources.json:222`.
- What: the run starts on the `storm_lead` tag or by hand. That tag is what an imported storm list gets.
  - The gate checks consent for the text only.
  - The call task "Call {{contact.first_name}} about a roof check after the storm" is made for everyone.
  - The sidecar says "consented contacts only", which nothing enforces.
- Research: 2.3 says "Do not text or call storm leads who have not consented", and 1.10 and Q25 cover the do-not-call rule for contacts
  outside the business relationship.
- Fix:
  - Word the task so the call is made only to people who asked or consented, after a do-not-call check.
  - Correct the sidecar line.
  - Ideally, also gate the call on the contact's own inquiry.

**I6. The Yelp guard from the research is missing.**
- Where: `src/lib/actions/connections.ts:1752` (review link, no domain check) and `docs/templates/quality-bar.md:42`.
- What: research 4.4 item 6 and its quality-bar item Q10 require that the review URL setting is not a Yelp address. Yelp forbids asking for
  reviews (S34), and the brief makes platform rules hard constraints. Q10 in the written bar dropped this clause, without a note in the
  report.
- The visit pack (restaurants, retail) runs the shared review request, so a Yelp link there is a realistic setting.
- Fix: refuse `yelp.` hosts in `review_url`. A one-line refine plus a test; the step could also skip with a code.

### Minor

- **M1. Lint holes, both proved by mutation (the lint passed both).**
  - Q19 accepts any `stage_key`, so a review on the sales `won` stage by key, before the work is done, passes
    (`template-quality.test.ts:335-339`).
  - A reminder after the visit, a record wait with `offset_minutes: +60`, passes, because Q16 is by hand only.
  - Fix: list each pack's allowed review stages; fail a positive offset before a send.
- **M2. A capped deposit can exceed California's 10% by up to half a cent.**
  - Rounding half up on a capped percent: a $9,999.95 deal gives $1,000.00, against a 10% cap of $999.995 (`deposit-caps.ts:37`).
  - Fix: floor when a cap applies. Add the boundary test.
- **M3. The sidecar overstates some sources.**
  - The no-show call times on day 1 and day 7, and the review email at +3 days, are marked `assumption: false`. The research gives the
    timing as [A]; the sources support a second call, or text plus email, not the day. Lines `template-sources.json:53, 80, 83` and the
    per-pack review copies.
  - `win_back_lapsed` cites S55 for "a week apart" (`:146`); S55 is about sunsetting at 120 to 180 days.
  - `lead_nurture` month 3 to month 5 is a 60-day gap, which breaks its own "every 2 to 4 weeks" reason (`b2b.json:247`, sidecar `:160`).
  - HVAC's 150-day stale trigger has no recorded [A]; trigger numbers sit outside Q6 (`hvac.json:134`).
- **M4. Two cadence choices differ from the research and are not listed as deviations.**
  - No-show: research 4.3 says a second call on day 3 and a last text on day 7. Built: a text on day 4 and a call on day 7.
  - Membership win-back: research 5.1 says 30, 90 and 180 days. Built: 0, 7 and 14 days, which follows 1.10 instead. The research conflicts
    with itself here, so record the choice.
- **M5. The missed-call email promises a call that may already have happened.**
  - "We will call you back shortly" goes 20 minutes later even when staff called back in 5 (`shared/workflows.json:531`).
  - Fix: add the goal `team.replied` and word it "If we have not reached you yet…".
- **M6. Optional marketing emails make a failure task when the contact has no email.**
  - These use `on_fail: task`, so a contact with no email gets a failure task each time (NO_EMAIL has fallback task in
    `engine_steps_lease.sql:80`):
    - the review reminder email;
    - the referral, win-back and nurture emails;
    - the no-show email.
  - That is noisy for phone-first trades. Use `if_else contact.email not_empty`, as the missed-call template does, or `on_fail: continue`.
- **M7. Items to add to the lawyer packet.**
  - The renewal catch-up window can send at 28 or 29 days (migration `:81`), which is outside Utah's 30 to 60.
  - Plans billed every 12 months as months, and 3- or 6-month terms, never get a long-term notice (MA: over 31 days; UT: over 45). The
    trigger matches the interval unit only.
  - Funding's notice says "Amount: as on your last invoice".
- **M8. The deposit hint promises more than the table covers.**
  - "It is never more than your state allows" claims full coverage, but only CA, MD and PA are known.
  - Fix: say "the limits we know (CA, MD, PA)".
- **M9. Existing California clients still ask 30%.**
  - Their installed `deposit_on_won` keeps 30%, by the brief's rule that clients keep their copies.
  - Recommend an HQ notice, or a packet line.
- **M10. `quality-bar.md` claims checks the lint does not make.**
  - F1 is marked "checked" for "never offered to consumers", which the lint cannot check.
- **M11. The visit pack's shared review request can fire on a deposit invoice.**
  - It starts on `invoice.paid`, which also fires on a special-order deposit, so the ask can come before pickup
    (`shared/workflows.json:410`).
- **M12. Missing exits and copy that does not match the runs.**
  - Missing exits:
    - `win_back_lost` keeps going when a new deal starts;
    - `member_welcome` keeps going after a cancellation;
    - `seasonal_tune_up` makes a call task even when staff booked by phone.
  - Copy:
    - the nurture copy promises "something useful" monthly but sends check-ins;
    - "reply 'keep in touch'" ends the run (stop on reply);
    - "we missed you today" is wrong if the no-show is marked the next day.
- **M13. Roofing's estimate follow-up is not split by pipeline.**
  - Research 4.12 suggested a slow start for insurance claims and the shared opening for retail.
  - Built: one slow-start workflow, marked [A], with a split test named. Acceptable, but say so in the gallery copy.

## Implementer's concerns

1. **Credit repair version bump.** Acceptable now. The bump is forced by shared changes, no client can be made on the pack while it is held
   (FR56), and nothing of its own was added.
2. **Lawyer-packet items.** Acceptable now (EN179). They must all be in the packet before release; add I4's amount wording and M7.
3. **Engine gaps.** Mostly accurate, and acceptable as follow-ups: `estimate.viewed`, the `appointment.cancelled` trigger, the review
   rating condition, the digest, hard-decline branches and the agency payment event. One claim is wrong: a "has a future appointment"
   condition exists (see I3), so `second_visit_rebook` must be fixed before release. `plan_change` cancelling any older plan is
   pre-existing; fix before release.
4. **Confirmation and 3-day reminder minutes apart.** Acceptable now; there is no clean condition for "booked more than 4 days ahead". Fix
   before any healthcare client relies on the exemption (one text a day).
5. **"Texts wait for A2P", 2 setup items, active demo runs.** Acceptable. The gate refuses texts before A2P approval, the run goes on
   (email first, calls), and enabling needs only connections.
6. **Assumed waits.** Acceptable once M3 corrects the overstated "sourced" entries.

## Evidence

**Lint mutations** (copy of packs/, the checkout's test file, run with `--config` from scratch):

| Mutation | Result |
|---|---|
| Speed text without STOP | Q4 |
| Wait renamed (no sidecar entry) | Q6 |
| Curly quote, "guaranteed" | Q8, Q9 |
| bit.ly link and no address in an estimate email | Q10, Q11 |
| send_window 08:00 to 21:00 | Q12 |
| 3 nurture emails in a month | Q5 |
| Referral without its tag | Q15 |
| Review on any won stage (stage_kind) | Q19 |
| Fixed 30% deposit | Q22 |
| Win-back without stop on reply | Q1, Q2 |
| Funding estimate text | F1, Q13 |
| Law text "Tell us what happened" | Q24 |
| Roofing "covered by insurance" | Q9 |
| Review on the sales "won" stage by key | **passed (M1)** |
| Reminder 60 min after the visit | **passed (M1)** |

**Numbers checked against the research:**

| # | Template value | Research | Result |
|---|---|---|---|
| 1 | Speed calls at 30 min | S11 "30 to 60 min" | ✓ |
| 2 | Speed calls at 2 h | S11 "1 to 2 h" | ✓ |
| 3 | 6 calls | S11 93% by the 6th | ✓ |
| 4 | Emails ≤5 in 30 days | S11 | ✓ |
| 5 | Reminders at 72 h and 24 h | S5 4.4% vs 5.3% and 5.8% | ✓ |
| 6 | Confirm-call after 5 h | 4.2 item 3, 240 to 360 min [A] | ✓ |
| 7 | Chaser alert at $500 | S45 | ✓ |
| 8 | Chaser days 1, 7, 14, 30 | S42 | ✓ |
| 9 | Due-soon 3 days and due day | S42 | ✓ |
| 10 | Failed-payment final notice day 10 | S7 90% in 10 days | ✓ |
| 11 | Failed-payment email day 0 | S6 | ✓ |
| 12 | Renewal notice at 30 days | S8 15 to 45, S9 MA 5 to 30, UT 30 to 60 | ✓ (M7 on catch-up) |
| 13 | CA cap: lesser of $1,000 or 10% | S2 | ✓ (M2 on rounding) |
| 14 | MD and PA cap 3333 bp | S3, S4 one third | ✓, conservative |
| 15 | Estimate days 1, 2, 3, 5, 7, 14, 30, 90 | 4.11 | ✓ |
| 16 | Win-back 90, 60, 30 days | 1.13 ranges | ✓ [A] |
| 17 | Second-visit ask at 48 h | 5.1 "24 to 48 h" | ✓ [A] |
| 18 | No-show cadence | 4.3 | ✗ order differs (M4) |
| 19 | Membership win-back timing | 5.1 | ✗ (M4) |

All 33 sidecar source keys match the research's S-ids and URLs, as do the three deposit-cap URLs.

**Runs:**
- `npx vitest run` on tests/unit/packs, deposit-caps, actions/payments, automation/conditions, gallery and registry, and scripts/demo-data:
  12 files, 731/731.
- `npx supabase test db supabase/tests/template_quality.test.sql`: 18/18.
- Claims and tool-name scan over the 258 distinct template strings of all merged packs: 0 problems.
- Read-only select: the stored pack versions equal the files.

## Assessment

**Task quality:** Needs fixes

**Reasoning:** The lint, the deposit caps and the renewal trigger are sound, and the cadences follow the research. But the shipped templates
can still ask twice for a review or referral, keep chasing leads the team has reached, text "book your next visit" to people already booked,
state $0.00 in legally required renewal notices, and send storm call tasks without a consent check. Each is a small template or SQL fix.

---

# Re-review 1: fix round 1 (dfb0b220..45289cba, commit 45289cba)

Scope: I1 to I6 and M1 to M13 of the review above, plus the three engine additions. The checkout was not changed.
- Pack mutations ran on a copy of `packs/` in the reviewer's scratch folder.
- Source mutations were served in memory by a Vite `load` plugin in a scratch Vitest config; every file on disk stayed as it was.
- Integration runs used lane 1's stack (55321/55322), followed by `npm run demo:reset` (OK).

1. **Spec Compliance:** ❌ (one item). All six Important findings are fixed, and each fix's test fails when the fix is undone. M11 is not
   fixed, and its fix now drops review asks: see R1-I1.

   ⚠️ Could not verify:
   - e2e not re-run (the implementer reports 49/49 on the workflows spec after a cold-server rerun).
   - I4's undo was checked by inspection, not by mutation. The pgTAP assertion expects text that only the new branch produces.
   - The race between two leases (a step running past its 120 s lease) was reasoned, not run.

## The three engine additions

**`workflow.remove` with `other_runs` (I1).**
- Scope:
  - `effects.ts:87` gives the run's own `workflow_id`.
  - `runs_exit` (newest body `20261013053455_contact_dnd_fixes.sql:416-432`) ends only live, non-test runs with the same client, the same
    contact, that workflow id, and `e.id <> r.id`.
  - So it never ends another person's runs, another workflow's runs, or the current run.
  - The integration test pins this: Ana's and Bo's runs each end with exactly one ask and one reminder, and each keeps one completed run.
- Race safety:
  - `engine_claim` (`20261012191004_client_trash_runs.sql:394, 432, 439`) takes a global advisory lock.
  - It skips any run whose contact already has a live lease, and hands out one run per contact per batch, so two runs of one person never
    step at the same moment.
  - `runs_exit` locks its targets `for update` and records an idle run's half-done send as unknown, never re-sending it.
  - A residual window exists only if a step outlives its 120-second lease. That is a pre-existing engine ceiling, and the second tag
    (`review_sent`, `referral_sent`, `rebook_sent`) backs it up.
  - Test enrollments are finished logs (`workflow_test_log`), never executed, so a test cannot end real runs.
- Mutation C1: `other_runs` ends nothing (`workflowId: undefined`). Result: "two paid jobs together … ask once" **fails**.

**`deal.first_stage` (I2).**
- It reads the deal's pipeline's first open stage by position, then id: the same rule `deal_create` uses (`contact_dnd_fixes.sql:329-337`).
- A closed or moved deal reads No, and a run with no deal does not branch.
- Mutation C2: `first_stage: true`. Result: "a deal is in its first stage until it moves on" and "a deal moved out of its first stage ends
  speed-to-lead's follow-ups" both **fail**.

**`contact.call_consent` (I5).**
- It is true when the newest voice consent is granted and calls are not on Do not disturb.
- Mutation C3: `call_consent: true`. Result: "a contact agreed to calls when …" and "storm check-in: a call task only for a contact who
  agreed to calls" both **fail**.
- See R1-m3 for its purpose gap.

## Findings, one by one

| Finding | Status | Proof |
|---|---|---|
| I1 asks twice | Fixed | See below. |
| I2 speed to lead after contact | Fixed | All 5 timeout lists in every pack start with the first-stage check. Pack mutation A7 (one check removed) fails the content test. C2 fails 2 integration tests. |
| I3 rebook to people already booked | Fixed | The run is per contact. `rebook_asked` is set before the wait. `appointment.status` not empty ends it before the text and before the call. Mutation A8 (booked check removed) fails the content test. |
| I4 renewal amount | Fixed | `20261016082340_template_quality_fixes.sql` gives "varies with your use" when `amount_varies`. pgTAP 20/20. Wording: R1-m2. |
| I5 storm call without consent | Fixed | The call task sits inside `contact.call_consent = true` and the else ends the run. The task title names the do-not-call check. Mutation A9 fails the content test. C3 fails 2 integration tests. |
| I6 Yelp | Fixed | `connections.ts` refuses Yelp hosts. `placeholders.ts` treats a stored Yelp link as none, so the send fails closed. Mutation B1 (`isYelpUrl` never true) fails 2 unit tests. |
| M1 lint gaps | Fixed | Mutation A3 (review on acquisition/joined, a won stage named by key) gives Q19. Mutation A4 (a reminder 60 min after the visit) gives Q16. |
| M2 rounding | Fixed | Floor under a cap; $9,999.95 at 10% gives $999.99. Mutation B2 (half up again) fails the boundary test. |
| M3 sidecar | Fixed | No-show call days and the +3-day review email are now assumptions with tests. Win-back cites 1.10. Nurture is every 30 days. The stale trigger's 150 days are recorded, and mutation A5 (trigger id with no entry) gives Q6. |
| M4 cadences | Fixed | No-show runs 1 h text, 24 h call, 48 h email, 72 h call, 168 h text, then exit: research 4.3 exactly. The membership choice is recorded as a deviation. |
| M5 missed call | Fixed | Goal `team.replied`; "If we have not reached you yet…". |
| M6 optional emails | Fixed | `on_fail: continue` on the review reminder, referral, both win-backs, nurture and the no-show email. |
| M7, M9 | Packet | Lawyer-packet items, listed in the report. |
| M8 deposit hint | Fixed | Names CA, MD and PA. |
| M10 F1 | Fixed | Split into F1 (checked) and F1b (by hand). |
| M11 deposit invoice | **Not fixed, and a regression** | See R1-I1. |
| M12 exits and copy | Fixed | `win_back_lost` ends on `opportunity.stage_entered`; goals match any event for the contact (`20261014041844_review_subject.sql:174`). `member_welcome` has 3 cancel or freeze checks. `seasonal_tune_up` checks stage and booking. Nurture copy and no-show copy fixed. |
| M13 roofing | Deviation recorded | |

I1 in detail:
- Every per-record ask is now: check, then `other_runs`, then the asked tag, before any wait or send. That covers 11 templates: the review
  requests in all packs, the referral asks, and `win_back_lost`. The two per-contact asks set the tag first.
- Lint Q15 catches both undos:
  - Mutation A1, tag moved after the split, gives "sets its asked-once tag after a wait or a send".
  - Mutation A2, `other_runs` removed, gives "runs per record and does not end the person's other runs before it waits".
- C1 fails the integration test.

**Research numbers, re-checked.**
- The no-show days match 4.3.
- The nurture interval is an [A] reading of 1.10's "every 2 to 4 weeks" (30 days).
- The review email's +3 days and the second-visit 48 h are [A].
- The 150-day tune-up trigger is [A] with a test.
- The deposit caps are unchanged (S2, S3, S4).
- Nothing new is invented, and every new sidecar entry says "ours" where it is an assumption.

## Open findings

### Important

**R1-I1. M11's check cannot catch a deposit, and it silently drops review asks.**
- Where: `packs/shared/workflows.json:491` and `:511-517`, used by the visit pack.
- What: the check reads `deal.status` = open after the wait, but `review_requested` was already set at `:491`, before the wait.
- **No effect on the deposit it targets.** Paying an invoice that is linked to an open deal moves that deal to won
  (`payment_effects`, `20261015160231_results_recovered_hour.sql:60-72`). After a special-order deposit the deal reads won, so the
  customer is still asked before pickup.
- **Asks lost where it does fire.** The check fires when the contact's most recently updated deal is open for another reason, for
  example an unlinked invoice paid while a catering deal is open. The run then exits with the asked tag already set, so every later paid
  invoice exits at the start check, and that customer is never asked.
- The content test (`visit.def.nodes[4]`) and lint Q19 now pin this check in place.
- Fix: drop the check. If it stays, the exit branch must remove `review_requested` first. Real deposit handling needs an invoice-level
  "is a deposit" fact (engine follow-up).

### Minor

- **R1-m1. The lint does not check the order of the check and `other_runs`.**
  - Probe A6: `other_runs` moved before the asked check in consult's review. Lint and content tests still passed, 242/242.
  - In that order, a second start inside the wait ends the waiting run, then exits at the check, so nobody is asked.
  - The current templates are all correct.
  - Fix: Q15 should require `other_runs` after the check (`template-quality.test.ts`, the Q15 block).
- **R1-m2. The I4 wording breaks the renewal text for metered plans.**
  - At `packs/shared/workflows.json:1002` the text reads "your plan renews Friday, November 14 for varies with your use (every month)".
  - Fix: make the amount words "an amount that varies with your use", which also reads well after "Amount:" in the emails.
- **R1-m3. `contact.call_consent` ignores consent purpose.**
  - Where: `src/lib/automation/conditions.ts`, the `consents` read in `loadFacts`.
  - The newest voice row of any purpose decides. The consent spec (`src/lib/consents.ts:3`) and the send gate
    (`text_back.sql:77-81`) use the newest row per channel *and purpose*.
  - So a transactional-only call consent ("call me about my appointment") counts as agreeing to a marketing storm call.
  - The task's do-not-call instruction mitigates it.
  - Fix: read `purpose = 'marketing'` for this field, or name it "Agreed to marketing calls".

## Runs

- Lint and content tests against the unmutated copy (control): 242/242.
- Pack mutations A1 to A9:
  - A1 and A2: Q15.
  - A3: Q19.
  - A4: Q16.
  - A5: Q6.
  - A7, A8 and A9: content tests fail.
  - A6 passes both suites (R1-m1).
- Source mutations with unit tests: control 65/65. B1 fails 2 tests; B2 fails 1.
- Source mutations with integration tests: control 5/5. C1 fails 1; C2 fails 2; C3 fails 2.
- `npx vitest run`, the full unit suite: 231 files, 5,348/5,348.
- `vitest.integration.config.ts` on templates-e2, engine-branches, templates-sms and payments-schedules: 4 files, 41/41.
- `npx supabase test db supabase/tests/template_quality.test.sql`: 20/20.
- Stored pack versions equal the files, each one past the previous: ai-agency 13; funding, hvac, job-estimate, plumbing and roofing 11;
  the others 10. The seed is unchanged and idempotent.
- `npm run demo:reset`: OK.

## Assessment

**Task quality:** Needs fixes

**Reasoning:** The six Important findings are fixed, each proved by a mutation that makes its test fail. The three engine additions are
correctly scoped and race-safe. One fix (M11) does not work and makes the visit pack's review request skip customers for good. Remove or
correct that check (R1-I1); the three Minors can ride along.

---

# Re-review 2: fix round 2 (45289cba..a31281d5, commit a31281d5)

Scope: R1-I1 and R1-m1 to R1-m3, the coordinator's seven checks, and the one-off deposit gap. The checkout was not changed.
- Pack mutations ran on a copy of `packs/`.
- Source mutations were served in memory.
- A reviewer probe ran from the scratch folder against the checkout's own integration fixtures, on lane 1's stack (55321/55322).
- `npm run demo:reset` afterwards: OK.

1. **Spec Compliance:** ❌. R1-I1 and the three Minors are fixed and mutation-proved. The coordinator's check "`review_requested` and
   `rebook_asked` are never left set when no ask went out" fails: see R2-I1. That gap entered in fix round 1 (the tag moved before the
   wait), and Re-review 1 missed it.

   ⚠️ Could not verify: e2e not re-run (the implementer reports 78/78).

## The coordinator's checks

| Check | Result | Proof |
|---|---|---|
| A deposit through a split invoice: no ask, no tag | ✓ | The new `invoice.part_payment` (`installment_of` set) ends the run right after the asked check, before "end their other runs" and before the tag. Integration "review request (visit pack): a deposit asks nothing…" pays a real 30% part with `payment_record`: the run exits at `n_partpay1x`, tags `[]`, no email. Mutation E1 (`part_payment: false`) fails it and the engine-branches part-payment test. Pack mutation P3 (check removed) fails the content test. |
| The final payment gives exactly one ask | ✓ | The same test: the whole invoice's run asks once and reminds once; the last part's run exits at the part check, before it could end the whole invoice's run. |
| Visit-pack customers are asked once | ✓ at most once | A later paid invoice exits at `n_asked0x`. But a customer can be asked **zero** times: see R2-I1. |
| The asked tags are never left set without an ask | ✗ | Explicit exits are now clean: the part check sits before the tag, and the rebook "already booked" exit removes `rebook_asked` (`appointment.json:236`). A reply or a goal during the wait still leaves the tag set (R2-I1). |
| The lint's order check fails on a wrong order | ✓ | P1 (re-review 1's A6: `other_runs` before the check, consult) gives Q15 "does not check, end its other runs and set the tag in that order". P2 (rebook exit without the untag) gives Q15 "n_rbbooked ends the run after the asked tag without taking it back", and the content test fails. |
| The metered wording reads correctly | ✓ | Migration `20261016094508` gives "an amount that varies with your use". The text reads "renews … for an amount that varies with your use (every month)", and the emails "Amount: an amount that varies with your use". pgTAP 20/20; content unit test renders both. |
| Call consent split by purpose; storm uses marketing | ✓ | `contact.marketing_calls` and `contact.service_calls` read `consentsInForce`: the newest row per channel and purpose, as the gate does, with Do not disturb on calls overriding both. Storm check-in branches on marketing calls. Mutation E2 (marketing reads the transactional row) fails the engine-branches test and the storm test (Bo, service-only, gets a call). |

Pack versions are one past the previous for the packs whose merged content changed: appointment 11, visit 11, roofing 12.
- Only the visit pack inherits the shared review request.
- No overlay sits on the appointment or visit base.
- So the other packs' content is unchanged.
- The DB holds the new versions beside the old, and the seed stays idempotent.

## The known gap: a deposit taken as its own one-off invoice or payment link

**It need not block the release.**
- The app's own deposit paths are covered:
  - split plans, including an accepted estimate's deposit, which becomes a split plan (`20261015160232_estimates.sql:390`);
  - the job packs' `deposit_on_won`, whose review starts on Delivery's Paid stage, not on a payment.
- The gap needs a visit-pack client who hand-makes a separate deposit invoice or link.
- The harm is one ask that comes early ("how did it go?" before pickup). It is Google-compliant, is asked once, and carries no legal or
  carrier exposure.
- Carry it to Task 101 (an invoice-level deposit flag) as planned. Also note it in the visit pack's gallery words.

## Open findings

### Important

**R2-I1. A reply or goal during the wait burns the asked tag, so the person is never asked.**
- Where:
  - review requests: `packs/shared/workflows.json:503`, `appointment.json:146`, `b2b.json:145`, `consult.json:141`, `job-estimate.json:332`,
    `membership.json:184`, `ai-agency.json:310`, `funding.json:310`;
  - rebook: `appointment.json:227`;
  - referral: `job-estimate.json:414`.
- What:
  - Fix round 1 set the asked tag before the wait. These templates also stop on a reply.
  - Any reply from the person during the 1-to-3-day wait (14 days for the job referral) ends the run with the tag set and nothing sent.
  - A goal does the same, such as `appointment.booked` in the rebook wait.
  - Every later start then exits at the asked check, so that person is never asked.
- Proved by a probe on lane 1:
  - **Visit review.** An invoice is paid; the run waits with `review_requested`; a reply comes in. The run is exited with `REPLIED`, the tag
    stays, and no email goes. A second paid invoice then exits at `n_asked0x`, so she gets no ask at all.
  - **Second visit.** A visit is completed; the run waits with `rebook_asked`; a reply comes in. The run is exited with `REPLIED`, the tag
    stays, and no text goes.
- Why it matters:
  - A "C" to an appointment reminder is a reply (`sms-inbound.ts:169-182` queues `message.replied` before reading C or R).
  - So in the appointment packs (dental, PT, med spa) many repeat patients confirm their next visit inside the wait and are never asked for
    a review.
  - Lint Q15's new "untag on exit" rule sees only explicit exit nodes, not goal or reply exits.
- Fix: set the asked tag only just before the message (it can merge with the sent tag).
  - Per-record runs are already covered by "end their other runs": a start inside the wait ends the waiting run and asks once, a little
    later.
  - Per-contact runs are covered by `after_end`.
  - Then change Q15 to require the asked tag before the first message, not before the first wait. Keep "check, end other runs" before the
    wait.

### Minor

**R2-m1. The storm check-in integration test is flaky on unchanged code.**
- Where: `tests/integration/templates-e2.test.ts:552-556`.
- What: the test reads the runs ordered by enrollment id and expects Ana's first. Both contacts are tagged in one statement, so the order
  of their events is not fixed.
- Seen: 4 failures in 9 runs of the unmutated test (line 553, the order only; the statuses were right).
- Fix: compare the pairs sorted by contact id, or as a set.

## Runs

- Lint and content tests, control: 243/243.
- Pack mutations:
  - P1 gives Q15 (order).
  - P2 gives Q15 (untag) and fails the content test.
  - P3 fails the content test.
- Integration with source mutations:
  - control 4/5: the storm test fails on its order flake, R2-m1;
  - E1 fails 2 tests (deterministic);
  - E2 fails 2 tests; the storm one fails at line 553 on Bo's status, 3 of 3 times.
- Reviewer probe (2 tests, both the R2-I1 behaviour): both fail as described.
- `npx supabase test db supabase/tests/template_quality.test.sql`: 20/20.
- `npx vitest run`, full unit suite: 231 files, 5,349/5,349.
- `vitest.integration.config.ts` on templates-e2 and engine-branches: 24/24, on a run where the flake did not hit.
- `npm run demo:reset`: OK.

## Assessment

**Task quality:** Needs fixes

**Reasoning:** R1-I1's deposit fix works for the app's real deposit path, and the lint order check, the amount wording and the call-purpose
split are right and mutation-proved. But a reply during the pre-ask wait still burns the asked tag, so many appointment-pack customers are
never asked for a review. Move the tag to just before the message (R2-I1) and fix the flaky storm test. The one-off-deposit gap can go to
Task 101.

---

# Re-review 3: fix round 3 (a31281d5..cec753a9, commit cec753a9)

Scope:
- R2-I1 and R2-m1;
- the implementer's extra fix to `win_back_lost`;
- the removal of the `*_sent` tags;
- the coordinator's six checks.

Method:
- Pack mutations ran on a copy of `packs/`. For integration runs, `loadAllPacks` was pointed at that copy in memory.
- Reviewer probes ran from the scratch folder on lane 1's stack.
- The checkout was not changed.
- `design.spec` ran once, then `npm run demo:reset` (OK).

1. **Spec Compliance:** ✅. One Minor residual is left: R3-m1.

   ⚠️ Could not verify: the other e2e specs were not re-run (the implementer reports 78/78).

## The coordinator's checks

**1. Every listed template follows: trigger, asked check, end other runs, wait, post-wait checks, set tag, send.** ✓
- Read node by node in all 13 ask templates.
- The eight review requests (shared/visit, appointment, b2b, consult, job-estimate, membership, ai-agency, funding) all run:
  1. the asked check (the shared one adds the part-payment check);
  2. "end their other runs";
  3. the split wait;
  4. the asked check again;
  5. the tag;
  6. the text.
- The job `referral_ask` runs: check, other runs, 14-day wait, check again, tag, text.
- `win_back_lost` runs: check, other runs, the wait by lost reason, check again, tag, email.
- The consult `referral_ask` and `win_back_lapsed` have no wait before the ask. Their tag sits right before the first message.
- `second_visit_rebook` runs per contact, so it has no "end other runs" step (`after_end` covers it): check, wait, "visit booked" check,
  tag, text.

**2. A reply or a goal during the wait leaves no tag.** ✓
- New integration tests:
  - "a reply during the wait marks nothing, and the next paid invoice asks";
  - "a booking during the wait ends it with nothing sent and nothing marked".
- Mutation: on the packs copy, the visit review's tag moved before the wait fails the first test (`templates-e2.test.ts:557`). The rebook
  tag moved before its wait fails the second (`:594`).
- Re-review 2's reviewer probe now passes for both cases.
  - Visit: a reply leaves tags `[]`, and the later paid invoice asks (2 emails, tag `review_requested`).
  - Rebook: a reply leaves tags `[]`.

**3. Two triggers at the same moment still give exactly one ask.** ✓
- "two paid jobs together, or the second inside the wait, ask once" passes: one ask and one reminder per customer.
- Mutation: removing "end their other runs" from the job-estimate review fails it (`:449`). The step is still what keeps it to one ask now
  that the tag comes late.

**4. Lint Q15 fails both wrong orders, by mutation and revert.** ✓
- Each mutation ran on a fresh copy of `packs/`. The control run was 244/244.

| Mutation | Q15 result |
|---|---|
| Tag before the wait (job-estimate review) | "sets its asked tag before a wait or a check…"; the content test fails too |
| Tag after the text (b2b review) | "does not check the asked tag first and set it before the message" |
| "End other runs" before the check (consult review) | "runs per record and does not end the person's other runs after its check and before it waits" |
| No re-check after the wait (membership review) | "does not read the asked tag again after its wait" |
| Rebook tag before its wait | "sets its asked tag before a wait or a check…"; the content test fails too |

The implementer's own unit test ("Q15 fails an asked tag set before the wait or after the message") also covers the first two on the real
template.

**5. The storm test is order-independent.** ✓
- It compares `{contact: status}` by contact and checks the run count.
- It passed 6/6 on its own; it failed 4 of 9 before.

**6. Removing the `*_sent` tags left no dangling reference.** ✓
- `git grep` at cec753a9 (outside `.superpowers`) finds nothing for:
  - `review_sent`, `referral_sent`, `rebook_sent`;
  - `n_sent0001` and `n_sent000t`;
  - `n_refsent`, `n_rbsent`, `n_rbuntag1`.
- Also none in `supabase/`, `scripts/` or `src/`.
- `win_back_sent` is a different, live tag (membership's asked tag).

**Pack versions.** Every pack is one past a31281d5's, because each carries a changed review request:
- appointment, funding, hvac, job-estimate, plumbing and visit: 12;
- b2b, consult, credit-repair, law-firm and membership: 11;
- ai-agency 14;
- roofing 13.

The DB's newest versions equal the files.

## Open finding

### Minor

**R3-m1. A reply during a quiet-hours hold of the ask still leaves the tag set.**
- Where: `packs/shared/workflows.json:533-535`, and every ask whose tag is followed by a text.
- What: the tag step runs, then the gate holds the text, for quiet hours or a closed day.
  - The run waits at the send step, still active.
  - A reply in that window ends it (`REPLIED`) with the tag set and nothing sent.
- Proved by a probe on lane 1. A visit review for a contact where it is night: the run is held at `n_review01` with `QUIET_HOURS` and the
  tag set; a reply exits it with `review_requested` kept, 0 texts and 0 emails.
- The window is far narrower than R2-I1's. It needs the ask to land outside 09:00–20:00 (for example 24 h or 3 days after an evening
  payment in the visit pack), a Sunday morning or a holiday, and a reply before the text goes.
- Template order cannot close it. With the tag after the text, two runs could ask twice in the gap between those two steps.
- Fix (engine, Task 101 or later): the send step sets the asked tag itself only when the message goes (a "tag when sent" option). Then Q15
  checks that option.
- It need not block the release.

### Note (no finding)

**"End their other runs" now resets the wait each time a new trigger arrives.**
- Example: a physical-therapy patient seen every 2 to 3 days.
- The ask still goes once, just later, and the 50/50 timing split's 3-day arm loses frequent visitors to restarts.
- Read the split's results with that bias in mind (research 1.5, Q26).

## Runs

- Lint and content tests: control 244/244. Mutations: 5 of 5 caught (table above).
- Integration with a mutated packs copy:
  - control 3/3;
  - visit tag before the wait fails 1;
  - rebook tag early fails 1;
  - no "end other runs" fails the two-jobs test.
- Reviewer probes:
  - re-review 2's two now pass;
  - the quiet-hours probe fails as R3-m1 describes.
- Storm test on its own: 6/6.
- `npx vitest run`, the full unit suite: 231 files, 5,350/5,350.
- `vitest.integration.config.ts` on templates-e2, engine-branches and templates-sms: 3 files, 34/34.
- `npx playwright test tests/e2e/design.spec.ts`: 41/41.
- `npm run demo:reset`: OK.

## Assessment

**Task quality:** Approved

**Reasoning:** Every listed ask now sets its tag only as the message goes, still asks once when two triggers arrive together, and Q15
enforces the order (five wrong orders caught by mutation). The storm test is stable and no reference to the removed tags is left. One
residual remains: a reply during a quiet-hours hold of the text. It is Minor and needs an engine "tag when sent" option, so it can go to Task
101 with the one-off-deposit flag.
