# Task 101 report: template engine gaps (EN244, EN245 b, EN248), lane 2

**Status: DONE_WITH_CONCERNS.** All ten items built and tested on feat/lane2w (unpushed). Gate: test:db, typecheck, lint, build, gen:types
green; unit and int each have one failure that is not Task 101's (below, with evidence); full e2e run 2: 416 passed, 1 failed (the known
Sunday-noon seed bug, fixed on lane 1 by adbbf504), 1 not run.

## Step 0 (the six C158 picks, 9955905e, before any Task 101 work)

| Check | Result |
|---|---|
| typecheck | first run: 9 errors, all `Cannot find module '@twilio/voice-sdk'`: lane 2's node_modules predated R4b-2. `npm install` from the lockfile (no package file changed); then clean |
| lint | 0 errors, 2 warnings (`.superpowers/…/mock-src`) |
| unit (whole) | 250 files, 5655/5655 |
| build | OK |
| e2e hq.spec + conversations.spec (lock held; db reset, seed:packs, demo:seed first) | 24 passed, 1 failed, 1 not run. conversations.spec:557 got "Quiet hours, so it cannot go now" instead of "Demo: not sent." (Sunday; the seed picked a zone at 11:00 local, Sundays open at 12:00). Fails alone too. Lane 1's adbbf504 (tests/e2e/users.ts: from 12:00) is exactly that fix; applied temporarily (not committed, reverted): conversations.spec 16/16 |

Verdict sent to the controller (SendMessage "main"): green except the known Sunday seed failure; not C158. demo:reset run after.

## Commits (feat/lane2w, on 9955905e, unpushed)

