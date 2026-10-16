# Task 100 report: template quality (Ruling EN239)

Status: DONE_WITH_CONCERNS (see the end). Lane 1, branch feat/automation-engine, from df7bd5b4.

| Part | Commit | Subject |
|---|---|---|
| 100a | 6c47ded7 | test(packs): Task 100a template quality bar and pack lint |
| 100b | 8592fdfc | feat(engine): Task 100b P1 template upgrades, renewal notice lead time, deposit caps |
| 100c | 4f2023d0 | feat(engine): Task 100c P2/P3 template upgrades and the missing templates |
| 100c gate | dfb0b220 | fix(engine): Task 100c gate: a tag reads in quotes in conditions; e2e for the new templates |

Counts: of the 23 templates in scope (15 shared, 8 pack-specific), **19 upgraded** (22 counting roofing's own copies of the payment link,
deposit and estimate follow-up), **4 left as they were** (daily_digest: its content is engine work; plan_change: an email would be wrong
for a first subscription; the two agency checklist templates, internal and fine per research 4.19). **12 templates added**:
renewal_notice_annual and reply_alert (shared), seasonal_tune_up, storm_check_in, the law intake and conflict_check_notice,
second_visit_rebook, member_welcome, win_back_lapsed, lead_nurture, referral_ask (in two bases) and win_back_lost. Per-pack copies made
for the upgrades: review_request in 7 packs, the funding copies of estimate_follow_up, subscription_reminder and renewal_notice_annual.

## 100a: the quality bar and the lint

- `docs/templates/quality-bar.md`: research section 6 in plain words. Each rule says what a template must do, how the test checks it (or
  "by hand"), and why, with the research's source ids. Tables: required goals by type, message limits by type, the placeholder length
  budget.
