# Client workflow library

Last updated: 2026-10-08. Input to the automation-engine spec (roadmap #4) and to the "ships on day one" list of every industry pack.

## 1. Intro

Mission (Renan, 2026-10-07): give business owners back their time and money. This file lists the workflows Trifecta ships to clients so a new client has working automations on the first day, and what the engine must support to run them. `docs/product/AGENCY-WORKFLOWS.md` is the other half: the 52 workflows Trifecta runs for itself. CW-2.1, CW-2.4 and CW-2.5 expand its item 4.6 (client-side follow-up automations).

**Scope.** HVAC, plumbing, roofing and law firms; the roadmap's next five industries (electricians, restoration, pest control, garage door, remodelers; `docs/product/ROADMAP.md`); and the six base archetypes (job-estimate, consult, appointment, b2b, membership, visit) for anything universal. Healthcare is excluded: dental, med spa, chiropractic and physical therapy, and home health wait for the HIPAA cell (roadmap, "Later"). Their pain-point files exist and are not used here. The appointment base pack is covered only for its non-healthcare users (salon, barber, veterinary), who have matrix-row evidence and no deep dive. Insurance, mortgage and real estate have a deep dive or matrix rows but no overlay and no roadmap pack, so they appear only as evidence for the consult base.

### How to read it

- **IDs.** `CW-1.x` money and admin, `CW-2.x` leads and customers, `CW-3.x` owner time. 21 workflows. Section 2 has one row per workflow, section 3 one section per industry (3.0 is the base archetypes and holds the full spec of every workflow), section 4 the engine requirements, section 5 what a human must do.
- **Labels.** Every number carries one of these:
  - **Owner's figure**: a number the client gives from its own call log, books or CRM. It replaces every other label once the audit is done. No client data exists yet, so this file shows it only as a slot to fill.
  - **Source ID**: a numbered row in section 1 of that industry's file under `docs/research/pain-points/` (H1–H14 `hvac.md`; L1–L8 `plumbing.md`; R1–R7 `roofing.md`; W1–W8 `law-firm.md`; F1–F7 `fitness.md`; RS1–RS4 `restaurant.md`). `README.md` means `docs/research/pain-points/README.md`; `G1`–`G11` are its gap IDs (section 3). Industry files are cited as `hvac.md`, `roofing.md` and so on. Evidence words (verified, vendor-biased, secondary, assumption, computed) are the README's.
  - **[A]**: an assumption taken from the source files, or a default timing chosen here. Default timings are starting values the owner can edit. None is a research finding.
- **"At stake".** Monthly money for one typical single-location business, conservative–base, computed in the source file from labeled inputs. It is what is at risk, not what Trifecta will earn. Shown to clients as "estimate, from your numbers".
- **PSC (pain source count).** The number of counted sources in the pain row the workflow is built for, taken from the industry file's section 2 or the README's gap table (section 3). It counts sources that name the pain, not sources that studied the workflow. Counts are never added across industries: plumbing reuses HVAC sources H3, H4, H5 and H14 (as L7, L6, L8 and L2), so a sum would count them twice. Ties are broken by the number of in-scope industries with at least one counted source, then by money at stake.
- **Ships in pack.** Base packs are in `packs/base/` (job-estimate, consult, appointment, b2b, membership, visit). Overlays in `packs/overlays/` exist for hvac, plumbing, roofing and law-firm (plus ai-agency for Trifecta itself). Electricians, restoration, pest control, garage door and remodelers have no overlay yet. "Needs" names the roadmap item a workflow waits for (#3 inbox and AI, #4 engine, #5 campaigns, #6 reporting, #7 forms, #8 calendar, #9 billing, #10 vendor integrations, G2, G3, G5, G6).
- **AI modes.** A = template only, no AI writes text. B = AI writes inside a script the owner (or, for law, the firm) approved once, with hard "never" filters and every conversation logged. C = AI drafts and a person approves each message before it sends. Anything with legal advice, insurance claims, money terms or a safety instruction is mode A or C.

### Rules every workflow obeys

1. **Consent and opt-out check before any text.** At send time, not at enrollment, the engine reads the latest consent record for that contact, channel (sms, email, voice) and purpose (marketing, transactional), plus the contact's STOP and DND state. A missing or revoked consent, or a check that cannot run, means no send: the step waits or creates a task (fail closed). STOP, UNSUBSCRIBE and plain-language opt-outs suppress the contact before the next tick and cancel queued sends, and one confirmation text goes out within 5 minutes (`compliance-and-hosting.md` §3). A text sent without valid consent costs $500, up to $1,500 if willful, per message (`automation-engine.md` summary item 8).
2. **Quiet hours in the contact's time zone.** No customer text outside the window, evaluated at send time. Default 8 a.m. to 8 p.m. [A] (federal limit 8 a.m. to 9 p.m.; Florida and Maryland 8 a.m. to 8 p.m.; Connecticut 9 a.m. to 8 p.m.; Texas Sunday from noon; no Oklahoma holiday solicitations; `compliance-and-hosting.md` §3). A held message goes at the next open slot. If the zone is unknown, the window shrinks to the overlap of every continental US zone, 11:00 to 20:00 Eastern for the 8-to-8 default (computed from `automation-engine.md` B4 #6). Alerts to the owner or on-call staff are internal, not held; staff opt in at setup and their STOP is honored.
3. **A2P approved before texting.** No SMS step runs for a client until that client's A2P 10DLC brand and campaign (or verified toll-free number) shows Approved. Until then SMS steps fail closed and the workflow uses email where email consent exists, else a task. Unregistered 10DLC traffic is blocked (Twilio error 30034, `compliance-and-hosting.md` §2). Campaign vetting typically takes 3–7 business days, vendor-reported (`AGENCY-WORKFLOWS.md`, approval clocks); Twilio's own time is unverified (`connectors.md` §12).
4. **No revenue promises.** No message, report, tile or AI reply promises revenue, jobs, claim approval, case outcomes or savings. Money figures are "at stake" or "estimate, from your numbers" with the formula and each input labeled. The guarantee covers operating metrics only: calls answered, reply time, follow-ups sent (FTC v. Air AI, `docs/offers/starter/compliance-checklist.md` §10).

Also, in every workflow:

5. The AI says it is an AI, with the default opening line in `compliance-and-hosting.md` §5, and offers a person at any time. It never takes a card number by voice or chat. Payment links are sent by the engine as an approved template step (Stripe-hosted link, SAQ A, `compliance-and-hosting.md` §8). Note: the `never` lists in `packs/base/job-estimate.json`, `appointment.json`, `b2b.json` and `membership.json` read "Take card numbers; send a payment link" (or "update link" or "Checkout link"), which can be read as banning the link. This file reads it as "never take the number, send a link instead" (see section 5, open decisions).
6. A reply, a sale, a booking or a STOP ends the run, and a person takes over replies.
7. Each message step declares its consent purpose (marketing or transactional). Where counsel has not ruled, the step uses the stricter purpose and a per-client hold flag.
8. Messages to law-firm prospects carry no case facts (the `confidential_intake` flag).

## 2. Summary table

One row per workflow. Effects are monthly and "at stake" unless stated. Industries listed are those where the library applies the workflow (section 3 has the ranking and per-industry counts).

| ID | Workflow | Industries | Trigger | Steps (short) | Pain it solves (source pointer) | Time or money effect | Connector needed | Engine features needed | Ships in pack |
|---|---|---|---|---|---|---|---|---|---|
| CW-1.1 | Invoice and payment link on job complete | HVAC, plumbing, law, electricians, restoration, garage door, remodelers; job-estimate, consult, b2b | Job reaches Completed (staff move it, or a field-service event) | Find or create the invoice; send the pay link by text if gates pass, else email; move to Invoiced; wait for paid; mark Paid; start the review ask | Getting paid on one-off work, G3: law 4, HVAC 2, plumbing 1, remodelers 1, restoration 1 (`README.md` §3; `law-firm.md` §2 W1–W4; `hvac.md` H4) | Not modeled. Context: 56% of US small businesses are owed money, $17.5K average (QuickBooks 2025, vendor-biased, all industries). Minutes saved per invoice sent by hand: [A] | Stripe (Connect Standard) or the field-service pay link; Twilio; Gmail send-only | webhook, branch, wait | job-estimate, consult, b2b; needs #9 (one-off invoices, G3) |
| CW-1.2 | Unpaid invoice chaser | HVAC, plumbing, law, electricians, restoration, remodelers; job-estimate, consult, b2b | Invoice passes its due date unpaid | Reminders at 1, 7 and 14 days [A]; payment-plan offer from the owner's written policy; call task at 30 days [A]; stop on paid, dispute or reply | Same G3 counts. Law: collection is a challenge for 28.87% of Colorado solos (W1, verified), 54% (W2), 68% (W3, vendor-biased) | Not modeled. Law: nearly 40% of solo firms offer no payment plans, and firms using them saw collections rise 71% (Clio 2024, W8, vendor-biased). Lift from reminders: no source | Stripe webhook or field-service status; Twilio; Gmail send-only | schedule, wait, branch, AI step, webhook | job-estimate, consult, b2b; needs #9 |
| CW-1.3 | Estimate and proposal follow-up | HVAC, plumbing, roofing, electricians, garage door, remodelers, law (engagement letter); job-estimate, consult, appointment, b2b, visit | Estimate or proposal sent | Follow-ups at 24 h, 3 d, 7 d, then 30/60/90 d (roofing 48 h, 5 d, 14 d, monthly); AI writes inside an approved script; stop on reply, sale or loss; capture the lost reason | Unsold estimates: HVAC 2 (H5, H13), plumbing 2 (L6, L8), roofing 1 (R4) (`hvac.md`, `plumbing.md`, `roofing.md` §2); `README.md` §4 #6 | HVAC $1,880–$3,750; plumbing $620–$2,000; roofing $1,920–$3,840; electricians $750–$2,500; garage door $620–$2,460 (computed: 0.25–0.5 extra jobs [A] × ticket; HVAC ticket $7,500 HomeAdvisor, verified) | Twilio; Gmail send-only; field-service estimate sync (CSV import works now) | wait, branch, AI step, schedule | job-estimate with hvac, plumbing, roofing overlays; consult and b2b variants; needs #4, #5 |
| CW-1.4 | Deposits and milestone invoices | Law, roofing (deposit only), remodelers; job-estimate, consult, b2b, visit | Contract signed, or a milestone stage reached | E-sign the contract; deposit invoice from the signed schedule; wait for paid; advance the stage; next milestone invoice; final invoice (CW-1.1) | G3: law 4 (fee collection), remodelers 1 (progress draws, QuickBooks 2025). Roofing: none counted | Not modeled. Same Clio 71% and QuickBooks $17.5K context (vendor-biased) | Stripe; BoldSign; LawPay or Clio Payments for law trust funds (counsel first); Twilio | webhook, wait, branch | consult (law), job-estimate (roofing, remodelers); needs #9, e-sign; remodelers wait for G2 and G3 |
| CW-1.5 | Failed payment | HVAC and plumbing plans, pest plans; membership, b2b | A plan or installment payment fails in Stripe | Tag past due; card-update link; retry notices; call task after the 2nd failure; recovered or cancel path; AI answers billing questions from approved copy | Recurring-revenue leaks, `README.md` §4 #7 (9 packs); membership failed payments 2 (`fitness.md` §2 F5, F6). No trade source | Not modeled for trades. Gym pack $560–$2,230 (computed, [A] inputs; failed payments drive up to 1 in 3 cancellations, ABC Fitness, vendor-biased) | Stripe; Twilio; Gmail send-only | webhook, wait, branch, AI step | membership base (Failed payment recovery pipeline exists); trade plans need #9 |
| CW-1.6 | Paid invoices to QuickBooks or Xero | HVAC, plumbing, remodelers (others on request); job-estimate, consult, b2b | Invoice paid in Stripe or the field-service tool; nightly reconcile | Match or create the customer; create invoice and payment in QuickBooks; store the IDs; retry, then park and notify; nightly check. Trifecta never edits the books | Owner request (Renan). HVAC accounting gaps: 1 snippet (`hvac.md` H12). QuickBooks is in the HVAC and plumbing example stacks (`software-prices-2026.md` §2, scenario [A]) | Time: minutes of re-keying per invoice [A]. No money effect: the client keeps QuickBooks ($38–$140 a month list, V) | QuickBooks Online first (Core data-in calls are unmetered); Xero later (A$ plans, certification); Zapier or Make as fallback | webhook, schedule, branch | job-estimate, consult, b2b; needs #9, #10 |
| CW-2.1 | Missed-call text-back (ON HOLD until counsel confirms the consent basis) | HVAC, plumbing, roofing, law, electricians, restoration, pest, garage door; job-estimate, consult, appointment, membership, visit | Inbound call ends unanswered | Check hold flag, consent basis, A2P and hours; send one text about their call (business name, "Reply STOP"); if they reply the AI continues; contact, deal and callback task | Calls nobody answers: HVAC 4 (H9, H10, H13, H14), plumbing 4 (L1–L4), law 5 (W1, W2, W4, W6, W7); `README.md` §4 #1 (8 packs) | HVAC $1,200–$5,750; plumbing $1,200–$3,030; law $2,310–$10,770 (computed from [A] inputs; not additive with CW-2.9) | Twilio (SMS, voice, A2P 10DLC); call events from Twilio, Retell or CallRail | webhook, branch, wait, AI step | job-estimate, consult, appointment, membership, visit; hold flag on by default; needs #3 |
| CW-2.2 | Speed-to-lead | HVAC, plumbing, roofing, law, pest, remodelers; all six bases | Form, ad lead, DM or chat message arrives | Create contact and deal with source; reply within a minute (text if opted in, else email); AI qualifies and offers booking slots; one nudge if silent; task to a person | Slow replies to forms and DMs, `README.md` §4 #3 (11 packs); law 5, roofing 1 (R4), remodelers 1 (Houzz), HVAC 1 (H13). Real estate: 47% of online inquiries got no human reply (DelPrete, verified) | Roofing $2,400–$4,800; law forms $1,500–$5,000; remodelers $8,080–$26,940 gross contract value (computed; 0.25–0.5 jobs [A] × $9,605; 0.5–1 client [A] × fee [A]). Law benchmark: median 13 min, 25% within 5 min, 26% never within 7 days (Hennessey 2025, vendor-biased) | Twilio; Gmail send-only; Google Ads lead-form webhook; Meta Lead Ads through Zapier until approved; Google Calendar | webhook, AI step, branch, wait | all six bases and overlays; needs #3, #7, #8 |
| CW-2.3 | Reminders, confirmations and no-show rebook | HVAC, plumbing, roofing, law, pest, electricians; job-estimate, consult, appointment, b2b, membership | Appointment booked, a set time before it, or marked no-show | Confirm on booking; reminders 24 h and 2 h before [A]; handle confirm/reschedule replies; no-show rebook text within 1 hour [A]; staff call task if no reply; on-my-way text when a technician is en route | Owner overload and admin: HVAC 4 (H1, H2, H8, H12), law 3 (W1, W2, W4), roofing 2 (R5, R7). No-show rate: no source for these trades | 20–40 office hours, $400–$1,000 [A] (HVAC, roofing); $500–$1,200 [A] (law). Worked example: 150 calls × 4 min + 600 confirmations × 1 min at $25 an hour ≈ $500 (all [A]) | Twilio; Google Calendar; Gmail send-only; field-service status for on-my-way (#10) | schedule, wait, branch, AI step, webhook | all bases; needs #8 |
| CW-2.4 | Reactivation of past customers | HVAC, plumbing, roofing, pest; all six bases | Contact enters a lapsed segment, or the owner starts a batch | Consent, DNC, A2P and hours gates; first batch of 200; owner approves the AI-drafted message; send; one follow-up [A]; booking path; contacts without consent are counted, not messaged | Lapsed customers, `README.md` §4 #4 (13 packs, no sourced rate); HVAC 1 (H4); restaurant 2 (`restaurant.md` RS1, RS4); real estate 4 (`real-estate.md` R1, R3, R5, R7) | Formula D × q × p × V; p is always [A]; measure on the first 200 contacts (`README.md` §4 #4). Not modeled for HVAC, plumbing or roofing | Twilio; Gmail send-only or Resend/Postmark | schedule, branch, AI step, wait | all bases; segments in hvac, plumbing, roofing, law-firm; needs #5 |
| CW-2.5 | Review and referral request | HVAC, plumbing, roofing, law, electricians, restoration, pest, garage door, remodelers; all six bases | Job paid, or matter closed | Wait 1 day [A]; same ask to every customer, no gating; one reminder 3 days later [A]; stop when a review is left; AI drafts replies, owner posts | Reviews and referrals not asked consistently, `README.md` §4 #9 (23 packs, not modeled); HVAC and law list it among their admin automations (`hvac.md` P2, `law-firm.md` P3). Roofing: 91% name referrals the top source (R5, vendor-biased) | Not modeled. 67% of homeowners call online reviews extremely or very important (Roofing Contractor 2025, verified). Fake or bought reviews: up to $53,088 per violation; the rule does not name gating, but the FTC says it could violate the FTC Act (`compliance-checklist.md` §7) | Google Business Profile (access request, profile verified 60+ days); Twilio; Gmail send-only | wait, branch, webhook, goal | all bases; needs #5 |
| CW-2.6 | Maintenance plan lifecycle | HVAC, plumbing, pest, electricians (generator plan); job-estimate, b2b (renewals), membership | Plan sold; tune-up due; renewal date minus 60, 30 and 0 days | Welcome and schedule tune-ups; visit reminders; renewal notices at 60/30/0 days with a renewal link; lapsed goes to win-back (CW-2.4); cancellation never blocked (CW-2.13) | Keeping customers: HVAC 1 (H4), plumbing 1 (L6), pest 1 (FieldRoutes 2025); `README.md` §4 #7 | HVAC $220–$660; plumbing $110–$330; pest $270–$1,200 first-year revenue (computed: members [A] × renewal points [A] × plan price) | Stripe; Twilio; Gmail send-only; field-service tool for visits | schedule, wait, branch, webhook | hvac and plumbing overlays (Maintenance memberships pipeline); pest and electricians not built; needs #9 |
| CW-2.7 | Law intake and conflict-check gate | Law | New inquiry in the Intake pipeline | Disclaimer and intake; collect adverse parties; Conflict Check Pending; consult blocked until Cleared; consult; engagement letter; Clio hand-off; SOL alerts; AI drafts the summary, attorney approves | Winning new clients, unanswered intake: law 5 (`law-firm.md` §2 W1, W2, W4, W6, W7); `README.md` §4 #1 | Calls $2,310–$10,770 plus forms $1,500–$5,000 (computed; fee $3,000–$5,000 [A], use the firm's own average) | Retell or Vapi with Twilio; Clio Grow inbox then Clio Manage; Google Calendar or Microsoft 365; BoldSign | webhook, branch (gate), wait, AI step with approval, schedule | law-firm overlay (consult base); needs #3, #7, #8 |
| CW-2.8 | Roofing supplement tracker | Roofing | Insurance claim reaches Scope / Estimate Received | Checklist of commonly missed items; chase photos and documents; AI drafts the note, estimator approves, a person submits; follow-up task; record the supplement amount | Claim paperwork: roofing 2 (R3, R7; only R7, a 2009 forum thread, names paperwork); G5 total 5 (`README.md` §3) | Not modeled: no supplement statistic was found. Pack KPI supplement_dollars_recovered | None for tracking; BoldSign for the claim authorization; secure upload (G5) | wait, branch, AI step with approval, task | roofing overlay (Insurance claim pipeline); needs #4 custom objects, G5 |
| CW-2.9 | After-hours and emergency call hand-off | HVAC, plumbing, roofing, law, electricians, restoration, pest, garage door; job-estimate, consult, appointment, membership, visit | An AI-answered or unanswered call ends | Create contact and deal; classify; emergencies text the on-call person; booked jobs confirmed; others get a callback task; feeds the morning digest | Calls nobody answers: law 5, HVAC 4, plumbing 4 (emergency and after-hours), restoration 1, electricians 1, garage door 1, pest 1, roofing 1 | Same pain as CW-2.1, not additive: HVAC $1,200–$5,750; plumbing $1,200–$3,030; law $2,310–$10,770; electricians $1,440–$2,880; garage door $1,630–$3,260; restoration $9,520–$19,050 gross (computed) | Retell (first) or Vapi; Twilio; Google Calendar; field-service dispatch (#10) | webhook, AI step, branch, task | hvac, plumbing, roofing, law-firm overlays and bases; needs #3 |
| CW-2.10 | Status text on stage change | Roofing, law, restoration, remodelers; job-estimate, consult, b2b | A claim, job, project or matter changes stage | Look up the approved plain-language text for the stage; send; AI answers "where is my claim/job" from the stage text only; law: flag matters with no client update in 30 days | Roofing claim status 2 (R3, R7); law clients who feel ignored 1 (W5, secondary); restoration 1 (Cleanfax 2025); remodelers 0 | Roofing 20–40 hours, $400–$1,000 [A]. Law: not modeled | Twilio; Gmail send-only; JobNimbus (API on its ~$550/mo tier), AccuLynx (limited), Roofr (Zapier), Clio | stage trigger, branch, AI step, schedule | roofing and law-firm overlays; restoration and remodelers not built; needs #4 |
| CW-2.11 | Document request and chase | Law, roofing, restoration; job-estimate, consult | A stage that needs documents is entered | Send the checklist and a secure upload link; wait per item; reminders at 2, 5 and 10 days [A]; staff task when stuck; stop when complete | Law admin 3 (W1, W2, W4; `law-firm.md` P3 lists document chase); roofing G5 2 (R3, R7); restoration named, not counted | Law intake hours 20–40, $500–$1,200 [A]. No sourced figure | Twilio; Gmail send-only; platform secure upload (G5); BoldSign for signed items | wait, repeat with count, branch, task, custom object | law-firm, roofing; blocked on G5 (not on the roadmap table) |
| CW-2.12 | Referral-partner touch cadence | Restoration, law; consult, job-estimate | A partner's referral is booked, or no referral in N days | Tell the partner "your referral is scheduled" (approved text); monthly partner scorecard into CW-3.2; nudge task after 60 days [A]; referral-fee log with a legal check | Referral partners G6: restoration 1 (Cleanfax 2025); law 1 (W4: 85% grow mainly by referral, vendor-biased) | Not modeled | Twilio; Gmail send-only | webhook, schedule, branch, task | consult base (Referral partners pipeline exists); needs #4 custom objects, G6 |
| CW-2.13 | Cancellation save (compliant) | Pest; membership base (HVAC and plumbing plan cancels route here from CW-2.6) | A cancel request arrives on any channel | Timestamp the request; offer the direct cancel path in the same message; non-blocking save offer (pause or downgrade); Cancelled (Compliant) or Frozen; win-back at 30, 90 and 180 days | Members quitting 5 (`fitness.md` §2 F1, F4, F5, F6, F7); pest 1 (FieldRoutes 2025: retention #2 goal 56%, #4 threat 46%, vendor-biased) | Pest $270–$1,200 first-year revenue saved; gym early-churn saves $710–$1,420 (computed, [A] inputs) | Stripe; Twilio; Gmail send-only | branch, wait, webhook, task | membership base (Cancellation save pipeline exists); pest overlay not built; needs #9 |
| CW-3.1 | Daily digest | All nine industries; all six bases | Every morning at 7:00 in the client's time zone [A] | Query yesterday's counts and open items; AI writes five lines or fewer from the numbers; text and email the owner; skip days with nothing to say | Owner overload and admin: HVAC 4, law 3, roofing 2; `README.md` §4 #2 (23 packs) | Owner reads one message instead of checking five screens: minutes saved [A]. Example text in `hvac.md` P1 | Twilio (owner opted in); Gmail send-only; Slack optional | schedule, AI step, branch | all bases; needs #4, #6 |
| CW-3.2 | Monthly time-and-money report | All nine industries; all six bases | 1st business day of the month [A] | Count automated actions; hours = count × minutes per action [A] (shown, editable); outcomes recorded in the CRM; cost per booked job by source; tools replaced vs fee; AI drafts the narrative; Trifecta staff skim the first reports [A] | Owner overload 4/3/2 as CW-3.1; ad money not traceable, `README.md` §4 #8 (9 packs); garage door 2 (agency blogs) | The report is the proof of time and money; every figure tagged owner's data, source or [A]. Operating metrics only | Gmail send-only or Resend/Postmark; Stripe (Trifecta's own fee); Google Ads API later | schedule, AI step, branch | all bases; needs #4, #6 |

Typical chain for a trade: CW-2.2 or CW-2.9 (lead in) → CW-2.3 (visit) → CW-1.3 (estimate) → CW-1.1 (invoice) → CW-1.2 (chase) → CW-1.6 (books) → CW-2.5 (review) → CW-2.6 or CW-2.4 (repeat business) → CW-3.1 and CW-3.2 (the owner sees it all).

### Top 10 by pain source count

Ranked by PSC; ties by the number of in-scope industries with at least one counted source, then by money at stake. Pain count is not money: in the HVAC file CW-1.3 has PSC 2 and the second-largest modeled figure ($1,880–$3,750, after calls).

| Rank | Workflow | PSC (where) | In-scope industries with a counted source |
|---|---|---|---|
| 1 | CW-2.9 After-hours and emergency call hand-off | 5 (law); 4 (HVAC, plumbing) | 8 |
| 2 | CW-2.1 Missed-call text-back (on hold) | 5 (law); 4 (HVAC, plumbing) | 7 |
| 3 | CW-2.2 Speed-to-lead | 5 (law) | 5 |
| 4 | CW-2.7 Law intake and conflict-check gate | 5 (law) | 1 |
| 5 | CW-2.13 Cancellation save | 5 (fitness, membership base); 1 (pest) | 1 in scope |
| 6 | CW-1.1 Invoice and payment link | 4 (law, G3) | 5 |
| 7 | CW-1.2 Unpaid invoice chaser | 4 (law, G3) | 5 |
| 8 | CW-3.2 Monthly time-and-money report | 4 (HVAC) | 4 |
| 9 | CW-2.3 Reminders, confirmations and no-show rebook | 4 (HVAC) | 3 |
| 10 | CW-3.1 Daily digest | 4 (HVAC) | 3 |

Next at PSC 4: CW-1.4 (law), CW-2.4 (real estate), CW-2.5 (HVAC). CW-2.11 has 3 (law). The highest-count pain in the research, hiring (43 sources, G1), has no workflow here (see section 5).

### Workflows per industry

| Industry | Workflows | With at least one counted source | Overlay |
|---|---|---|---|
| HVAC | 14 | 13 | exists |
| Plumbing | 14 | 6 | exists |
| Roofing | 13 | 9 | exists |
| Law firm | 15 | 14 | exists (consult base) |
| Electricians | 10 | 2 | not built (clone of HVAC) |
| Restoration | 10 | 7 | not built |
| Pest control | 11 | 6 | not built |
| Garage door | 7 | 3 | not built |
| Remodelers | 10 | 5 | not built; waits for G2 and G3 |
| Base archetypes (universal library) | 21 | n/a | job-estimate 20, consult 17, appointment 9, b2b 14, membership 11, visit 9 |

## 3. Industries

### 3.0 Base archetypes (anything universal)

Every overlay inherits a base pack in `packs/base/`. The universal workflows attach to base pipelines, stages, segments and tags, so a new industry needs only an overlay for its own fields, timings and guardrails. Section 3.0.1 shows where each workflow hooks into each archetype, 3.0.2 the evidence behind each archetype, and 3.0.3 the full spec of all 21 workflows.

#### 3.0.1 Hooks by archetype

A dash means the workflow does not apply to that archetype. Appointment is shown for non-healthcare users only.

| Workflow | job-estimate | consult | appointment | b2b | membership | visit |
|---|---|---|---|---|---|---|
| CW-1.1 | Job delivery: Completed, Invoiced, Paid | Intake: Signed, then invoice | - | Delivery: Kickoff, Onboarding | - | - |
| CW-1.2 | Invoice past due | Invoice past due | - | Invoice past due | - | - |
| CW-1.3 | Sales: Estimate Sent, Follow-Up | Proposal / Agreement Sent | Quote / plan follow-up pipeline | Proposal Sent, Contract Sent | - | Special orders: Quote Sent, Follow-Up |
| CW-1.4 | Production stages | Signed / Closed (retainer) | - | Contract Sent to Won (field deposit_paid) | - | Special orders: Deposit Paid |
| CW-1.5 | Plan billing | - | - | Retainer or installment | Failed payment recovery pipeline | - |
| CW-1.6 | Paid invoices | Paid invoices | - | Paid invoices | - | - |
| CW-2.1 | Sales: New Lead | Intake: New Lead | New client: New Inquiry | - | Acquisition: New Lead | Special orders: New Inquiry (restaurant evidence is vendor-only) |
| CW-2.2 | Sales: New Lead | Intake: New Lead | New client: New Inquiry | Sales: New Lead | Acquisition: New Lead | Special orders: New Inquiry |
| CW-2.3 | Appointment / Inspection Booked | Consult Scheduled | Appointment Booked, Confirmed | Call Booked, No-Show Recovery | Tour / Trial / Intro Booked | - |
| CW-2.4 | Segment Past customers 12+ months | Segments Past clients, Long-term nurture | Retention loop: Lapsed, Win-Back; segments Last visit 6+ and 12+ months | Segment Past clients | Win-back pipeline; segment Lapsed members | Segments At risk, No visit in 90+ days |
| CW-2.5 | Segment Served, review not requested | Past client / referral pipeline | Segment Visited, review not requested | Tag past_client | Graduated or Cancelled (Compliant) | Any completed visit |
| CW-2.6 | Maintenance memberships (overlays) | - | - | Renewals and upsell: Renewal Upcoming | Renewal and price-change notice flag | - |
| CW-2.7 | - | Law-firm overlay only | - | - | - | - |
| CW-2.8 | Roofing overlay only | - | - | - | - | - |
| CW-2.9 | Sales: New Lead | Intake: New Lead | New client: New Inquiry | - | Acquisition: New Lead | Orders and reservations hand-off |
| CW-2.10 | Insurance claim, Production, Job delivery | Retained matter (Clio stages) | - | Onboarding and delivery | - | - |
| CW-2.11 | Claim authorization, photos | Engagement and immigration documents | - | - | - | - |
| CW-2.12 | Restoration partners | Referral partners pipeline | - | - | - | - |
| CW-2.13 | Plans (pest, HVAC, plumbing) | - | - | - | Cancellation save pipeline | - |
| CW-3.1, CW-3.2 | all | all | all | all | all | all |

#### 3.0.2 Evidence by archetype

- **job-estimate.** HVAC, plumbing and roofing deep dives (section 3.1–3.3) and the five new industries. Auto repair (`auto-repair.md`: phones 3 sources A5, A6, A8; declined work 1, A3; lost customers 1, A4) and cleaning use the same base but have no overlay and no workflow written here. Solar needs a compliance engine that is not on the roadmap and is left out.
- **consult.** Law is the only overlay. Real estate (`real-estate.md`, 7 sources: follow-up and past-client database 4) and insurance (`insurance-agency.md`, 5 sources, every dollar figure an assumption) are evidence only; mortgage has matrix rows only.
- **appointment.** Dental, med spa and chiropractic/PT are excluded (HIPAA cell). Salon, barber and veterinary have matrix rows (`README.md` §2) with vendor-biased evidence and no overlay.
- **b2b.** Coach, consultant and marketing-agency matrix rows (`README.md` §2); Trifecta's own pack (ai-agency) runs `AGENCY-WORKFLOWS.md`. Coach no-shows: about 25% (low confidence); four-touch reminders add 12–22 points (GrowthSpree, vendor-biased).
- **membership.** Fitness, 7 sources, almost all vendor-run (`fitness.md`). No gym, studio or martial-arts overlay exists. The FTC click-to-cancel rule was vacated July 8, 2025; ROSCA and state auto-renewal laws still apply (`README.md` §2, cancellation law note).
- **visit.** Restaurant, 4 sources (`restaurant.md`): fewer guests 2; missed calls and catering have none (vendor-only). Retail has matrix rows.

#### 3.0.3 Workflow specs

Each spec lists trigger, consent purpose, steps, stops, AI mode and guardrails, defaults [A], what it can replace once its feature ships (`software-prices-2026.md`; do not promise a replacement before the feature exists), and what it needs.

**CW-1.1 Invoice and payment link on job complete**

- Trigger: Job delivery stage becomes Completed (staff move it, or the field-service tool completes the job and sends an event).
- Purpose: transactional.
- Steps: (1) Find the invoice. If a field-service tool issues invoices, take its pay link. If the client has none, create a Stripe invoice or Payment Link on the client's connected Stripe account, with the amount entered by staff on the job. (2) Send the link by text if consent, A2P and hours pass, else by email. (3) Move the deal to Invoiced and wait for paid (goal event). (4) On paid, move to Paid, queue CW-1.6 and start CW-2.5. (5) Unpaid at the due date: start CW-1.2.
- Stops: paid, voided, or job cancelled.
- AI: mode A. No AI states or changes an amount.
- Defaults [A]: send within 1 hour of Completed, inside the window.
- Law: only earned-fee invoices, after counsel confirms trust-account handling (`law-firm.md` P2).
- Replaces: nothing in the pricing file. Field-service tools, LawPay and QuickBooks are CONNECT.
- Needs: #9 with one-off invoices (scope open, G3), #4. Field-service access is plan-gated: Housecall Pro MAX ($299 annual / $329 monthly), ServiceTitan partner program, Jobber private connection up to 5 paying accounts (`connectors.md` §19–21).

**CW-1.2 Unpaid invoice chaser**

- Trigger: invoice due date passes and Stripe or the field-service tool still shows unpaid.
- Purpose: transactional.
- Steps: (1) Reminder 1 day after due [A] with the pay link. (2) Reminder at 7 days [A]. (3) At 14 days [A], offer the owner's written payment-plan policy if one exists. (4) At 30 days [A], stop messages and create a task for the owner to call.
- Stops: paid, reply, dispute, or an agreed plan.
- AI: classifies replies (paid, dispute, plan request, other); answers "can I pay in installments?" from the written policy only. Sends are mode A, replies mode B. No threats; no fee that is not in the signed terms; collection calls and legal steps are a person's decision.
- One run per invoice, so a contact with two invoices has two runs; one chase message per contact per day across invoices.
- Replaces: nothing priced.
- Needs: #9, #4, Stripe invoice-paid webhook.

**CW-1.3 Estimate and proposal follow-up**

- Trigger: estimate or proposal sent (stage Estimate Open, Estimate Sent, Proposal Sent or Fee Agreement / Engagement Letter Sent), from Trifecta or the field-service tool. CSV import works today.
- Purpose: marketing by default until counsel rules whether a follow-up on a quote the customer asked for is informational (open question, not covered in `FACT-CHECK.md`).
- Steps: (1) HVAC and plumbing: follow-up at 24 hours, 3 days, 7 days, then 30, 60 and 90 days (the pack stages Follow-Up 1 to 3 and Nurture). Roofing: 48 hours, 5 days, 14 days, then monthly (`roofing.md` P2). Remodelers: monthly for 3–12 months. (2) AI writes a short personal text that answers the concern in the record (price, timing, materials). (3) A reply stops the run and creates a task for the comfort advisor or estimator. (4) Sale moves to Sold or Signed; after the last touch the deal goes to Lost and a lost reason is required (price, timing, competitor, financing declined, no response).
- AI: mode B. Financing is a lender link only; a Reg Z filter blocks any payment amount, term or "as low as" without disclosures. No repair price before a diagnostic. Roofing: never a claim-approval or deductible statement. Law (engagement letter): mode C, attorney approves wording.
- Replaces: Mailchimp ($13–$350, V) and Constant Contact ($10.20–$80, VS) drips, and NiceJob Pro ($125, V) automation, when automation ships.
- Needs: #4, #5. Field-service sync (#10) is optional.

**CW-1.4 Deposits and milestone invoices**

- Trigger: contract signed, or a milestone stage reached.
- Purpose: transactional.
- Steps: (1) E-sign the contract (BoldSign). (2) Create the deposit invoice from the signed milestone schedule (entered by staff). (3) Send the link; wait for paid; advance the stage. (4) At each milestone stage create and send the next invoice; chase through CW-1.2. (5) Final invoice through CW-1.1.
- Roofing: stage Deposit / ACV Check Collected tracks the deposit; insurance checks, mortgage-company endorsement and financing run outside the engine. The roofing flag door_to_door_cancellation_forms generates the cancellation notice and two forms at the contract stage (FTC Cooling-Off Rule: cancel until midnight of the third business day for home sales of $25 and up; emergency repairs exempt).
- Remodelers: state home-improvement contract rules (right to cancel, deposit limits) apply; counsel sets the limits per state.
- Law: consult fee at booking, flat-fee installments and retainer deposits. Trust-account (IOLTA) handling is not verified; the law variant stays off until counsel approves, probably through LawPay or Clio Payments.
- Optional dispatch deposit (HVAC, plumbing, electricians, garage door; not counted in the industry lists): if the shop wants an after-hours dispatch deposit, the engine texts a Stripe Payment Link or Checkout link; the AI never takes the card number (`compliance-checklist.md` §8).
- AI: mode A. No AI calculates or negotiates an amount.
- Replaces: nothing priced.
- Needs: #9, e-sign (BoldSign ranks first in `connectors.md`), G3; remodelers also G2.

**CW-1.5 Failed payment**

- Trigger: a plan or installment payment fails (Stripe event).
- Purpose: transactional.
- Steps (membership pipeline stages): Payment Failed, Auto-Retry, Member Notified, Card Updated / Promise to Pay, Recovered, Collections, Cancelled. (1) Tag past_due. (2) Wait for the retry schedule set in Stripe Billing. (3) Send a Stripe-hosted card-update link. (4) After the second failure, create a call task [A]. (5) Recovered clears the tag; otherwise the cancel path (CW-2.13).
- AI: mode B for billing questions from approved copy. It never blocks or delays a cancellation. Access suspension only per the client's written policy.
- Replaces: nothing priced.
- Needs: #9, #4. Auto-renewal and cancellation law apply to plans (`README.md` §2, `compliance-and-hosting.md` §9).

**CW-1.6 Paid invoices to QuickBooks or Xero (connect, not replace)**

- Trigger: invoice paid in Stripe or the field-service tool, and a nightly reconcile.
- Steps: (1) Match the customer in QuickBooks by email or phone, else create it. (2) Create the invoice and the payment, with the Trifecta invoice ID as the idempotency key. (3) Store the QuickBooks IDs on the Trifecta record. (4) On 429 or a token error, retry with backoff, then park and notify. (5) Nightly, compare paid invoices against QuickBooks and fix gaps; QuickBooks webhooks reportedly missed events in 2026 (`connectors.md` §22).
- Never: edit or delete in QuickBooks, categorize transactions, or give tax advice. The books stay the bookkeeper's.
- QuickBooks facts (`connectors.md` §22): OAuth only; the refresh token can change every 24–26 hours, so store the newest; data-in calls (create or update invoices) are unmetered Core calls; 500 requests a minute per company; Intuit's self-attested questionnaire before production. Rank 25 of 30, effort L.
- Xero (`connectors.md` §23): rank 30, A$ plans from 2 March 2026, App Certification, US contractor share unverified [A: low]. Build only on client demand. Until either exists, push through Zapier or Make on the generic webhooks (rank 3, effort S).
- AI: none.
- Replaces: nothing; the client keeps QuickBooks ($38 / $85 / $140 a month list, V).
- Needs: #9, #10, Intuit approval.

**CW-2.1 Missed-call text-back (ON HOLD)**

- Status: counsel must confirm the consent basis before any client goes live (`FACT-CHECK.md`, "Still open": a text after a voice call is a business-first text, which CTIA places under informational messages that need the consumer's agreement). Per-client hold flag defaults to on. While on, the call creates a contact and a callback task only.
- Trigger: inbound call to the client's line ends unanswered or abandoned (Twilio, Retell or CallRail event).
- Purpose: transactional (informational), pending counsel.
- Steps: (1) Hold flag off, consent basis recorded, A2P Approved, quiet hours open (else hold to the next slot). (2) One text within about a minute, about their call only, business name and "Reply STOP to opt out", no promotion (`compliance-checklist.md` §3). (3) If they reply, the AI continues: discloses it is an AI, qualifies, books (CW-2.2 path). (4) Contact, deal and callback task are created either way.
- Night texts to web forms in FL, OK, MD, NJ and TX: counsel to rule whether to hold until 8 a.m. (`compliance-checklist.md` §3).
- AI: mode B after the reply. Gas smell or CO in a reply gets the safety text (leave, call 911 from outside) and an on-call alert. Law: no case facts in the text; the firm approves the wording (mode C).
- Evidence limit: no source measures how many unanswered callers call back; the packs use 50% [A]. The text-back mechanism rests on one search snippet (`workflows.md` S60). No roofing missed-call rate exists (`roofing.md`).
- Replaces: texting products Podium (Core $399, Pro $599, T), Birdeye (T $299–$449), Signpost (NP) when the inbox ships.
- Needs: #3, Twilio A2P.

**CW-2.2 Speed-to-lead**

- Trigger: form submitted, Google Ads lead form, Meta lead (through Zapier until App Review clears), DM or chat message.
- Purpose: transactional (reply to their own request).
- Steps: (1) Create the contact and deal with source and consent evidence (the form's unchecked opt-in box). (2) Reply within one minute: text if opted in and gates pass; otherwise email now and queue the text for the next open slot. (3) AI qualifies (address, issue, owner or renter, urgency) and offers calendar slots. (4) Booked ends the run (CW-2.3 starts). (5) Silent after 15 minutes [A]: one nudge; then a task for a person.
- Roofing storm days: same flow, tag storm_lead, running count of calls and leads answered. Outbound storm texts to contacts without recorded consent never run (flag storm_outreach_consent). The AI declines deductible talk politely.
- Law: opens with the disclaimer (AI assistant, not an attorney, no attorney-client relationship yet), collects practice area, incident date, adverse parties; never advises (CW-2.7 governs).
- AI: mode B; replies carry no coupons or promotions (a coupon can make a reminder promotional, CTIA).
- Replaces: Jotform ($34–$129, V), LiveChat and Tidio web chat ($19–$99, V) when forms and chat ship.
- Needs: #3, #7, #8.

**CW-2.3 Reminders, confirmations and no-show rebook**

- Trigger: appointment booked or changed; a set time before it; marked no-show.
- Purpose: transactional.
- Steps: (1) Confirmation on booking. (2) Reminders 24 hours and 2 hours before [A]. (3) Replies: confirm tags Confirmed; reschedule offers slots; no reply to the last reminder creates a staff call task. (4) On-my-way text with the arrival window when the field-service tool marks the technician en route (needs #10). (5) No-show: rebook text within 1 hour [A], second at 2 days [A], then Lost with a reason.
- Roofing: inspection reminder to the homeowner; adjuster-meeting reminder to homeowner and crew from adjuster_meeting_date. The adjuster visit is typically 3–7 days after filing and the contractor should attend (`roofing.md` industry file §5).
- Law: consult reminders. A consult cannot be confirmed while conflict_status is not Cleared (CW-2.7).
- B2b: four-touch reminder sequence and no-show recovery within 48 hours (base pack AI jobs).
- AI: mode B for parsing "can we do Thursday?".
- Replaces: Calendly ($10–$16 per seat, V) and Acuity ($16–$49, V) when the calendar ships.
- Needs: #8, #5.

**CW-2.4 Reactivation of past customers**

- Trigger: contact enters a segment: Past customers 12+ months; Members, last service 5+ months ago; Past customers without a plan; Past customers 2+ years; Past clients, review not requested; At risk; Lapsed members; or the owner starts a batch. Date trigger: equipment_install_year older than the owner's threshold [A] (HVAC), water_heater_install_year (plumbing).
- Purpose: marketing (prior express written consent, DNC scrub).
- Steps: (1) Count contacts with consent per channel; contacts without it are listed in the report, not messaged. (2) First batch: 200 contacts (`README.md` §4 #4). (3) AI drafts one message per segment; the owner approves the template and the batch before the first send (mode C). (4) Send inside gates; no more than 3 marketing touches per 24 hours in FL, OK and MD. (5) One follow-up after 7 days [A]. (6) A reply goes to the booking path (CW-2.2).
- Email path: CAN-SPAM footer and one-click unsubscribe, per-client authenticated domain.
- Replaces: Mailchimp and Constant Contact (as CW-1.3).
- Needs: #5, consent audit first.

**CW-2.5 Review and referral request**

- Trigger: Job delivery reaches Paid; matter closed; appointment completed.
- Purpose: marketing (conservative default [A]; consent type for review requests is not ruled).
- Steps: (1) Wait 1 day [A]. (2) The same ask to every customer, with the Google review link: no sentiment screening, no routing of unhappy customers elsewhere, no incentive. (3) One reminder after 3 days [A]. (4) Stop on a review (Business Profile notification) or a link click. (5) Set review_requested_date and the tag. (6) AI drafts a reply to each new review; the owner posts it.
- Also: no discount, gift or entry tied to a positive review, no fake, AI-written or staff-written reviews, no suppressing bad ones, and the AI receptionist never asks a caller for a review during a service call (`compliance-checklist.md` §7).
- Roofing: add referral ask and warranty registration. Law: no incentives (Rule 7.2; flags review_request_no_incentives and referral_fee_rules); `law-firm.md` P3 uses the Past clients, review not requested segment.
- AI: mode A for the ask, mode C for review replies.
- Replaces: NiceJob ($75 Starter, $125 Pro, V), Broadly ($399–$999, V), Podium and Birdeye (T) when reviews ship.
- Needs: #5; Google Business Profile approval (access request form; profile verified 60+ days; 300 queries a minute after approval, `connectors.md` §25).

**CW-2.6 Maintenance plan lifecycle**

- Trigger: plan sold (membership_plan set or stage Enrolled); tune-up due; renewal date minus 60, 30 and 0 days.
- Purpose: transactional for existing members; marketing for offering a plan to non-members (segment Past customers without a plan).
- Steps: (1) Welcome and schedule Tune-Up 1 and Tune-Up 2 (HVAC) or the annual inspection and water-heater flush (plumbing). (2) Visit reminders (CW-2.3). (3) Renewal notices at 60, 30 and 0 days with a renewal link (flag membership_auto_renewal; state auto-renewal laws apply to plans, `compliance-and-hosting.md` §9). (4) Renewed moves the stage; Lapsed moves to Win-Back and CW-2.4. (5) Any cancel request goes to CW-2.13.
- Electricians: generator maintenance-plan renewals (named in `new-industries.md` §2.1, no source). Pest: quarterly service $100–$300, monthly $40–$70 (HomeAdvisor).
- AI: mode B on inbound plan questions. The plan offer on calls is the receptionist's (#3), not this workflow.
- Replaces: nothing priced.
- Needs: #9, #4; field-service tool for visit data (#10).

**CW-2.7 Law intake and conflict-check gate**

- Trigger: new inquiry in the Intake pipeline (AI-answered call, web form, chat, email).
- Purpose: transactional.
- Steps: (1) Create the contact and deal at New Inquiry; tag prospective_client. (2) The AI opens with the disclaimer, and disclaimer_acknowledged is stamped. (3) Intake by the firm-approved practice-area script: practice_area, case_type, incident_date, jurisdiction, adverse_parties, court_date if any. It collects and never advises or judges the case. (4) Statute-of-limitations date is entered or confirmed by a person; the engine alerts the attorney at 90, 30 and 7 days before [A]. (5) Move to Conflict Check Pending, tag conflict_pending, task for staff to run the check in the firm's own system. (6) No consult slot is offered or confirmed until conflict_status is Cleared. Cleared: offer slots, confirm, remind (CW-2.3). Conflict found: tag conflict_found, send the firm-approved decline-and-refer text, move to Lost / Declined. (7) After the consult: engagement letter by e-sign and payment link (CW-1.4); Retained (Signed) pushes the matter to Clio (Grow inbox now; Manage API later). (8) Crisis (arrest in progress, safety threat): immediate alert and call task to a human.
- AI: mode B for intake; the intake summary is mode C ("AI drafts, attorney approves", ABA Formal Opinion 512). Intake data is never used for model training.
- No cold outbound AI voice or solicitation (Rule 7.3 and TCPA); callbacks only to people who asked to be contacted.
- Replaces: Lawmatics (price not published; third-party sample $267 plus $1,499 onboarding, T) and Clio Grow (third-party prices conflict, T). Clio Manage and MyCase stay (CONNECT).
- Needs: #3, #7, #8, #4; the firm's script sign-off (and its bar ethics counsel).

**CW-2.8 Roofing supplement tracker**

- Trigger: Insurance claim stage reaches Scope / Estimate Received.
- Purpose: internal tracking; homeowner updates go through CW-2.10.
- Steps: (1) Create a supplement checklist from a template of commonly missed items: drip edge, ice and water shield, ventilation (`roofing.md` industry file §5). (2) Task for the estimator: photos and measurements. (3) Chase missing items (CW-2.11). (4) The AI drafts the supplement note from the checklist and photos; the estimator approves; a person submits it to the adjuster (mode C). (5) Move to Supplement Submitted; follow-up task after 7 days [A]. (6) Record supplement_amount and status; supplement dollars recovered feeds the KPI.
- Guardrail: the workflow tracks and prepares. A contractor negotiating a claim for the homeowner can count as unlicensed public adjusting in some states (not re-checked here); counsel confirms per state. It never says a claim will be approved or what the insurer will pay.
- Replaces: nothing; AccuLynx, JobNimbus, Roofr, CompanyCam and EagleView stay (CONNECT).
- Needs: #4 custom objects, G5 (checklists, secure upload).

**CW-2.9 After-hours and emergency call hand-off**

- Trigger: the AI receptionist's call ends (Retell call_ended or call_analyzed), or a call outside business hours goes unanswered.
- Purpose: transactional; internal alert to staff.
- Steps: (1) Create or update the contact and a deal on the pack's service pipeline (HVAC Service and install; plumbing Service calls; law Intake; roofing Retail sales or Insurance claim; others by overlay). (2) The AI classifies the call: emergency per the owner's rules, booked, price question, other. (3) Emergency: text the on-call person within one minute (the metric; plumbing example: "Burst pipe, 14 Oak St, water shut off: yes, callback 555-…"). (4) Booked: confirmation through CW-2.3. (5) Not booked: callback task due 9:00 next business morning [A]. (6) Everything lands in the next daily digest (CW-3.1).
- Safety: on a gas smell or CO alarm the caller was told to leave and call 911 from outside, the call ended, and the engine only alerts on-call. It never transfers. The wording needs owner, counsel and insurer sign-off (flag gas_co_emergency_script_needs_owner_counsel_insurer_signoff). Electrical: burning smell or sparking goes to the owner's emergency script (911 or the utility).
- Retell sends the webhook with a 10-second timeout and retries up to 3 times: acknowledge fast, queue, and dedupe on event type plus call ID (`connectors.md` §14).
- AI: summary and classification are mode A/B; the call itself is the receptionist (#3).
- Replaces (once the AI receptionist ships; human fallback is not on the roadmap): Goodcall ($79/$129/$299, V), Rosie ($49/$149/$299, V), Sameday AI ($449/$789, V), CallRail AI Voice Assistant (from $95, V), Smith.ai AI ($150/$500, V); live answering Ruby ($250–$1,725, V), Smith.ai ($300–$2,100, V), AnswerConnect ($350–$575, V).
- Needs: #3, Retell or Vapi, Twilio.

**CW-2.10 Status text on stage change**

- Trigger: a deal changes stage in the Insurance claim, Production, Job delivery pipeline, or a matter hits a milestone the firm chose (from Clio stages).
- Purpose: transactional.
- Steps: (1) Look up the approved plain-language text for that stage. Roofing claim stages: claim filed, adjuster meeting, scope received, supplement submitted, approved, production scheduled. (2) Send inside the gates. (3) Inbound "where is my claim / job / case": the AI answers from the current stage text only. Any other question becomes a task. (4) Law: a daily check lists open matters with no client update in 30 days and creates a task [A: 30 days from `law-firm.md` P4].
- AI: mode B for answers, templates approved once by the owner (law: by the attorney). Never says a claim will be approved, what the insurer will pay, or any case advice or prediction.
- Replaces: nothing priced.
- Needs: #4; JobNimbus API needs its ~$550/mo tier, AccuLynx has no custom fields, Roofr connects through Zapier (`docs/research/industries/job-estimate/roofing.md` §7); otherwise staff move stages in Trifecta.

**CW-2.11 Document request and chase**

- Trigger: a stage that needs documents is entered (law engagement paperwork, immigration Document Checklist Sent; roofing claim authorization and photos; restoration photos and moisture logs).
- Purpose: transactional.
- Steps: (1) Send the checklist and a secure upload link. (2) Wait per item. (3) Reminders at 2, 5 and 10 days [A]. (4) Staff task when stuck. (5) Stop when the checklist is complete.
- AI: mode A; drafts of document-request messages are mode C for law.
- Replaces: nothing priced.
- Needs: G5 (custom-object checklist, secure upload, expiry). Forms (#7) take one submission only and nothing tracks completeness today.

**CW-2.12 Referral-partner touch cadence**

- Trigger: a referred job is booked, or no referral from a partner in N days.
- Purpose: B2B messages to partners, with the partner's own consent.
- Steps: (1) Text or email the partner "your referral is scheduled" (approved text). (2) Monthly partner scorecard (referrals, booked, revenue) into CW-3.2. (3) Nudge task after 60 days without a referral [A]. (4) Referral-fee log with a legal check (RESPA §8 for real-estate settlement services, state rules, law Rule 7.2).
- Replaces: nothing priced.
- Needs: #4 custom objects, G6.

**CW-2.13 Cancellation save (compliant)**

- Trigger: cancel request received on any channel.
- Purpose: transactional (cancel flow); marketing for the win-back.
- Steps (membership pipeline): Cancel Request Received, Save Offer Made, Frozen, Saved, Cancelled (Compliant). (1) Timestamp cancel_request_date. (2) In the first message give the direct cancel path and a non-blocking save offer (pause, freeze or downgrade). (3) Pause sets Frozen with freeze_end_date; otherwise Cancelled (Compliant). (4) Win-back at 30, 90 and 180 days (Win-back pipeline, CW-2.4).
- Guardrails: cancel parity in every channel; never refuse, stall or bury a cancellation; renewal and price-change notices; affirmative auto-renew consent. The FTC click-to-cancel rule was vacated July 8, 2025; ROSCA and state laws still apply, for example California AB 2863, Colorado SB25-145, New York GBL §§621–624, NYC from Oct 1, 2026 (`README.md` §2).
- AI: mode B; it hands "I want to cancel" to this flow at once.
- Replaces: nothing priced.
- Needs: #9, #4.

**CW-3.1 Daily digest**

- Trigger: every morning at 7:00 in the client location's time zone [A].
- Purpose: internal.
- Steps: (1) Query yesterday and today: calls answered, missed and texted back; after-hours calls, emergencies sent to on-call; new leads and median minutes to first reply; today's appointments; estimates open past the follow-up window; overdue invoices; failed payments; new reviews; overdue tasks; law: statute-of-limitations alerts; roofing: claims with no update. (2) The AI writes five lines or fewer from those numbers; numbers come from queries, the AI neither computes nor invents them. (3) Text and email the owner; skip a day with nothing to report.
- Example: "4 calls after hours: 2 booked, 1 emergency sent to on-call, 1 price question" (`hvac.md` P1).
- Needs: #4, #6.

**CW-3.2 Monthly time-and-money report**

- Trigger: 1st business day of the month [A].
- Purpose: internal.
- Sections: (1) Time given back: each automated action, its count, the minutes per action assumed [A] (shown, editable) and the hours total. (2) Money: outcomes recorded in the CRM (jobs booked from calls nobody could pick up, estimates sold after a follow-up, invoices paid after a reminder, failed payments recovered, renewals). (3) Cost per booked job by source (Google Ads, LSA, Angi, referrals; `hvac.md` P3). (4) Tools replaced and the fee, only for features already shipped. (5) Operating metrics: calls answered, minutes to first reply, follow-ups sent.
- Every figure is tagged owner's data, source or [A]. No promise of revenue. The AI drafts the narrative; Trifecta staff skim the first reports [A].
- Needs: #4, #6.

### 3.1 HVAC

Overlay `packs/overlays/hvac.json` on job-estimate. 14 counted sources (H1–H14); Reddit threads were read as search snippets only (`hvac.md`). Pipelines: Service and install, Maintenance memberships, Unsold estimates, Financing. Segments: Maintenance plan members; Members, last service 5+ months ago; Plan past its renewal date; Past customers without a plan. Left out: hiring 7 sources (G1, roadmap 3b), rising costs 4 (G4), price-only buyers 2 (G2, not planned).

| Rank | Workflow | PSC (sources) | At stake | HVAC setup |
|---|---|---|---|---|
| 1 | CW-2.9 | 4 (H9, H10, H13, H14) | $1,200–$5,750 a month (400 calls [A] × 14–48% missed × 38% leads × 50% lost [A] × 45% booked × $250–$350; computed) | Deals on Service and install; field emergency and tag emergency_call; off-hours calls were 14.1% of inbound in June 2025, evening peak 5–9 p.m. (ServiceTitan, vendor-biased); gas/CO script as in CW-2.9 |
| 2 | CW-2.1 | 4 (same row) | Same pain, not additive | On hold; HVAC shops are the first pitch, so counsel's ruling gates the pilot |
| 3 | CW-2.3 | 4 (H1, H2, H8, H12) | 20–40 office hours, $400–$1,000 [A] | Confirmations, arrival window and on-my-way text (needs #10), tune-up booking texts |
| 4 | CW-2.5 | 4 (listed in `hvac.md` P2) | Not modeled | After Job delivery Paid; fields review_requested_date and review_left |
| 5 | CW-3.1 | 4 | [A] | Morning list as in the P1 example |
| 6 | CW-3.2 | 4 (also lead cost: H1, H2, H4, H6) | $127.74 per Google search-ad lead (LocaliQ, 3,211 campaigns, checked) | Cost per booked job by source |
| 7 | CW-1.3 | 2 (H5, H13) | $1,880–$3,750 (0.25–0.5 extra replacements [A] × $7,500 HomeAdvisor, verified) | Pipeline Unsold estimates; Follow-Up 1 (24 Hours) to Nurture (30 / 60 / 90 Days), Re-engaged, Sold, Lost; tag replacement_candidate; financing link only |
| 8 | CW-1.1 | 2 (G3 count for HVAC, `README.md` §3; cash flow is a named priority in ServiceTitan's survey, H4, vendor-biased) | Not modeled | Base Job delivery pipeline: Completed, Invoiced, Paid |
| 9 | CW-1.2 | 2 (G3) | Not modeled | As CW-1.1 |
| 10 | CW-2.6 | 1 (H4) | $220–$660 (300 members [A], +5–10 points renewal [A], $175–$262.50 plan [A]) | Maintenance memberships: Renewal Due (60 / 30 / 0 Days) to Renewed, Lapsed, Win-Back; fields membership_plan, membership_renewal_date |
| 11 | CW-2.4 | 1 (H4) | No sourced rate | Segments listed above; equipment_install_year |
| 12 | CW-2.2 | 1 (H13, a snippet that may be promotional) | Not modeled | Web forms and Google LSA leads; no HVAC source on form response time |
| 13 | CW-1.6 | 1 (H12, snippet on accounting gaps) | Time [A] | QuickBooks Essentials/Plus $85/$140 in the HVAC example stack |
| 14 | CW-1.5 | 0 | Not modeled | Plan billing on Stripe; no source names failed plan payments |

Count: 14 workflows, 13 with at least one counted source.

### 3.2 Plumbing

Overlay `packs/overlays/plumbing.json`. 8 sources (L1–L8), 4 plumbing-specific; four are the same documents as HVAC sources (so counts are not added to HVAC's). Thinnest owner-voice evidence of the four core trades (`plumbing.md`). Pipelines: Service calls, Job delivery (first stage Permit, for large jobs), Large-ticket jobs, Maintenance memberships, Unsold estimates. Left out: hiring 4 (G1), rising costs and cash flow 2 (G4), price-only buyers 1 (G2).

| Rank | Workflow | PSC (sources) | At stake | Plumbing setup |
|---|---|---|---|---|
| 1 | CW-2.9 | 4 (L1–L4) | $1,200–$3,030 (400 calls [A] × 14–26% missed × 38% × 50% [A] × 45% × $250–$341; computed) | Triage: leak type, "Is the water shut off?", address; field emergency_type, shut_off_location; page on-call; arrival window only if the owner set that rule; trip or diagnostic fee only if approved; "locate your main shut-off if it is safe" only if the script is approved |
| 2 | CW-2.1 | 4 (same row) | Same pain, not additive | On hold |
| 3 | CW-1.3 | 2 (L6, L8) | $620–$2,000 (0.25–0.5 extra jobs × $2,500–$4,000, all [A]) | Large-ticket jobs pipeline (water heater, repipe, sewer; camera inspection); follow-up 24 h, 3 d, 7 d, then monthly; water_heater_install_year drives replacement offers through CW-2.4 |
| 4 | CW-1.1 | 1 (G3) | Not modeled | Job delivery pipeline, Completed, Invoiced, Paid |
| 5 | CW-1.2 | 1 (G3) | Not modeled | As CW-1.1 |
| 6 | CW-2.6 | 1 (L6) | $110–$330 (150 members [A]) | Maintenance memberships: annual inspection, water-heater flush, renewal 60 / 30 / 0; field visits_remaining |
| 7 | CW-2.3, CW-2.5, CW-3.1, CW-3.2 | 0 (office time inferred from L3) | 20–40 hours, $400–$1,000 [A] | Same as HVAC |
| 8 | CW-2.4 | 0 | Not modeled | Segments Past customers without a plan, Septic customers |
| 9 | CW-2.2, CW-1.5, CW-1.6 | 0 | Not modeled | Inherited from the job-estimate base |

Count: 14 workflows, 6 with at least one counted source.

### 3.3 Roofing

Overlay `packs/overlays/roofing.json`. 7 sources (R1–R7); two are forum threads from 2009 and 2014, and r/Roofing was not reachable (`roofing.md`). Pipelines: Retail sales, Production, Insurance claim. Money workflows are limited: the job-estimate research rates billing (module 8) "not needed" for roofing because large jobs are paid by insurance checks or financing (`job-estimate/_shared.md`), so CW-1.1 and CW-1.2 are not applied here. Left out: crews 4 (G1), price pressure 3 (material costs, G4; low-ball pricing, G2).

| Rank | Workflow | PSC (sources) | At stake | Roofing setup |
|---|---|---|---|---|
| 1 | CW-2.10 | 2 (R3, R7; only R7, a 2009 thread, names paperwork) | 20–40 hours, $400–$1,000 [A] | Insurance claim pipeline; fields claim_number, insurance_carrier, adjuster_contact; never promises approval |
| 2 | CW-2.8 | 2 (G5: R3, R7) | Not modeled; no supplement statistic found | Fields supplement_amount; KPI supplement_dollars_recovered |
| 3 | CW-2.11 | 2 (G5) | Not modeled | Claim authorization is a document type; photos; secure upload |
| 4 | CW-2.3 | 2 (R5, R7: owner wears every hat) | 20–40 hours, $400–$1,000 [A] | Inspection reminder; adjuster_meeting_date reminder to homeowner and crew |
| 5 | CW-3.1 | 2 | [A] | Storm days: running count of calls answered |
| 6 | CW-3.2 | 2 | [A] | Leads per storm event, speed to lead, inspection set rate, supplement dollars |
| 7 | CW-2.2 | 1 (R4) | $2,400–$4,800 (0.25–0.5 extra signed jobs [A] × $9,605 HomeAdvisor via Search Sherpa; computed). $228.15 per Google lead, 3.70% click-to-lead (LocaliQ, checked); 74% of homeowners rank responsiveness above price (Roofr, vendor-biased) | Storm leads tagged; outbound storm texts only with consent; the AI declines to discuss the deductible |
| 8 | CW-1.3 | 1 (R4: 8% close at the first sit, RoofLink, vendor-biased; 43% take 2–5 days to deliver an estimate) | $1,920–$3,840 (0.2–0.4 extra jobs [A] × $9,605) | Retail sales: Proposal Sent, Follow-Up; 48 h, 5 d, 14 d, monthly |
| 9 | CW-2.9 | 1 (R4) | Same row as CW-2.2 | Storm-surge calls to Retail sales or Insurance claim |
| 10 | CW-1.4 | 0 (roofing is not in the G3 count) | Not modeled | Deposit / ACV Check Collected; cooling-off cancellation forms at contract |
| 11 | CW-2.5 | 0 owner-named. R5: 91% name referrals the top source (vendor-biased); 67% of homeowners call reviews important (verified) | Not modeled | After Paid in Production; referral ask; warranty registration |
| 12 | CW-2.1 | 0 (no verified roofing missed-call rate) | Not modeled | On hold |
| 13 | CW-2.4 | 0 | Not modeled | Segment Past customers 2+ years |

Count: 13 workflows, 9 with at least one counted source. Evidence gap: no 2024+ roofer forum quotes; interview 10 roofers before treating this ranking as final.

### 3.4 Law firm

Overlay `packs/overlays/law-firm.json` on consult. 8 sources (W1–W8); no first-person lawyer quotes (`law-firm.md`). Pipeline Intake (11 stages) plus the consult base's nurture, past-client and referral-partner pipelines. Every workflow sends no case facts and uses firm-approved text (mode A or C). Left out: rising costs 2 (G4), hiring 1 (G1).

| Rank | Workflow | PSC (sources) | At stake | Law setup |
|---|---|---|---|---|
| 1 | CW-2.7 | 5 (W1, W2, W4, W6, W7) | Calls $2,310–$10,770 + forms $1,500–$5,000 (60 calls [A] × 30–60% unanswered × 57% contact another firm (Clio 2019, stale) × 30% qualify [A] × 25–35% retain [A] × $3,000–$5,000 fee [A]). Replace the fee with the firm's own average | Intake pipeline, fields and flags in `packs/overlays/law-firm.json`; conflict gate; SOL alerts |
| 2 | CW-2.9 | 5 | Same row | AI answers with the not-a-lawyer disclaimer; crisis escalation. Clio 2024: 40% of firms answered the phone, 33% answered email |
| 3 | CW-2.1 | 5 | Same row | On hold; no case facts in the text |
| 4 | CW-2.2 | 5 | Forms $1,500–$5,000 (0.5–1 extra client [A] × same fee) | Hennessey 2025 benchmarks: 13-minute median, 25% within 5 minutes, 26% never within 7 days. Clio Grow inbox push |
| 5 | CW-1.2 | 4 (W1 28.87% verified, W2, W3, W4; G3) | Not modeled | Overdue earned-fee invoices only; payment-plan offer from the firm's policy. Trust funds never chased here |
| 6 | CW-1.4 | 4 (G3) | Not modeled | Consult fee at booking, flat-fee installments, retainer deposit; blocked until counsel approves trust-account handling |
| 7 | CW-1.1 | 4 (G3) | Not modeled | Invoice and pay link (LawPay or Clio Payments if the firm uses them) |
| 8 | CW-2.3 | 3 (W1, W2, W4) | Intake hours 20–40, $500–$1,200 [A] | Consult reminders; confirm only when Conflict Cleared |
| 9 | CW-2.11 | 3 | Same | Engagement and immigration document checklists |
| 10 | CW-2.5 | 3 (`law-firm.md` P3) | Not modeled | Past clients, review not requested; no incentives (Rule 7.2) |
| 11 | CW-3.1 | 3 | [A] | Includes SOL alerts and overnight inquiries |
| 12 | CW-3.2 | 3 | [A] | Consult show rate, consult to retained rate, cost per signed case |
| 13 | CW-2.10 | 1 (W5, secondary) | Not modeled | Milestone messages from Clio stages; 30-day no-update list; never case advice or predictions |
| 14 | CW-2.12 | 1 (W4: 85% grow mainly by referral, vendor-biased) | Not modeled | Referral partners pipeline (attorneys, medical providers, CPAs); Rule 7.2 and referral-fee rules |
| 15 | CW-1.3 | 0 | Not modeled | Fee Agreement / Engagement Letter Sent follow-up; mode C |

Count: 15 workflows, 14 with at least one counted source. Evidence gap: no law fee or case-value data in the research; no first-person lawyer quotes.

### 3.5 Electricians

No overlay; a clone of HVAC (`new-industries.md` §2.1). Evidence is medium: vendor surveys and HomeAdvisor tickets ($351 average service call), no numbered sources. Hiring (2 sources, G1) is left out. Electrical safety: burning smell or sparking goes to the owner's emergency script; the AI gives no code or safety advice.

| Rank | Workflow | PSC | At stake | Setup |
|---|---|---|---|---|
| 1 | CW-2.9 | 1 (Invoca 2026, vendor-biased, home-services-wide) | $1,440–$2,880 (100–200 calls × 0.041 × $351; computed) | HVAC call script with the electrical emergency rule |
| 2 | CW-2.1 | 1 | Same, not additive | On hold |
| 3 | CW-1.3 | 0 (HVAC proxy only) | $750–$2,500 (6–10 quotes × $2,500 blended ticket [A] × +5–10 points [A]) | Panel, generator and EV-charger quotes; option pages need G2 |
| 4 | CW-2.6 | 0 | Not modeled | Generator maintenance-plan renewals; new item, no source |
| 5 | CW-1.1, CW-1.2 | 0 (G3 named, not counted) | Not modeled | As HVAC |
| 6 | CW-2.3, CW-2.5, CW-3.1, CW-3.2 | 0 | Hours [A] | Inherited from HVAC |

Count: 10 workflows, 2 with at least one counted source.

### 3.6 Restoration (water and fire damage)

No overlay; reuses the roofing claim pipeline and plumbing triage (`new-industries.md` §2.13). The count of firms is uncertain, so validate with 10 owner calls first. Guardrail: a contractor negotiating a claim for the homeowner can count as unlicensed public adjusting in some states (not re-checked); the AI never promises insurance coverage.

| Rank | Workflow | PSC | At stake | Setup |
|---|---|---|---|---|
| 1 | CW-2.9 | 1 (Invoca, vendor-biased) | $9,520–$19,050 gross (60–120 calls × 0.041 × $3,868 HomeAdvisor); gross, not profit | Answers in seconds, asks water source and category, dispatches on-call |
| 2 | CW-2.1 | 1 | Same | On hold |
| 3 | CW-1.2, CW-1.1 | 1 (G3: Cleanfax 2025, a contractor quote that AR collections are slowing; trade press) | $800–$2,000 carrying cost [A] (30 extra days on $80k–$200k monthly billing at 1% a month) | Payer and adjuster contacts get email unless they opted in to text |
| 4 | CW-2.10 | 1 (same row) | Not modeled | Status texts to the homeowner and adjuster |
| 5 | CW-2.11 | 1 (same row; G5 named) | Not modeled | Photos, moisture logs |
| 6 | CW-2.12 | 1 (G6: Cleanfax 2025, "pay-for-play companies dominate local work") | Not modeled | Plumbers, agents, adjusters as partners; RESPA §8 check |
| 7 | CW-2.5, CW-3.1, CW-3.2 | 0 | Hours [A] | Inherited |

Count: 10 workflows, 7 with at least one counted source.

### 3.7 Pest control

No overlay (`new-industries.md` §2.2). Best-documented new industry: NPMA (association) and FieldRoutes (n=1,025, vendor-biased). Average treatment $172, quarterly $100–$300, monthly $40–$70 (HomeAdvisor). The AI gives no pesticide-safety or health advice; it hands those questions to a licensed technician. Hiring (36.8% say too few technicians constrain growth, NPMA 2025, verified; G1) is left out.

| Rank | Workflow | PSC | At stake | Setup |
|---|---|---|---|---|
| 1 | CW-2.9 | 1 (FieldRoutes 2025: acquiring customers is the #3 goal, 52%; vendor-biased) | $1,060–$4,100 (computed: 150 calls × $172 up to 250 calls × $400 first-year plan value) | Pest type, initial service, plan offer from approved copy |
| 2 | CW-2.1 | 1 | Same | On hold |
| 3 | CW-2.2 | 1 | Same | Plan enrollment task |
| 4 | CW-2.13 | 1 (FieldRoutes: retention #2 goal 56%, #4 threat 46%) | $270–$1,200 first-year revenue saved (400–800 accounts [A] × 2–3 points less annual churn [A] × $400–$600 a year [A]) | "Cancel requested" trigger, pause option, win-back at 30 and 90 days |
| 5 | CW-2.6 | 1 | As row 4 | Recurring service and plan reminders |
| 6 | CW-2.4 | 1 | As row 4 | Win-back segments |
| 7 | CW-1.5 | 0 (recurring-revenue leaks named for pest with vendor-biased or assumed rates) | Not modeled | Billing on #9 or FieldRoutes/PestPac sync (#10) |
| 8 | CW-2.3, CW-2.5, CW-3.1, CW-3.2 | 0 | Hours [A] | Inherited |

Count: 11 workflows, 6 with at least one counted source.

### 3.8 Garage door

No overlay; a light variant of the job pack with plumbing-style triage (`new-industries.md` §2.5). No establishment count; weak-to-medium evidence. Repair $265 (HomeAdvisor, checked), new door $1,231 (search summary).

| Rank | Workflow | PSC | At stake | Setup |
|---|---|---|---|---|
| 1 | CW-3.2 | 2 (agency blogs Elevarus and WebTonic, search summary, vendor-biased) | $1,550–$3,100 of ad spend on leads that did not book ($2,500–$5,000 spend [A] × 62% not booked); LSA leads about $49 with a 38% book rate (same blogs) | Cost per booked job by source |
| 2 | CW-2.9 | 1 (Invoca, doors and windows) | $1,630–$3,260 (150–300 calls × 0.041 × $265) | Triage: car trapped or broken spring; same-day booking; on-call alert |
| 3 | CW-2.1 | 1 | Same | On hold |
| 4 | CW-1.3 | 0 | $620–$2,460 (10–20 quotes × $1,231 × +5–10 points [A]) | Good/better/best doors need G2 |
| 5 | CW-1.1, CW-2.5, CW-3.1 | 0 | Hours [A] | Inherited |

Count: 7 workflows, 3 with at least one counted source.

### 3.9 Remodelers and general contractors

No overlay. Ships only after G2 (proposals, e-sign) and G3 (draw invoices) (`new-industries.md` §2.7, §3). Average kitchen remodel $26,940 (HomeAdvisor, search summary). State home-improvement contract rules (right to cancel, deposit limits) and Reg Z for financing apply; the AI quotes no prices or financing terms.

| Rank | Workflow | PSC | At stake | Setup |
|---|---|---|---|---|
| 1 | CW-2.2, CW-1.3 | 1 (Houzz US 2025, vendor-biased) | $8,080–$26,940 gross contract value (10–20 qualified leads × +3–5 points × $26,940; computed) | Qualify budget, timeline, scope; book the design consult; monthly nurture for 3–12 months |
| 2 | CW-1.4 | 1 (G3: QuickBooks 2025: 56% owed money, $17.5K average; vendor-biased, all industries) | Not modeled | Milestone and draw invoices from the signed schedule |
| 3 | CW-1.2 | 1 (G3) | Not modeled | Polite draw reminders with a pay link |
| 4 | CW-1.1 | 1 (G3) | Not modeled | Final invoice |
| 5 | CW-2.10 | 0 (assumption) | $300–$800 (10–20 hours × $30–$40 [A]) | Stage texts and change-order status; a client portal has 0 sources (G8) |
| 6 | CW-1.6 | 0 | Time [A] | JobTread is CONNECT ($199 a month plus users, V) |
| 7 | CW-2.5, CW-3.1, CW-3.2 | 0 | Hours [A] | Inherited |

Count: 10 workflows, 5 with at least one counted source.

## 4. Engine requirements

The union of what the engine must support to run all 21 workflows. It feeds the spec for roadmap #4. Parity and "beat GHL" requirements are already in `docs/research/agency-ops/automation-engine.md` A4; the build pattern (Postgres rows, leases, idempotent step visits, loop guards, audit log) is B4–B5. This section adds what these workflows need on top.

### 4.1 Triggers

| Trigger | Examples | Used by |
|---|---|---|
| Contact created or form submitted | Website form, Google Ads lead form, Meta lead (webhook), chat or DM | CW-2.2, CW-2.7 |
| Call ended or missed | AI receptionist call_ended / call_analyzed, Twilio, CallRail | CW-2.1, CW-2.7, CW-2.9 |
| Inbound message | SMS reply, STOP and plain-language opt-out (including "don't call me again" said during an AI call, which tags the contact DNC), DM, "where is my claim" | CW-1.2, CW-1.3, CW-2.1, CW-2.2, CW-2.3, CW-2.4, CW-2.10, CW-2.13 |
| Pipeline stage changed | Completed, Proposal Sent, Paid, Scope / Estimate Received, Cancel Request Received | CW-1.1, CW-1.3, CW-1.4, CW-2.5, CW-2.6, CW-2.7, CW-2.8, CW-2.10, CW-2.11, CW-2.13 |
| Stale opportunity | No activity for N days | CW-1.3, CW-2.10, CW-2.12 |
| Appointment events | Booked, changed, no-show, N hours before | CW-2.3, CW-2.7 |
| Date-field offset | Due date, renewal date minus 60/30/0, statute-of-limitations date, adjuster_meeting_date, last_service_date older than N | CW-1.2, CW-2.3, CW-2.4, CW-2.6, CW-2.7 |
| Segment entry | Saved segment membership changes | CW-2.4, CW-2.6, CW-2.13 |
| Schedule | Daily 7:00 per client time zone, monthly, nightly reconcile | CW-1.6, CW-2.10, CW-3.1, CW-3.2 |
| Payment events | Invoice sent, paid, overdue; payment failed; subscription renewing; refund | CW-1.1, CW-1.2, CW-1.4, CW-1.5, CW-1.6 |
| E-signature events | Signed, declined, expired | CW-1.4, CW-2.7 |
| Inbound webhook | Field-service job, invoice and estimate events; Stripe; QuickBooks; Clio; Zapier | CW-1.1, CW-1.3, CW-2.3, CW-2.10 |
| Review events | New review (Business Profile Pub/Sub), review link clicked | CW-2.5 |
| Field or tag changed | conflict_status becomes Cleared; cancel_request_date set | CW-2.7, CW-2.13 |
| Task events | Completed, overdue | CW-1.2, CW-2.7 |
| Custom-object record events | Checklist item received | CW-2.8, CW-2.11 |
| Messaging error | SMS delivery failure, carrier block (30032–30034), 21610 after STOP | all SMS workflows |

### 4.2 Actions

| Action | Notes | Used by |
|---|---|---|
| Send SMS | Template with merge fields; declares purpose; STOP line on the first message; stores delivery status | 18 workflows (all except CW-1.6, CW-2.8, CW-3.2) |
| Send email | Per-client authenticated domain; CAN-SPAM footer; one-click unsubscribe | 19 workflows (all except CW-1.6, CW-2.8) |
| Create or update contact, deal, fields, tags, stage | Includes lost reason required on Lost | all |
| Task, assign, internal alert | Owner or on-call by SMS, email or Slack | CW-1.2, CW-2.1, CW-2.3, CW-2.7, CW-2.9 and others |
| Create Stripe invoice or Payment Link; fetch field-service pay link | Amount from a staff-entered field, never from AI | CW-1.1, CW-1.4, CW-1.5 |
| Create e-sign envelope | BoldSign first | CW-1.4, CW-2.7, CW-2.8, CW-2.11 |
| Offer and confirm a calendar slot | Google Calendar first | CW-2.2, CW-2.3, CW-2.7, CW-2.9 |
| Outbound webhook or API push | QuickBooks invoice and payment, Clio Grow inbox, Zapier | CW-1.6, CW-2.7 |
| AI step | Draft, classify (positive / negative / none, intent), extract fields, summarize; see 4.5 | CW-1.2, CW-1.3, CW-1.5, CW-2.2, CW-2.4, CW-2.7, CW-2.8, CW-2.9, CW-2.10, CW-3.1, CW-3.2 |
| Request review | Same ask to everyone | CW-2.5 |
| Build and send a report | Queries, then text or email | CW-3.1, CW-3.2 |
| Checklist and secure upload | Custom object, upload link, expiry | CW-2.8, CW-2.11, CW-2.12 |
| Set DND on STOP | Suppress and cancel queued sends | engine-wide |

### 4.3 Controls

- **Wait kinds:** fixed duration; until the quiet-hours window opens; until a date or date-field offset; until reply with a timeout; until paid, signed or booked (goal event) with a timeout; until a checklist is complete; until a condition is met.
- **Branch:** if/else with AND/OR and an undeletable else; on consent status, A2P status, hold flag, field values, amounts, reply class and failure count (nth failure).
- **Goal events** that pull a contact forward: paid, signed, replied, booked, review left.
- **Stop conditions:** reply, sale, booking, STOP, dispute, cancellation.
- **Re-entry per object:** one run per invoice, per estimate and per renewal cycle, so one contact can hold several runs. Optional queued re-entry (`automation-engine.md` A4).
- **Repeat with a count and a fallback path** (reminders, document chase).
- **Approval step (mode C):** a named approver, a timeout, an escalation, and the rule that a timeout never sends an unapproved message.
- **Batch release (drip):** first reactivation batch of 200, then the rest after the owner reviews.
- **Task fallback** when a gate fails, so a blocked send becomes a person's job instead of a silent skip.
- **Dry run:** evaluate branches and render messages with real data, send nothing, write the same log format.
- **Cross-workflow send guard per contact:** one message per day to a contact across CW-1.2 and CW-1.3, and the frequency caps below.

### 4.4 Gates checked before every outbound customer message

1. Consent for the channel and purpose (latest record wins, with evidence and source).
2. STOP, DND and DNC state.
3. A2P status of the client (Approved), or verified toll-free.
4. Quiet hours in the contact's IANA time zone, with state overrides; held sends resume at the next open slot.
5. Frequency cap: 3 marketing touches per 24 hours in FL, OK and MD; a global per-contact cap in settings.
6. Counsel-hold flag per client and workflow (CW-2.1 defaults on; CW-1.3 and CW-2.5 purpose rulings).
7. Content filters: Reg Z trigger terms (payment, term, "as low as"), deductible-coverage phrases, revenue or outcome promises, legal-advice phrases, card-number detection (regex plus Luhn, redact and alert).
8. AI disclosure line present on AI-originated conversations.

If any gate cannot be evaluated, the step does not send (fail closed).

### 4.5 AI step contract

- Inputs: record fields, the current stage text, an approved-facts library per client (fees, hours, trip fee, plan terms, payment-plan policy).
- Outputs: a draft, a class label, extracted fields or a summary. The AI never writes a number it was not given, and amounts come from fields.
- Modes: A (template), B (inside an approved script), C (a person approves each message). The mode is set per step and shown in the log.
- Guardrail profiles per industry, loaded from the pack's `ai_scripts.never` lists: HVAC and plumbing (no diagnosis, no repair price, no payment amounts, gas/CO script), roofing (no deductible talk, no approval promise), law (no legal advice, no merits, no client implication, no training on intake data), restoration (no coverage promise), pest (no pesticide or health advice), electricians (no code or safety advice), remodelers (no prices or financing terms).
- Per-client script approvals stored with approver, date and version (gas wording by owner, counsel and insurer; law intake script by the firm).

### 4.6 Data the engine reads

Exists today (`supabase/migrations/20261007210134_core_schema.sql`): consents with channel (sms, email, voice), purpose (marketing, transactional), status, source, evidence and timestamp; contacts with tags and custom fields; segments; opportunities and pipelines; tasks; activities; a time zone on clients and locations.

Missing and needed:

- **A time zone per contact.** The contacts table has none; the engine needs an IANA zone per contact (derived from the service address or the location) and the fallback window.
- **A2P status per client.** Today it exists only as the a2p_status field on the agency's onboarding deal (`packs/overlays/ai-agency.json`).
- **Counsel-hold flags** per client and workflow.
- **On-call roster and emergency rules** per client.
- **Approved-copy library** and **script approvals** (4.5).
- **Minutes-per-action table** [A], shown to the owner and editable, plus an action log that counts every automated action (CW-3.2).
- **Custom objects (#4)** for checklists, supplement items, equipment, partners and milestone schedules.
- **Quote, invoice and payment records** or a synced view of them (#9, #10).

### 4.7 Reliability and audit

- Idempotency key `enrollment:node:visit` before any side effect; for texts choose at-most-once (do not resend after an unknown outcome). Pass keys to Stripe; guard Twilio in our own table until its message-create behavior is verified.
- Retry transient errors (429, 5xx, timeouts) with backoff and jitter, then park as failed with a visible notification and a manual retry; treat STOP (21610), missing consent and carrier blocks as permanent.
- Loop guards: a step budget per enrollment, an enrollment rate per workflow and contact, and detection of an action that fires its own trigger. When a guard fires, pause that enrollment and notify; never put the whole workflow in Draft.
- Pin each enrollment to the workflow version it started on.
- Append-only event log for each step: actor, node, branch and reason, consent snapshot, window inputs, provider ID, result. Consent and opt-out records are kept 5+ years (`compliance-and-hosting.md` §7).
- Webhook intake: verify signatures on the raw body, return 2xx fast, dedupe on provider event IDs (Stripe, Retell, Google Ads lead ID).
- A nightly reconciliation job for QuickBooks (webhooks can miss events) and for lost ticks.

### 4.8 Connectors implied by the library

The library confirms the first five in `connectors.md` (generic webhooks, Stripe, Google Calendar plus Gmail send-only, Twilio with A2P, Google Business Profile) and adds the rest in this order of use.

| Connector | Workflows | `connectors.md` rank | Gate |
|---|---|---|---|
| Twilio SMS and A2P 10DLC | 18: CW-1.1 to 1.5, 2.1 to 2.7, 2.9 to 2.13, 3.1 | 16 (first five by note) | Brand and campaign per client, 3–7 business days (vendor-reported) |
| Gmail send-only; Resend or Postmark | 19: all except CW-1.6, 2.8 | 8; 14 | Google OAuth verification 3–10 business days; per-client DNS |
| Generic webhooks, Zapier, Make | CW-1.6 fallback, 2.2 (Meta), field-service fallback | 1; 3 | None |
| Stripe | CW-1.1, 1.2, 1.4, 1.5, 1.6, 2.6, 2.13 | 7 | None documented |
| Google Calendar | CW-2.2, 2.3, 2.7, 2.9 | 8 | OAuth verification |
| AI voice (Retell first, then Vapi) | CW-2.1, 2.7, 2.9 | 12 | None |
| Google Business Profile | CW-2.5 | 9 | Access request; profile verified 60+ days |
| E-sign (BoldSign first) | CW-1.4, 2.7, 2.8, 2.11 | 13 | None found |
| Field service (ServiceTitan, Housecall Pro, Jobber) | CW-1.1, 1.2, 1.3, 2.3, 2.6, 2.9 | 26, 24, 17 | Partner program; MAX plan; review above 5 accounts |
| QuickBooks Online | CW-1.6 | 25 | Intuit questionnaire |
| Xero | CW-1.6 | 30 | Certification |
| Clio Grow inbox, then Clio Manage | CW-2.7, 2.10 | 6; 27 | Client's inbox token; developer review |
| Roofing CRMs (JobNimbus, AccuLynx, Roofr) | CW-2.10 | not ranked | JobNimbus ~$550/mo tier; AccuLynx no custom fields |
| Google Ads lead-form webhook; Meta Lead Ads | CW-2.2 | 2; 11 | None; App Review plus Business Verification |
| CallRail; Slack | CW-2.1, 2.9, 3.2; CW-2.9, 3.1 | 10; 4 | None for an API key |
| Microsoft 365 Graph | CW-2.7 (law, assumption) | 18 | Publisher verification |

## 5. Not automatable or needs a human

| Item | Why a person | What the library does instead | Source |
|---|---|---|---|
| Hiring and retention | 43 sources across 18 industries; employment-law review first | Nothing here; roadmap 3b (hiring pack) | `README.md` §3 G1 |
| Rising material and labor costs | Outside a CRM | Nothing | `README.md` §3 G4 (17) |
| Conflict-check decision | A lawyer or staff member runs and clears it | The gate blocks the consult until Cleared; a task is created | `law-firm.md` P1 |
| Legal advice, case merits, statute-of-limitations calculation | Ethics rules (ABA Formal Opinion 512) | The AI collects; alerts fire from dates a person entered or confirmed | `law-firm.md` §4, §6 |
| Arrest in progress, safety threat | Crisis | Immediate alert and call task | `law-firm.md` P1 |
| Gas smell, CO alarm, burning smell, sparking | Safety | The caller is told to leave and call 911 from outside; on-call is texted; no transfer; wording needs owner, counsel and insurer sign-off | `hvac.md` P1; `FACT-CHECK.md` row 85 |
| Diagnosis and repair prices before a technician sees the job | Cannot be known remotely | The AI states a trip or diagnostic fee only if the owner approved it in writing | `compliance-checklist.md` §9 |
| Insurance claim negotiation, supplement preparation and submission, adjuster conversations | Public-adjuster rules; line-item and code knowledge | CW-2.8 tracks and drafts; a person submits; never promises approval | `roofing.md` §7 |
| Waiving or rebating a deductible | Banned in several states, including Colorado and Texas (the roofing file also lists Oklahoma, Georgia and Hawaii) | Blocked phrases; the AI declines | `roofing.md` P1; industry file §10 |
| Financing payment amounts | Reg Z | Lender link only; filter blocks terms | `compliance-and-hosting.md` §9 |
| Taking card numbers by voice or chat | PCI scope | Secure link | `compliance-and-hosting.md` §8 |
| Trust-account (IOLTA) handling, earned versus unearned funds | Counsel; Stripe use not verified | Law variants of CW-1.1, 1.2 and 1.4 stay off until approved | `law-firm.md` P2 |
| Collection calls, agencies, legal action on unpaid invoices | A decision and a legal risk | CW-1.2 ends at a call task on day 30 [A] | n/a |
| Refunds, disputes, cancellation exceptions | Judgment | Task (same pattern as the agency's own item 7.4 in `AGENCY-WORKFLOWS.md`) | n/a |
| Review content, review gating, incentives | FTC rule bans fake or bought reviews (up to $53,088 per violation); the FTC says gating could violate the FTC Act | Same ask to everyone; the AI drafts replies and the owner posts; no discount or gift tied to a positive review | `compliance-checklist.md` §7 |
| Cold outbound AI calls and solicitation (law Rule 7.3); storm texting without consent | TCPA, bar rules | Not built | `law-firm.md` §6; `roofing.md` P1 |
| Missed-call text-back until counsel confirms | Consent basis unsettled | CW-2.1 hold flag on | `FACT-CHECK.md` "Still open" |
| Price-only buyers: selling value, option pages, view tracking, e-sign for estimates | G2, not planned | CW-1.3 follows up with links; a person sells | `README.md` §3 G2 (9) |
| Dispatch, technician scheduling, inventory | Stays in the field-service tool | Trifecta books the window and sends the details | `job-estimate/_shared.md` |
| Bookkeeping, categorizing, tax | Connect, not replace | CW-1.6 pushes invoices and payments only | `software-prices-2026.md` §3.12 |
| Ad-spend decisions | Judgment | CW-3.2 reports cost per booked job by source | `hvac.md` P3 |
| Phone forwarding, number porting, A2P brand data, Google and Meta approvals | The client's or Renan's own account steps | Approval clocks in `AGENCY-WORKFLOWS.md` | `connectors.md` |
| Reactivating contacts with no recorded consent | Blocked by rule | The report counts them so the owner can collect consent | `README.md` §4 #4 |
| Healthcare industries | HIPAA cell | Excluded: dental, med spa, chiropractic/PT, home health | roadmap "Later" |

### Pains with source counts that no workflow here answers

| Pain | Sources | Why |
|---|---|---|
| G1 Hiring and retention | 43 | Roadmap 3b; healthcare variants wait for the HIPAA cell |
| G4 Rising costs | 17 | Outside a CRM |
| G2 Options-based estimates, price-only buyers | 9 | Not planned (affects HVAC, roofing, plumbing, electricians, garage door, remodelers) |
| G3 Getting paid on one-off work | 9 | Answered by CW-1.1, 1.2, 1.4 once #9 covers one-off invoices; law trust accounts need counsel |
| G7 Capacity, waitlists, cancellation backfill | 5 | Healthcare and staffing; no trade pain |
| G5 Customer document collection | 5 | CW-2.8 and CW-2.11 depend on it; not on the roadmap table |
| G9 Payer admin | 4 | Healthcare |
| G10 Delivery-app customers | 2 | Restaurants, out of scope |
| G6 Referral-partner management | 1 | CW-2.12 depends on it |
| G11 Social content | 1 | No social planner is planned |
| G8 Client or owner portal | 0 | Lowest priority |

### Gaps where no source supports a workflow, or only a weak one

- **CW-2.1 text-back:** the legal basis is unsettled, no source measures callbacks (50% is [A]), and the mechanism rests on one search snippet (S60). No roofing missed-call rate exists.
- **CW-1.5 failed payment:** no trade source (HVAC 0, plumbing 0, pest 0).
- **CW-1.6 QuickBooks or Xero:** one snippet (H12) and the owner's request; no time-saved figure; Xero has no US share data.
- **CW-1.1, 1.2, 1.4:** G3 is named but not counted for roofing, electricians, garage door and pest; no source gives a lift from reminders.
- **CW-2.3 no-show rebook:** no no-show rate for HVAC, plumbing, roofing or law. The no-show sources are healthcare (excluded) or coach (low confidence).
- **CW-2.4 reactivation:** no sourced response rate anywhere.
- **CW-2.5 reviews:** no owner names it as a problem in a trade; support is a homeowner survey (roofing, verified) and the FTC rule.
- **CW-2.6:** electricians' generator plan has no source; pest rests on vendor data.
- **CW-2.8:** one 2009 forum thread (R7) names paperwork; no supplement-dollar statistic.
- **CW-2.11:** law support is generic admin (W1, W2, W4), not document chasing; roofing G5 rests on R7.
- **CW-2.12:** one trade-press quote (restoration).
- **CW-3.1, 3.2:** no source values a digest or report; every minute figure is [A].
- **Electricians, restoration, garage door, remodelers:** counts are "named, not counted" or one vendor claim; electricians' quote follow-up uses an HVAC proxy; remodelers' status texts are an assumption; HVAC, plumbing and electricians have no web-form response source.

### Open decisions

1. **Counsel:** missed-call text-back basis; whether quote follow-ups (CW-1.3) and review requests (CW-2.5) are informational or marketing; night texts to web forms in FL, OK, MD, NJ and TX; trust-account handling for law; state public-adjuster rules for roofing and restoration.
2. **Pack text:** the `never` lists in `job-estimate.json`, `appointment.json`, `b2b.json` and `membership.json` read "send a payment link" (or an update or Checkout link) next to "take card numbers", while the membership AI jobs include "Text card-update links after a failed payment". Confirm the intended reading (this file: the engine sends the link, the AI never takes the number) and fix the pack text.
3. **Roadmap #9:** confirm whether billing covers one-off invoices, milestone invoices and chasers (G3), or only memberships.
4. **Texas quiet hours:** `compliance-and-hosting.md` says Sunday from noon; `compliance-checklist.md` lists Monday to Saturday 9 a.m. to 9 p.m. Use 9 a.m. as the Texas start until counsel settles it.
5. **QuickBooks route:** a native connector (rank 25, effort L) or Zapier and Make first (rank 3, effort S).
6. **Per-contact time zone:** add the field, or derive it from the location.

## Sources

Pain and evidence: `docs/research/pain-points/README.md` and the deep dives `hvac.md`, `plumbing.md`, `roofing.md`, `law-firm.md`, `fitness.md`, `auto-repair.md`, `real-estate.md`, `insurance-agency.md`, `restaurant.md`, `new-industries.md`. Industry research: `docs/research/industries/README.md`, `job-estimate/_shared.md`, `job-estimate/roofing.md`, `high-ticket-consult/law-firm.md`. Benchmarks and ROI formulas: `reports/Industry packs for universal CRM.md`. Packs: `packs/base/*.json`, `packs/overlays/*.json`. Engine and connectors: `docs/research/agency-ops/automation-engine.md`, `connectors.md`, `workflows.md`. Prices: `docs/research/pricing/software-prices-2026.md`. Compliance: `docs/research/cross-cutting/compliance-and-hosting.md`, `docs/offers/starter/compliance-checklist.md`, `FACT-CHECK.md`. Roadmap and format: `docs/product/ROADMAP.md`, `docs/product/AGENCY-WORKFLOWS.md`. Schema: `supabase/migrations/20261007210134_core_schema.sql`. No web research was used.