| Commit | Subject |
|---|---|
| 23c3942d | feat(db): Task 101 data (8 migrations, 2 new pgTAP files, digest pgTAP updated, database.types) |
| f40044ee | feat(engine): Task 101 template engine gaps (engine, UI, packs, sidecar, unit and integration tests) |
| cce6d3c4 | test(engine): Task 101 gate (go-live 11 (b) job row, admin-client allow-list, pack version 15 in the proposal snapshot, e2e version strings and the gallery's 35 templates) |

Migrations (all made with `npx supabase migration new … </dev/null`; all sort after feat's newest, 20261018172436):
`20261018180724_invoice_reminder_catch_up`, `20261018180958_invoice_deposit`, `20261018181000_estimate_viewed`,
`20261018181003_appointment_cancelled_late`, `20261018181005_digest_content`, `20261018181008_card_unusable`,
`20261018181010_agency_payment_received`, `20261018181012_subscription_plan_ref`.

Functions re-created from their newest bodies (grants restated, no overloads): `engine_match_events` (from 20261014041844),
`payment_effects` (from 20261015160231), `engine_appointment_events` (its only body, 20261012224119); dropped and made again because their
signature or columns change: `client_daily_digest` (from 20261013004845), `subscription_from_provider` (from 20261015162211; the new
`p_plan_ref` has a default, so the 17-argument calls in the committed pgTAP files and e2e still resolve to the one function). New:
`private.invoice_catch_up_sweep`, `public.estimate_viewed`, `private.payment_card_unusable` (trigger), `public.billing_payment_received`.
**send_gate, call_record and health_check were not touched.** R4b-3 on feat (bbb92f79…) re-creates no function, so nothing here collides.

## Per item

1. **C101 (EN248).** "Invoice sent" takes `include_open` (a tick, left out when unticked). `private.invoice_catch_up_sweep()` (cron
   `invoice-catch-up`, hourly at :23): for an enabled invoice-subject workflow whose current version has an "Invoice sent" trigger with
   include_open, switched on within 2 days [A], one `invoice.catch_up` event per invoice (kind invoice only: a payment link has no due date; corrected in fix round 1, M-7) sent before the
   switch-on, still open or partly paid, due today or later (client's zone), with no run of that workflow (once per invoice and workflow,
   across switch-offs), external id `invoice_open:<invoice>:w<workflow>:<enabled_at>`, at most 500 per sweep. The matcher: that kind starts
   "Invoice sent" triggers only in the workflow its match names (as manual and the stale catch-up); its own kind is no goal and no event
   wait, so no other run of the invoice or contact is resumed or ended and no other invoice workflow starts; `include_open` is left out of
   the `params <@ match` comparison, so the trigger still starts on every real invoice.sent. Sends go through the gate and quiet hours as
   any run's. `invoice_reminders` asks for it. Skipped clients: not active, deleted, messaging paused (the stale sweep's rule).
2. **Deposit flag.** `invoices.deposit`. Set by "Create a payment link" for the deposit setting or a percent of the deal (deposit_on_won),
   and by a person: "This is a deposit" in the invoice editor (one payment, not an estimate) and in Request a payment. New condition
   **"Deposit or part payment"** (`invoice.deposit`: the flag, or a part of a split invoice). The shared review request (invoice.paid,
   the visit pack's) exits on it before the asked tag. `payment_effects`: a deposit invoice paid no longer moves its open deal to the won
   stage (a Delivery deal's won stage is Paid, which starts the job packs' review and referral asks); split-invoice parts unchanged.
3. **estimate.viewed.** `public.estimate_viewed(token)` (service role) from a server action the estimate page's client component calls
   after load (a POST; a scanner's GET records nothing, as the invoice and signing pages). First open only: sets viewed_at, emits
   estimate.viewed while the estimate is open and in date, one timeline line. Trigger "Estimate viewed" (picker: "An estimate is opened").
   New shared template **estimate_viewed_nudge** ("Call when an estimate is opened"): a day later [A] a call task due now, unless accepted,
   declined, expired, voided, a team reply or their reply first. Internal only.
4. **appointment.cancelled trigger.** "Appointment cancelled", optional "Only late cancellations (less than 2 days before the visit)":
   the event's `match.late` (visit still ahead and within 48 hours [A]). New appointment-base template **late_cancel_refill**: an alert to
   owners and admins (task, email, in the app) to offer the time. No customer message (there is no waitlist in the app).
5. **Review rating condition.** "Review stars (1 to 5)" (`review.rating`, the run's review). New shared template
   **low_star_review_alert**: 3 stars or fewer → alert on all three channels; nothing is posted or drafted.
6. **Daily digest content.** `client_daily_digest` adds `collected_cents` (payments paid yesterday, net of refunds) and `replies_waiting`
   (conversations whose last message is the contact's, not archived). The email is three plain lines:
   "Yesterday: 3 new leads, 1 deal won ($1,200.00), $450.50 came in." / "Waiting for an answer: 5 replies." / "Today: 4 tasks due, 2
   overdue." Money only for the money grant: the recipients are always owners and admins (who hold it), but the stored copy of a team email
   is read by every member, so for a funding or credit-repair client (EN10) the amounts are left out entirely.
7. **Hard-decline branch (EN245 b).** `src/lib/payments/declines.ts` (codes below). Stripe: the Connect webhook's invoice.payment_failed
   reads the newest unpaid PaymentIntent's `last_payment_error` (decline_code, advice_code; a failed read counts as soft) and records
   `STRIPE_CARD_UNUSABLE` instead of `STRIPE_PAYMENT_FAILED`; "Try the payment again"'s own charge refused that way throws CARD_UNUSABLE
   and marks the invoice at once. Authorize.net: `transactionDetails` reads `responseReasonCode`; a hard one is `ANET_CARD_UNUSABLE`. A
   payments trigger sets `invoices.card_unusable_at` on a hard failure and clears it on a later soft one. "Try the payment again" charges
   nothing and sends no pay link while it is set (CARD_UNUSABLE, its words in describe.ts). Condition **"Card can't be used"**.
   failed_payment takes the card's path at the start and before each retry: an email asking to pay with another card ({{invoice.link}}),
   a team task and email, exit; soft declines keep the ladder.
8. **"Has a future appointment".** It already existed as `appointment.status` not empty (review I3); added in plain words as
   `contact.future_appointment` (Yes/No: a booked or confirmed visit from now on, on an appointment's own run the contact's). Used by
   second_visit_rebook (both checks) and hvac's seasonal_tune_up.
9. **Agency payment received.** `public.billing_payment_received(customer, invoice)` from the platform webhook's invoice.paid (re-fetched
   paid, subscription invoice): agency.payment_received in the alert client for the billing contact, once per Stripe invoice
   (`paid:<in_…>`), vars the invoice id only. Trigger "Agency subscription payment received" (agency's own client only, AGENCY_ONLY), goal
   event. agency_dunning ends on it; its 10-day check now reads "no payment came in". The lint's payment goal for the dunning is this event.
10. **plan_change.** `subscriptions.plan_ref` (Stripe: the first item's price's product). "Cancel the subscription" gets "The plan this one
    replaces" (`which: replaced`): the contact's older running plans at the same provider of the same product; none → nothing
    (NO_OTHER_SUBSCRIPTION), more than one → PLAN_UNCLEAR, which the template's on_fail turns into a task. A plan with no product named
    matches nothing. `older_active` stays for installed copies. "Explicitly linked" plans were not built (no link exists anywhere).

## Docs verified (2026-10-18)

- Stripe decline codes: https://docs.stripe.com/declines/codes (expired_card: "The customer needs to use another card"; do_not_honor and
  generic_decline: "contact their card issuer", not hard).
- Stripe Smart Retries hard decline codes: https://docs.stripe.com/billing/revenue-recovery/smart-retries ("Hard decline codes":
  incorrect_number, lost_card, pickup_card, stolen_card, revocation_of_authorization, revocation_of_all_authorizations,
  authentication_required, highest_risk_level, transaction_not_allowed).
- Stripe advice codes: https://docs.stripe.com/declines/card (do_not_try_again, try_again_later, confirm_card_data); SDK 23.0.0's
  StripeError carries `decline_code` and `advice_code`, PaymentIntent.last_payment_error the same.
- Authorize.net response reason codes: https://developer.authorize.net/api/reference/responseCodes.html (data read from its
  dist/json/responseCodes.json): 4 (pick up the card), 6, 37, 315 (invalid card number), 8, 317 (card expired) are hard; 2, 3, 27, 44, 45,
  65, 250–254 are soft (declines, AVS/CVV filters, fraud filters). That getTransactionDetails returns `responseReasonCode` is from the API
  reference's transaction object; the mocks do not carry it (null reads as soft, today's behaviour).

## Pack versions (one past feat's)

appointment 15, b2b 14, consult 14, job-estimate 15, membership 14, visit 15, ai-agency 17, credit-repair 13 (shared changes reach it;
nothing of its own), funding 14, hvac 15, law-firm 14, plumbing 15, roofing 16. Template lint (Task 100) clean (expects `{}`); new types:
estimate_viewed_nudge "estimate", low_star_review_alert and late_cancel_refill "internal"; the new wait cited in template-sources.json
(proposify, an assumption with its test).

## Tests seen failing first

- pgTAP before the migrations: invoice_catch_up 0/16 ("function private.invoice_catch_up_sweep() does not exist"), engine_gaps 0/31
  ("column deposit … does not exist"), digest_and_replied 4/32 failed (column count). After: all pass.
- Unit with the new src/packs stashed: 15 failed in 8 files (task-101.test.ts, digest, registry ×8, gallery, definition, authorizenet,
  content, template-quality). After: all pass.
- Integration templates-101.test.ts was written with the change and not run red; its first green run caught 3 real issues (a run that
  exits reads "exited", a record wait's due() must keep its own time, and `{{contact.last_name}}` makes a notice fail when a contact has
  none: the new notices use the first name only).

## Gate (each once unless said; lock held 15:28–17:45 EDT)

| Run | Result |
|---|---|
| db reset, seed:packs (13 new), demo:seed | OK |
| gen:types | no diff |
| test:db | 139 files, 6789/6789 PASS |
| unit (whole) | run 1: 5680/5683 (admin-client allow-list, go-live jobs table, proposal pack version: fixed in cce6d3c4). Runs 2 and 3: 5682/5683, `tests/unit/signing/pdf-pages.test.ts` "no server file imports pdfjs-dist" timed out at 5 s (a walk of every file in src); CPU 100/100/100 sampled during run 3; alone 3/3 (0.4 s each, CPU 71–74%) |
| test:int (whole) | 77 files, 776/777. `partner-referrals.test.ts` "the form…": its random confirm token contained "SmS", which the test's `/sms/i` refuses (a test defect, not Task 101's). Alone 5/5 twice |
| typecheck | clean |
| lint | 0 errors, 2 warnings (.superpowers mock-src) |
| build | OK |
| full e2e run 1 (45.8 min) | 397 passed, 4 failed, 17 not run (serial followers). funding-hq:116 (a "Saved." status not focused), grants:28 ("Gave vault access" not visible), lenders:184 (URL still /mfa), workflows:1954 (heading still the templates page after "Add a copy"): each the page before the step, timeouts. Alone: grants:28 and lenders:184 --repeat-each=3 6/6; funding-hq + grants + lenders files 15/15; workflows.spec whole file 50/50 (its first lone run stopped at :155 on a cold dev-server compile, the second 50/50). CPU during run 1: average 80.8% (56 of 233 samples at 99–100%) |
| full e2e run 2 (40.1 min, reported, not silent) | **416 passed, 1 failed, 1 not run**: conversations.spec:557 "Quiet hours… It can go Oct 18, 2026, 10:00 PM UTC" (the Sunday seed bug of Step 0; lane 1's adbbf504). CPU average 77.5% |
| demo:reset | after every e2e run |

Focused runs before the gate: unit automation/payments/packs 56 files 1703/1703; int templates-101 5/5, payments-subscriptions +
connectors-stripe-platform + templates-e2 + engine-branches + pack-templates + payments-estimates + payments-authorizenet 109/109.

## Deviations

- payment_effects re-created (not in the brief's list) so a deposit paid wins no deal: without it a hand-made deposit on an open
  Delivery deal moved it to Paid and started the job packs' "job done" asks.
- "Has a future appointment" existed; a plain-words field was added and the templates use it.
- Late cancellation = less than 48 hours [A], a fixed window (the matcher's containment cannot compare hours); an option, not a number.
- Catch-up window 2 days [A] after the switch-on, 500 events per sweep [A].
- Digest: research's extra lines (missed calls without call-back, past-due invoices, tomorrow's visits at risk) not built; the brief's four.
- The trigger tick fix in step-card: an unticked trigger checkbox is left out of the params (a false would filter).
- plan_change sends no confirmation email (research 4.16's upgrade beyond the brief).

## Concerns

1. Gate: the e2e is not fully green on run 2 only because of conversations.spec:557 on a Sunday afternoon (adbbf504 on lane 1 fixes it;
   it lands when lane 2 is rebuilt on feat). Run 1's four failures pass alone but run 1's CPU average (80.8%) is under EN321's 99%, so
   they are not accepted as load by EN321's letter; run 2 passed all four.
2. pdf-pages timeout in two full unit runs in a row under full CPU: EN321 says that pattern is a real slowdown to investigate (a
   synchronous walk and read of all of src inside a 5 s test). Not changed here.
3. partner-referrals.test.ts can fail whenever its random token contains "sms", "rate", "text" or "AI" (case-insensitive): a test bug.
4. Authorize.net hard declines rest on getTransactionDetails returning responseReasonCode; the mocks do not, so only the unit test covers
   it. Authorize.net's "retry" is the pay link, so its hard decline changes the message, not a charge.
5. Stripe: a renewal whose PaymentIntent read fails is treated as soft (retries go on, as before). Stripe still schedules its own
   retries on a hard decline (they execute only with a new card); the workflow's card path then asks for one.
6. Not verified on real providers: Stripe's invoice `payments` expansion order (the newest unpaid one is taken), the platform's
   invoice.paid for a renewal paid after a failure.
7. A failed_payment run already past its start keeps the soft wording of its first email if the hard decline arrives later; the next
   branch point (before each retry) takes the card path.

## Ruling proposals (unnumbered)

- Accept Task 101's gate on e2e run 2 (416/1 failed/1 not run): the one failure is the known Sunday-noon seed bug that adbbf504 fixes;
  run 1's four failures passed in run 2 and alone — cost: the gate rests on a second full run.
- Accept the pdf-pages timeout (two runs at 100% CPU, 3/3 alone) and open a carry to make that test's walk cheaper or its timeout
  explicit — cost: one carry.
- Carry: partner-referrals.test.ts checks the email's words without the link (or with a fixed token) — cost: one line.
- Late-cancel window 48 h and catch-up window 2 days as assumptions [A], to revisit with data — cost: none now.
