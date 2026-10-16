# Workflow template research: evidence base for "best of the best" templates

Date: 2026-10-15. Status: research only; no code, pack or template was changed. Written for the automation engine in `C:\Users\Renan\Desktop\AI CRM Platform Automations`.

Scope: the 15 shared templates (`packs/shared/workflows.json`), the 8 pack-specific templates (`packs/base/job-estimate.json`: 2; `packs/overlays/ai-agency.json`: 5; `packs/overlays/funding.json`: 1) plus the roofing overlay's three (two copies of the job-estimate pair and a slower `estimate_follow_up`), and what the engine can do (`src/lib/automation/catalog.ts` and the files it points to).

## 0. How to read this file

**Source tags.** `[S12]` points to the numbered list in the Sources appendix. `[I3]` points to an internal research file in `docs/research/industries/` (listed at the end of the appendix).

**Quality grade** (in the appendix, one per source):

- **P**: law text, regulator page, platform documentation, or a peer-reviewed paper. Treat as reliable.
- **D**: a dataset with a stated sample, published by a company that sells something. Real data, probably favourable to the seller; the number can be used, the causal claim cannot.
- **V**: a vendor claim without method, or a secondary summary of something I could not open. Directional only. Never put a V number in customer-facing copy or a sales pitch.

**`[A]`** marks anything I could not source: an assumption, a judgment call, or something I inferred from the engine's code. Every `[A]` should be tested on real data (the engine has a `split` step for A/B tests) before it is called a benchmark.

**Conflicts** are written out where sources disagree. I did not average them.