- `packs/template-sources.json`: the sidecar for Q6 (template JSON is strict, so a wait cannot carry its own source). `sources` is the
  registry (the research's source keys with their S-number and URL; the ledger is not committed, so the file carries the URLs);
  `waits` is file -> template -> wait step -> why, sources, assumption, and the test that will replace an assumption. Not read by the pack
  loader.
- `tests/unit/packs/template-quality.test.ts`: every template of every pack, by the file that defines it (shared, base or overlay). Checks
  (all fail level): Q1 goals (required goals by type; messages at two or more times outside an event wait's timeout list need a goal),
  Q2 stop on reply, Q3 purpose by type, Q4 first text has the business name and "Reply STOP", Q5 texts/emails/call tasks on the longest
  path within the type's window (nurture per month), Q6 every wait cited (sources resolve to the registry, or an assumption with a test),
  Q7 SMS segments with the placeholder budget and what the engine adds to a first text (over 2 segments fails), Q8 GSM-7 only, Q9 block
  lists (carrier SHAFT words, guarantees, review incentives, threats in payment messages, deductible words in roofing), Q10 no shortener
  or typed URL and a link-bearing text names the business, Q11 marketing email (and a marketing text's email) carries
  `{{business.address}}`, the business name and an honest subject, Q12 sending hours and `send_anyway` allow-list, Q13 marketing texts 24 h
  apart and payment/estimate messages a day apart, Q14 the longest unanswered path ends with a task, alert or exit and no message stops the
  run on failure, Q15 once per invoice/estimate and check-and-set tag for review, referral, win-back and rebook asks, Q19 review rules
  (no AI sort, no branch except the asked tag, at most 2 asks, a completion or paid trigger), Q20 every payment/estimate message has its
  link, Q21 renewal messages state amount, frequency and how to cancel (a status-only pack names where the amount is, EN10) and every pack
  that reminds has a 30-day notice for yearly plans, Q22 no fixed deposit percent, Q24 law profile (no fact-seeking words by text, no law
  template without an inquiry), Q29 speed templates alert by email and in the app with a task due now, F1 funding offers never by text.
  Path walking handles if/else, splits, event/condition waits (event or timeout), approvals and record waits (on the record's own clock).
  Warn-level items (Q16, Q17, Q18, Q25 to Q28) are in the bar as "by hand": the packs have no healthcare flag, so Q18 cannot be machine
  checked yet.
- The lint's own self-test covers segments, GSM-7 counting, the path walk and the word lists.

**What failed on 100a's run (today's templates at df7bd5b4), by file and template:**

| Template | Failed |
|---|---|
| shared speed_to_lead | Q1 (no booked or team-reply goal), Q29 (no team alert; task due in 1 h), Q4 (first text lacked "Reply STOP"), Q6 |
| shared appointment_reminders | Q4 (confirmation lacked "Reply STOP"), Q6 |
| shared no_show_rebook | Q6 |
| shared review_request | Q11 (no postal address in the marketing emails), Q15 (no dedupe), Q19 (any won stage), Q4, Q5 (2 texts), Q6 |
| shared missed_call_text_back | Q29 (in-app only, task with no due time), Q6 |
| shared invoice_reminders | Q6 |
| shared invoice_chaser | Q4, Q6 |
| shared estimate_follow_up | Q11 (no address; two emails do not name the business), Q14 (ends on an email), Q6 |
| shared subscription_reminder | Q21 (no amount, frequency or cancel), Q4 |
| shared failed_payment | Q14 (ends on a retry), Q6 |
| job-estimate payment_link_on_complete, roofing payment_link_on_complete | Q6 |
| job-estimate deposit_on_won, roofing deposit_on_won | Q22 (30% fixed), Q6 |
| roofing estimate_follow_up | Q11, Q14, Q6 |
| ai-agency agency_dunning | Q1 (no payment goal), Q6 |
| funding partner_referral_received | Q29 (in-app only, task due in 1 h) |
| every pack (13) | Q21 (no 30-day notice before a yearly plan renews) |

After 100b, 9 templates still failed (all P2/P3, fixed in 100c). After 100c, none: the test now expects `{}`.

## 100b: P1 upgrades and the engine changes

Engine (each the smallest that works):

- `supabase/migrations/20261016055309_template_quality.sql` (made with `npx supabase migration new`):
  - `payment_settings.deposit_percent_bp` (int, 100 to 10000, default 1000 = 10% [A]) and `deposit_state` (char(2), `^[A-Z]{2}$`), with
    column grants to authenticated (RLS as the other payment settings).
  - `private.subscription_vars(subscription)`: the event vars: subscription_id, renews_on, frequency ("every month", "every 3 months"),
    and amount ("$49.00") except for a status-only client (EN10: never copied into vars).
  - `private.subscription_sweep` re-created from its newest body (20261015162210): the 3-day `subscription.charge_upcoming` is unchanged
    (same match, same claim) but carries the new vars; a new emission, `subscription.renewal_notice`, for each distinct `days_before`
    (7 to 60) among the enabled current versions' triggers of that kind (the stale-deal sweep's pattern), once per subscription, renewal and
    lead time (external id `renewal_notice:<sub>:<next charge>:<days>`), match `{provider, interval, days_before}`. Window: the charge is
    `days` ahead or up to 2 days fewer (a missed hour or day loses nothing; the event queue keeps external ids 7 days, so no repeat).
  - Why a new trigger kind and not a param on the old one: the matcher is `params <@ match`, so an installed `{}` trigger on
    charge_upcoming would also fire on every custom-lead event of its client.
- `src/lib/payments/spec.ts`: the `subscription.renewal_notice` trigger (days_before 7 to 60, optional interval), the new vars on
  charge_upcoming, and the pay amount `"deposit"`.
- `src/lib/payments/deposit-caps.ts`: the cap table in one file with sources: CA the lesser of $1,000 or 10% (CSLB), MD and PA one third
  (3333 bp). No state set takes the strictest cap (California's) [A]; a state not in the table takes the client's percent.
- `src/lib/automation/executors.ts` (not step.ts or run.ts): `createLink` reads the deposit setting for `"deposit"` and uses
  `depositCents`; the "no deposit on a deal that already has money in" rule covers it too.
- Settings: `invoice-settings-form.tsx` has a Deposits fieldset (percent, state); `saveInvoiceSettings` validates a whole percent 1 to 100
  and a real state code (`isState`); the payments settings page reads them. Builder: the pay-amount select offers the deposit setting;
  trigger picker and icon for the new trigger; OPTION_WORDS for the intervals.
- **No change to step.ts or run.ts.**

Templates (see the table below): speed_to_lead, missed_call_text_back, review_request (per-pack triggers in the job-estimate,
appointment, membership, b2b, consult bases and the ai-agency and funding overlays; the shared one is `invoice.paid`), estimate_follow_up
(plus an email-and-calls copy for funding), subscription_reminder, renewal_notice_annual (new, shared; funding's copy names where the
amount is), failed_payment, deposit_on_won (job-estimate and roofing). Tags added where missing: review_requested (b2b, membership,
visit).

Demo: Speed to lead now alerts, emails, texts with no fallback and follows up for 7 days, so `scripts/demo-data.ts` walks a team notice
(the owner's alert in the app, ASSIGNED_NONE as the engine records), a text with no fallback (blocked NO_CONSENT, goes on) and a run still
active at a wait that gives up after now; `scripts/seed-demo.ts` writes those (the alert through `notification_add`, dated when the step
ran; an active run with its wait and next run). Clearflow's owner change moved to the first message, which is now the email `n_mail01`.
`docs/demo.md` says so.

## 100c: P2/P3 upgrades and the missing templates

Upgraded: appointment_reminders, no_show_rebook, invoice_reminders, invoice_chaser, payment_receipt, review_reply, payment_recovered,
payment_link_on_complete (job-estimate and roofing), roofing estimate_follow_up, agency_a2p_status, agency_contract_signed,
agency_dunning, partner_referral_received.

Added (research section 5, the brief's list): reply_alert (shared, research 4.5's real-time alert for a reply), seasonal_tune_up (HVAC),
storm_check_in (roofing), the law intake (law-firm's own speed_to_lead) and conflict_check_notice (law firm), second_visit_rebook
(appointment base: med spa, salon, dental), member_welcome and win_back_lapsed (membership), lead_nurture (b2b, email only), referral_ask
(job-estimate base after paid; consult base at Referral asked), win_back_lost (job-estimate base, timing by lost reason). Tags added:
rebook_asked, win_back_sent, long_term_nurture, referral_asked, win_back_asked.

`src/lib/automation/goals.ts` has words for every new template and updated words for every changed one (facts only).

## Templates, before and after

Touches are customer messages (texts / emails) and call tasks on the longest path. Channels: T text (with its email in its place unless
noted), E email, C call task, A team alert. Sources are the research's ids; [A] is our assumption, with its test in the sidecar.

| Template | Before | After | Exits | Sources |
|---|---|---|---|---|
| speed_to_lead (shared) | T at once, T at 15 min if no reply, C due in 1 h (first call ~76 min). 2 T, 1 C, 1 day | A (email, app) + C due now + E at once + T (no email of its own) at once; C at 30 min, C at 2 h, T + C day 1, E + C day 3, C day 7. 2 T, 2 E, 6 C, 7 days | reply (stop), appointment booked, team replied | S1, S11 (calls 0-1 min, 30-60 min, 1-2 h, later days; 6 calls; 5 emails in 30 days) |
| speed_to_lead (law firm, new copy) | the shared one | same cadence; the email asks only for names and the kind of matter, says contacting does not make a lawyer-client relationship; texts ask only for a time to call | same | S1, S11, S71 (Opinion 510), S73 |
| missed_call_text_back | A in app, C (no due), T at once, 20 min wait | A (email, app) + C due now + T (sent on closed days too) + 20 min + E if they have an address and did not reply | reply (stop) | S1, S24; [A] the email |
| review_request | any won stage; T at 1 day, T at 3 more days; no dedupe | per-pack completion/paid trigger; asked-once tag; split 50% next day / 50% 3 days; T (its email carries the address); E 3 days later | link clicked, review received, reply | S32, S14, S33, S34, S38; split is the timing test |
| estimate_follow_up (shared) | E days 1, 3, 7 (+C), 30, 60, 90 | E 1, T 2, C 3, E 5, T 7, C 14, E 30, E 90, then a task for a person; address in every email | accepted, declined, expired, voided, team replied, reply (stop) | S11, S12, S13, S30; [A] split test against the old cadence |
| estimate_follow_up (funding) | the shared one (email only) | E 1, C 3, E 5, C 14, E 30, E 90, task: never a text | same | as above; funding offer policy |
| estimate_follow_up (roofing) | E 2, 5, 14 (+C), 30, 60, 90; no address | E 2, T 3, C 5, E 7, T 14, C 15, E 30, E 90, task | same | S12, S13, S30, S11; [A] the 2-day start |
| subscription_reminder | T (email if not) 3 days before: the date only | E (the record: date, amount, frequency, how to cancel) + T convenience, 3 days before | none (one notice) | S10, S6 |
| renewal_notice_annual (new, shared) | none (fixed 3 days only) | E 30 days before a yearly plan renews: date, amount, frequency, how to cancel | none | S8, S9, S10 |
| failed_payment | A in app; retries day 1, 4, 9; C after the second; customer told nothing unless a retry sent the link | A (email, app) + E at once (invoice page, no amount); retry day 1; T day 3; C day 4; retry day 7; last E day 10; A (task, email) to decide | payment received, voided | S6, S7, S49; [A] day 3, day 4 |
| deposit_on_won (job-estimate, roofing) | 30% fixed; E; task at 7 days | the deposit setting under the state cap; E; T day 1; E day 3; task day 7 | the payment (event waits) | S2, S3, S4; [A] reminder days |
| appointment_reminders | T now, T 24 h (C/R), C after 20 h without reply, T 2 h | T now (with STOP), T 3 days (time held: "someone else can have it"), T 24 h (C/R), C at once for a past no-show else C 5 h after no reply, T 2 h | cancelled, reschedule requested | S5, S27; [A] 5 h, 2 h |
| no_show_rebook | 60 min, E, 2 days, E, C | no_show_risk tag; 60 min T; C day 1; E day 2; T day 4; C day 7 | booked, reply (stop) | S30; [A] the first-message time |
| invoice_reminders | E 3 days before; none if that time passed | E 3 days before (skipped if passed), E on the due date | paid, voided | S42 |
| invoice_chaser | T day 1, 7, 14; C day 30 | A at once for $500 or more; T day 1 (with STOP); firmer T day 7; T day 14 offering a plan; C + A day 30 | paid, disputed, reply, voided | S42, S45 |
| payment_receipt | E: received, thank you | E with the invoice's page (still no amount, EN10) | none | S43 (duplicate-receipt concern below) |
| review_reply | AI draft, approval 72 h, post; a timeout did nothing | tighter instructions (no customer/patient confirmation, no service, price, date or offer, no legal talk); a timeout makes a task | none | S33, S35, S38, S75, S91 |
| payment_recovered | remove past_due | a note when they were past due, remove past_due | none | S6 |
| payment_link_on_complete (job-estimate, roofing) | E, Invoiced, task at 7 days | E, Invoiced, T day 1, E day 3, task day 7 (payment ends it) | the payment | S42, S44 |
| agency_a2p_status | field + task | field + task due now + E to the client with the status | none | I7 |
| agency_contract_signed | move to Won | Won + welcome E with the kickoff booking link | none | S40 |
| agency_dunning | E pay link; wait 10 days for a second failure, else end silently | same, and no second failure in 10 days leaves the team a check (task, email) | second failure (no agency payment event exists) | S7 |
| partner_referral_received | A in app, C due in 1 h | A (email, app), C due now | none | S1 |
| reply_alert (new, shared) | none | A (email, app) to the assigned person on any reply | none | S1, S60 |
| seasonal_tune_up (HVAC, new) | none | 150 days after tune-up 1: T (with email), C 3 days later | booked, reply | [A]; S67, S68 not used as a fixed interval |
| storm_check_in (roofing, new) | none | tag storm_lead or started by hand, once per contact: E, T 2 days, C 3 days; consented contacts only (the gate) | booked, reply | [A]; S66, S70 wording rules |
| conflict_check_notice (law, new) | none | at Conflict check: one E, no details yet, no relationship yet | none | S71 |
| second_visit_rebook (appointment, new) | none | first completed visit, once per contact: T 2 days later (booking link), C 3 days later | booked, reply | S29 |
| member_welcome (membership, new) | none | joined: E now, T day 2, E day 7, C day 30 | reply | I4 [A] |
| win_back_lapsed (membership, new) | none | tag lapsed, once: E, T 7 days, C 7 days | booked, reply | S55 (V, assumption) |
| lead_nurture (b2b, new; ai-agency and funding inherit) | none | tag long_term_nurture: E monthly for 6 months, last one asks to keep in touch, then a task; never a text | booked, reply | S11, S12 |
| referral_ask (job-estimate: 14 days after paid; consult: at Referral asked) | none | once: T (pass our number along; never texts a friend), E 14 days later | reply | S62, S63, S24, S65; no incentive (S66, I5) |
| win_back_lost (job-estimate, new) | none | lost in Sales, once: wait 90 days (competitor), 60 (price) or 30 (other), E, T 7 days, C 7 days | booked, reply | [A] research 1.13 |
| daily_digest | 07:00 summary | unchanged (its content is engine work, 4.5) | — | S60 |
| plan_change | cancel older plans | unchanged (see concerns) | — | — |
| agency checklists (2) | stage checklists | unchanged (research 4.19: internal and fine) | — | — |

Lint result on the final templates: every rule passes on every template of every pack (the test expects `{}`).

## Pack versions (one past feat's)

| Pack | feat | now |
|---|---|---|
| appointment, b2b, consult, membership, visit | 8 | 9 |
| job-estimate | 9 | 10 |
| ai-agency | 11 | 12 |
| credit-repair | 8 | 9 (shared and consult changes reach it; no template of its own was added) |
| funding | 9 | 10 |
| hvac, plumbing, roofing | 9 | 10 |
| law-firm | 8 | 9 |

## Tests (exact counts)

All in this checkout on lane 1's stack (55321/55322, app 3100).

| Run | Result |
|---|---|
| 100a, before commit | packs unit 410/410; typecheck clean; eslint on the new test clean |
| 100b, before commit | test:db 127 files, 6135/6135 PASS; unit 231 files, 5343/5343; test:int first run 665 passed, 17 failed (the 6 files that use the changed templates), then those files 74/74 and payments-schedules 11/11 after the fixes; typecheck clean; lint 0 errors |
| 100c, before commit | unit 5343/5343; test:int first run 676 passed, 8 failed (3-day boundary and new words in 4 files), then those 4 files 56/56 |
| **Gate** (after 100c): `npx supabase db reset` (first attempt stopped at "Initialising schema" with a container error; the second applied every migration), `npm run seed:packs` (13 new packs), `npm run demo:seed` | OK (HQ check: "Workflow failing" only on Clearflow; no switched-on workflow asks for a webhook) |
| test:db | 127 files, 6135/6135 PASS |
| unit | 231 files, 5343/5343 (one earlier full run timed out `what-if.test.ts` "the browser's math…" at 31 s under load; it passed alone, 19/19, and in every later full run) |
| test:int | 71 files, 684/684 |
| typecheck, lint | clean; lint 0 errors, 2 warnings (both in `.superpowers/…/mock-src`, not this task's) |
| gen:types | no diff |
| e2e | invoices, payments, calls: 24/24; agency-os 7/7; settings + workflows 60/60 (after the gate fixes in dfb0b220; the first runs failed 3 tests on pack v10, the 32-template count, the contract template's setup chip and a tag shown unquoted); design 41/41 (its pack v10 line) |
| demo:reset | OK |


## TDD evidence

- 100a: the lint was written first and run on the templates as they were: 30 entries failed (table above), recorded in KNOWN, which the
  next parts shrank to empty.
- 100b: not test-first for the engine pieces: `deposit-caps.ts` came a step before `deposit-caps.test.ts`, and the pgTAP file
  `template_quality.test.sql` was written right after the migration (its first run failed on a pgTAP operator cast, then passed). The
  template changes were driven by the lint (each P1 entry left KNOWN as it was fixed); the content and integration tests were then moved
  to the new behaviour (the first integration run had 17 failures in the 6 files that use the changed templates).
- 100c: the same, by the lint: KNOWN went from 9 entries to none.

## Deviations

- Two alert channels, not three, on speed, missed-call and partner templates: email and in-app plus the separate call task due now. The
  notice's own "task" channel would add a second task beside the call task.
- Speed to lead's first text has no email fallback (the email went just before it). The content test's Task 30 rule now reads "a text has an
  email fallback, or follows its email". The Workflows list therefore says "Texts wait for A2P approval" for Speed to lead.
- The renewal lead time is a new trigger kind (`subscription.renewal_notice`) rather than a param on charge_upcoming (matcher reason above).
- The review dedupe is "once per contact" (a tag), stricter than research's 180 days, because no wait or condition can read a date field.
- Speed to lead hands no lead to nurture at day 7 (`workflow.start` would leave a task whenever nurture is off); lead_nurture starts from
  the long_term_nurture tag instead. A stage move by staff does not end Speed to lead (a stage goal would end it on its own deal's
  creation); a reply, a booking or a team reply does.
- E2E was run once at the end (on 100c), not separately for 100b.

## Concerns

1. Credit repair is on hold but not untouched in one sense: every shared change and the consult base's referral_ask reach its merged
   definition, so its version went 8 to 9 (as every earlier shared change did). No template of its own was added, and no client can be
   made on it while it is held (FR56). Its inherited subscription reminder would fail closed (no amount for a status-only client, EN10).
2. For the lawyer packet (not blocking, EN179): the deposit cap table (MD and PA sources are summaries, grade V), "reply or call to cancel"
   against California's online-cancel rule, the 30-day yearly notice sitting inside the CA/MA/UT windows, the storm check-in under
   Florida 489.147, the review request's private "anything not right? reply" line, the law intake and conflict notice wording.
3. Engine gaps left (research named them): no estimate.viewed event, no appointment.cancelled trigger (late-cancel refill), no review
   rating condition (a low-star alert), the digest's fixed sentence, no hard-decline branch on payment.retry, no "has a future
   appointment" condition (second_visit_rebook can ask someone who booked at checkout; the booking goal ends it only for later bookings),
   no event for an agency payment received, plan_change still cancels any older plan.
4. A visit booked just over 3 days ahead gets the confirmation and the 3-day reminder minutes apart (the record wait's 5-minute margin), as
   a visit booked just over 1 day ahead already did with the day-before reminder.
5. Behaviour others will notice: the Workflows list says "Texts wait for A2P approval" for Speed to lead (its first text has no fallback);
   "Contract signed: deal won" now needs an email sender and the booking link (2 to set up); the demo's Speed to lead runs are active
   (waiting) instead of completed, so a live engine tick on a demo stack continues them as it would any demo run.
6. Most new waits are assumptions with a named test in the sidecar; none is called a benchmark. The review timing split is the first
   measurement in place. Q18 (healthcare limits) stays a by-hand check until packs carry a healthcare flag.


## Fix round 1 (review: Needs fixes, 6 Important, 13 Minor)

Status: DONE. Commit: 45289cba `fix(templates): fix round 1 of the template quality review`. Every pack is bumped again, one past feat's
(appointment, b2b, consult, membership and visit 10; job-estimate 11; ai-agency 13; credit-repair 10; funding 11; hvac, plumbing and
roofing 11; law-firm 10).

### Important

- **I1 Once-only asks.** Review, referral, rebook and lost-estimate win-back now check the asked tag and set it at the start, before any
  wait. Just before the text they read and set a second tag (`review_sent`, `referral_sent`, `rebook_sent`, added to the packs' tags).
  Re-checking the first tag at that point would end the run that set it, so the check before the send uses its own tag.
  - The integration test found a gap the tags cannot close. The engine steps a run one step per claim, so two runs started together
    for one person (two jobs paid at once) both passed the check before either tagged. One person's runs are never leased at once
    (`engine_claim`), so an exit of the other runs is race-free.
  - Engine change: `workflow.remove` gains the scope `other_runs`, "End their other runs of this workflow". The effect is `runs_exit` on
    the run's own workflow, which already leaves the run itself out. No SQL change. Files: `catalog.ts` (enum and sentence),
    `effects.ts` (the run's workflow id), and `step-card.tsx` (the option).
  - Every ask that runs per record (job, invoice, visit, deal) now has this step right after the check, before its tag.
    `second_visit_rebook` runs per contact, where `after_end` already allows one live run.
  - Lint Q15 now fails on two things: the asked tag set after a wait or a send (document order), and a per-record ask without the
    `other_runs` step before its first wait.
  - Tests:
    - `templates-e2` "two paid jobs together, or the second inside the wait, ask once": each customer gets exactly one ask and one
      reminder, from one run.
    - Content tests for the review shape, the referral shape and both tags.
- **I2 Speed to lead.** Research 4.1 item 4 ("only if the deal is still in the first stage"). The first stage differs by pack:
  `new_lead`, `new_inquiry` (appointment, visit, law firm), `sourced` (ai-agency) or `new_call` (plumbing). A stage key list would read as
  codes on the card ("deal stage is new_inquiry, or …").
  - New condition field `deal.first_stage`, "Deal in its first stage". `loadFacts` reads the pipeline's first open stage, ordered by
    position then id, the order `deal_create` places a new deal in.
  - Each of the five `on_timeout` lists, in the shared template and law-firm's, starts with "If deal in its first stage is No: end the
    workflow". A lead who was reached by phone (staff move the deal on) or whose deal moved gets no more texts, emails or "not replied"
    call tasks. The first call task now says "Once you reach them, move the deal on and the follow-ups stop".
  - The demo walker reads the condition (the demo deal is in its first stage), and `seed-demo` records the branch line.
  - Tests:
    - Integration "a deal is in its first stage until it moves on".
    - Integration "a deal moved out of its first stage ends speed-to-lead's follow-ups": the run exits at `n_still002x`, with no third
      task and no email.
    - A content test that every pack's five timeout lists start with the check.
    - Updates to the demo-data step lists and the gallery sentences and step count (28 steps, 17 inside 5 waits).
- **I3 Book the next visit.** The report's 100c concern 3 was wrong: a "has a future appointment" condition exists (`appointment.status`
  on a contact run reads the contact's next booked or confirmed visit). `second_visit_rebook` now:
  - runs per contact;
  - sets `rebook_asked` before the 2-day wait;
  - ends if a visit is booked;
  - reads and sets `rebook_sent`, then texts;
  - checks for a booked visit again before the 3-day call task.
- **I4 Renewal amount.** New migration `20261016082340_template_quality_fixes.sql`. It restates only `private.subscription_vars` from its
  newest body. A plan with `amount_varies` gives the amount "varies with your use", worded like the screen's "Varies", never "$0.00".
  pgTAP `template_quality` is at plan 20: a varying amount gives the words, a fixed one gives "$1,200.00".
- **I5 Storm check-in.** No consent condition existed, so there is a new field `contact.call_consent`, "Agreed to calls". It is true when
  the contact's newest voice consent is granted, and Do not disturb on calls makes it false.
  - The call task sits in an if/else on it, and everyone else's run ends. The task reads "…: they agreed to calls; check the do-not-call
    list first".
  - The sidecar line now says what is enforced. The gallery says "a call task for those who agreed to calls".
  - Tests:
    - Integration "a contact agreed to calls when …": none recorded, a text consent only, granted, Do not disturb, revoked.
    - `templates-e2` "storm check-in: a call task only for a contact who agreed to calls".
- **I6 Yelp guard.** `saveMessageLinks` refuses a Yelp host (yelp.com, m.yelp.com, yelp.ca, yelp.co.uk and the like) as the review link,
  with "Yelp asks businesses not to request reviews, so a Yelp link cannot be the review link. Use your Google review link." A Yelp link
  saved before the guard counts as no link: `{{review.link}}` and `{{business.review_link}}` fail closed with MISSING_VALUE, so the
  review request never asks for Yelp reviews. Tests are in the connections and placeholders units. Q10 in the bar names the clause again.

### Minor

- **M1 Lint gaps.** Both are closed.
  - Q19 lists the allowed done-or-paid review stages, by pipeline and stage key, so a `won` stage named by key fails.
  - Q16's checkable part: a reminder record wait with a positive offset (after the visit) fails.
  - Also, Q6 now covers an `opportunity.stale` trigger's days (HVAC's 150 days, recorded as [A] with a test).
- **M2 Deposit rounding.** Under a state cap the deposit rounds down: 999,995 cents at 10% gives 99,999. Uncapped states keep half up.
  Boundary tests were added.
- **M3 Sidecar.** The no-show call days and the review email's +3 days are now assumptions with tests. The `win_back_lapsed` week cites
  research 1.10, not S55. The `lead_nurture` cadence is every 30 days (0, 30, 60, 90, 120, 150), so the 60-day gap is gone.
- **M4 Cadences.** No-show follows research 4.3: text at 1 hour, call on day 1, email on day 2, a second call on day 3, a last text on
  day 7, then the run ends. Membership win-back keeps 0, 7 and 14 days, following research 1.10; see Deviations below.
- **M5 Missed call.** It has the goal `team.replied`, and the email says "If we have not reached you yet, we will call you back shortly."
- **M6 Optional marketing emails.** These use `on_fail: continue`, so there is no failure task when the contact has no email:
  - the review reminder;
  - referral;
  - both win-backs;
  - nurture;
  - no-show.
- **M7 and I4 wording.** These go to the lawyer packet (below).
- **M8 Deposit hint.** It reads "It is held under the state limits we know: California, Maryland and Pennsylvania. Check your own
  state's rules." The words in `goals.ts` match.
- **M9 Existing CA clients.** They keep their installed 30% (by the brief's rule). This goes in the packet, with a recommended HQ notice
  to California clients.
- **M10 F1.** It is split into F1, "never by text" (checked), and F1b, "never to consumers" (by hand).
- **M11 Deposit invoice.** The shared review request, which the visit pack uses on `invoice.paid`, ends if the contact's job is still
  open. Q19 allows only the `deal.status` condition beside the tags.
- **M12 Exits and copy.**
  - `win_back_lost` ends on `opportunity.stage_entered` (a new deal or a stage move).
  - `member_welcome` ends before each later step when the contact is tagged `cancel_requested` or `frozen`.
  - `seasonal_tune_up` makes no call when the plan moved on or a visit is booked.
  - The nurture copy no longer promises "something useful", and its last email no longer asks for a "keep in touch" reply that would
    end it.
  - The no-show text says "we missed you at your appointment", not "today".
  - The gallery words for these templates match the runs.
- **M13 Roofing estimate.** The gallery name is "Estimate follow-up (2-day start)", one slow-start workflow. It is listed as a deviation.

### Engine changes in this round (beyond the templates)

- `src/lib/automation/conditions.ts`:
  - `contact.call_consent` (I5) and `deal.first_stage` (I2) fields;
  - `loadFacts` reads the newest voice consent, Do not disturb on calls, and the pipeline's first open stage.
- `src/lib/automation/catalog.ts`, `effects.ts`, `src/components/step-card.tsx`: `workflow.remove` with `other_runs` (I1).
- `src/lib/automation/placeholders.ts`: `isYelpUrl`, and a Yelp review link counts as none. `src/lib/actions/connections.ts`: the Yelp
  refusal (I6).
- `src/lib/payments/deposit-caps.ts`: floor under a cap (M2).
- `supabase/migrations/20261016082340_template_quality_fixes.sql`: `private.subscription_vars` (I4).
- No change to `step.ts` or `run.ts`.

### Deviations (this round)

- **Membership win-back (M4).** It keeps 0, 7 and 14 days, after research 1.10 ("touches about a week apart"). Section 5.1's 30, 90 and
  180 days read as the lapsed pipeline's stages, not the touches. The research conflicts with itself, and this is the choice.
- **Roofing estimate (M13).** One workflow with a 2-day start, marked [A], with the split test named. It is not split by pipeline
  (insurance vs retail).
- **I2 condition.** It is "Deal in its first stage", not a stage-key list. It also covers each pack's own first stage and reads plainly
  on the card.
- **I1 other_runs step.** It is beyond the review's suggested fix. It is needed because steps of one person's runs interleave.

### Lawyer packet additions

- **M7.** The renewal catch-up window can send at 28 or 29 days, which is outside Utah's 30 to 60.
- **M7.** Plans billed every 12 months as months, and 3- or 6-month terms, never get the long-term notice. The trigger matches the
  interval unit only (MA: over 31 days; UT: over 45).
- **M7.** Funding's notice says "Amount: as on your last invoice".
- **I4 wording.** A metered or tiered plan's notice says the amount "varies with your use". Counsel should confirm this meets
  California's content rule (AB 2863, S10) for a plan with no fixed amount.
- **M9.** Existing California clients keep a 30% deposit setting. Recommend an HQ notice to them.

### Tests (exact counts, each run once)

- `npx supabase db reset`, then `npm run seed:packs` (13 new packs) and `npm run demo:seed`: OK.
- `npm run test:db`: 127 files, 6,137 tests. PASS.
- `npx vitest run` (unit, with the lint): 231 files, 5,348 tests. All pass.
- `npm run test:int`: 71 files, 688 passed and 1 failed.
  - The failure is `partner-referrals` "a partner reads only their own referrals…". Its random 8-hex business stamp ("19afeebf") contains
    "fee", which the test's word check refuses. It is a flake, not related to this round. A rerun of that file passed 5 of 5.
- `npm run typecheck`: clean.
- `npm run lint`: 0 errors. There are 2 warnings, in `.superpowers` design mock files, which are not part of this work.
- E2E: the six gate specs (workflows, settings, invoices, payments, calls, agency-os), plus design, because its pack version line
  changed.
  - First run: 109 passed and 1 failed: workflows "an owner adds a step that removes the contact…". The new "Their other runs of this
    workflow" option was missing from the expected list; the spec is updated. 22 did not run.
  - `workflows.spec` rerun: the first rerun failed at its second test on a cold dev server, with "New workflow" not opening in 5 s and
    46 tests not run. The next run passed 49 of 49.
- `npm run demo:reset`: OK.
- New tests in this round:
  - unit: Yelp refusal, Yelp link counts as none, deposit floor boundaries, `other_runs` step and sentence, and the 100c shapes (content);
  - integration: first stage, call consent, two jobs ask once, storm consent, and a moved deal ending speed to lead;
  - pgTAP: varying amount.

## Fix round 2 (re-review 1: one Important, three Minor)

Status: DONE. Commit: a31281d5 `fix(templates): fix round 2 of the template quality review`. The packs whose content changed are
bumped one past feat's (45289cba): appointment 11, visit 11 and roofing 12. The other packs' merged content is unchanged, compared by
content hash before and after, so their versions stay.

- **R1-I1 Deposits.**
  - **Deposit check.** The visit pack's review request (the shared template, on "Invoice paid") no longer checks `deal.status`, which
    could not see a deposit and dropped asks for good. In this engine a deposit is the first payment of a split invoice (Task 35's plan:
    `split_plan.deposit_bp`, "Deposit on INV-…"). Each payment is its own invoice (`installment_of`), and paying it emits "Invoice paid"
    for that part. The whole invoice is paid, and emits "Invoice paid" for itself, only when the last part is paid.
  - **New field.** The new invoice field `invoice.part_payment`, "Part payment of a plan", is true for any part (the deposit or a later
    one) and false for the whole invoice. The review ends on it right after the asked check, before "End their other runs" and before
    the asked tag. A deposit therefore asks nothing and marks nothing, and the final payment asks.
  - **Asked tag.** Nothing now sets `review_requested` before the check that decides to ask. The same rule applies to the rebook ask: when
    a visit is already booked after the wait, the run removes `rebook_asked` before it ends, so a later visit can ask.
  - **Lint Q15.** It now fails when a check between the asked tag and the first message ends the run without removing the tag. The
    "sent" check is the one exception, because someone was asked. Q19 allows `invoice.part_payment` in place of `deal.status`.
  - **Test.** Integration `templates-e2`, "review request (visit pack): a deposit asks nothing and marks nothing, the final payment asks
    once, a later invoice asks nothing". It pays a 30% deposit, then the balance, with `payment_record`. The deposit run exits at
    `n_partpay1x` with no tag and no email. The whole invoice's run asks once and reminds once. A later invoice's run exits at the asked
    check.
  - **Engine test.** `engine-branches` "an invoice is a part payment when it is one payment of a split invoice".
  - **Not covered.** A deposit taken as its own one-off invoice or payment link (not a split) cannot be told from a final payment:
    invoices have no deposit flag. Its "Invoice paid" asks, as any paid invoice does. Split plans are how the app takes a deposit on an
    invoice. The job packs' review starts on Delivery's Paid stage, not on a payment, and their deposit link pays the already-won Sales
    deal, so it moves no stage. An invoice-level deposit flag stays an engine follow-up, as the reviewer noted.
- **R1-m1 Order.** Q15 now requires, in order: the asked check, then "End their other runs" (when present), then the tag. The reviewer's
  probe A6 (`other_runs` before the check) now fails Q15. I mutation-checked it on a copy of consult's review, with the files restored.
- **R1-m2 Amount words.** New migration `20261016094508_template_quality_amount_words.sql`. It restates only `private.subscription_vars`
  from its newest body (`20261016082340`). A varying amount is "an amount that varies with your use".
  - The text now reads "your plan renews Friday, November 14 for an amount that varies with your use (every month)".
  - The emails read "Amount: an amount that varies with your use".
  - Tests: pgTAP `template_quality` asserts the words. The content unit test "a renewal for a plan whose amount varies reads naturally"
    renders the reminder and the yearly notice with them.
- **R1-m3 Call purpose.** `contact.call_consent` is replaced by two purpose-specific fields, read as the send gate reads a channel and
  purpose (`consentsInForce`): the newest voice row of that purpose, granted, and calls not on Do not disturb.
  - `contact.marketing_calls`, "Agreed to marketing calls" (purpose marketing). Storm check-in uses it, and its task and gallery words
    say "marketing calls".
  - `contact.service_calls`, "Agreed to service calls" (purpose transactional), for calls about the customer's own job.
  - Tests: `engine-branches` covers none, text only, service only (no marketing), both, Do not disturb, and a revoked marketing consent
    (the service one stands). `templates-e2` storm check-in gives Bo a service-only call consent, and he gets no call task.

Engine changes in this round: `src/lib/automation/conditions.ts` (the fields `invoice.part_payment`, `contact.marketing_calls` and
`contact.service_calls`; `loadFacts` reads the invoice's `installment_of` and the voice consents by purpose) and the migration above. No
change to `step.ts` or `run.ts`.

### Tests (exact counts, each run once)

- `npm run test:db`: 127 files, 6,137 tests. PASS. The migration was applied first with `npx supabase migration up`.
- `npx vitest run` (unit, with the lint): 231 files, 5,349 tests. All pass.
- `npm run test:int`: 71 files, 691 tests. All pass.
- `npm run typecheck`: clean.
- `npm run lint`: 0 errors. There are 2 warnings, in `.superpowers` mock files, which are not part of this work.
- E2E (workflows, invoices, payments, settings): 78 of 78 passed.
- `npm run seed:packs`: 13 packs, all up to date. `npm run demo:reset`: OK.

## Fix round 3 (re-review 2: one Important, one Minor)

Status: DONE. Commit: cec753a9 `fix(templates): fix round 3 of the template quality review`. Every pack is bumped one past feat's
(a31281d5), because the review request each pack carries changed:
- appointment, job-estimate, visit, funding, hvac and plumbing: 12;
- b2b, consult, membership, credit-repair and law-firm: 11;
- ai-agency 14;
- roofing 13.

- **R2-I1: the asked tag is set only as the message goes.** Every ask now runs in this order:
  1. the trigger;
  2. the asked check;
  3. "End their other runs" (runs per record only);
  4. the wait;
  5. the checks after it: the asked tag again (per record: a run that started meanwhile may have asked), part payment, a visit booked,
     and the like;
  6. the asked tag;
  7. the message.

  Which templates:
  - every review request: shared, appointment, b2b, consult, job-estimate, membership, ai-agency and funding, and the packs that inherit
    them;
  - the rebook (`second_visit_rebook`);
  - the job referral and the consult referral;
  - `win_back_lost`, which had the same flaw (its tag sat before a 30-to-90-day wait).

  `win_back_lapsed` already set its tag just before its first email. A reply or a goal during the wait now ends the run with nothing set,
  so the next trigger asks.

  The "sent" tags of fix round 1 (`review_sent`, `referral_sent`, `rebook_sent`) are gone. Because the asked tag is no longer set at the
  start, the re-check after the wait can read the asked tag itself. Their pack tag entries are removed too.

  The rebook's round-2 step that took the tag back is gone. Nothing is set before its "visit booked" check now.

  Two triggers at the same moment still ask once. "End their other runs" sits before the wait. A run that starts inside the wait ends the
  waiting one and asks once, a little later. The re-check after the wait stops a run whose rival asked in between.
- **Lint Q15.** It now enforces that order:
  - the asked check comes before the tag, and the tag comes before the first message;
  - the tag is the step right before the first message (no wait or check between);
  - for runs per record, "End their other runs" comes after the check and before the first wait, and the asked tag is read again after
    the last wait before the tag.

  The round-2 "take the tag back" rule is now covered by "the tag right before the message". The failing cases are proved in a unit test
  on the real review request, "Q15 fails an asked tag set before the wait or after the message":
  - the tag moved before the split gives "sets its asked tag before a wait or a check…";
  - the tag moved after the text gives "does not check the asked tag first and set it before the message".
- **New tests (integration `templates-e2`).**
  - "review request (visit pack): a reply during the wait marks nothing, and the next paid invoice asks". A paid invoice starts a run.
    "Mark replied" ends it with REPLIED, with tags `[]` and no email. The next paid invoice asks once and reminds once, and the tag is
    `review_requested`.
  - "book the next visit: a booking during the wait ends it with nothing sent and nothing marked". A completed visit starts a run. The run
    waits with no tag. A new booking ends it with GOAL: tags `[]`, no message.
  - "two paid jobs together, or the second inside the wait, ask once" still passes. Each customer gets one ask and one reminder, from one
    run, and the tags are `["review_requested"]`.
- **R2-m1: the storm test.** It now compares each contact's outcome (`{ana: completed, bo: exited}`) and the run count, not the order of
  the runs. Run 10 times on its own: **10/10 passed**.

`quality-bar.md` Q15 is rewritten to this order. There are no engine changes in this round: templates, lint, tests and docs only.

### Tests (exact counts, each run once)

- `npm run test:db`: 127 files, 6,137 tests. PASS.
- `npx vitest run` (unit, with the lint): 231 files, 5,350 tests. All pass.
- `npm run test:int`: 71 files, 693 tests. All pass.
- `npm run typecheck`: clean.
- `npm run lint`: 0 errors. There are 2 warnings, in `.superpowers` mock files, which are not part of this work.
- E2E (workflows, invoices, payments, settings): 78 of 78 passed.
- `design.spec`: its HVAC pack version line changed to v12 but the spec was not run, because it is not in this round's gate.
- `npm run seed:packs`: 13 packs, all up to date. `npm run demo:reset`: OK.
- The storm check-in test, run on its own 10 times: 10/10 passed.