**What I could not do.** Several pages blocked automated fetching (Clio's own site, the CSLB guide, two Google policy URLs, the Washington and California statute sites, and a few vendor pages). Where a number reaches me only through a search summary or a secondary article, the appendix says so. Before a number goes into customer copy or a legal-looking rule, a person should open the original.

**Not legal advice.** The rules in section 3 are what the cited texts say. The two or three places where the law is unsettled are marked "counsel".

### 0.1 What the engine already enforces (read from the code, so lint does not repeat it)

| Area | What the engine does | Where |
|---|---|---|
| Quiet hours | Texts go only 09:00 to 20:00 in the contact's zone (the NY and LA overlap if the zone is unknown). Owners can narrow the window, never widen it. Sunday starts at 12:00 at the earliest. Email has no quiet hours. | `supabase/migrations/20261011050735_send_gate.sql` (columns `quiet_start >= 09:00`, `quiet_end <= 20:00`, `sunday_start >= 12:00`) |
| Caps per contact per 24 h | Marketing texts 3, all texts 5, one estimate/invoice "chase" message. | same file (gate step 7: `CAP_MARKETING`, `CAP_SMS`, `CAP_CHASE`) |
| Consent and opt-out | A text needs a consent row for its purpose; STOP and opt-out phrases suppress; A2P approval required; closed days hold a message unless the step sets `send_anyway`. | same file (gate steps 3 to 6) |
| First text | The business name and "Reply STOP to opt out." are added to the first text if missing. A text over 1,600 characters is refused. | `src/lib/automation/content.ts`, `step.ts` (`SMS_MAX`) |
| Content blocks | Card/SSN numbers, Reg Z trigger terms in marketing, and revenue promises are blocked at send. | `content.ts` |
| Marketing email | An "Unsubscribe:" link and `List-Unsubscribe` one-click headers are appended. **No postal address is appended**, so the template must carry `{{business.address}}` itself (CAN-SPAM, section 3.3). | `step.ts` (around line 1249) |
| Missed-call workflows | One transactional text, before any wait, and nothing else can text after a call. | `publish-check.ts` (`CALL_TRIGGER_SMS`), `catalog.ts` (`call.missed`) |
| Team alerts | Task, email, in-app alert. **No text to the team** (EN136). | `catalog.ts` (`internal_notice`) |
| Waits | Duration, until, record (only `appointment.starts_at` and `invoice.due_on`), event (with `timeout_minutes`), recurring (weekday and time), conditions. `if_passed: "skip"` skips the step after the wait. | `definition.ts`, `step.ts` (`passed`) |
| Goal events a template may name | `message.replied`, `payment.received`, `appointment.booked`, `link.clicked`, `review.received`, `opportunity.stage_entered`, `appointment.confirmed`, `appointment.cancelled`, `appointment.reschedule_requested`, `payment.disputed`, `invoice.voided`, `agency.payment_failed`, `team.replied`, `estimate.accepted`, `estimate.declined`, `estimate.expired`. | `definition.ts` (`GOAL_EVENTS`) |
| Reply keywords | A text starting with C confirms the next appointment; R records a reschedule request and makes a team task. | `src/lib/connectors/sms-inbound.ts` |
| Subscription trigger | `subscription.charge_upcoming` fires **3 days** before a renewal, fixed. | `src/lib/payments/spec.ts` |
| Tracked links | `{{review.link}}` is a signed link on the app's own domain (not a public shortener) but long: a token of ids plus a 43-character tag. Budget about 100 characters per tracked link when counting segments. | `src/lib/automation/links.ts` |

**Gaps the best patterns need and the engine lacks** (each is repeated where it matters): an `estimate.viewed` event; an `appointment.cancelled` trigger (it exists only as a goal); a configurable renewal lead time; a wait on "N days after a date field" other than the two record fields; text alerts to staff; a wait on "task completed"; a time-of-day or hours-open branch.

### 0.2 The ten findings that change templates the most

1. **Review requests fire at the wrong time and may fire twice.** `review_request` starts on `opportunity.stage_entered` with `stage_kind: "won"` and no pipeline, so it matches the won stage of every pipeline. In the job-estimate pack that is "sold" (sales) and "paid" (delivery), so a customer can be asked for a review a day after signing, before the work. In the membership pack "won" includes "saved from cancelling" and "payment recovered". See 1.5 and 4.4.
2. **First human call in speed-to-lead is due about 76 minutes after the lead** (15-minute wait, then a task due in 1 hour). The best-supported benchmark is minutes, not an hour: contact odds fall about 5x between minute 5 and minute 10 [S1].
3. **A lead that arrives before 09:00 or after 20:00 gets no first response until the window opens.** The email fallback is used when a text is *blocked*, not when it is *held*. Email has no quiet hours, so it should go at once.
4. **`deposit_on_won` hard-codes 30%.** California caps a home-improvement down payment at the lesser of $1,000 or 10% [S2]; Maryland and Pennsylvania cap at one third [S3] [S4]. A template that always asks for 30% breaks the law in some states.
5. **Reminders miss the best-tested pattern.** The largest trial found two reminders (3 days and 1 day before) beat one: 4.4% missed vs 5.3% and 5.8%, and in the highest-risk quartile 20.5% vs 24 to 25% [S5]. The shared template sends a 24-hour reminder and a 2-hour reminder but nothing at 3 days.
6. **The failed-payment flow tells the team on day 0 but not the customer (a Stripe saved card is retried silently), and nothing follows the last retry.** Stripe's guidance is a customer email on every failed card payment [S6]; 90% of recoveries happen within 10 days [S7].
7. **Renewal reminders are fixed at 3 days.** California needs 15 to 45 days for terms of a year or longer [S8], Massachusetts 5 to 30 [S9], Utah 30 to 60 [S9], and California adds an annual reminder with amount, frequency and how to cancel [S10]. A 30-day notice sits inside all three windows.
8. **Estimate follow-up is email-only and its single call task sits on day 7.** There is no independent study of quote cadence; the best-supported rules are generic: two to five touches in the first month [S11] [S12], at least one change of channel [S13], and a human touch early [A].
9. **The missed-call alert is in-app only.** A missed call needs a call-back in minutes [S1]; an in-app badge nobody is looking at does not do that. Task and email channels exist.
10. **Nine of the 13 packs and overlays have no workflows of their own, and the four that do cover only a fraction of their pipelines** (recall, win-back, onboarding-90, claim status, membership renewals, past-client referrals). Section 5 lists them.

---

## 1. Benchmarks per template type

A bullet without a source tag is my synthesis of the rows under it and should be read as `[A]`. Format for each type: the best-supported pattern first (timing, touches, channel mix, branching, exit goals, message style), then the evidence table, then conflicts and gaps. "Best-supported" means the pattern the strongest sources point to; where only vendor claims exist, the pattern is marked `[A]`.

A word on the whole file's evidence: the only rigorous trials found are for **appointment reminders** (healthcare, many thousands of patients) and, in a small way, for **recall and personalised texts**. Speed-to-lead has two large but vendor-linked datasets from 2007 and 2012. Everything else (quotes, dunning, reviews, nurture, win-back, onboarding, referral) rests on vendor data, policy texts, or reasoning. That is normal for this field; it just means every template should ship with a way to measure itself (section 6, items Q26 and Q27).

### 1.1 Speed-to-lead (new lead response)

**Best-supported pattern**

- **Timing.** First contact inside 1 minute; the evidence is for phone calls, so the human call task is due *now*, not in an hour. Call attempts at minute 0 to 1 (Velocify) and certainly inside 5 minutes (MIT's curve is steepest between minute 5 and minute 10), then 30 to 60 minutes, then 1 to 2 hours [S11] [S1]; then one attempt per later day, best at 8 to 9 am or 4 to 6 pm local time [S1]; stop at 6 attempts [S11].
- **Touches.** At most 6 call attempts, at most 5 emails in the first 30 days [S11], and at most 3 texts in the first 7 days `[A]`. After that the lead moves to nurture (1.10).
- **Channel mix.** Text and email together in the first minute; the text only if consent exists (the email always goes, and it has no quiet hours). Team alert on task, email and in-app (no text to staff exists). Call task. `[A]` for running text and email together; the studies are about calls.
- **Branching.** Reply or booking ends the sequence and hands to a person. No reply by the first call window: the call task is the next step, not a second text. After-hours lead: email at once, text when the window opens, call task due at opening.
- **Exit goals.** `message.replied`, `appointment.booked`, `team.replied`, the deal leaving the new-lead stage, the `do_not_contact` tag.
- **Message style.** Business name, first name, one specific question, one next step, under 160 characters. `[A]` (no study found on wording for lead replies; GatherUp and the healthcare TCPA exemption both use 160 as the ceiling [S14] [S15]).

| Source | Sample | Finding | Grade |
|---|---|---|---|
| InsideSales.com / MIT (Oldroyd), "Lead Response Management" study, 2007 [S1] | 6 companies, 3 years, over 15,000 web leads, over 100,000 call attempts; no close rates | Calling within 5 min vs 30 min: odds of making contact 100x, of qualifying 21x. From 5 to 10 min the odds drop 5x (contact) and 4x (qualify). First hour: contact odds fall over 10x, qualify odds over 6x. After 20 hours each extra dial lowers the odds. Best days Wed/Thu; best times 4 to 6 pm (contact), 8 to 9 am and 4 to 5 pm (qualify); worst 1 to 2 pm. | D (vendor-run, phone only) |
| Velocify / Leads360, "The Ultimate Contact Strategy", 2012 data [S11] | About 3.5 million leads, 400+ companies, first half of 2012 | Conversion lift by time to first call: 1 min +391%, 2 min +160%, 3 min +98%, 30 min +62%, 1 h +36%, 5 h +24%, 24 h +17%. 93% of converted leads were contacted by the 6th call attempt; a lead needing 7+ calls to reach is 45% less likely to convert. Email: prospects who got an email were 16% more likely to be reached by phone; 5 emails in the first month is the best count, more than 5 before contact lowers conversion by 36%. Suggested calls: 0 to 1 min, 30 to 60 min, 1 to 2 h, then later days. | D |
| Harvard Business Review, "The Short Life of Online Sales Leads", 2011 [S16] | Audit of 2,241 US companies with a web test lead | 37% replied within 1 hour, 16% within 1 to 24 hours, 24% after more than 24 hours, 23% never; average 42 hours (those that replied within 30 days). Secondary reports add "about 7x as likely to qualify within an hour, 60x vs 24 h", from a separate 1.25-million-lead sample. | P/D (primary page not opened; figures via secondary) |
| Valve+Meter secret shopper, 2018 [S17] | 466 home-services companies | 60% had replied after five days; a company that had not replied in 6 hours had a 75% chance of never replying. | D |
| Clio Legal Trends 2024 mystery shop [S18] | 500 US law firms | 40% answered the phone (56% in 2019); 48% neither answered nor called back; 33% answered email (40% in 2019). No response-time data. | D |
| Google Local Services Ads help [S19] | Platform documentation | Fast replies "could improve" ad ranking; response-time estimates are shown to searchers once a business has 2+ message leads in 90 days. | P |

**Conflicts and gaps**

- MIT measures *making contact*, Velocify measures *conversion*; both point the same way but the multipliers are not comparable.
- The "100x" and "21x" figures are MIT/InsideSales, not Harvard, though many articles credit HBR [S1] [S16]. The "7x within an hour" is usually credited to the HBR work but one source attaches it to the 2,241-firm audit. Use the HBR audit numbers (37%, 23%, 42 hours) and the MIT numbers separately.
- "78% of customers buy from the first company to respond" is repeated by many vendors; I could not trace it to a primary study. Do not use it.
- Another secondary source gives "95% of conversions by the 6th call" against Velocify's 93%; I use 93% [S11].
- No controlled study of text-first response, and none for home-service lead flows. Both datasets are old. Treat the numbers as the shape of the curve, not a promise.

### 1.2 Missed-call text-back

**Best-supported pattern**

- **Timing.** Alert and call-back task at the moment of the call; one text inside 1 minute `[A]` (extension of 1.1); call back inside 5 minutes during hours `[A]` (the MIT 5-minute point [S1]).
- **Touches.** One text (the engine allows exactly one, before any wait). Any second touch has to come from elsewhere: an email if the contact has one `[A]`, a call task, or a separate workflow started by a reply.
- **Channel mix.** Text plus a team alert on all three channels (task, email, in-app) plus a call task. Staff cannot be texted by the engine (EN136), which matters most for HVAC and plumbing emergencies (2.1, 2.2).
- **Branching.** A reply goes to a person. A reply that reads as an emergency should alert the on-call person `[A]` (the `ai_classify` step can label `message.last_inbound`).
- **Closed days.** The gate holds any text on a configured closed day unless the step sets `send_anyway`; a text-back held for a holiday defeats its purpose, so set it on this one step `[A]`.
- **Exit goals.** None needed in the workflow (it is one text); the call task is the goal.
- **Message style.** Under 160 characters including "Reply STOP to opt out"; business name; one open question; no link; no price; no promise of a time unless someone is on call to meet it.

| Source | Finding | Grade |
|---|---|---|
| Invoca press release 2021 [S20] | 26% of calls from potential customers go unanswered on average across industries; 2% of unanswered callers leave a voicemail; up to 60% unanswered in professional services. | D |
| Invoca home-services benchmark, July 2026, as reported by [S21] and [S22] | A person answered 52% of home-services calls (65% excluding calls of 15 seconds or less, 73% for calls over 30 seconds). By trade: plumbing 74%, pest control 73%, **HVAC 34%**, construction 32%. | D |
| CallRail small-business benchmark, Jan 2025, as reported by [S22] | Home-services missed-call rate about 14%. | D |
| Google Local Services Ads change, effective 1 Oct 2026 [S21] | Unanswered business-hours calls that keep the caller on the line for more than 20 seconds are billed as leads; repeat calls from one person within 15 days are charged once. A missed call now costs ad money as well as a job. | P (via trade press) |
| Project Broadcast [S23] | 41% reply rate within two hours for one-to-one chat texts (170 million messages); not specific to missed calls. | V |
| FCC 2015 omnibus order [S24] | A single text sent immediately in response to a consumer's request, containing only the requested information, is not a TCPA violation. | P |

**Conflicts and gaps**

- Invoca (52% answered, so 48% missed, or 66% missed for HVAC) and CallRail (14% missed) disagree by a factor of three. Different datasets and definitions of a "call" [S22]. The repo's research shows both [I2].
- No independent measurement of text-back reply or recovery rates. Claims of "35 to 50% recovered" are from sellers of the service and are not used here.
- Whether a caller who simply dialled "requested" a text is unsettled. The order above covers a request for information; this is a *counsel* item. The engine records a consent row for missed-call callers and skips it if a transactional opt-out exists (`20261014131506_missed_call_consent_transactional.sql`).

### 1.3 Appointment reminders and the no-show effect

**Best-supported pattern**

- **Timing.** Confirmation at booking. Reminder **3 days** and **1 day** before the visit; if the booking is made less than 3 days ahead, send only the ones still ahead [S5]. For bookings 8+ days out add one reminder at 5 to 7 days `[A]` (supported by lead time being the main driver of no-shows [S25] and by a B2B demo dataset [S26]). Same-day reminder 2 hours before for walk-in-style services (salon, barber) `[A]`; 30 to 15 minutes before for calls and demos [S26].
- **Touches.** 2 are better than 1: 4.4% missed with both vs 5.3% (1 day only) and 5.8% (3 days only) [S5]; across 21 randomised trials, multiple notifications raised attendance by 25% vs 6% for one [S13]. Three to four total including the confirmation. Healthcare senders relying on the TCPA exemption are capped at 1 per day and 3 per week [S15].
- **Channel mix.** Text and email. Text and automated phone calls performed equally in the largest trial (4.2% vs 3.8% missed with two reminders) [S5]; a meta-analysis found voice appeared more effective than text [S13]. So: a call task for the highest-risk visits.
- **Branching.** Ask for C (confirm) or R (reschedule) in the 1-day reminder; the engine already parses both. No reply by the time a slot could still be refilled: call task. High-risk visits (prior no-show, the `no_show_risk` tag) get the extra touch: in the highest-risk quartile (23.3% missed) two reminders cut misses to 20.5% vs 24.2 to 25.0% [S5].
- **Content.** State the consequence plainly. Telling patients that a missed visit costs the service money cut missed appointments from 11.1% to 8.4% (OR 0.74, 95% CI 0.61 to 0.89; 10,111 patients; message sent 5 days ahead) [S27]. Include date, time, place, provider, how to change it, and the business name. For healthcare under the TCPA exemption: 160 characters or fewer, provider name and contact, no billing or marketing, STOP as the opt-out [S15].
- **Exit goals.** `appointment.cancelled`, `appointment.reschedule_requested`; the engine also ends a wait if the visit is cancelled, completed or marked no-show.

| Source | Sample | Finding | Grade |
|---|---|---|---|
| Cochrane review, Gurol-Urganci et al., 2013 [S28] | 7 trials, 5,841 people | Text reminders vs none: attendance risk ratio 1.14 (95% CI 1.03 to 1.26); attendance 67.8% with none, 78.6% with texts, 80.3% with phone-call reminders; texts vs calls RR 0.99. | P |
| Robotham et al., BMJ Open 2016 [S13] | 21 randomised trials, 8,345 notified vs 7,731 not | Attendance RR 1.23 (67% vs 54%); no-shows RR 0.75 (15% vs 21%); multiple notifications raised attendance by 25% vs 6% for a single one; voice seemed more effective than text. | P |
| American Journal of Managed Care, 2018 [S5] | 54,066 primary-care visits, 25 clinics, randomised | Missed: 5.8% (3-day reminder), 5.3% (1-day), 4.4% (both); number needed to treat 76. Highest-risk quartile: 25.0% / 24.2% / 20.5%, NNT 25 (vs 1,328 in the low-risk quartiles). Reminders cut no-shows but not cancellations (15.2% cancelled). Satisfaction unchanged. | P |
| Hallsworth et al., PLoS ONE 2015 [S27] | Two trials, 10,111 and 9,848 outpatients | Naming the cost of a missed visit: 8.4% missed vs 11.1% for the old text (OR 0.74). | P |
| Dantas et al., Health Policy 2018 [S25] | 105 studies | Average no-show rate about 23% (43.0% Africa, 13.2% Oceania); the most reported determinants were long lead time and a prior no-show. | P |
| Reply.io demo dataset [S26] | 2,900 booked B2B meetings | No-show 6.9% for same-day bookings, 9.6% next day, 12.4% for 0 to 7 days, 23% for 8+ days; 13.3% overall; at least 3 reminders (at booking, the day before, 30 to 15 minutes before). | D |
| Zenoti med spa benchmark, calendar 2025 [S29] | "Thousands" of North American med-spa locations | No-show 4% (5% the year before), cancellation 14% (16%); 37% of people who book a second visit cancel it, falling to 4% after a second visit is completed. | D |

**Conflicts and gaps**

- Cochrane's RR 1.14 and Robotham's RR 1.23 are different pools and eras; both say "more likely to attend". Use the AJMC trial for design (it tests number and timing) and Robotham for the "more reminders" claim.
- Timing: no trial isolates 7 days vs 3 days. The one trial of timing (AJMC) found 1-day beat 3-day only slightly (5.3% vs 5.8%) and both together did best. Anything beyond that is `[A]`.
- Vendor claims such as "deposits cut no-shows from 15 to 20% to 3 to 5%" are single-practice or unsourced [S29]; no controlled med-spa study was found.
- The trials are healthcare. B2B (Reply.io) and beauty (Zenoti) data show the same direction but are vendor datasets.

### 1.4 No-show rebook

**Best-supported pattern** (weak evidence; much is `[A]`)

- **Timing.** First message the same day the no-show is marked (the shared template waits 60 minutes, which is fine); second touch the next day; a call task on day 1 to 2 `[A]`; last touch on day 5 to 7 `[A]`.
- **Touches.** Two messages and two call attempts. The one dataset that measured call outreach found the *second* call rebooked far more: 13% on the first call, 44% on the second [S30]. A small oncology project that made up to three call attempts moved no-shows from 4.36% to 3.02% [S31].
- **Channel mix.** Text first (fast), then email, then call. The shared template is email-only.
- **Branching.** Rebook link or reply ends it; a repeat no-show gets the `no_show_risk` tag, an extra reminder and, where the business allows, a card-on-file or deposit next time [S5] [S25] [S29].
- **Exit goals.** `appointment.booked` (already used), reply.
- **Message style.** No blame, one tap to rebook, the business phone as the fallback, 160 characters for the text.

| Source | Finding | Grade |
|---|---|---|
| Wills Eye Retina Service, 2018 to 2020, missed injection visits [S30] | Up to two calls per missed visit: 13% rescheduled on call 1 (1,000 of 7,667), 44% on call 2 (2,456 of 5,645). Older age and lower income predicted worse rescheduling. | P (abstract) |
| Honolulu oncology quality project [S31] | Up to three call attempts to no-shows; no-show rate 4.36% to 3.02%; time to reschedule 43 to 37 days; 55 calls. Authors call the effect modest. | V (search summary, abstract not opened) |
| Dantas 2018 [S25] | Prior no-show history is one of the two most commonly reported determinants of the next no-show (the other is long lead time). | P |
| Zenoti [S29] | Suggested deposits $25 to $50 for general treatments, $100 to $200 or prepayment for injectables and laser; the article also quotes a "95% reduction" with deposits without explaining it. | D/V |

**Conflicts and gaps.** No trial of the *timing* of the first no-show message. "Within 1 hour" and "within 24 hours" both appear in practitioner guides with no data. Treat the 60-minute wait as `[A]`.

### 1.5 Review requests

**Best-supported pattern**

- **Trigger.** The service is done and paid, not "deal won" (see 0.2 finding 1). `[A]`
- **Timing.** The sources conflict (below). Use a split test between "about 24 hours after completion" and "about 3 days after" `[A]`.
- **Touches.** One request and at most one reminder (the second only if the first was not clicked) `[A]`. Vendor advice varies and none of it names a study: one source in my search said a single follow-up is usually enough and two the maximum, while GatherUp's product offers a first and a second reminder switch.
- **Channel mix.** Text first for speed, email for the people who prefer it. Both together out-performed either alone in one vendor dataset: about 26 reviews per 100 requests for text plus email vs 20 for text and 15 for email [S14]; the 2025 BrightLocal survey says email is the most effective request method (40%), asking in person second (27%) [S32].
- **Branching.** Click or review ends it (`link.clicked`, `review.received`, already used). **Do not branch the public review link on how happy the person is.** Google lists "selectively solicit positive reviews" as a violation [S33]. A private "reply here if something went wrong" line can go in the *same* message to everyone `[A]`, counsel.
- **Exit goals.** `link.clicked`, `review.received`, reply, a tag that marks "already asked".
- **Message style.** First name, business name, one ask, the tracked link; under about 200 characters because the tracked link alone is about 100 (2 segments, section 6 item Q7). No incentive of any kind.
- **Platform rules.** Yelp tells businesses not to ask for reviews at all, and says solicited reviews may be left out of the recommended list [S34]. Do not send a Yelp link. Google allows asking everyone by link or QR code, forbids incentives and forbids discouraging negative reviews [S33] [S35].

| Source | Finding | Grade |
|---|---|---|
| BrightLocal Local Consumer Review Survey 2025 [S32] | 1,026 US consumers. 29% wrote a review in the past year; 96% open to writing one. Expected timing of a request: food and drink, 48% by the next day (24% the same day); beauty and entertainment about 3 days to a week; healthcare, trades and real estate 3 days to a week. About 93% expect owner replies (derived: 7% say they do not), 63% within 2 to 3 days up to a week. | D |
| GatherUp, own database, no sample stated [S14] | Reviews per 100 requests about 20 (text), 15 (email), 26 (text plus email). Keep the text to 160 characters including the link; send 8 am to 9 pm local. | D/V |
| Birdeye 2025 (search summary) [S36] | 38% response to text requests vs 27% to email; text click rate fell from 8% (2023) to 6% (2024). | V |
| Google Maps policy [S33] | Merchants must not "discourage or prohibit negative reviews, or selectively solicit positive reviews", must not offer payment, discounts or free goods for a review, and must not solicit content that is not a genuine experience. | P |
| Google Business Profile help [S35] [S37] | You may ask by sharing a link or QR code; incentives are prohibited; replies should be personal, short and not promotional. | P |
| FTC reviews rule, 16 CFR 465, effective 21 Oct 2024 [S38] [S39] | Bans fake reviews (465.2), buying sentiment-conditioned reviews (465.4), undisclosed insider reviews (465.5), fake independent review sites (465.6), review suppression by threats or false accusations (465.7), fake social indicators (465.8). The Q&A says the rule has no specific ban on asking only satisfied customers but the practice could still be deceptive under the FTC Act. | P |
| Yelp [S34] | Do not ask anyone, including customers and mailing lists, for reviews; the recommendation software may drop prompted reviews; no incentives, which Yelp says may be illegal. | P |

**Conflicts and gaps**

- **Timing conflict.** BrightLocal says trades and healthcare customers expect a request 3 days to a week later; vendor blogs claim that requests within 24 hours get far more responses than requests a week later, with no named study or sample. I could not resolve this; test it.
- **Channel conflict.** Vendors say text beats email; BrightLocal's consumers say email is most effective (40%) and text also rose. Send both.
- **Gating.** The FTC rule does not name "review gating"; Google does ban it, in the Maps policy. Google's rule is the binding one for Google reviews.
- Reply expectations: a secondary summary of the same survey says 89% expect replies to both positive and negative reviews, against 93% derived above; either way nearly everyone expects one.
- No source gives the lift from one reminder vs none. Do not quote a number.

### 1.6 Estimate and quote follow-up cadence

**Best-supported pattern** (no independent study of quote cadence; this is the generic multi-touch evidence plus vendor consensus)

- **Timing.** First follow-up at 24 hours; then day 3 and day 7; then slow touches at 14, 30, 60 and 90 days. This matches the repo's own schedule [I2] and the vendor consensus (days 1, 3, 7, 14) `[V]`.
- **Touches.** Two to five in the first month. Cold-email data: step 1 gets 0.59% replies, steps 3 to 5 produce 53.5% of meetings, and volume falls sharply after step 5 [S12]. Lead data: five emails in the first month is the best count [S11]. Quotes are warmer than cold email, so more is plausible, but no study shows it.
- **Channel mix.** Email plus text plus one call. Add a different channel by day 3 `[A]`, because voice outperformed text in a meta-analysis [S13] and a second call rebooked far more than the first [S30].
- **Branching.** Accept, decline, expire, reply, void, or a team reply ends it (all but `team.replied` are already goals). A viewed-but-unanswered quote should trigger a call task; the engine has `invoice.viewed` but **no `estimate.viewed`** (gap). Proposify's data suggest engagement matters: buyers who watch a video are 3.3x as likely to close and extra stakeholders viewing raise close rate by 20% [S40].
- **Message style.** Name the job and the price, state the expiry, ask one question ("which option do you want?"), make declining as easy as accepting (the shared template already does).
- **Exit goals.** As above plus `payment.received`.

| Source | Finding | Grade |
|---|---|---|
| Proposify, State of Proposals 2026 [S40] | 742,137 proposals: average close rate 34%; construction 21%, digital marketing 48%; e-signature +15% close rate and 60% faster. | D |
| Belkins 2025 [S12] | 7.5 million emails over 12 months: step 1 0.59% reply, step 3 0.30%, step 4 0.34%; steps 3 to 5 produce 53.5% of meetings; sweet spot 3 to 5 steps. | D |
| Velocify 2012 [S11] | At most 5 emails in the first month. | D |
| Podium and ServiceTitan benchmarks, as reported by a home-services software blog [S41] | "32% close with 3 touches vs 31% with 4+"; "top-quartile contractors close 54% of estimates vs 31% bottom". | V (could not trace to the owners) |

**Conflicts and gaps**

- Belkins' earlier edition said the optimum was two follow-ups; the 2025 edition says three to five steps. I use 2025.
- The roofing overlay starts at 48 hours and calls at day 14; the shared template starts at 24 hours and calls on day 7. No data chooses between them. Roofing's longer cycle (insurance, adjuster) is a reason for the slower start `[A]`.
- The engine caps one estimate/invoice "chase" message per 24 hours (`CAP_CHASE`), so two chases cannot be on the same day.

### 1.7 Invoice due-soon and overdue reminders (dunning)

**Best-supported pattern**

- **Timing.** One reminder 3 to 7 days before the due date, one on the due date, the first overdue notice 1 to 7 days after, a second at 7 to 14 days, and a final notice at 30+ days [S42]. A summary of Stripe's invoicing documentation says invoices sent by email can carry up to 3 reminders, starting 10 days before the due date and ending 60 days after it [S43].
- **Touches.** 4 to 5 messages and one human call by day 30 `[A]`. One per day at most (engine).
- **Channel mix.** Email with a pay link for business customers; text first for consumers `[A]`. Online payment is the biggest lever in the data: Xero customers who accept online payments are paid up to twice as fast [S44].
- **Branching.** Payment, dispute, reply or void ends it. A reply must reach a person, since a customer who answers wants to negotiate.
- **Tone.** Friendly first, firmer at the second, a clear next step at the third [S42]. Do not threaten legal action or credit reporting in an automated message unless the business has decided to do it `[A]`.
- **Internal.** Tell the team when a high-value invoice goes overdue; Stripe's own recipe does this for invoices over $500 [S45].
- **Exit goals.** `payment.received`, `payment.disputed`, `message.replied`, `invoice.voided`.

| Source | Finding | Grade |
|---|---|---|
| Stripe payment-reminder guide [S42] | Upcoming reminder 3 to 7 days before due; on the due date; first overdue 1 to 7 days after; second 7 to 14 days after; final 30+ days after. | D |
| Xero Small Business Insights, December quarter data, published 3 Mar 2026 [S44] | Average days late: US 7.8, UK 8.0, Australia 6.6, New Zealand 4.5, Canada 9.7; online payments and a pay-now button: up to twice as fast. | D |
| Xero 10-million-invoice analysis (via CreditorWatch, secondary) [S46] | One-week terms were paid in about 15 days on average, two-week terms in 21, three-week terms in 25; Xero advises a reminder a few days before due and another as soon as an invoice is a day late. | V |
| Gas Engineer Software (UK trade-software vendor) [S47] | 80.8% of invoices paid by day 30 with automated reminders on vs 54.7% off; no sample or method. | V |
| Florida Consumer Collection Practices Act and federal law [S48] | The federal Fair Debt Collection Practices Act does not reach original creditors, but Florida's act covers "any person" collecting a consumer debt; its contact-hours rule (not between 9 pm and 8 am) could not be re-verified in the current text. | V (search summary) |

**Conflicts and gaps**

- No study isolates reminder *timing*. All cadences are practitioner guidance. The repo's schedule (overdue day 1, 7, 14, call at 30) already matches Stripe's [S42].
- Xero's reminder claims are about time saved (3 hours a week); the speed-up is attributed to online payment, not reminders [S44].
- Consumer vs business debt changes the legal regime; business invoices are outside the Florida act as quoted.

### 1.8 Failed card payment recovery (smart retries vs messages)

**Best-supported pattern**

- **Retries.** Let the processor decide timing. Stripe's recommended default is Smart Retries: 8 tries within 2 weeks (options: 1, 2, 3 weeks, 1 or 2 months); a custom schedule allows up to 3 retries; hard declines (incorrect number, lost, stolen, pickup, revoked authorisation, authentication required, highest risk, transaction not allowed) cannot be retried without a new card [S49]. Retries and messages work together: retries need no customer action, messages ask for one.
- **Card-network limits.** Visa: no retries on hard declines, up to 20 retries in 30 days for the others (some sources say 15); Mastercard: hard-decline codes 04, 14, 15, 41, 43 and 54 forbid any further attempt on the same card, and soft declines get up to 10 retries in 24 hours and 35 in 30 days before fees apply [S50]. A 3 to 8 retry schedule is far below both.
- **Messages.** A customer email on every failed card payment, with a link to update the card [S6]. A reminder around day 3, a firmer notice around day 7, a final notice around day 10 `[A]`, because 90% of recovered payments are recovered within 10 days of the failure [S7]. Expiring-card email one month before expiry and a renewal reminder before charging prevent failures [S6].
- **Grace and end state.** For annual or high-value customers a longer retry window (8 retries in 2 months) with a 7-day grace period for manual outreach [S45]. At the end: pause or cancel by the business's rule, with a human call first.
- **Exit goals.** `payment.received`, `invoice.voided`.

| Source | Finding | Grade |
|---|---|---|
| Stripe docs [S49] [S6] [S45] | As above. Trial-ending reminder 7 days before the trial ends; expiring-card email 1 month before; failed-payment and payment-confirmation emails. | P |
| Recurly, April 2026 [S7] | 90% of recovered transactions are recovered within 10 days; a retailer's recovery rose from about 53% to about 71% with network-informed retry logic; such logic adds 10 to 20 percentage points over single-merchant logic; involuntary churn is 20 to 40% of subscription churn. | D |
| ABC Fitness (gym software vendor), Aug 2026 [S51] | About 7 to 12% of monthly dues transactions fail (own billing data); expired or replaced cards are the most common cause, then insufficient funds; retry insufficient-funds declines around payday; use a card updater and pre-billing notices. | D |
| Card network rules as summarised by PayPal [S50] | Visa and Mastercard retry limits and fees; Mastercard 10 in 24 hours, 35 in 30 days. | P/V |

**Conflicts and gaps**

- Visa's cap is 20 in 30 days in PayPal's current table; another source says 15. Stay far below either.
- Recovery-rate claims for gyms range from 58% (manual) to 85 to 95% (automated, vendor) [S51]; none is a controlled comparison.
- For a Stripe client the engine's `payment.retry` charges the saved card silently; it sends the pay link only when the card cannot be charged here (`src/lib/payments/spec.ts`). The customer should still be told on the first failure.

### 1.9 Subscription renewal reminders

**Best-supported pattern**

- **Timing.** Monthly plans: a notice 3 to 7 days before each charge is enough everywhere found. **Annual or long-term plans: one notice about 30 days before renewal**, which falls inside California's 15 to 45 days for terms of a year or longer [S8], Massachusetts' 5 to 30 days for terms over 31 days (rule effective 2 Sep 2025) [S9] and Utah's 30 to 60 days for terms over 45 days (effective 1 Jan 2025) [S9]. Add a second notice at 3 to 7 days `[A]`. Free trials: a notice before the trial ends (Utah: at least 3 days [S9]; Stripe's default is 7 days [S6]).
- **Content.** Product or service, charge amount and frequency, and how to cancel; California requires these in the annual reminder for contracts made or changed on or after 1 July 2025 [S10]. A price change needs 7 to 30 days' notice in California [S10].
- **Channel.** Email as the record; text as a convenience `[A]`.
- **Exit goals.** None needed (one message); the cancellation path must be one click away and not blocked by a save offer.
- **Annual reminders.** Minnesota (since 1 Jan 2025) and, from 1 Jul 2026, Connecticut require a yearly notice [S9] [S52]; Virginia may effectively require annual notices for monthly plans [S53].

| Source | Finding | Grade |
|---|---|---|
| FTC click-to-cancel rule vacated, 8th Circuit, 8 Jul 2025 [S54] | Federal rule gone; ROSCA, FTC Act section 5 and about half the states' auto-renewal laws still apply. | P/V |
| Kelley Drye 2025 round-up [S9] | Utah 30 to 60 days before renewal (terms over 45 days) and 3+ days before a trial ends; Massachusetts 5 to 30 days (terms over 31 days); Minnesota annual notice. | P/V |
| KTS on California AB 2863 [S10] | Annual reminder (product, frequency and amount, how to cancel); price-change notice 7 to 30 days; consent records kept the longer of 3 years or 1 year after the contract ends. | P/V |
| California AB 390 (2022), via law-firm summary [S8] | Reminder 15 to 45 days before renewal for terms of one year or longer; trials over 31 days, notice 3 to 21 days before. | V (statute text not opened) |
| Stripe [S6] | Trial-ending reminder 7 days before; renewal reminder days configurable; expiring-card email 1 month before. | P |

**Conflicts and gaps**

- Each state sets its own window; a single 30-day annual notice is my reading of where the windows overlap and depends on whether the boundaries are inclusive. Counsel.
- Sources disagree on what the vacatur revived (the 1973 or the 2010 rule). Not material for templates.

### 1.10 Lead nurture (long-term) and reactivation of old leads or customers

**Best-supported pattern** (thin evidence)

- **Nurture.** After speed-to-lead ends (day 7), one value email every 2 to 4 weeks for 6 to 12 months with a "still interested?" check `[A]`; texts no more than monthly and only to people who consented to marketing. Keep email count modest early: more than 5 emails before first contact lowered conversion by 36% [S11].
- **Reactivation.** Three touches, spaced about a week apart: soft check-in (email), a text with a booking link, a final email with a deadline `[A]`; stop after three unanswered touches and tag the contact `[A]`. Vendors suggest sunsetting non-openers at 120 to 180 days [S55] `[V]`.
- **Personalise.** A text with the person's name returned more questionnaires (90% vs 84%; relative risk 1.07, 95% CI 1.00 to 1.13; 618 people) [S56].
- **Expect a small lift.** The cleanest recall experiment found a generic text recall raised flu-shot uptake from 4.3% to 4.7% in 28 days (relative risk 1.095, CI 1.001 to 1.199; about 150,000 children) [S57]. Reactivation benchmarks from sellers (5 to 15% of a lapsed segment) [S55] are much higher; do not promise them.
- **Branching.** Reply or booking ends it; click without reply gets a call task `[A]`.
- **Exit goals.** `message.replied`, `appointment.booked`, a new deal, `do_not_contact`.
- **Legal windows.** A manual marketing call to a number on the national Do Not Call list needs an established business relationship: a purchase in the last 18 months or an inquiry in the last 3 months [S15]. Old leads fall outside that, so the call task must be preceded by a DNC scrub. Autodialled or prerecorded marketing, and marketing texts, need prior express written consent whatever the relationship [S15].

| Source | Finding | Grade |
|---|---|---|
| NYC Health Dept randomised recall text, 2017 flu season, published 2026 [S57] | 149,860 children; 4.7% vs 4.3% vaccinated in 28 days; RR 1.095 (1.001 to 1.199). | P |
| PROMPTS trial, Trials 2021 [S56] | Personalised vs standard text: response 90% vs 84%; first questionnaire returned 60% vs 52%. | P |
| HubSpot lead-nurturing list [S58] | Repeats "nurtured leads: 50% more sales-ready leads at 33% lower cost" (attributed to Forrester) and "47% larger purchases" (Annuitas); I could not find a primary source for either. | V |
| eightx win-back benchmarks [S55] | A good win-back flow converts 2 to 5% of recipients; program-wide reactivation 12 to 20%. | V |

**Conflicts and gaps.** Seller benchmarks and the one clean trial differ by an order of magnitude because they measure different things (a flow's conversion, a segment's reactivation, a one-text recall). Treat the trial as the floor.

### 1.11 New-client onboarding

**Best-supported pattern** (almost no direct evidence)

- **Timing.** Welcome within minutes of booking or signing, with the single next step; a check-in at day 2 to 3 and day 7; a 30-day check-in `[A]`. For memberships the first 90 days matter most: peak cancellations come in months 2 to 4 and the repo's onboarding pipeline targets "8 visits in 30 days" [I4].
- **Evidence for urgency.** In med spas 37% of people who book a second visit cancel it, but only 4% cancel after completing a second visit [S29], so the second visit is the moment to protect. About 15% of new gym members wait 2+ weeks for a first visit and about half quit within six months [I4].
- **Channel mix.** Email for the documents, text for the nudge `[A]`.
- **Exit goals.** First visit done, intake complete, kickoff held (`task.completed` exists as a trigger but not as a goal event; gap).

| Source | Finding | Grade |
|---|---|---|
| Wyzowl, 216 respondents, 2020 [S59] | Over 90% of customers feel companies could do better at onboarding. | V |
| Zenoti [S29] | Second-visit cancellation 37%, falling to 4% after a second completed visit. | D |

**Gaps.** Agency "onboarding improves retention 16%" and "92% vs 76% 90-day retention" claims circulate without primary sources; not used.

### 1.12 Daily digest and staff alerts

**Best-supported pattern**

- **Two tiers.** Real-time alerts only for things where minutes matter (new lead, missed call, a reply, a review of 3 stars or fewer, a failed payment over a threshold); everything else in one digest `[A]`. The speed-to-lead evidence is why the first tier exists [S1]. A randomised study found that delivering notifications in batches three times a day left people more attentive, more productive and in a better mood than constant notifications, and that turning notifications off entirely raised anxiety [S60].
- **Timing.** One digest at the start of the working day (the shared template's 07:00) and, optionally, one late afternoon `[A]`; skip empty days (already set).
- **Content.** Yesterday's leads and wins and today's tasks (what the engine's fixed sentence gives), plus: leads with no first response, missed calls with no call-back, invoices past due, tomorrow's appointments at no-show risk `[A]`. The engine's digest is a fixed sentence, so these need engine work.
- **Channel.** Email and in-app; no text to staff exists.

| Source | Finding | Grade |
|---|---|---|
| Fitz et al., Computers in Human Behavior 2019 [S60] | 237 people, randomised: batching three times a day improved attention, productivity and mood and lowered stress; no notifications at all raised anxiety and fear of missing out. | P |

**Gaps.** No source on digest content for small-business CRMs. All content choices are `[A]`.

### 1.13 Win-back after a lost deal

**Best-supported pattern** (vendor claims only; `[A]` for the schedule)

- **Timing by lost reason.** "Not now" or timing: 30 to 45 days. Price: 60 to 90 days, with a financing option stated without payment terms (the engine blocks "$X per month" in marketing). Went with a competitor: 90 to 180 days, a "how is it going?" check. No response: one last touch at 30 days, then stop `[A]`.
- **Touches.** One email, one text if consented, one call task; maximum 3 `[A]`.
- **Evidence.** Seller claims put revival at 5 to 10% with no source [S61]; the same pages cite a statistic that 61% of lost deals are lost to indecision, not to a competitor (Ebsta, secondhand) [S61]. All V.
- **Legal.** The 3-month inquiry window for an established business relationship (section 3.1) ends before most win-back timing; use the consent path, not the relationship path.
- **Exit goals.** Reply, a new deal, `do_not_contact`.

### 1.14 Referral asks

**Best-supported pattern**

- **Timing.** After a clear positive moment: job completed and paid, a 4 or 5 star review, or a high satisfaction score `[A]`; a second light reminder 14 days later `[A]`.
- **Why.** In a 3-year study of about 10,000 bank customers, referred customers were worth at least 16% more and churned about 18% less [S62]. 83% of people globally trust recommendations from friends and family (Nielsen, 2015) [S63].
- **Mechanism.** Give the customer a link or code to share. **Do not text the friend's number the customer typed in**: consent belongs to the person receiving the text and does not transfer [S24] [S64]; a 2025 court allowed claims over pre-filled referral texts to go ahead [S65].
- **Rewards.** Disclose any incentive. Some industries ban or restrict paying for referrals: Florida roofers may not pay or take compensation for referrals tied to insurance proceeds [S66]; legal referral fees are governed by the bar rules [I5]; mortgage kickbacks are restricted [I6].
- **Exit goals.** A referral recorded (tag or field), reply, or the second reminder sent.

| Source | Finding | Grade |
|---|---|---|
| Schmitt, Skiera and Van den Bulte, Journal of Marketing 2011 [S62] | About 10,000 customers of a German bank over almost three years: referred customers' value at least 16% higher; churn about 18% lower (the churn figure is from a managerial summary). | P |
| Nielsen Global Trust in Advertising 2015 [S63] | 83% completely or somewhat trust friends' and family's recommendations (84% in 2013; earlier years higher). | D |
| FCC 2015 order [S24] | A provider that automatically sends invitations to a user's contacts is the initiator of those texts; consent must come from the current subscriber. | P |

---

## 2. Industry specifics

Only what changes a template. Everything not tagged is covered by section 1.

### 2.1 HVAC

- **Answer rates are the worst of any trade.** A person answered 34% of HVAC calls in the Invoca July 2026 benchmark (plumbing 74%, all home services 52%) [S21]. HVAC is also the trade where Google now charges for unanswered calls over 20 seconds from 1 Oct 2026 [S21]. So missed-call text-back (1.2) is the highest-value template, and its alert must reach a person fast: add task and email to the in-app channel, and do not rely on staff texts (the engine has none).
- **Seasonal tune-ups and memberships.** The repo's HVAC memberships pipeline has "tune-up 1 and 2 scheduled/done" and "renewal due 60 / 30 / 0 days" stages [I1] but no workflow drives them. Vendor claims of 35 to 40% higher renewal with automated reminders are unsourced and not used; the one number found for plan retention is roughly 65 to 75%, itself vendor-biased [I1]. Reminder timing windows (spring for cooling, fall for heating) come from vendor guides, not studies `[A]`.
- **Do not write "annual tune-up" as a universal rule.** ENERGY STAR advises monthly filter care and an annual professional visit in US guidance, while Natural Resources Canada says gas and propane furnaces should be serviced at least every two years and oil-fired units yearly [S67] [S68] `[V]`. Let the plan's own schedule fill the number into the copy.
- **Emergencies.** A gas smell or carbon-monoxide alarm is never handled by an automated flow; the repo's rule is to tell the caller to leave and call 911, then alert the on-call tech (PHMSA lists using a phone near a leak as something to avoid) [I1]. The owner, counsel and insurer must sign off the script. A template reply to "no heat" or "no AC" should route to the on-call person by task and email within minutes.
- **Financing copy.** "As low as $X a month" in a marketing message is blocked by the engine (Reg Z terms) and the repo notes the legal basis [I1]. Estimate follow-ups that mention financing must say "financing available" without payment terms.
- **Estimate follow-up.** Marketing leads close at 25 to 35%, technician-generated leads at 75 to 85%, service-agreement customers at 70% (repo notes from ServiceTitan material) [I1]; this is why technician-originated estimates deserve an earlier human call than web estimates `[A]`.

### 2.2 Plumbing

- **Emergencies dominate.** Plumbers answered 74% of calls in the same benchmark [S21], so text-back matters less than after-hours triage. The template needs one emergency path (leak, sewer backup, no hot water): classify the first reply, alert the on-call person, send the "shut off the water at the main if you can do so safely" line only if the business approves that wording `[A]`.
- **Memberships.** Annual inspection and water-heater flush plans (the repo's pipeline) use the same renewal-notice rules as HVAC (3.5).
- **Water-heater age.** The `water_heater_candidate` tag exists; an age-triggered nurture is a missing template (section 5).

### 2.3 Roofing

- **Storm events.** There is no storm trigger. A storm surge is a manual or tag-based start for the people already in the CRM with consent. Do not text or call storm leads who have not consented (TCPA class actions nearly doubled in H1 2025, per the repo's notes) [I3].
- **Insurance rules that edit the copy.**
  - Florida bars a roofer from offering any rebate, gift, waiver of a deductible, or anything of value to get an inspection or a claim, from paying or taking referral fees tied to insurance proceeds, and from acting as an adjuster unless licensed. Ads that urge a claim need 12-point warnings, contracts need a specific notice or the owner can void within 10 days, and fines reach $10,000 per violation [S66]. (A 2021 injunction against the advertising provisions was reported in a secondary source; status unverified [S69].)
  - Texas: a contractor may not offer to waive, rebate or absorb a deductible, may not act as a public adjuster, and contracts of $1,000 or more tied to an insurance settlement need a deductible notice [S70].
  - So the claim-status and deductible messages must say plainly that the homeowner pays the deductible and must never use words like "covered", "free" or "we'll handle your deductible". Add these words to the lint block list (section 6, Q9).
- **Claim deadlines.** Florida: the first notice of a property claim is due within one year of the date of loss, with six extra months for supplemental claims (secondary law-firm summary) [S69]. Texas: statute is generally two years but many policies set one year, so the policy controls [S69]. A claim-status workflow can include a "date of loss" reminder, but the exact day belongs to the policy, not to the template `[A]`.
- **Review request timing.** Trigger on "final inspection" or "paid", never on "contract signed" (0.2 finding 1). The roofing overlay already moves the pay link to `final_inspection`; the review should follow it.
- **Estimate cycle.** The overlay's slower estimate follow-up (first touch at 48 hours, call at day 14) fits a retail proposal waiting on financing or an adjuster; it has no data behind it either way (1.6).

### 2.4 Law firms

- **Intake speed is the whole game, and the market is bad at it.** In Clio's 2024 mystery shop 40% of 500 firms answered the phone and 33% answered email; 48% neither answered nor called back [S18]. Callers who spoke to a person were over three times as likely to recommend the firm as the average shopper [S18]. The repo's research quotes a chat-intake median response of 13 minutes, with only 25% of firms under 5 minutes [I5]. A 5-minute speed-to-lead target is therefore a real edge, not a stretch.
- **Conflict check before substance.** Under ABA Model Rule 1.18 a firm can be disqualified by what a prospective client says in an intake; ABA Formal Opinion 510 (20 Mar 2024) says to collect only the information needed to decide whether the firm may and will take the matter [S71]. So the first automated reply collects names (client and adverse party) and the nature of the matter only; it never asks for facts, and no SMS carries case details.
- **First message wording.** Scheduling and next step only; say that sending a message does not create a lawyer-client relationship until an engagement letter is signed `[A]`; counsel decides the exact line per state.
- **No cold outbound.** The ABA Model Rule 7.3 (2018) forbids only live person-to-person solicitation, and a text is not treated as live [S72]; Pennsylvania departed from the model and counts text messages as person-to-person contact [S73]. Combined with the TCPA, templates for law firms start only from an inquiry the person made [I5].
- **Conflict and decline messages.** A prospective client who is declined should be told clearly, with any time limit on their claim noted `[A]` (counsel). The repo's law pack has no such template.
- **Reviews and referrals.** No incentives (Google, state bar rules); referral fees are regulated by the bar [I5].

### 2.5 Med spas and other appointment businesses

- **Baseline.** In 2025 med spas saw 4% no-shows and 14% cancellations, and 37% of people who book a second visit cancel it [S29]. The second visit is the retention lever (1.11).
- **Deposits and holds.** Vendor guidance is $25 to $50 for general treatments and $100 to $200 or prepayment for injectables and laser [S29]; the effect is single-practice testimonials, no study [S29]. A deposit message is transactional but contains financial content, which the healthcare TCPA exemption forbids in exempt texts (3.1), so send it by email or as a separate non-exempt message.
- **HIPAA.** Appointment reminders are treatment communications and need no authorisation, but content must be the minimum: date, time, provider, place, how to change; avoid specialty or treatment names that imply a diagnosis [S74]. A cosmetic business that is not a HIPAA covered entity cannot rely on the TCPA healthcare exemption and needs consent like anyone else `[A]` (counsel).
- **Review replies.** The Office for Civil Rights settled with a dental practice for $10,000 after it answered Yelp reviews with patient details [S75]. Any reply template for a healthcare business must not confirm the reviewer is a patient or mention care. The AI-draft instruction in `review_reply` should say so.
- **Recall.** Dental, vet, chiropractic and salon packs have a retention pipeline (due, reminder sent, overdue, lapsed, win-back) with no workflow. Expect a small lift from a generic recall text (1.10).

### 2.6 B2B services and coaching

- **Show rate.** Book the call for the same day or the next few days: demo no-shows were 6.9% same-day, 9.6% next-day and 23% for bookings 8+ days out [S26]. Three reminders: at booking, the day before, and 30 to 15 minutes before [S26].
- **Proposals.** Average close 34%, digital marketing 48%; e-signature adds 15% to close rate and speeds close by 60% [S40]. The engine's `signing.send` already reminds every 3 days up to 3 times and expires after 30 days (both marked `[A]` in the code).
- **Outbound email.** Any cold email falls under CAN-SPAM (3.3). Reply rates are low: 0.59% at step 1 and 0.30% at step 3, and the best step count is 3 to 5 [S12]. Never text cold prospects.
- **Renewals.** Auto-renewal law applies to retainers billed automatically (3.5).

### 2.7 Memberships and gyms

- **Failed payments.** About 7 to 12% of monthly dues transactions fail; expired cards are the biggest cause; retry insufficient-funds declines around payday and send a pre-billing notice [S51]. The membership pack has a failed-payment pipeline but the only failed-payment workflow is the shared invoice one.
- **Cancellation law.** The repo's research lists the rules to build around: cancel by the same channel as sign-up, a timestamped request, save offers only next to a direct cancel link, renewal and price-change notices (California AB 2863, Vermont 30 to 60 days, New York City 5 to 30 days ahead) [I4]. Any "save" template must never block cancellation.
- **Onboarding.** The first 90 days: "8 visits in 30 days" is the repo's target [I4]. About 55% of operators send no reminder before a tour [I4].

### 2.8 Consult businesses (coaches, consultants, mortgage, insurance, real estate)

- **Long cycles need real nurture** (the consult base pack has a nurture pipeline with no workflow). Cadence evidence is thin (1.10); the engine's caps (3 marketing texts a day) are not the constraint, trust is.
- **Mortgage.** Marketing messages cannot state payment terms (Reg Z; the engine blocks the patterns), and referral kickbacks are restricted [I6].
- **Insurance.** Renewal-shopping season makes a 60/30/0 renewal outreach valuable `[A]`; the repo's research cites 21 to 24% premium increases as the driver [I6].

### 2.9 The AI-agency pack's own sales flow

The overlay has four pipelines and five workflows, three of which only create checklists or fields.

- **Sales** (sourced, contacted, replied, demo done, discovery, breakdown, proposal, contract out, won): needs demo reminders and no-show recovery (6.9% vs 23% by lead time [S26]), proposal and contract follow-up (Proposify [S40]), and signing reminders (`signing.send`).
- **Delivery** (paid, intake sent, intake complete, compliance submitted, build, tests, live): intake-form reminders at day 1, 3 and 7 `[A]`, plus a customer-facing note when the A2P status changes (the overlay only sets a field and makes an internal task). Registration timing figures in the repo's research: toll-free review about 3 business days, sole-proprietor verification code within 24 hours [I7].
- **Renewals and support:** renewal notices (3.5), client health check-ins at 30, 60 and 90 days `[A]`, and a support acknowledgment.
- **Outbound prospects** (tag `outbound_prospect`, `cold_email`): email only, CAN-SPAM, 3 to 5 steps [S12].

---

## 3. Rules that shape templates

Facts with sources. "Template consequence" is what a lint rule or an author should do about it.

### 3.1 TCPA, quiet hours and the state "mini-TCPA" laws

| Rule | What the text says | Template consequence | Source |
|---|---|---|---|
| Federal quiet hours | No telephone solicitation to a residential subscriber before 8 a.m. or after 9 p.m., local time at the called party's location. | Applies to marketing; the engine window (09:00 to 20:00) is stricter. | [S15] |
| What a "solicitation" is | A call or message made to encourage a purchase; it excludes messages sent with the person's prior express invitation or permission, or to someone with an established business relationship. | Reminders, receipts and replies to a request are not solicitations; review requests, nurture, referral asks and win-backs are marketing (the repo already labels reviews and estimates marketing). | [S15] |
| Established business relationship | A purchase within the last 18 months, or an inquiry or application within the last 3 months; ends on a do-not-call request. | Old leads (over 3 months) and old customers (over 18) are outside it: no manual marketing call to a number on the national list. | [S15] |
| Written consent | Autodialled or prerecorded marketing to a wireless number needs a signed (e-signature allowed) agreement with a clear statement that consent is not a condition of purchase. | Marketing texts need marketing consent on file; the gate enforces it. | [S15] |
| Revoking consent | "Stop, quit, end, revoke, opt out, cancel, unsubscribe" by text revoke consent per se; any reasonable method counts; honour within 10 business days; one confirmation text is allowed, within 5 minutes to be presumed valid, with no marketing in it. | The first-text opt-out line; the engine sends the confirmation. | [S15] |
| Healthcare exemption | For healthcare providers' calls and texts to the number the patient gave: only appointment and exam reminders and similar care messages; provider name and contact; no marketing, billing or financial content; concise, generally 160 characters or less; one message a day and at most three a week; an easy opt-out and "STOP" for texts, honoured immediately. | A "healthcare mode" lint profile (Q18): 160 characters, one a day, three a week, no deposit or payment text. | [S15] |
| Florida | Calls and sales calls not before 8 a.m. or after 8 p.m. local time; no more than 3 solicitation calls from any number in 24 hours on the same subject (Fla. Stat. 501.616(6)). The Florida Telephone Solicitation Act (501.059) covers text messages, requires prior express written consent for automated texts, gives the person actual damages or $500 (up to three times for a willful violation), and lets a person sue only if texts continue 15 days after replying STOP. | Quiet hours 8 to 8 and a cap of 3 per 24 hours; the engine's window and its marketing cap of 3 already meet both. | [S76] [S77] |
| Oklahoma | Telephone Solicitation Act of 2022, effective 1 Nov 2022: not before 8 a.m. or after 8 p.m.; no more than 3 calls in 24 hours on the same subject from any number; written signed consent that names texts. | Same. | [S78] |
| Maryland | Stop the Spam Calls Act, effective 1 Jan 2024: 8 a.m. to 8 p.m.; no more than 3 calls or texts in 24 hours on the same subject; written consent. | Same. | [S79] |
| Washington | Commercial telephone solicitors may not place calls received before 8 a.m. or after 8 p.m. local time (RCW 19.158.040). Commercial texts to Washington numbers are governed by a separate section (RCW 19.190.060). | Same window. | [S80] |
| Texas | Telephone solicitors may call 9 a.m. to 9 p.m. Monday to Saturday and noon to 9 p.m. Sunday (Bus. & Com. Code 301.051). SB 140 (effective 1 Sep 2025) brings text messages into the definition of telephone solicitation for the registration chapter and makes violations deceptive trade practices. | The engine's Sunday start of 12:00 is for this. | [S81] [S82] |
| Others (secondary) | Connecticut 9 a.m. to 8 p.m.; Virginia 8 a.m. to 9 p.m. with a 10-year suppression after STOP. | The engine window covers both; the 10-year suppression is a data-retention point. | [S83] |

**Conflict.** One secondary table gives Oklahoma and Washington as 8 a.m. to 9 p.m. [S83]. The Oklahoma enrolled bill and the Washington statute summary both say 8 p.m. [S78] [S80]; the repo's older hospitality note says Oklahoma is 9 p.m. [I8]. Use 8 p.m. everywhere. Florida's 8 p.m. and 3-per-24-hours limits sit in the telemarketing act (501.616), not in 501.059 as some summaries say [S76] [S77]; whether 501.616 reaches texts is unsettled, so treat it as applying.

**Net result.** The engine's default (09:00 to 20:00 local, Sunday from 12:00, 3 marketing texts and 5 texts per 24 hours) is inside every window found. Quiet-hours lint is therefore a check that no template *widens* it (a `send_window` outside 09:00 to 20:00, or `send_anyway` on a marketing step).

### 3.2 Carrier, 10DLC and CTIA rules

| Rule | What the text says | Template consequence | Source |
|---|---|---|---|
| Opt-out wording | State in the message how and with what words to opt out; standardised "STOP" wording; read normal-language opt-outs too; support more than one opt-out method; send one final confirmation, then nothing. | The first text of every workflow has "Reply STOP to opt out" in its authored text (the engine appends it if missing, but the authored text decides the length). | [S84] |
| Twilio policy | Include "Reply STOP to unsubscribe" or an equivalent in the initial message; consent is specific to each sender and subject; identify the sender in every message except an ongoing conversation; no snowshoeing (spreading identical messages across numbers); no misspelled opt-out phrases. | Business name in every text (the engine adds it to the first). | [S64] |
| Opt-in is not transferable | A consumer's opt-in applies only to the campaign and sender it was given for; no rented or shared lists. | Referral and "tell a friend" templates cannot text a friend's number. | [S84] |
| Link shorteners | Where a shortener is used it must be dedicated to the sender's exclusive use; linked pages must identify the owner and give contact information. Shared public shorteners (bit.ly, tinyurl, goo.gl, t.co) risk filtering with no recourse and make 10DLC campaign vetting fail (error 30892). | Never put a public shortener in a template; use the tracked link on the app's own domain or the business's own domain. | [S84] [S85] [S86] |
| SHAFT content | Sex, hate, alcohol, firearms, tobacco content is the main carrier-filtering trigger; Twilio lists T-Mobile fees for SHAFT violations after a prior warning; also cannabis, CBD, vape, illegal drugs, gambling. | A block list of terms in shared templates; the repo's compliance notes add cannabis and CBD as unsendable [I7], and alcohol for restaurants needs the age-gate flow [I8]. | [S87] |
| Length | A text of up to 160 GSM-7 characters is one segment; longer messages are split into segments of 153. A single emoji or curly quote makes the whole message UCS-2: 70 characters for one segment, 67 per segment after that. Some characters (such as `{` and `]`) count as two. Twilio accepts up to 1,600 characters. | Count segments, not characters (Q7). Use straight quotes and no emoji. | [S88] [S87] |

### 3.3 CAN-SPAM and the Gmail/Yahoo bulk-sender rules

| Rule | Text | Template consequence | Source |
|---|---|---|---|
| Header and subject | From, To, Reply-To and routing information must be accurate; the subject must reflect the content. | No fake "Re:" subjects; subject names the thing. | [S89] |
| Identify as an ad; postal address | A commercial message must be identified as an ad and carry a valid postal address. | Every marketing email carries `{{business.address}}` (the engine does not add it). | [S89] |
| Opt-out | A clear way to opt out; honour within 10 business days; the mechanism must work for at least 30 days after sending; no fee, and no more than an email address or one web page. | The engine's unsubscribe link and headers meet this. | [S89] |
| Penalty | Up to $53,088 per violating email. | Severity of the address rule. | [S89] |
| Transactional or relationship | Exempt from most rules only if the primary purpose is transactional or relationship (completing an agreed transaction, warranty and safety information, account changes, and similar); read narrowly; a subject or lead-in that looks commercial makes it commercial. | Do not add offers to reminders or receipts. | [S89] |
| Gmail bulk senders | Senders of more than 5,000 messages a day to Gmail need SPF, DKIM and DMARC; marketing mail needs one-click unsubscribe (RFC 8058 headers) plus a visible link; keep the spam rate under 0.30% and aim for under 0.10%. | Applies to the sending domain, not to template text; the engine adds the headers. | [S90] |

### 3.4 Reviews: Google, FTC, Yelp and healthcare

| Rule | Text | Template consequence | Source |
|---|---|---|---|
| Google, fake engagement | Merchants may not discourage or prohibit negative reviews, selectively solicit positive reviews, offer payment, discounts, free goods or services for a review, or solicit content that is not a genuine experience. | One message to everyone; no sentiment screen before the public link; no incentive words. | [S33] |
| Google, asking and replying | You may share a review link or QR code. Replies should be short, personal, not promotional; do not share a reviewer's private details. | `review_reply` instructions. | [S35] [S37] [S91] |
| FTC reviews rule | See 1.5: sections 465.2 to 465.8, effective 21 Oct 2024; no specific ban on asking only satisfied customers, but possible deception under the FTC Act. | Same as Google. Civil penalties apply to knowing violations (the repo's research puts the figure at $53,088 per violation under 16 CFR 1.98 [I2]). | [S38] [S39] |
| Yelp | Never ask for reviews; solicited reviews may be filtered; no incentives. | No Yelp link in any request. | [S34] |
| HIPAA | A healthcare practice that answers reviews with patient details breaks the Privacy Rule (OCR settled for $10,000). | No patient facts in a reply. | [S75] |

### 3.5 Subscriptions and auto-renewal

| Rule | Text | Template consequence | Source |
|---|---|---|---|
| Federal | The FTC's click-to-cancel rule was vacated on 8 Jul 2025 (*Custom Communications v. FTC*); ROSCA, the FTC Act and state laws still apply. | State law decides the timing. | [S54] |
| California | Terms of a year or longer: reminder 15 to 45 days before renewal; trials over 31 days: notice 3 to 21 days before they end (AB 390, from 2022). From 1 Jul 2025 (AB 2863): an annual reminder stating the product, the amount and frequency, and how to cancel; price-change notice 7 to 30 days before; consent records kept the longer of 3 years or 1 year after the contract ends. | 30-day annual notice; annual reminder content. | [S8] [S10] |
| Massachusetts | 940 CMR 38.05, effective 2 Sep 2025: terms over 31 days get a notice 5 to 30 days before renewal; shorter terms get either that or a receipt each charge with the amount and cancellation instructions. | Same. | [S9] |
| Utah | Effective 1 Jan 2025: renewal notice 30 to 60 days before for terms over 45 days; trial notice at least 3 days before any trial ends. | Same. | [S9] |
| Minnesota, Connecticut, Virginia | Minnesota: written annual reminder, effective 1 Jan 2025. Connecticut: annual reminder from 1 Jul 2026. Virginia: renewal notice where a renewal extends a contract past 12 months, possibly meaning annual notices for monthly plans. | Annual reminder for every continuous plan. | [S9] [S52] [S53] |

### 3.6 Payments, collection and deposits

| Rule | Text | Template consequence | Source |
|---|---|---|---|
| Card-network retries | Visa: no retries on hard declines; up to 20 retries in 30 days otherwise (another source says 15). Mastercard: hard-decline codes forbid further attempts; 10 retries in 24 hours and 35 in 30 days before fees. | Keep schedules to 3 to 8 retries over 1 to 2 weeks. | [S50] |
| Collecting a consumer debt | The federal FDCPA does not reach original creditors; Florida's FCCPA covers "any person" collecting consumer debt and (per an older bill text) restricts contact between 9 p.m. and 8 a.m. | The text window already covers it; use email for off-hours. Counsel on the current text. | [S48] |
| Home-improvement deposits | California: a down payment may not exceed the lesser of $1,000 or 10% of the price (CSLB). Maryland: no more than one third before or at signing. Pennsylvania: one third, plus special-order materials, for contracts over $1,000. | `deposit_on_won` cannot hard-code 30%. | [S2] [S3] [S4] |
| Door-to-door sales | FTC Cooling-Off Rule: 3 business days to cancel sales of $25 or more at the home; emergency repairs exempt but extra items sold are not. | Not a message rule; contract stage. | [I2] |
| Roofing, insurance | See 2.3. | Block list and required notices. | [S66] [S70] |
| Law | ABA Model Rules 7.3 and 1.18, Formal Opinion 510. | See 2.4. | [S71] [S72] [S73] |

---

## 4. Per-template upgrade notes

The upgrades are my recommendations: each is `[A]` unless a source tag follows it. Each block: **Today** (what the JSON does), **Gaps** (against section 1), **Upgrade** (what to change, with the numbers and sources), **Engine** (whether the engine can already do it). Step ids are given where a change is a small edit. "Keep" lists what is already right so it is not lost in a rewrite.

Priority marks: **P1** (wrong or unsafe today), **P2** (clear gain), **P3** (polish).

### 4.1 `speed_to_lead` (Speed to lead) · P1

**Today.** `lead.received` creates a deal and the tag `web_lead`, sends a text (transactional, email fallback), waits 15 minutes for a reply, sends a second text on timeout, then creates a call task due in 1 hour. `stop_on_reply` is on; no goals.

**Gaps.**

- The first human call falls due about 76 minutes after the lead (15-minute wait plus a 1-hour task). The benchmark is minutes: contact odds drop about 5x between minute 5 and minute 10 [S1], and the conversion lift at 1 hour is +36% against +391% at 1 minute [S11].
- Nobody is alerted. There is no `internal_notice`.
- A lead outside 09:00 to 20:00 waits for the window. The email fallback is used when a text is blocked, not when it is held, so nothing is sent until morning.
- The text is an acknowledgement ("we will get back to you shortly") with no question and no booking path.
- The second text at 15 minutes has no evidence behind it; the evidence-backed second touch is a second call at 30 to 60 minutes [S11].
- It stops after one day. Data say persistence to about 6 call attempts and up to 5 emails in 30 days is the productive range [S11].
- No goals: a booking, a team reply or a stage move does not stop it.

**Upgrade.**

1. First step: `internal_notice` to the assigned person on task, email and in-app.
2. Call task `due_in_hours: 0` (was 1). Add `assign_owner` with rotation if more than one person takes leads.
3. Send the email at the same time as the text (email has no quiet hours), with the booking link. Mark both transactional (they answer the person's request).
4. Replace the 15-minute nudge with call tasks at +30 to 60 minutes and +1 to 2 hours, each only if the person has not replied and the deal is still in the first stage [S11]. Use a `conditions` wait or an `if_else` on the stage.
5. Day 1 (late morning): second text and fourth call. Day 3: second email and fifth call. Day 7: sixth call, then `workflow.start` of the nurture workflow (1.10). Cap: 3 texts in 7 days, 5 emails in 30 days `[A]` and [S11].
6. Goals: add `appointment.booked`, `team.replied`, `opportunity.stage_entered` (pipeline sales, stage `contacted`).
7. Rewrite the first text: business name, first name, one question about the job, 160 characters or less, with "Reply STOP to opt out" in the authored text `[A]`.

**Engine.** All of it exists except a text alert to staff (EN136) and "wait until stage changes" as an event (use `conditions`).

**Keep.** `stop_on_reply`, the deal and tag, the email fallback.

### 4.2 `appointment_reminders` (Appointment reminders) · P2

**Today.** On `appointment.booked` or `appointment.changed`: ends unless the visit is still ahead; confirmation text now; at T-24h a text asking C or R; waits for any reply until T-4h (20 hours, capped by T-2h); no reply: call task "Call to confirm"; at T-2h a last text. Goals: cancelled and reschedule requested end it. All texts are transactional, class "appointment", with email fallback.

**Gaps.**

- No 3-day reminder. The best arm of the largest trial was 3 days plus 1 day (4.4% missed) vs 1 day alone (5.3%) vs 3 days alone (5.8%) [S5].
- No consequence statement; naming the cost of a missed visit cut misses from 11.1% to 8.4% [S27].
- No branch for known no-show risk. In the highest-risk quartile 23.3% of visits were missed and two reminders brought it to 20.5% vs 24.2 to 25.0% [S5]; voice outperformed text in a meta-analysis [S13].
- The call-to-confirm fires at about T-4h, too late to refill a slot `[A]`.
- Healthcare: confirmation, 24-hour and 2-hour texts can put two or three messages in one day, above the exemption's one a day and three a week [S15].
- For long lead times (8+ days) nothing is sent between booking and T-24h; no-shows rise with lead time [S25] [S26].

**Upgrade.**

1. Add a T-72h reminder (record wait `offset_minutes: -4320`, `if_passed: skip`) with date, time, place and one plain sentence that the slot is held for them and a late change lets someone else have it [S27]. For bookings 8+ days ahead add one at T-7d `[A]`.
2. `if_else` on tag `no_show_risk` (the appointment pack defines it): add a call task at T-24h and, where the business uses them, a card-on-file requirement upstream [S5] [S13].
3. Move the confirm-call to 4 to 6 hours after the 24-hour reminder for businesses with a waitlist (set `timeout_minutes` to 240 to 360) `[A]`.
4. Healthcare profile variant: confirmation by email, then texts at T-72h and T-24h only, each 160 characters or less with provider name and contact, no money or marketing words, STOP as the opt-out [S15].
5. Keep the 2-hour text for short-notice services (salon, barber); drop it for healthcare.

**Engine.** Everything exists (record waits, tag conditions, call as a task).

**Keep.** The C/R keywords, the `if_passed: skip` use, `ends_by`, the call fallback, both goals.

### 4.3 `no_show_rebook` (No-show rebook) · P2

**Today.** On `appointment.no_show`: wait 60 minutes, email with the booking link, wait 48 hours, second email, call task (no due time). Goal: `appointment.booked`. `stop_on_reply` on. Email only.

**Gaps.** No text; one call attempt with no due time; the no-show is not recorded for future reminders; no policy line. The retina data show the second call rebooks far more than the first (13% then 44%) [S30].

**Upgrade.**

1. Immediately: `add_tag` `no_show_risk` (feeds 4.2).
2. At +60 minutes: a text (160 characters, no blame, one booking link) and the email `[A]`.
3. Day 1: call task due now. Day 2: second email (keep). Day 3: second call task. Day 7: last text; end.
4. If the business charges a late-cancel or no-show fee, state the policy once in the first message (counsel on wording) [S29].

**Engine.** Exists.

**Keep.** The 60-minute pause, the goal, `stop_on_reply`.

### 4.4 `review_request` (Review request) · P1

**Today.** Trigger: any deal enters a "won" stage in any pipeline. Wait 24 hours, text (marketing, email fallback) with `{{review.link}}`, wait 72 hours, second text. Goals: `link.clicked`, `review.received`; `stop_on_reply`; re-entry after end.

**Gaps.**

- **Wrong trigger.** `stage_kind: "won"` with no pipeline matches every pipeline's won stage (job-estimate: signed *and* paid; membership: joined, saved from cancelling, payment recovered, rejoined; consult: signed, referral received, converted; b2b: contract won, completed, renewed; appointment: treatment plan scheduled, returned). A customer can be asked before the work, or several times.
- No dedupe: re-entry "after end" allows a new ask every time a deal is won.
- The second message repeats the first; one reminder at most is my preference `[A]` (vendor advice varies, 1.5).
- Length: `{{review.link}}` is a long tracked link, so these texts are two segments (section 6, Q7).
- Timing is untested, and the sources conflict (1.5).
- No safeguard against a Yelp review URL set in the client's review setting [S34].

**Upgrade.**

1. **Per-pack trigger.** Job-estimate and roofing: `opportunity.stage_entered` with `pipeline_key: "delivery"` and the paid stage (roofing: final inspection or paid, never signed). Appointment packs: `appointment.completed`, first completed visit only. Memberships: 30 days after joining with a minimum number of visits `[A]`. B2B: delivery `completed`. Consult: engagement closed. The trigger's params already accept `pipeline_key` and `stage_key`.
2. **Dedupe.** First step: `if_else` on tag `review_requested` (defined in the appointment, consult and job-estimate packs; add it to b2b, membership and visit): present, exit. Last step: `add_tag review_requested`. Limit to one ask per contact per 180 days `[A]`.
3. **Timing test.** Use the engine's `split`: 50% at 24 hours, 50% at 3 days after the job [S32].
4. **Channels.** Message 1: text. Message 2 at +3 days: **email**, not a second text, different wording; email is the method consumers say works best (40%) [S32]. Text plus email produced the most reviews per request in one vendor dataset [S14].
5. **One message for everyone**, with "If something wasn't right, reply and the owner will call you" as the private route `[A]`, counsel. No branching of the review link on satisfaction [S33].
6. **Lint** the review URL's domain (not yelp.com) and the words in the body (no discount, free, gift card, $ off, reward).
7. Healthcare: check state board testimonial rules (not researched) `[A]`.

**Engine.** Exists.

**Keep.** The two goals, `stop_on_reply`, marketing purpose, SMS with email fallback.

### 4.5 `daily_digest` (Daily summary) · P3

**Today.** Every day at 07:00, `digest.send` to owners and admins, skipped when empty.

**Gaps.** The engine's fixed sentence covers yesterday's leads and won deals and today's tasks. It misses what needs action now: leads with no first response, missed calls with no call-back, past-due invoices, low-star reviews, tomorrow's appointments at risk. All other alerts depend on someone opening the app.

**Upgrade.** (1) Engine: widen the digest content as listed (the content is not in the template). (2) Add a second, late-afternoon digest only for "still-open urgent items" `[A]`. (3) Add a small set of real-time alert workflows, because minutes matter for these and nothing else [S1]: new lead, a reply, a review of 3 stars or fewer, a failed payment, an invoice over a threshold (Stripe's recipe uses $500) [S45]. (4) Keep batching everything else: three batches a day left people more attentive and less stressed than constant alerts [S60].

**Engine.** Digest content: GAP. Alert workflows: yes. Text to staff: GAP.

**Keep.** 07:00 and `skip_if_empty`.

### 4.6 `missed_call_text_back` (Answer a missed call) · P1

**Today.** `call.missed`: in-app alert to the assigned person, task "Call back", one text (transactional, errors continue), 20-minute wait (the rate limit between texts to one caller).

**Gaps.** The alert is in-app only; the task has no due time; on a configured closed day the gate holds the text; no after-hours wording; no email follow-up; no emergency path.

**Upgrade.**

1. Alert channels: `["task","email","in_app"]`.
2. Task `due_in_hours: 0`, and an SLA of 5 minutes in hours `[A]` (MIT [S1]).
3. `send_anyway: true` on the text so a holiday does not hold it; quiet hours still apply `[A]`.
4. Keep the text under 160 characters with the opt-out; one open question; no link; no promised time unless covered `[A]`.
5. After the 20-minute wait, if the contact has an email, send a transactional email with the booking link `[A]`. (The one-text limit applies to texts; an email is allowed.)
6. Companion reply workflow for trades: on `message.replied`, `ai_classify` into emergency / booking / question and alert the on-call person by task and email `[A]`.

**Engine.** Exists, except a text to staff.

**Keep.** The structure (alert, task, one text, wait) and `on_fail: continue` on the text.

### 4.7 `invoice_reminders` (Invoice reminders, due soon) · P2

**Today.** `invoice.sent`: waits until 3 days before the due date at 09:00 in the client's zone, then one email with the pay link. If that moment has already passed (`if_passed: exit`) nothing is sent.

**Gaps.** An invoice due in under 3 days, or due on receipt, gets no reminder at all. No due-date touch. Email only.

**Upgrade.** (1) Keep 3 days; for net-30 and longer use 5 to 7 [S42]. (2) Add a due-day reminder (record wait `offset_minutes: 0`) [S42]. (3) Change `if_passed` from `exit` to `skip` so short-term invoices still get the due-day reminder. (4) Keep the pay link prominent: online payment is the strongest speed lever in Xero's data [S44]. (5) Optional consumer text on the due day, transactional.

**Engine.** Exists.

**Keep.** `reentry: never`, goals for payment and void.

### 4.8 `invoice_chaser` (Invoice chaser, overdue) · P2

**Today.** `invoice.overdue`: text with email fallback at overdue day 1, again at about day 7, again at about day 14 (adds the phone number), then a call task at about day 30. Goals: paid, disputed, replied, voided. Transactional.

**Gaps.** The cadence already matches Stripe's 1 to 7 / 7 to 14 / 30+ [S42]. Missing: email in parallel (the email is only a fallback), a visible change of tone, an internal alert for large invoices [S45], a final-notice message at day 30 before the call, and a way to arrange a plan.

**Upgrade.** (1) Business customers: email first with the pay link; consumers: text first `[A]`. (2) Day 1 friendly, day 7 firmer, day 14 clear next step and an invitation to reply to arrange a plan [S42]. (3) Day 30: call task plus internal alert; for invoices of $500 or more alert the team at day 1 [S45] (needs the invoice amount in conditions; check). (4) Mention a late fee only if the client's late-fee policy exists (the invoice page already carries it). (5) No threats of legal action or credit reporting in automated copy `[A]`.

**Engine.** Exists; amount-based branch to be checked.

**Keep.** The goals (a reply must reach a person), one per day (`CAP_CHASE`).

### 4.9 `payment_receipt` (Payment receipt) · P3

**Today.** `payment.received`: one transactional email saying the payment was received.

**Gaps.** No amount, date, remaining balance or next step; may duplicate Stripe's own receipt email [S43].

**Upgrade.** Include amount paid, date, balance if any, a link to the invoice or receipt, and the next step (for a deposit: "we will contact you to schedule within one business day") `[A]`. Turn off one of the two receipt emails. Keep it purely transactional: adding a review or referral ask makes it commercial under CAN-SPAM [S89].

**Engine.** Exists.

### 4.10 `review_reply` (Reply to new reviews) · P2

**Today.** `review.received`: AI drafts a reply (instructions: warm thanks in two or three sentences; apologise and invite a call if unhappy), the owner or admin approves within 72 hours, then `gbp.reply` posts it. A timeout does nothing.

**Gaps.** The instructions do not forbid details of the person's service, prices, dates, offers, or confirming that the reviewer is a customer (Google says replies should not promote and should protect privacy [S91]; a dental practice paid $10,000 after answering reviews with patient details [S75]). No urgency for low-star reviews. A 72-hour timeout ends silently, while about 93% of consumers expect an owner reply and 63% within 2 to 3 days up to a week [S32].

**Upgrade.** (1) Tighten the instructions: first name only if shown; never confirm they are a customer or patient; no service, price, date or offer; two or three sentences; vary the wording; for 3 stars or fewer, apologise generally and give a direct phone or email; never argue or mention legal action [S38] (465.7 covers threats used to remove reviews). (2) `if_else` on the rating: 3 stars or fewer sends an immediate owner alert on all channels `[A]`. (3) On approval timeout create a task so the reply is not lost. (4) Keep human approval; the engine requires it for AI drafts.

**Engine.** Exists (rating in the AI inputs; `if_else`; approval on-timeout may create a task but not send).

### 4.11 `estimate_follow_up` (shared) · P1

**Today.** `estimate.sent`: marketing emails at day 1, 3, 7 (then a call task), 30, 60 and 90. Goals: accepted, declined, expired, replied, voided.

**Gaps.** Email only; the single call falls on day 7; similar wording each time; no use of a viewed-but-silent signal (there is none in the engine); no postal address in the emails (CAN-SPAM).

**Upgrade.**

1. Keep day 1. Add a text on day 2 (consented) and a call task on day 3 `[A]`. Day 5: email with a different angle (financing is available, warranty, what happens next), no payment terms (the engine blocks them). Day 7: text. Day 14: second call task. Then 30 and 90 (drop 60) so the first 30 days hold at most 5 messages [S11] and the whole run is 8 touches in 90 days, not 6 emails `[A]`.
2. Add goals `team.replied` and `payment.received`.
3. Put `{{business.address}}` in each marketing email (3.3).
4. Engine ask: an `estimate.viewed` event. Proposify's data link engagement to closing (video watched: 3.3x; extra stakeholders viewing: +20%) [S40].
5. Keep the day-90 "last note" and the easy decline.

**Engine.** Exists, except `estimate.viewed` (GAP).

### 4.12 `estimate_follow_up` (roofing overlay) · P2

**Today.** Marketing emails at 48 hours, day 5, day 14 (plus a call task), day 30, 60, 90. No touch in the first two days; the call is at day 14.

**Upgrade.** Keep the slower start only for deals on the insurance-claim pipeline, where an adjuster's scope sets the pace; use the shared 24 hour / 3 day / 7 day opening for retail proposals, as two workflows filtered by pipeline `[A]`. Replace any wording that hints at deductible coverage with the required neutral wording [S66] [S70]. Run the two openings against each other with `split` for a quarter.

### 4.13 `subscription_reminder` (Renewal reminder) · P1

**Today.** `subscription.charge_upcoming` (always 3 days before): a text with an email fallback saying the next payment date.

**Gaps.** A fixed 3-day notice does not meet the annual-plan windows in California, Massachusetts or Utah (3.5). No amount, frequency or how to cancel (required in California's annual reminder [S10]). Text first, so the written record is the fallback rather than the rule.

**Upgrade.**

1. Monthly plans: email (the record) and optional text 3 days before, with amount, date and a manage-or-cancel link.
2. Annual or long plans: email 30 days before, content per [S10]; plus the 3-day message.
3. Price changes: separate notice 7 to 30 days before the new fee [S10].
4. Never mix an upsell into it (it would turn into marketing).

**Engine.** GAP: the lead time is fixed at 3 days and the record waits support only appointments and invoices. A configurable lead time (or a `subscription.renews_on` record wait) is needed.

### 4.14 `failed_payment` (Failed payment recovery) · P1

**Today.** `payment.failed`: in-app alert to owners and admins; tag `past_due`; wait 1 day; `payment.retry` (email channel); wait 3 days; retry; task "Second failed payment: call them"; wait 5 days; retry. Goals: paid, voided. Re-entry never.

**Gaps.** For a Stripe saved card the retry charges silently; the customer is told nothing. After the third retry nothing happens (no final notice, no pause). No treatment of hard declines. The alert is in-app only. Tone does not escalate. Not payday-aware.

**Upgrade.**

1. Day 0: email and text (transactional): the payment did not go through, how to update the card, and when the next try is [S6].
2. Retries on day 1, 3 and 7 (or hand timing to Stripe's Smart Retries: 8 tries in 2 weeks) but do not run both [S49]. Never retry hard declines; ask for a new card [S49].
3. Day 3 reminder; day 7 firmer notice; day 10 final notice naming the date access or service pauses `[A]`, since 90% of recoveries land in the first 10 days [S7].
4. Day 4 call task (keep), plus an internal alert on task and email.
5. After the last retry: still unpaid, then task plus the business's rule (membership freeze, service pause); for annual or high-value customers use the longer window: 8 retries in 2 months and a 7-day grace for manual outreach [S45].
6. Gyms: retry insufficient-funds declines around payday and send a pre-billing notice [S51].

**Engine.** Exists except hard-decline branching (GAP; check what `payment.retry` exposes).

**Keep.** The tag, the goals, `reentry: never`.

### 4.15 `payment_recovered` (Payment recovered) · P3

**Today.** Removes the `past_due` tag.

**Upgrade.** Send a short confirmation ("you are all set") only when the tag was present (Stripe sends payment confirmations as a standard) [S6]; reverse any freeze; add a note for recovery reporting.

### 4.16 `plan_change` (Plan change ends the old plan) · P2

**Today.** On `subscription.created`: cancel the older active subscription at period end.

**Gaps.** No message to the customer; cancels any older active subscription even if it is a separate product.

**Upgrade.** Email confirming the old plan's end date, the new plan's start, amount, frequency and how to cancel; Stripe's recipe sends a cancellation confirmation with an optional reason survey [S45]; a price change needs 7 to 30 days' notice in California [S10]. Limit the cancellation to the same plan family `[A]`; if more than one older plan exists, create a task instead.

### 4.17 `payment_link_on_complete` (job-estimate; roofing at final inspection) · P2

**Today.** Stage "completed": create a pay link for the deal value, email "your job is done", move to "invoiced", wait 7 days for payment, then a task.

**Gaps.** One email, then nothing for 7 days; no text; no review ask after payment.

**Upgrade.** Day 1 text (transactional), day 3 email, day 7 task and call [S42]. Keep the link prominent [S44]. Chain the review request to the payment, not the sale (4.4).

### 4.18 `deposit_on_won` (job-estimate; roofing) · P1

**Today.** Sales stage won: pay link for 30% of the deal value, email, wait 7 days for payment (timeout: task and exit), then create a delivery deal with the balance.

**Gaps.** 30% is hard-coded. California caps a home-improvement down payment at the lesser of $1,000 or 10% [S2]; Maryland and Pennsylvania cap at one third [S3] [S4]. One email, then silence for 7 days.

**Upgrade.** Take the percentage from a client setting that the state rules cap (lint: `deal_percent_bp` ≤ 1000 and ≤ $1,000 for California clients; ≤ 3333 for Maryland and Pennsylvania) [S2] [S3] [S4]. Add a day-1 text and day-3 email reminder (the 7-day task stays). State the cancellation right in the contract stage (FTC Cooling-Off Rule) [I2]. For roofing insurance work, never describe the deposit in a way that suggests a deductible waiver [S66] [S70].

### 4.19 `agency_sales_checklists` and 4.20 `agency_onboarding_checklists` · P3

**Today.** On any stage entered in the sales or delivery pipeline, add that stage's checklist as tasks; re-entry queues.

**Upgrade.** These are internal and fine. Pair each stage with a customer-facing workflow that does not exist yet: demo reminders and no-show recovery (6.9% vs 23% no-show by lead time [S26]), proposal and contract follow-up [S40], intake reminders at day 1, 3 and 7 `[A]`.

### 4.21 `agency_a2p_status` · P2

**Today.** On `a2p.status_changed`: set the deal's `a2p_status` field and create a task.

**Upgrade.** Also email the client's owner on each change (submitted, approved, rejected) with what happens next (transactional). A rejection creates a task due now with the reason. An approval starts the go-live checklist. The repo's research has timing facts to put in the copy (toll-free review about 3 business days; sole-proprietor verification code within 24 hours) [I7].

### 4.22 `agency_contract_signed` · P2

**Today.** On `document.signed`: move the deal to won.

**Upgrade.** After won: welcome email with the intake form and kickoff booking link, the first payment link if payment is due on signing, and a delivery deal. E-signed proposals close 15% more often and 60% faster [S40], so also tune `signing.send` reminders (now every 3 days, up to 3, expiring at 30 days, all marked `[A]` in the engine) to day 1, 3 and 5 `[A]`.

### 4.23 `agency_dunning` · P2

**Today.** On `agency.payment_failed`: Stripe pay link, one email, wait up to 10 days for a *second* failure (timeout: the run ends silently), then a call task.

**Gaps.** One email; if Stripe stops retrying without a second failure event, nothing further happens; no final notice; no pause or cancel; no `payment.received` goal; may duplicate Stripe's own failed-payment email.

**Upgrade.** Day 0 email (keep, with the update-card link), day 3 reminder, day 7 firm notice, day 10 call task and internal alert; owner-approved pause or `payment.cancel_subscription` after the retry window; for annual clients, 8 retries over 2 months and a 7-day grace [S45]; add the goal `payment.received`; turn off the duplicate Stripe email [S6].

### 4.24 `partner_referral_received` (funding overlay) · P2

**Today.** On `referral.received`: in-app alert, task due in 1 hour "Call the business owner".

**Gaps.** One hour is far from the 5-minute benchmark [S1]; in-app only.

**Upgrade.** Task `due_in_hours: 0`; alert on task, email and in-app; a transactional acknowledgement to the partner; status updates to the partner at funded or declined (the `partner.commission_earned` trigger exists). Funding and credit-repair customers get status texts only, no marketing (`STATUS_ONLY_PACKS` in `content.ts`), so any new customer-facing step must use the allowed content classes.

---

## 5. Templates each industry pack is missing

Method: each pack's pipelines, tags and segments (from `packs/base/*.json` and `packs/overlays/*.json`) were compared with the workflows it ships. Nine of the 13 packs ship none of their own and use only the 15 shared templates. A name in code font is a proposed template key. "Engine" says whether the trigger exists today; GAP marks an engine gap.

### 5.0 Missing from the shared set (every pack needs these)

| Proposed key | Starts on | What it does | Evidence | Engine |
|---|---|---|---|---|
| `lead_nurture` | End of `speed_to_lead` (`workflow.start`), or the `long_term_nurture` tag | One value email every 2 to 4 weeks for 6 to 12 months, a "still interested?" check, texts only to consented contacts and at most monthly | 1.10 | yes |
| `reactivation` | `opportunity.stale` on a retention or past-customer stage, or a manual start from a segment | Three touches a week apart, stops after the third | 1.10 | yes |
| `win_back_lost` | `opportunity.stage_entered` with `stage_kind: lost` | One email, one consented text, one call task, timed by lost reason | 1.13 | yes |
| `referral_ask` | Paid or completed, a 4 to 5 star review, or a milestone | Link or code for the customer to share; one reminder at 14 days; never texts the friend | 1.14 | yes |
| `new_client_welcome` | Booking, signing or joining | Welcome within minutes with one next step, then day 2, day 7 and day 30 check-ins | 1.11 | yes |
| `late_cancel_refill` | `appointment.cancelled` | Offer the freed slot to the waitlist | 1.3 | GAP (cancelled is a goal event, not a trigger) |
| `estimate_viewed_nudge` | `estimate.viewed` | Call task when a quote is opened and not answered | 1.6 | GAP |
| `low_star_review_alert` | `review.received` with rating 3 or lower | Owner alert on all channels | 4.10 | yes |
| `reply_received_alert` | `message.replied` | Task and email to the owner of the contact | 1.12 | yes |

### 5.1 Base packs

| Pack (businesses) | Pipelines and segments with no workflow | Missing templates |
|---|---|---|
| **appointment** (salon, dental, med spa, chiropractic and PT, vet) | `retention` (due, reminder sent, overdue, lapsed, win back); `high_value_follow_up` (plan presented, follow-up); segments `overdue_6_months`, `lapsed_12_months`; tag `no_show_risk` | `recall_due` (3 touches from `opportunity.stale` on `due`); `treatment_plan_follow_up` (24 hour, 3 day, 7 day, 14 day, no payment terms); `second_visit_rebook` (24 to 48 hours after the first completed visit, protecting the 37% second-visit cancellations [S29]); `intake_forms_reminder` (48 and 24 hours before the first visit); `post_visit_check_in` (minimal content for HIPAA); `no_show_risk` branch inside reminders (4.2) |
| **b2b** (coaching, consulting, agencies) | `sales` stages `call_booked`, `no_show_recovery`, `proposal_sent`, `contract_sent`; `delivery`; `renewals`; tags `webinar_attendee`, `outbound_prospect`, `referral_partner` | `discovery_call_reminders` (booking, day before, 30 to 15 minutes before [S26]); `call_no_show_recovery`; `proposal_follow_up`; `contract_signing_reminders`; `kickoff_and_intake` (welcome plus intake reminders at day 1, 3, 7); `renewal_sequence` (60, 30 and 7 days, with the state auto-renewal content); `client_check_ins` (30, 60, 90 days) ending in a testimonial and referral ask; `webinar_follow_up`; `outbound_prospect_sequence` (email only, 3 to 5 steps, CAN-SPAM [S12]) |
| **consult** (law, insurance, mortgage, real estate, credit repair base) | `nurture` (started, nurturing, ready to talk); `past_client` (review requested, referral asked, anniversary touches); `referral_partner`; `proposal_sent` | `consult_reminders`; `intake_incomplete_nudge`; `engagement_follow_up` (proposal sent: 24 hour, 3 day, 7 day); `long_term_nurture` (monthly email, quarterly check-in); `past_client_review_referral` (review, then referral, then anniversary); `referral_partner_touches` |
| **job-estimate** (HVAC, plumbing, roofing, solar, auto, cleaning) | `delivery` (scheduled, in progress); segment `past_customers_12_months`; tags `repeat_customer`, `referral` | `job_status_updates` (scheduled, on the way, arrival window; transactional); `post_job_check_in` (day 3: how did it go, warranty); `repeat_customer_reactivation` (12 months since last service); `lost_estimate_win_back`; `declined_work_reminder` (auto repair); `emergency_after_hours_reply` |
| **membership** (gyms, studios, martial arts) | `onboarding_90`, `failed_payment_recovery`, `cancellation_save`, `win_back`; segment `active_no_visit_14_days`; tags `frozen`, `past_due`, `cancel_requested`, `lapsed` | `onboarding_90` (welcome, first visit, "8 visits in 30 days" nudges, day 30/60/90 check-ins); `attendance_nudge` (14 days without a visit); `trial_ending_offer`; `dues_failed_payment` (card-update link, payday-aware retry [S51]); `cancellation_save` (a save offer shown *next to* a direct cancel link, never instead); `win_back_lapsed` (30, 90, 180 days); `annual_renewal_and_price_change_notice` (3.5); `freeze_end_reminder`; `milestone_referral_ask` |
| **visit** (restaurant, retail) | `special_orders` (quote sent, follow-up, deposit paid); tags `regular`, `vip`, `at_risk`, `lapsed`, `birthday_club`, `loyalty_member` | `special_order_quote_follow_up`; `deposit_reminder`; `reservation_or_catering_confirmation`; `lapsed_regulars_win_back` (`at_risk` and `lapsed` tags); `birthday_offer` (consent and a date field); `post_visit_review` (needs a visit trigger; none exists GAP); `abandoned_cart` (retail; no trigger GAP); an alcohol age-gate flow (the pack flags it [I8]) |

### 5.2 Overlays

| Overlay | Has today | Missing templates |
|---|---|---|
| **ai-agency** | Sales and delivery checklists; A2P status; contract signed to won; payment-failed dunning | `demo_reminders`; `demo_no_show_recovery`; `proposal_follow_up` (average close 34%, e-signature +15% [S40]); `contract_signing_reminders` (tune `signing.send`); `welcome_and_intake` plus `intake_reminders`; `a2p_status_email_to_client`; `go_live_notice`; `renewal_60_30`; `health_check_30_60_90`; `support_acknowledgement`; `partner_commission_notice` (trigger `partner.commission_earned` exists); `outbound_prospect_sequence` |
| **credit-repair** (status messages only, no marketing texts) | Nothing | `consult_reminders` (appointment class); `agreement_sent_follow_up` (document reminders at day 1, 3, 7); `cancellation_window_notice` (the pipeline has the stage; the wording is for counsel `[A]`); `dispute_round_status_updates` (status class); `monthly_progress_status` |
| **funding** (status messages only) | `partner_referral_received` | `docs_needed_reminders` (day 1, 3, 7; status class); `application_status_updates` (submitted, decisions in, offer accepted, funded); `offer_expiry_reminder`; `renewal_check` (`renewals` pipeline); `reapply_date_nurture` (`nurture` pipeline; needs a wait until a date *field* GAP); `lender_onboarding_reminders` |
| **hvac** | Nothing | `membership_renewal_60_30_0` (annual-notice content, 3.5); `seasonal_tune_up_scheduling` (spring and fall, from `opportunity.stale` on `tune_up_1_done`); `emergency_after_hours_reply` (classify, alert the on-call person; no gas-leak automation); `financing_follow_up` (financing pipeline: application sent, counter offer); `replacement_candidate_nurture` (equipment age); `lapsed_member_win_back` |
| **plumbing** | Nothing | `membership_inspection_and_flush_renewal`; `water_heater_age_nurture`; `emergency_after_hours_reply`; `large_ticket_estimate_follow_up` (camera inspection, options presented, financing) |
| **roofing** | Pay link on final inspection, deposit, slower estimate follow-up | `storm_surge_intake` (tag or manual start, consented contacts only); `inspection_reminders`; `claim_status_updates` (claim filed, adjuster meeting, scope received, supplement submitted, approved or denied; status class); `adjuster_meeting_reminders`; `claim_authorization_follow_up` (use `document.sent`, `document.viewed`, `document.declined`); `production_schedule_updates` (material ordered, permit, installed); `deductible_due_reminder` (neutral wording, no waiver language [S66] [S70]); `warranty_registration_reminder`; `review_after_paid` (replaces the won-stage trigger); `claim_denied_win_back` |
| **law-firm** | Nothing | `intake_acknowledgement` (names and nature of the matter only [S71]); `conflict_pending_holding_message`; `declined_or_conflict_courtesy_message` (counsel); `consult_reminders`; `engagement_letter_follow_up` (use `document.sent` and `document.viewed`); `intake_incomplete_nudge`; `statute_of_limitations_staff_alert` `[A]`; `past_client_review_referral` (no incentives) |

---

## 6. Draft quality bar: checks a lint test can enforce

How to use it. Run the engine's own publish check first (`src/lib/automation/publish-check.ts`); this bar adds the things the engine does not check. Items marked **fail** block a template from shipping in a pack; **warn** prints a note. Each item names the source for the rule. "Profile" means the rule applies only to a pack or template type.

### 6.1 The checklist

| ID | Rule | How a test checks it | Level | Basis |
|---|---|---|---|---|
| Q1 | **Exit goal present.** Every template with two or more customer messages has at least one goal that ends it, and the goal fits the type (table 6.2). | `definition.goals` non-empty; names an event from `GOAL_EVENTS`; type table lists required events | fail | 1.1 to 1.14 |
| Q2 | **Stop on reply.** `settings.stop_on_reply` is true for every sales, rebook, estimate, nurture, win-back, referral, chase and review sequence. It may be false only for reminders (which parse C and R) and one-message templates. | Field check; allow-list of keys | fail | `message.replied` needs a person |
| Q3 | **Purpose set and correct.** Every send step has `purpose`. Marketing: review request, estimate follow-up, nurture, reactivation, win-back, referral, onboarding upsell. Transactional: reminders, confirmations, receipts, failed-payment and invoice notices, A2P and status messages, replies to a request. Mixed content is marketing. | Field check plus a table keyed by template type | fail | [S15] [S89] |
| Q4 | **First text carries the opt-out and sender.** The first `send_sms` in a workflow has "Reply STOP" and the business name in its authored text, even though the engine appends them if missing. | Regex on the authored body; the first send node in document order | fail | [S84] [S64]; the engine only appends at send (`content.ts`) |
| Q5 | **Touch caps by type** (table 6.3). | Count send steps by channel and time window; the longest path counts | fail | 1.1, 1.6, 1.5; [S11] |
| Q6 | **Every wait is cited.** Each `wait` node id has an entry in the sidecar file (6.4) naming a source id or `assumption: true` with the test that will replace it. | For every wait node: sidecar entry exists; sources resolve to the registry; an assumption has a `test` field | fail | This file |
| Q7 | **SMS length counted in segments.** Compute the worst-case rendered length with the placeholder budget (6.5). No link: 160 characters or less (1 segment). With a tracked link: 306 or less (2 segments). More than 306: fail. Healthcare profile: 160 including everything. | Segment calculator per [S88] | fail over 2 segments; warn at 2 | [S88] [S15] |
| Q8 | **GSM-7 only.** No emoji, curly quotes, en or em dashes, or non-breaking spaces in any text (one such character switches the whole message to UCS-2: 70 and 67). Characters `{ } [ ] \ ^ ~ | €` count twice. | Character-set check | fail | [S88] |
| Q9 | **Word block lists** (6.6): SHAFT terms, incentive words in review asks, deductible-waiver words, legal-threat words, guarantee words. | Whole-word, case-insensitive match on authored text | fail | [S87] [S33] [S66] [S70] |
| Q10 | **Links.** No public shortener domain; only approved placeholders or the business's own domain; the review URL setting is not a Yelp address; every link-bearing text names the business. | Domain list; placeholder allow-list | fail | [S84] [S85] [S86] [S34] |
| Q11 | **Marketing email.** Contains `{{business.address}}`, names the business, and has an honest subject (no "Re:" or "Fwd:" prefix, no all-capitals subject). The unsubscribe link and headers are added by the engine. | Regex on `send_email` with `purpose: marketing` | fail | [S89] |
| Q12 | **Quiet hours stay on.** `settings.send_window`, if present, lies inside 09:00 to 20:00 (Sunday from 12:00). `send_anyway` appears only on an allow-listed step (missed-call text-back, appointment confirmation). Never on marketing. | Field checks | fail | 3.1; [S15] [S76] [S78] [S81] |
| Q13 | **Spacing and daily caps.** No two marketing texts less than 24 hours apart `[A]`; at most one invoice, estimate or failed-payment message a day; marketing texts per run within the cap. | Walk the longest path with minimum wait times | fail | Engine caps; [S76] (3 per 24 hours) |
| Q14 | **Human fallback and failure handling.** Every sequence of two or more messages ends with a task, an alert or an explicit exit (sunset). Customer messages use `on_fail` of `task` or `continue`, never `stop`. Time-critical tasks have `due_in_hours` of 1 or less. | Tail-node check; field check | fail | [S1] |
| Q15 | **Re-entry and dedupe.** `reentry` is `never` for per-invoice and per-estimate templates; review, referral and win-back templates check and set a tag so one person is not asked twice. | Field check; presence of the tag step | fail | 4.4 |
| Q16 | **Wait sanity.** Waits are in the right order (earlier offsets first); a record wait before a send is paired with `if_passed: skip` or `exit` on purpose; no wait is shorter than 1 minute between two texts; sequences longer than 90 days end in an exit. | Static walk | warn | `step.ts` (`passed`) |
| Q17 | **Appointment content.** Includes `{{appointment.when}}`, the business name and a way to change it (C/R keyword or phone). A reminder sequence has a reminder at T-24h and one earlier (T-72h) unless the lead time is shorter. | Placeholder check; offsets | warn | [S5] |
| Q18 | **Healthcare profile.** Texts: 160 characters or less, provider name and contact, no price, deposit, balance or marketing words, no more than one a day and three a week on the longest path, STOP as the opt-out, no specialty or treatment names that imply a diagnosis. | Profile flag on the pack; counters; word list | fail | [S15] [S74] |
| Q19 | **Review requests.** No incentive words; no `if_else`, `ai_classify` or split on sentiment, rating or complaint before a send containing a review link; no more than two asks per run; the trigger is a completion or payment event, not a won stage. | Graph walk | fail | [S33] [S38] |
| Q20 | **Chase templates.** Goals include `payment.received`, `message.replied`, `payment.disputed`, `invoice.voided` (estimates: accepted, declined, expired); body has a link placeholder; tone escalates across messages; no threats. | Goal and placeholder checks | fail | [S42] |
| Q21 | **Renewal and subscription notices.** A notice for an annual plan is sent 30 days or more ahead and carries amount, frequency and how to cancel placeholders. | Template-type rule; placeholder check | fail | 3.5 |
| Q22 | **Money terms.** `deal_percent_bp` is from a setting capped by state (10% and $1,000 California; one third Maryland and Pennsylvania); no card or SSN; no "$X per month" in marketing. | Param check; regex shared with `content.ts` | fail | [S2] [S3] [S4] |
| Q23 | **Roofing and insurance profile.** No phrase suggesting a deductible waiver, rebate or "covered"; claim messages say the owner pays the deductible; no promise of approval. | Word list (6.6) | fail | [S66] [S70] |
| Q24 | **Law profile.** The first automated reply asks only for names and the nature of the matter; contains no legal advice; no case details by text; no cold-outbound templates. | Profile flag; word list | fail | [S71] [S73] |
| Q25 | **Consent path for old contacts.** Reactivation, win-back and nurture texts are marketing and require consent; a call task for a contact older than 3 months (inquiry) or 18 months (purchase) carries a DNC-scrub note. | Type rule | warn | [S15] |
| Q26 | **Test coverage.** The template's test run covers a reply path and a no-reply path to the end; a booking or payment path for goal templates. | Test-run fixture present for each | warn | `test-run.ts` |
| Q27 | **Metadata.** Each template has a `goal`, a success metric, an owner and a `last_reviewed` date in the sidecar. A template with no metric cannot be called a benchmark. | Sidecar completeness | warn | This file |
| Q28 | **Empty-value safety.** Every placeholder that can be empty (`business.phone`, `business.booking_link`, `review.link`) either appears in a step whose `needs` the engine already checks or has a fallback sentence. | Compare with `needs.ts` | warn | `needs.ts` |
| Q29 | **Speed-critical templates.** Speed-to-lead, missed-call and partner-referral templates alert on task, email and in-app and create a call task due now. | Step check | fail | [S1] [S11] |
| Q30 | **No duplication of gate rules.** The lint skips what the send gate already enforces (consent, A2P, caps, quiet window) except where listed above. | Review of the test list | info | `send_gate.sql` |

### 6.2 Required goals by template type (for Q1 and Q20)

| Type | Required goal events |
|---|---|
| Speed-to-lead | `message.replied`, `appointment.booked`, `team.replied` |
| Appointment reminders | `appointment.cancelled`, `appointment.reschedule_requested` |
| No-show rebook | `appointment.booked` |
| Review request | `link.clicked`, `review.received` |
| Estimate follow-up | `estimate.accepted`, `estimate.declined`, `estimate.expired`, `message.replied`, `invoice.voided` |
| Invoice chase | `payment.received`, `payment.disputed`, `message.replied`, `invoice.voided` |
| Failed payment | `payment.received`, `invoice.voided` |
| Nurture, reactivation, win-back, referral | `message.replied`, `appointment.booked`, plus the type's own completion event |

### 6.3 Touch caps by type (for Q5) `[A]` unless a source is named

| Type | Texts | Emails | Calls (tasks) | Window |
|---|---|---|---|---|
| Speed-to-lead | 3 | 5 [S11] | 6 [S11] | 7 days (emails 30) |
| Missed-call text-back | 1 (engine) | 1 | 1 | 1 day |
| Appointment reminders | 4 including the confirmation (healthcare: confirmation by email, then 2 texts; 1 a day and 3 a week [S15]) | 2 | 1 | to the visit |
| No-show rebook | 2 | 2 | 2 | 7 days |
| Review request | 1 | 1 | 0 | 5 days |
| Estimate follow-up | 3 | 5 in the first 30 days [S11] | 2 | 90 days |
| Invoice chase | 3 | 3 | 1 | 30 days |
| Failed payment | 3 | 4 | 1 | 14 days |
| Renewal reminder | 1 | 2 | 0 | 30 days |
| Nurture | 1 a month | 2 a month | 0 | 12 months |
| Reactivation | 1 | 2 | 1 | 21 days |
| Win-back (lost deal) | 1 | 1 | 1 | 30 days |
| Referral ask | 1 | 1 | 0 | 14 days |

### 6.4 Sidecar file for "every wait cited" (Q6)

Template JSON is strict (unknown keys are rejected), so a source cannot be written on the node. Keep a sidecar, for example `packs/shared/workflows.sources.json`:

```json
{
  "appointment_reminders": {
    "n_wait24h1": { "why": "second reminder, 1 day before", "sources": ["ajmc"], "assumption": false },
    "n_wait72h1": { "why": "first reminder, 3 days before", "sources": ["ajmc"], "assumption": false },
    "n_reply001": { "why": "refill window for a no-reply visit", "sources": [], "assumption": true, "test": "compare refill rate at 4h vs 6h timeout" }
  }
}
```

Rules for the test: every wait node id in the template has an entry; every `sources` id exists in a registry file (the keys used in this document); an entry with no sources must say `assumption: true` and name the `test` that will replace it; the test prints the share of assumed waits per template and warns above half. A template whose waits are all assumptions can ship, but it is not called evidence-based.

### 6.5 Placeholder budget for segment counting (Q7) `[A]`

Measure against the app's real link builder before adopting. Worst-case lengths:

| Placeholder | Characters |
|---|---|
| `{{contact.first_name}}` | 15 |
| `{{business.name}}` | 35 |
| `{{business.phone}}` | 14 |
| `{{appointment.when}}` | 30 |
| `{{event.caller}}` | 15 |
| `{{invoice.number}}`, `{{estimate.number}}` | 12 |
| `{{event.renews_on}}` | 20 |
| `{{business.booking_link}}` | 60 |
| `{{review.link}}`, `{{invoice.link}}`, `{{estimate.link}}`, `{{invoice.pay_link}}` | 110 (signed token of ids plus a 43-character tag, domain and path [`links.ts`]) |

The engine appends "{business}: " and " Reply STOP to opt out." (22 characters) to a first text that lacks them; count that in the first text.

### 6.6 Block lists for Q9 `[A]` (starting points; review with counsel)

| List | Starting terms | Applies to |
|---|---|---|
| SHAFT (carrier filtering) | sex or adult terms, hate terms, alcohol, beer, wine, liquor, firearm, ammunition, gun, tobacco, vape, cigar, cannabis, marijuana, CBD, gambling, casino | all SMS; alcohol allowed only in the restaurant pack with its age gate [S87] |
| Incentives in review asks | discount, free, gift card, coupon, $ off, % off, reward, enter to win, in exchange | review requests [S33] |
| Deductible waiver | waive, absorb, rebate, cover your deductible, covered by insurance, free roof, no out-of-pocket | roofing and any insurance-claim message [S66] [S70] |
| Legal threats and collection | lawsuit, sue, legal action, attorney, collections agency, credit bureau, credit report | chase templates |
| Guarantees | guarantee, guaranteed (near results words; the engine already blocks the same pattern at send, `content.ts`) | all |
| Domains | bit.ly, tinyurl.com, goo.gl, t.co, ow.ly, is.gd, buff.ly, rebrand.ly, cutt.ly, shorturl.at, tiny.cc | all [S85] [S86] |

### 6.7 What a lint test cannot check

Tone and truthfulness, whether a message really matches the business's policy, state-by-state legal sign-off, and whether the numbers in section 1 hold for a given client. Those need a person and the measurement plan in Q26 and Q27: every template should report reply rate, goal rate and opt-out rate per run, and the sidecar's assumptions should be replaced by the client's own data as it accumulates.

---

## Sources

Numbered by first use. Grade: **P** law text, regulator, platform documentation or peer-reviewed; **D** dataset with a stated sample from a company with a product to sell; **V** vendor claim, secondary summary or unverified. "How read" says whether I opened the page, read the text through an API, or only saw a search summary. The key column is the id to use in the wait-citation sidecar (6.4).

| ID | Key | Source | Grade | How read |
|---|---|---|---|---|
| S1 | `mit` | [InsideSales.com / MIT (Oldroyd), Lead Response Management Study, 2007](https://www.mortech.com/hs-fs/hub/25649/file-13535879-pdf/docs/mit_study.pdf) | D | PDF read in full |
| S2 | `cslb` | [California Contractors State License Board, Home improvement contracts consumer guide](https://www.cslb.ca.gov/resources/GuidesAndPublications/HomeImprovementContractsConsumerGuide.pdf) | P | search summary of CSLB guides; PDF not opened |
| S3 | `md_8617` | [Maryland Business Regulation 8-617(b), home improvement deposits (2005 text on Justia)](https://law.justia.com/codes/maryland/2005/gbr/8-617.html) | V | search summary; current text not verified |
| S4 | `pa_hicpa` | [Pennsylvania Home Improvement Consumer Protection Act, PHFA information sheet](https://www.phfa.org/forms/renovate_and_repair/r_and_r_forms/hicpa_info_sheet.pdf) | V | search summary |
| S5 | `ajmc` | [Optimizing number and timing of appointment reminders: a randomized trial, American Journal of Managed Care 2018 (Kaiser Permanente Colorado)](https://www.ajmc.com/view/optimizing-number-and-timing-of-appointment-reminders-a-randomized-trial) | P | page read |
| S6 | `stripe_emails` | [Stripe Docs, Automate customer emails (revenue recovery)](https://docs.stripe.com/billing/revenue-recovery/customer-emails) | P | page read |
| S7 | `recurly` | [Recurly, Failed payment recovery: a data-based strategy (April 2026)](https://recurly.com/blog/failed-payment-recovery-data-based-strategy/) | D | page read |
| S8 | `ca_arl22` | [Wilson Sonsini, Amended California automatic renewal law takes effect in 2022 (AB 390)](https://wsgr.com/en/insights/amended-california-automatic-renewal-law-arl-takes-effect-in-2022.html) | V | search summary; page blocked; statute text not opened |
| S9 | `kelleydrye` | [Kelley Drye, Auto-renewal laws 2025 round-up](https://www.kelleydrye.com/viewpoints/blogs/ad-law-access/auto-renewal-laws-2025-round-up.md) | V | page read; law-firm summary of statutes |
| S10 | `ca_ab2863` | [Kilpatrick Townsend, California's latest automatic-renewal law amendments take effect in July 2025 (AB 2863)](https://ktslaw.com/en/insights/alert/2024/10/california-latest-automatic-renewal-law-amendments-take-effect-in-july-2025) | V | page read; law-firm summary |
| S11 | `velocify` | [Velocify / Leads360, The Ultimate Contact Strategy (2012 data)](https://www.slideshare.net/Velocify/the-ultimate-contact-strategy) | D | deck text read; some chart values were garbled |
| S12 | `belkins` | [Belkins, Sales follow-up statistics (7.5 million emails, 2025 data)](https://belkins.io/blog/sales-follow-up-statistics) | D | page read |
| S13 | `robotham` | [Robotham et al., Using digital notifications to improve attendance in clinic: systematic review and meta-analysis, BMJ Open 2016](https://pmc.ncbi.nlm.nih.gov/articles/PMC5093388/) | P | full text read |
| S14 | `gatherup` | [GatherUp, SMS vs. email review requests](https://gatherup.com/blog/sms-vs-email-review-requests/) | D/V | page read; no sample stated |
| S15 | `ecfr` | [47 CFR 64.1200, Delivery restrictions (TCPA rules), eCFR](https://www.ecfr.gov/current/title-47/part-64/section-64.1200) | P | text read via the eCFR renderer API |
| S16 | `hbr_byu` | [Oldroyd, McElheran, Elkington, The Short Life of Online Sales Leads, Harvard Business Review 89 (2011), BYU record](https://scholarsarchive.byu.edu/facpub/9711) | P/D | article not opened; audit figures via search summaries |
| S17 | `valvemeter` | [ProRemodeler, A 5-Day Look at Response Times (Valve+Meter secret shopper), 20 Dec 2018](https://www.proremodeler.com/business/financials/article/55187904/a-5-day-look-at-response-times) | D | page read |
| S18 | `clio` | [2Civility, 2024 Clio Legal Trends Report: fixing the first impression problem for law firms](https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/) | D | page read; Clio's own pages blocked |
| S19 | `google_lsa` | [Google Local Services Ads Help, Manage leads and jobs](https://support.google.com/localservices/answer/6224859) | P | search summary of the help page |
| S20 | `invoca2021` | [Invoca press release on lost-sales recovery (2021 aggregate data)](https://invoca.com/press-release/invoca-launches-new-solution-to-recover-revenue-from-missed-sales-and-appointment-setting-calls) | D | page read |
| S21 | `ppcland` | [PPC Land, Invoca packages AI agents as Google bills missed LSA calls over 20 seconds](https://ppc.land/invoca-packages-ai-agents-as-google-bills-missed-lsa-calls-over-20-seconds/) | D | page read; reports Invoca July 2026 benchmark |
| S22 | `stealth` | [StealthAgents, Home services missed-call revenue statistics 2026 (compiles Invoca 2026 and CallRail 2025)](https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026) | V | page read; secondary compilation |
| S23 | `projectbroadcast` | [Project Broadcast, home services SMS messaging](https://www.projectbroadcast.com/industries/home-services-sms-messaging) | V | search snippet only |
| S24 | `fcc2015` | [Wilson Sonsini data advisor, FCC issues omnibus TCPA declaratory ruling and order (Sept 2015)](https://www.wsgrdataadvisor.com/2015/09/fcc-issues-omnibus-tcpa-declaratory-ruling-and-order-addressing-numerous-issues-regarding-calling-and-texting-consumers/) | P/V | law-firm summary of the FCC order; read |
| S25 | `dantas` | [Dantas et al., No-shows in appointment scheduling: a systematic literature review, Health Policy 2018 (PMID 29482948)](https://doi.org/10.1016/j.healthpol.2018.02.002) | P | abstract read via Europe PMC |
| S26 | `replyio` | [Reply.io, 5 tactics to fight demo no-shows](https://reply.io/fight-demo-no-shows/) | D | page read (curl) |
| S27 | `hallsworth` | [Hallsworth et al., Stating appointment costs in SMS reminders reduces missed hospital appointments, PLoS ONE 2015 (PMID 26366885)](https://doi.org/10.1371/journal.pone.0137306) | P | abstract read via Europe PMC |
| S28 | `cochrane` | [Gurol-Urganci et al., Mobile phone messaging reminders for attendance at healthcare appointments, Cochrane 2013 (PMID 24310741)](https://pubmed.ncbi.nlm.nih.gov/24310741/) | P | abstract read via Europe PMC |
| S29 | `zenoti` | [Zenoti, Medspa cancellation rate (2026 Beauty and Wellness Benchmark Report, Medspa Edition)](https://www.zenoti.com/thecheckin/medspa-cancellation-rate) | D | page read |
| S30 | `retina` | [Wills Eye Retina Service abstract, rescheduling missed intravitreal injection visits by phone, Jefferson Digital Commons](https://jdc.jefferson.edu/si_ctr_2023_phase1/6) | P | search summary; abstract not opened |
| S31 | `hawaii` | [Follow-up phone calls to oncology no-shows, Honolulu quality-improvement project (ScholarSpace, University of Hawaii)](https://scholarspace.manoa.hawaii.edu/items/97d6f590-1f72-4878-9a81-5ebd8283b576/full) | V | search summary; abstract not opened |
| S32 | `brightlocal` | [BrightLocal, Local Consumer Review Survey 2025 (1,026 US adults, 29 Jan 2025)](https://www.brightlocal.com/research/local-consumer-review-survey-2025/) | D | page read |
| S33 | `google_ugc` | [Google Maps, Prohibited and restricted content (fake engagement, rating manipulation)](https://support.google.com/local-guides/answer/2622994) | P | page read |
| S34 | `yelp` | [Yelp Support, Don't ask for reviews](https://www.yelp-support.com/article/Don-t-Ask-for-Reviews?l=en_US) | P | page read |
| S35 | `gbp_reviews` | [Google Business Profile Help, Get reviews from customers](https://support.google.com/business/answer/3474122) | P | page read |
| S36 | `birdeye` | [Birdeye, Review request trends 2025](https://birdeye.com/blog/review-request-trends-2025) | V | search summary |
| S37 | `gbp_link` | [Google Business Profile Help, Share a link or QR code to ask for reviews](https://support.google.com/business/answer/7035772) | P | page read |
| S38 | `ftc_reviews_qa` | [FTC, Consumer Reviews and Testimonials Rule: Questions and Answers (16 CFR Part 465)](https://www.ftc.gov/business-guidance/resources/consumer-reviews-testimonials-rule-questions-answers) | P | page read |
| S39 | `ftc_reviews_pr` | [FTC press release, final rule banning fake reviews and testimonials, 14 Aug 2024](https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials) | P | page read |
| S40 | `proposify` | [Proposify, State of Proposals 2026 (742,137 proposals)](https://www.proposify.com/blog/sales-closing-statistics) | D | page read |
| S41 | `ustech` | [US Tech Automations blog, chase unsigned estimates with timed follow-ups (quotes Podium and ServiceTitan benchmarks)](https://ustechautomations.com/resources/blog/home-services-chase-unsigned-estimates-with-timed-followups-recipe-2026) | V | search summary; benchmarks not traced to their owners |
| S42 | `stripe_guide` | [Stripe, Payment reminders: a guide for businesses](https://stripe.com/resources/more/what-is-a-payment-reminder-how-to-write-and-send-one-successfully) | D | page read |
| S43 | `stripe_sendemail` | [Stripe Docs, Send customer emails (invoicing)](https://docs.stripe.com/invoicing/send-email) | P | page read; the 3-reminder window is from a search summary of Stripe's invoicing docs |
| S44 | `xero` | [Xero, Small Business Insights: late payment results (published 3 Mar 2026)](https://blog.xero.com/data-insights/small-business-insights-data-late-payment-results/) | D | page read |
| S45 | `stripe_recipes` | [Stripe Docs, Automation recipes (custom dunning flow; overdue invoice alerts; cancellation confirmation)](https://docs.stripe.com/billing/automation-recipes) | P | page read |
| S46 | `creditorwatch` | [CreditorWatch Collect, summary of Xero's analysis of 10 million invoices](https://creditorwatchcollect.com.au/blog/how-can-smbs-get-paid-faster-new-xero-research-reveals-all/) | V | search summary |
| S47 | `gasengineer` | [Gas Engineer Software, Invoice payment reminders: how effective are they really?](https://gasengineersoftware.co.uk/blog/invoice-payment-reminders-effectiveness-for-plumbers-engineers/) | V | page read; no sample or method |
| S48 | `fccpa` | [Ave Maria School of Law, Florida Consumer Collection Practices Act (with Kelliher v. Target National Bank, M.D. Fla. 2011)](https://avemarialaw.libguides.com/FCCPA/fccpa/fulltextdownload) | V | search summary; current statute text not verified |
| S49 | `stripe_retries` | [Stripe Docs, Automate payment retries (Smart Retries)](https://docs.stripe.com/billing/revenue-recovery/smart-retries) | P | page read |
| S50 | `paypal_retries` | [PayPal Business Resource Center, How to avoid excessive retries penalties (Visa and Mastercard rules)](https://paypal.com/us/brc/article/avoid-excessive-retries-penalties) | D/V | page read; summarises the network rules |
| S51 | `abc` | [ABC Fitness, Payment failure rate (14 Aug 2026)](https://abcfitness.com/abc-articles/payment-failure-rate/) | D | page read |
| S52 | `ct_arl` | [CompliancePoint, Connecticut creates a private right of action for automatic renewals (annual reminder from 1 Jul 2026)](https://www.compliancepoint.com/marketing-compliance/connecticut-creates-a-private-right-of-action-for-automatic-renewals/) | V | search summary |
| S53 | `zwillgen` | [ZwillGen, Evolving state-law patchwork imposes new obligations on subscription businesses](https://www.zwillgen.com/auto-renewal/evolving-state-law-patchwork-imposes-new-obligations-on-subscription-businesses/) | V | page read; law-firm summary |
| S54 | `lw_ctc` | [Latham & Watkins, Eighth Circuit vacates FTC click-to-cancel rule](https://www.lw.com/en/insights/eighth-circuit-vacates-ftc-click-to-cancel-rule) | P/V | search summary |
| S55 | `eightx` | [eightx, Average win-back and reactivation rate benchmarks](https://eightx.co/blog/average-win-back-reactivation-rate-benchmarks) | V | search summary |
| S56 | `prompts` | [PROMPTS trial: personalised vs standard text prompts, Trials 2021 (PMID 34321055)](https://doi.org/10.1186/s13063-021-05452-w) | P | abstract read via Europe PMC |
| S57 | `nyc_flu` | [A centralized text message recall for pediatric influenza vaccination, New York City, 2017, J Public Health Manag Pract 2026 (PMID 42479583)](https://doi.org/10.1097/phh.0000000000002380) | P | abstract read via Europe PMC |
| S58 | `hubspot_nurture` | [HubSpot, 30 thought-provoking lead nurturing stats (repeats Forrester and Annuitas figures)](https://blog.hubspot.com/blog/tabid/6307/bid/30901/30-Thought-Provoking-Lead-Nurturing-Stats-You-Can-t-Ignore) | V | search summary; primary reports not found |
| S59 | `wyzowl` | [Wyzowl, Customer onboarding statistics (2020 survey, 216 respondents)](https://www.wyzowl.com/customer-onboarding-statistics/) | V | search summary |
| S60 | `fitz` | [Fitz et al., Batching smartphone notifications can improve well-being, Computers in Human Behavior 101 (2019), Duke Scholars record](https://scholars.duke.edu/publication/1402953) | P | search summary of the abstract |
| S61 | `prospeo` | [Prospeo, Closed-lost deal recovery: the 2026 playbook](https://prospeo.io/s/closed-lost-deal-recovery) | V | search summary; cites Ebsta secondhand |
| S62 | `wharton` | [Schmitt, Skiera, Van den Bulte, Referral programs and customer value, Journal of Marketing 2011](https://faculty.wharton.upenn.edu/wp-content/uploads/2012/04/Schmitt-Skiera-vandenBulte-2011-Referral-Programs-Customer-Value.pdf) | P | search summary of the abstract; churn figure from a managerial summary |
| S63 | `nielsen` | [Nielsen, Global Trust in Advertising Report, September 2015](https://develop.nielsen.com/wp-content/uploads/sites/2/2019/04/Global20Trust20in20Advertising20Report20September202015-2.pdf) | D | search summary |
| S64 | `twilio_policy` | [Twilio Messaging Policy](https://www.twilio.com/en-us/legal/messaging-policy) | P | page read |
| S65 | `kleinmoynihan` | [Klein Moynihan Turco, Refer-a-friend promotions: get consent (cites Jensen v. Capital One, W.D. Wash., Feb 2025)](https://kleinmoynihan.com/refer-a-friend-promotions-get-consent/) | V | search summary |
| S66 | `fl489147` | [Florida Statutes 489.147 (2026), contractors and roof-damage insurance claims](https://www.flsenate.gov/Laws/Statutes/2026/489.147) | P | page read |
| S67 | `energystar` | [ENERGY STAR, Maintenance checklist (heating and cooling)](https://www.energystar.gov/saveathome/heating-cooling/maintenance-checklist) | P/V | search summary |
| S68 | `nrcan` | [Natural Resources Canada, ENERGY STAR maintenance guidance](https://natural-resources.canada.ca/energy-efficiency/energy-star/new-homes/maintenance) | P/V | search summary |
| S69 | `krapf` | [Krapf Law, Florida insurance claim deadline](https://krapflegal.com/recources/florida-insurance-claim-deadline/) | V | search summary of law-firm pages (Florida and Texas deadlines) |
| S70 | `tdi` | [Texas Department of Insurance, Roofing and insurance: know the law](https://www.tdi.texas.gov/Consumer/storms/roofing-and-insurance-know-the-law.html) | P | page read |
| S71 | `aba510` | [American Bar Association news, Ethics guidance on conflicts with prospective clients (Formal Opinion 510, 20 Mar 2024)](https://www.americanbar.org/news/abanews/aba-news-archives/2024/03/ethics-guidance-conflict-prospective-clients/) | P | search summary |
| S72 | `houstonlr` | [Houston Law Review, text-based attorney marketing and personal-contact concerns (ABA Model Rule 7.3)](https://houstonlawreview.org/article/18001) | V | search summary |
| S73 | `pa73` | [Marshall Dennehey, Pennsylvania attorney advertising rules prohibit text messages to solicit prospective clients](https://www.marshalldennehey.com/thought-leadership/new-changes-to-pennsylvania-attorney-advertising-rules-prohibit-text-messages-to-solicit-prospective-clients) | V | search summary |
| S74 | `compliancy` | [Compliancy Group, HIPAA-compliant patient communication (appointment reminders)](https://compliancy-group.com/hipaa-compliant-patient-communication/) | V | search summary |
| S75 | `ocr_elite` | [Nixon Peabody, Dental practice learns... (HHS OCR $10,000 settlement with Elite Dental Associates, Oct 2019)](https://www.nixonpeabody.com/insights/articles/2019/10/04/dental-practice-learns-if-you-dont-have-anything-that-is-hipaa-compliant-to-yelp-dont-yelp-at-all) | V | search summary of the OCR settlement |
| S76 | `fl501616` | [Florida Statutes 501.616 (telephone sales: hours and call frequency)](http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0500-0599/0501/Sections/0501.616.html) | P | text read (curl) |
| S77 | `fl501059` | [Florida Statutes 501.059 (Florida Telephone Solicitation Act)](http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0500-0599/0501/Sections/0501.059.html) | P | text read (curl and page) |
| S78 | `okhb3168` | [Oklahoma HB 3168 (2022), Telephone Solicitation Act of 2022, enrolled](https://oklegislature.gov/cf_pdf/2021-22%20ENR/hB/HB3168%20ENR.PDF) | P | text read |
| S79 | `md_dwt` | [Davis Wright Tremaine, Maryland and Florida take divergent approaches in their mini-TCPA laws (2023)](https://dwt.com/blogs/broadband-advisor/2023/05/telemarketing-tcpa-maryland-florida) | V | page read; law-firm summary (Maryland Stop the Spam Calls Act, eff. 1 Jan 2024) |
| S80 | `wa_rcw` | [Washington RCW 19.158.040 (commercial telephone solicitation hours)](https://lawfilesext.leg.wa.gov/Law/RCWArchive/2023/htm/RCW%20%2019%20TITLE/RCW%20%2019%20.158%20CHAPTER/RCW%20%2019%20.158%20.040.htm) | P/V | search summary; statute page not opened |
| S81 | `tx301` | [Texas State Library, How late can telemarketers call? (Bus. & Com. Code 301.051)](https://sll.texas.gov/faqs/how-late-can-telemarketers-call) | P | page read |
| S82 | `tx_sb140` | [Texas SB 140 (89th Legislature, 2025), enrolled text](https://capitol.texas.gov/tlodocs/89R/billtext/html/SB00140F.htm) | P | page read |
| S83 | `leadgen` | [LeadGen Economy, State mini-TCPA laws (FTSA, OTSA and others)](https://www.leadgen-economy.com/blog/state-mini-tcpa-laws-ftsa-otsa/) | V | page read; conflicts with the statutes on OK and WA hours |
| S84 | `ctia` | [CTIA, Messaging Principles and Best Practices (May 2023)](https://api.ctia.org/wp-content/uploads/2023/05/230523-CTIA-Messaging-Principles-and-Best-Practices-FINAL.pdf) | P | PDF read |
| S85 | `twilio_shortener` | [Twilio Help Center, Sending shortened links in your messages](https://help.twilio.com/articles/1260804572090-How-can-I-send-shortened-URLs-links-in-my-messages-) | P | search summary |
| S86 | `twilio_30892` | [Twilio error 30892: campaign vetting rejection, public URL shorteners](https://www.twilio.com/docs/api/errors/30892) | P | search summary |
| S87 | `twilio_us` | [Twilio, U.S. SMS guidelines](https://www.twilio.com/en-us/guidelines/us/sms) | P | page read |
| S88 | `twilio_segments` | [Twilio, What is the SMS character limit (GSM-7 and UCS-2 segments)](https://www.twilio.com/docs/glossary/what-sms-character-limit) | P | search summary |
| S89 | `canspam` | [FTC, CAN-SPAM Act: a compliance guide for business](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) | P | page read |
| S90 | `google_email` | [Google Workspace Admin Help, Email sender guidelines](https://support.google.com/a/answer/81126) | P | page read |
| S91 | `gbp_reply` | [Google Business Profile Help, Reply to reviews](https://support.google.com/business/answer/3474050) | P | page read |

### Internal research files (not public; the repo's own notes, which cite their own sources)

- **I1**: `docs/research/industries/job-estimate/hvac.md`
- **I2**: `docs/research/industries/job-estimate/_shared.md`
- **I3**: `docs/research/industries/job-estimate/roofing.md`
- **I4**: `docs/research/industries/membership/_shared.md and gym-health-club.md`
- **I5**: `docs/research/industries/high-ticket-consult/law-firm.md`
- **I6**: `docs/research/industries/high-ticket-consult/mortgage.md and insurance-agency.md`
- **I7**: `docs/research/cross-cutting/compliance-and-hosting.md`
- **I8**: `docs/research/industries/hospitality-retail/_shared.md`

### Things I looked for and did not find

- An independent study of quote or estimate follow-up cadence for home services (all numbers are vendor claims).
- A controlled trial of review-request timing or of one follow-up reminder vs none.
- Any measured reply or recovery rate for missed-call text-back that does not come from a seller of the service.
- A primary source for "78% of customers buy from the first company to respond"; for Forrester's "50% more sales-ready leads at 33% lower cost"; and for the "5 to 10% of closed-lost deals revive" figure. None is used as a benchmark.
- A trial of the timing of the first no-show message, and any no-show deposit study with a control group.
- Texts to staff are not supported by the engine (EN136), so alert patterns that need them are marked as gaps.
