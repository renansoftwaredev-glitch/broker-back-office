# Trifecta: workflow map of a small AI-receptionist / CRM-automation agency

Researched 2026-10-08. US focus. Purpose: list every recurring workflow a 1-10 person agency runs (selling AI receptionists, CRM setup and follow-up automation to HVAC, plumbing, roofing and law-firm owners) so each can be modelled in Trifecta as a pipeline, task list, automation or report.

## How to read this file

- `[S12]` = source number in the Sources list at the end. `[A]` = assumption (my estimate, not from a source). `[A0]` = the reference-agency assumption below.
- **Evidence quality is mixed and mostly weak for this exact niche.** There is no independent survey of AI-receptionist agencies. What exists: (a) vendor and educator blog posts (GrowwStacks, Autocalls, Vendasta, Trillet, Ecosire and similar) that sell tools or courses; (b) surveys of marketing/digital agencies (AgencyAnalytics, SparkToro, Predictable Profits) that are the closest proxy; (c) primary platform docs (HighLevel, Stripe, FCC/CFR, IRS). Every source is flagged "vendor" where it sells something.
- Claims I could not verify independently (self-reported income, bank-statement style claims) are marked **unverified**. I did not use them for anything load-bearing.
- **Reference agency [A0]** used for all "hours saved" figures: 10 active clients, about 8 discovery calls and 2 new clients per month, 1 cancellation every 1-2 months, 1-3 people. Hours-saved figures are planning ceilings, not forecasts. Where a per-unit time comes from a source I say so; the monthly total is still my arithmetic.
- Step types for automation: **SMS**, **Email**, **Task** (create a to-do or assign), **AI** (LLM/voice step), **Webhook** (call another system), **Form**, **Wait/Branch**.
- "Model as" = how I suggest Trifecta represents it: **Pipeline**, **Task list** (checklist template), **Automation**, **Report**, **Record** (a data object/status).

---

## Summary table

Hours saved are per month for the 10-client reference agency [A0]. Basis shows what the number rests on.

| ID | Workflow | Trigger | Model as | Automatable? | Hours saved/mo | Basis |
|---|---|---|---|---|---|---|
| 1.1 | Lead list building | Weekly cadence or new niche/city | Automation + Record | Mostly (scrape, enrich, dedupe, DNC check) | 3-5 | [A]; list sizes [S38] |
| 1.2 | Cold email campaign | List approved | Automation | Mostly (sequence, reply routing) | 5-8 | [A]; send limits/sequence [S7] |
| 1.3 | Cold calling | Daily call block | Task list + Record | Partly (dialer, logging, voicemail drop); AI voice calling is TCPA-risky | 2-3 | [A]; funnel [S8]; law [S39][S41] |
| 1.4 | DM / social / group outreach | Daily block | Task list | Partly (templates, follow-up reminders) | 2-3 | [A]; cadence [S30] |
| 1.5 | Missed-call test + audit video (Loom) | Prospect enters "Researched" | Automation + Task | Mostly (test call, report draft) | 3-4 | [A]; lift claims [S53] |
| 1.6 | Referral and partner program | Client hits day 30/60, win, or partner met | Automation | Mostly (ask, track, reward) | 0.5-1 | [A]; channel share [S1][S3] |
| 1.7 | Inbound (SEO, GBP, content, ads) speed-to-lead | Form, call or chat from own site | Automation | Mostly (instant reply, booking) | 1-2 | [A]; speed claim [S62] |
| 1.8 | Door-knocking / in-person | Field day planned | Task list | Barely (logging only) | 0 | [A] |
| 2.1 | Demo/test-line + first contact | Reply or inbound lead | Pipeline stage + Automation | Mostly | 1-2 | [A]; [S31] |
| 2.2 | Discovery call | Call booked | Task list + AI notes | Partly (reminders, AI note-taker) | 1-2 | [S28] (AI note-taker) + [A] |
| 2.3 | Business breakdown / audit | Discovery done | Report + Task | Mostly (calc, draft) | 3-4 | [A]; proof stats [S50][S51] |
| 2.4 | Proposal and pricing | Audit delivered | Automation | Mostly (template, merge fields) | 1-2 | [S55] vendor claim + [A] |
| 2.5 | Proposal follow-up | Proposal sent | Automation | Mostly (SMS/email cadence, tasks) | 3-4 | [A] |
| 2.6 | Close: contract, e-sign, first payment | "Verbal yes" | Automation | Mostly | 0.5-1 | [S25][S13] + [A] |
| 2.7 | Lost / not-now nurture | Closed-lost | Automation | Mostly | 0.5-1 | [A] |
| 3.1 | Kickoff trigger and client record | Payment succeeds | Automation | Fully (GHL SaaS mode provisions sub-account) | 0.5-1 | [S13][S17] |
| 3.2 | Data and access collection | Contract signed | Form + Automation | Mostly (intake form, chasers) | 1-2 | [S21][S18] + [A] |
| 3.3 | Compliance setup (A2P 10DLC, consent, recording notice) | Intake complete | Task list | Partly (form capture, status polling, templated copy) | 0.5-1 | [S14][S19] + [A] |
| 3.4 | Phone number / call forwarding / calendar | Intake complete | Task list | Partly | 0.5-1 | [S33] + [A] |
| 3.5 | Data import and knowledge base | Intake complete | Task list + AI | Mostly (website scrape, CSV import) | 1-2 | [S30] (auto-scrape) + [A] |
| 3.6 | Build from template | Intake complete | Task list | Mostly (snapshot/agent template) | 2-3 | [S30][S33] + [A] |
| 3.7 | Testing | Build complete | Task list | Partly (scripted test calls) | 0.5-1 | [S33] + [A] |
| 3.8 | Go-live and training | Tests pass | Task list + Automation | Partly | 0.5-1 | [S21][S18] + [A] |
| 3.9 | First-30-days hypercare | Go-live | Automation + Task | Mostly (day 1/3/7/14/30 checks) | 0.5-1 | [S34] + [A] |
| 4.1 | Call review and QA of AI calls | Weekly cadence | Task list + Report | Partly (auto-scoring, sampling) | 3-6 | [S30][S33] totals, [S35] features, 50% [A] |
| 4.2 | Tuning and change requests | Client request or QA finding | Pipeline (tickets) | Partly | 1-3 | [A] |
| 4.3 | Support tickets / incidents | Inbound client message or alert | Pipeline (tickets) | Partly (AI first-line triage) | 1-3 | [S17] support load + [A] |
| 4.4 | Usage, wallet and uptime monitoring | Continuous | Automation | Mostly (threshold alerts) | 1-2 | [S12] + [A] |
| 4.5 | Seasonal and hours updates | Calendar (holidays, season) | Task list | Partly | 0.5-1 | [A] |
| 4.6 | Client-side follow-up automations (missed-call text-back, reactivation, review requests) | Missed call / job complete | Automation (templates) | Fully (per client config) | 1-3 | [S60] + [A] |
| 4.7 | Template / snapshot maintenance | Platform change or improvement | Task list | Partly | 0.5-1 | [S17] |
| 5.1 | Day-7 snapshot and Day-30 report | Go-live + 7 / + 30 days | Report + Automation | Mostly | 1-2 | [S34] |
| 5.2 | Monthly ROI report | 1st-3rd business day of billing cycle | Report + Automation | Mostly | 6-8 | [S34] (2-3 h per 10 clients) vs [A] manual baseline |
| 5.3 | Review call | Report sent | Task + Calendar | Partly (booking, prep) | 1-2 | [A] |
| 5.4 | Agency KPI dashboard | Monthly | Report | Mostly | 1-3 | [A] |
| 6.1 | Renewal and term management | 30 days before term end | Pipeline | Mostly | 0.5-1 | [A]; 3-month minimum [S30] |
| 6.2 | Churn early-warning and save play | Health score drops | Automation + Task | Mostly (detect), partly (save) | 1-2 | [S5] indicators + [A] |
| 6.3 | Upsell / expansion | Good report, or usage threshold | Pipeline | Partly | 1-2 | [S33][S30] + [A] |
| 6.4 | Case study and testimonial capture | Positive report, day 60-90 | Automation + Task | Mostly (ask, form, video link) | 0.5-1 | [S38] + [A] |
| 6.5 | Referral ask | Positive NPS or report | Automation | Mostly | 0.5-1 | [S1] + [A] |
| 6.6 | Cancellation and offboarding | Cancel request or non-payment | Task list | Partly | 0.5-1 | [S17] (wallet deletion) |
| 7.1 | Setup invoice and subscription creation | Contract signed | Automation | Fully | 0.5-1 | [S25][S13] + [A] |
| 7.2 | Recurring billing and usage rebilling | Monthly cycle | Automation | Fully | 1-2 | [S12][S24] + [A] |
| 7.3 | Failed payment / dunning | Payment fails | Automation | Mostly | 1-2 | [S24][S26] + [A] |
| 7.4 | Refunds, trials, guarantees, disputes | Client request or dispute | Task list | Partly | 0.5-1 | [S25] + [A] |
| 7.5 | Contractor / VA payouts and 1099 | Pay period / year-end | Task list | Partly | 0.5-1 | [S48] + [A] |
| 7.6 | Bookkeeping and margin per client | Monthly | Report | Mostly | 1-2 | [A] |
| 8.1 | Hiring and contractor onboarding | Hiring trigger (e.g. 10+ clients) | Pipeline + Task list | Partly | 1-2 | [S30][S33] triggers + [A] |
| 8.2 | SOP creation and upkeep | Any new repeated task | Task list | Partly (AI-drafted SOPs) | 1-2 | [A] |
| 8.3 | Compliance register and checks | New client, new channel, law change | Task list + Record | Partly | 0.5-1 | [S39]-[S47] + [A] |
| 8.4 | Tool stack and cost tracking | Monthly | Report | Mostly | 0.5-1 | [A] |
| 8.5 | Vendor / platform change monitoring | Vendor notice | Task | Partly | 0.5-1 | [S12] (HighLevel changed markup rules) + [A] |

Subtotals (low-high, hours/month, [A0]): Stage 1 = 16.5-26; Stage 2 = 10-16; Stage 3 = 7-13; Stage 4 = 8-19; Stage 5 = 9-15; Stage 6 = 4-8; Stage 7 = 4.5-9; Stage 8 = 3.5-7. **Total about 62-113 h/month.** This is a ceiling for a fully built system, resting almost entirely on assumptions; treat as a prioritisation aid, not a promise.

---

## Pipeline stages agencies use (for Trifecta's own CRM)

### Sales pipeline (agency's own prospects)

No source gives one canonical list for AI-receptionist agencies. Two published patterns for agencies in general (CRM-vendor templates, search-result snippets only; the pages 404 on fetch) [S57]:
- Inquiry -> Scoping Call -> Proposal Sent -> Negotiation -> Closed-Won.
- Cold -> Engaged -> Qualified -> Discovery Call -> Proposal Sent.

Agencies selling AI receptionists add a "demo" step because a recorded or live demo call is the main hook [S30][S31][S33]. Recommended Trifecta stages (my synthesis, [A]):

| # | Stage | Entry | Exit / next action | Automation |
|---|---|---|---|---|
| 1 | Sourced | List import | Passes DNC/validity check | Task: enrich |
| 2 | Contacted | First touch sent | Reply or sequence ends | Email/SMS cadence |
| 3 | Replied / Interested | Positive reply | Demo or call booked | AI reply triage, booking link |
| 4 | Demo done | Heard test line / demo call | Discovery booked | SMS after demo |
| 5 | Discovery held | Call completed | Audit needed or no-fit | AI notes, task |
| 6 | Audit delivered | Breakdown sent | Proposal requested | Report generation |
| 7 | Proposal sent | Proposal + price shared | Verbal yes / no | Follow-up cadence |
| 8 | Contract out | Contract sent for e-sign | Signed + paid | Chasers |
| 9 | Closed-Won | Signed and first payment succeeded | Create onboarding | Webhook -> onboarding |
| 10 | Closed-Lost / Nurture | Declined or silent | Re-engage in 60-90 days | Nurture email |

### Onboarding pipeline

Published example, 8 stages with day targets (consultancy vendor, for GoHighLevel marketing clients) [S18]: Intake Received (0 d) -> Assets Verified (1-2 d) -> Account Configured (1-2 d) -> Integrations Connected (1-2 d) -> Training Scheduled (0-1 d) -> Training Completed (same day) -> First Campaign Live (1-3 d) -> Onboarding Complete (handoff). Total target 5-10 business days. Another pattern: a "Getting Started" pipeline embedded in the HighLevel snapshot with one opportunity card per day-one task, plus a 15-minute kickoff call for connection items [S17].

Recommended Trifecta stages for an AI-receptionist client [A, adapted from S18/S17]: Paid -> Intake sent -> Intake complete -> Compliance submitted (A2P / consent) -> Build -> Internal test -> Client test -> Soft launch (after-hours or missed-call-only) -> Full go-live -> Hypercare (30 d) -> Active.

### Other statuses to model

- Delivery health: Healthy / Watch / At risk (see 6.2).
- Ticket: New -> Triaged -> In progress -> Waiting on client -> Resolved.
- Billing (mirror Stripe subscription statuses [S24]): active, past_due, unpaid, canceled, paused. HighLevel treats canceled/past_due/incomplete/incomplete_expired as "failed" for auto-pausing sub-accounts [S15].

---

## Stage 1. Prospecting and lead generation

**Where new clients actually come from (marketing/digital agencies, proxy data):**
- AgencyAnalytics 2026 (n=494, 64% US; vendor-run survey) [S1]: referrals 85%, word of mouth 72%, SEO/content 38%, outbound 33%, digital ads 26%, social 19%, AI search 11% (multi-select).
- SparkToro (n=612 agency owners, Jan 2025; independent) [S3]: existing/past clients are the top source (66%); partner companies about 13%; outbound just over 6% as the top source. 60% of agencies attempt outbound; only 10% call it very effective, more than half moderately, 34% not effective.
- AI-receptionist educators (vendors) lean on outbound and in-person because a new agency has no referral base [S30][S33]. Treat that as survivorship-biased marketing.

### 1.1 Lead list building
- **Trigger:** weekly cadence, or a new niche/city chosen.
- **Steps:** pick niche (Autocalls and GrowwStacks both advise one vertical, e.g. HVAC, to reuse call flows [S30][S33]) -> search "[service] near me" and map/directory listings [S30] -> filter for owner-run firms of roughly owner plus 1-2 staff that depend on phone calls and show a public phone number [S30] -> enrich (owner name, email, mobile) -> dedupe against CRM -> check Do-Not-Call and prior opt-outs -> load into sequences. A cold list of 200-400 qualified contacts is a stated starting size [S38].
- **Who:** founder or VA.
- **Time:** [A] 2-3 h/week manual.
- **Automate:** Task (weekly scrape job), Webhook (enrichment API), AI (dedupe, fit scoring against "phone-dependent, small team").
- **Tools named in sources:** none specific for scraping. Industry-common but not source-verified: Google Maps scrapers, Apollo, Clay.

### 1.2 Cold email
- **Trigger:** approved list; inboxes warmed.
- **Steps:** buy secondary sending domains, set SPF/DKIM/DMARC, warm 2-4 weeks, send about 100 per warmed inbox per day max, keep bounce under 2% (ideally under 1%), 4-7 emails over 14-21 days [S7]. Gmail bulk-sender rules (5,000+/day) require SPF, DKIM, DMARC, one-click unsubscribe and spam rate under 0.10% (never 0.30%) [S47]. CAN-SPAM: accurate headers, ad identification, physical address, opt-out honored within 10 business days, penalties up to $53,088 per email [S46]. Route replies -> AI classify (interested / not now / unsub / out-of-office) -> book.
- **Benchmarks (vendor):** average reply rate 3.43%, top quartile 5.5%+ [S7]. SMB meeting-booked rate 1.0-2.5% of emails [S9]. Cost per meeting by email $152.73 vs $2,777.78 by calling; SMB target under $150 [S7]. 58% of replies come from the first email [S7]. Legal services about 8-10% reply, from the same agency vendor, method not disclosed [S9].
- **Who:** founder or setter VA.
- **Time:** [A] 30-60 min/day reply handling at 10-30 conversations.
- **Automate:** Email (sequence), Wait/Branch (stop on reply), AI (reply triage and draft), Task (human reviews positives), Webhook (create/advance deal).
- **Tools named:** Instantly [S7]. Others industry-common, unverified here: Smartlead, Lemlist.

### 1.3 Cold calling
- **Trigger:** daily call block.
- **Steps:** call list -> opener referencing missed-call problem -> book demo or discovery -> log outcome -> voicemail/SMS follow-up.
- **Benchmarks (vendor, 175,000 B2B dials in 2025, not local trades specifically):** 9.9% of dials connect; 58% of connects become conversations; 4.6% of conversations book a meeting; about 370 dials per meeting; best slots Wednesday, 3-4 PM and 6 PM [S8]. Autocalls suggests calling about 20 local businesses at 6 PM to find ones with poor phone coverage [S33].
- **Legal flag:** the FCC ruled on 2024-02-08 that AI-generated voices are "artificial" under the TCPA, so calls using them need prior consent [S39]. 47 CFR 64.1200 requires prior express written consent for artificial/prerecorded-voice telemarketing, bars solicitation before 8 a.m. or after 9 p.m. local time, requires honoring the National DNC list, and treats marketing texts as calls [S41]. It has no blanket B2B exemption [S41]. **Inference [A]:** an agency using an AI voice to cold-call owners' cell phones is high risk; keep outbound calls human-dialed and put AI on inbound/after-hours demo lines. Confirm with counsel.
- **Who:** founder or setter.
- **Time:** [A] 1-2 h/day. At about 370 dials per meeting [S8] the dial-time dominates; plan on a dialer.
- **Automate:** Task (call list), Webhook (dialer -> CRM log), SMS (post-call text with demo number; only with consent basis), Email.

### 1.4 DM / social / community outreach
- **Trigger:** daily block.
- **Steps:** message 30-50 businesses/day via Facebook Messenger, Instagram DM or email; follow up every 2-3 days on a different platform [S30]. One self-reported funnel posts in local Facebook groups (10 groups/day, 20 minutes), claiming 5-10 booked calls/day, 35% view-to-booked and 41% close on booked calls [S31] (**unverified**, vendor).
- **Who:** founder or setter. **Time:** [A] 30-60 min/day.
- **Automate:** Task (reminders), AI (draft personalised opener), no safe full automation on platform DMs (platform terms) [A].

### 1.5 Missed-call test and audit video
- **Trigger:** prospect reaches "Researched".
- **Steps:** call the prospect after hours -> log whether answered, hold time, voicemail -> record 60-second demo call or Loom -> email/SMS the recording. Autocalls and GrowwStacks both recommend a recorded 30-60 second demo call, claiming it "doubles conversion" (vendor claim) [S30][S33]. Personalised video in cold email is reported to lift replies from about 4.1% to 10-16% (vendor/secondary) [S53].
- **Who:** founder/setter. **Time:** [A] 10-15 min per video manually.
- **Automate:** Task (schedule test call), AI (transcribe test call, draft findings), Email/SMS (send), Webhook (attach to deal).

### 1.6 Referral and partner program
- **Trigger:** client win (day 30/60), closed deal, or partner conversation.
- **Steps:** ask for referral -> track referrer -> pay reward ($100 per referred client is suggested by one vendor [S30]) -> thank. Partners: web designers, marketing agencies, CRM consultants [S33]; marketing firms can white-label (one vendor says $1,000+/month) [S30]. Partner referrals are about 13% of new business in SparkToro's survey [S3].
- **Who:** founder. **Time:** [A] 1-2 h/month once built.
- **Automate:** Email/SMS (ask), Form (referral submit), Task (pay reward), Webhook (credit tracking).

### 1.7 Inbound: local SEO, Google Business Profile, content, ads
- **Trigger:** form, call, chat on the agency's own site.
- **Steps:** capture -> instant reply (the agency should run its own AI receptionist and text-back) -> book. Speed claim: contacting within 5 minutes vs 30 raises contact odds 21x (MIT/InsideSales study; vendor-funded, secondary snippet) [S62]. Search and content produce clients for 38% of agencies [S1]. Home-improvement Google Ads cost per lead was reported near $50 in 2025 (secondary, unverified; WordStream page blocked) [S58].
- **Who:** founder/marketing contractor. **Time:** [A] 3-6 h/month for GBP posts and content; ads extra.
- **Automate:** AI (post drafts), SMS/Email (instant acknowledgement), Webhook (lead -> pipeline).

### 1.8 Door-knocking / in-person
- **Trigger:** planned field day.
- **Steps:** visit owners (dress professionally, ask for owner) [S63]; leave card; log visit; follow up same day. One vendor claims 15 visits/day at 10% close (**unverified**) [S63].
- **Who:** founder. **Time:** [A] 3-4 h per field day.
- **Automate:** only logging and follow-up (Task, SMS). Low automation value; keep as a mobile checklist.

---

## Stage 2. Sales

Deal-timing context: SparkToro reports closing takes "weeks" and has lengthened [S3]. Pitch win rates of 22-50% are reported across digital agencies (secondary aggregator) [S56]; those are project/retainer pitches, not $300-$500/month receptionist deals. Pricing evidence for this niche is vendor-only (see 2.4).

### 2.1 Demo and first contact
- **Trigger:** positive reply, inbound lead, or call-in to the agency's demo line.
- **Steps:** prospect calls a live AI receptionist demo line, which qualifies and books a 15-minute call (GrowwStacks model, average 12-15 minute call) [S31 unverified] -> SMS recap -> create deal.
- **Who:** AI plus founder. **Time:** [A] 10 min/lead.
- **Automate:** AI (demo agent), SMS/Email (recap), Webhook (create contact+deal), Wait/Branch (no-show reminder).
- **Tools named:** Vapi, Voiceflow, Calendly, SimpleTexting [S31]; Simple AI, Vapi, Google Calendar [S30].

### 2.2 Discovery call
- **Trigger:** call booked.
- **Steps:** 45 minutes with an AI note-taker; seven-point diagnostic: inbox response time, calendar scheduling, quoting delays, follow-up consistency, knowledge organisation, reporting availability, repeat workflows [S28]. For receptionist deals add: call volume, % missed, after-hours handling, average job value, who answers, booking system, emergency rules [A].
- **Who:** founder. **Time:** 45 min [S28] + 15 min prep [A].
- **Automate:** Email/SMS (confirm, reminder), AI (transcribe, summarise, fill CRM fields), Task (audit due).

### 2.3 Business breakdown / audit
- **Trigger:** discovery done.
- **Steps:** estimate missed-call revenue: calls x miss rate x booking rate x average ticket. Proof points to quote: ServiceTitan (June 2022, 3,000+ trade businesses) shows typical call booking 42% overall, plumbing 43%, electrical 41%, HVAC 38%, shops under 5 technicians 24% vs 59% for 25+ technicians; each +5 points is about $100,000/year for 5-14 technician shops [S50]. For law firms, Clio's 2024 Legal Trends Report (via Oklahoma Bar) says call answering fell from 56% (2019) to 40% (2024), only 20% of firms that missed a call returned it, and 64% of prospective clients got no follow-up [S51]. One practitioner sells this as a paid $999 assessment: 45-minute call, AI transcript analysis, report, 30-minute screen-share review, about 2 hours total, about 50% convert to a $1,200-$1,800/month retainer (single anecdote, vendor blog) [S28].
- **Who:** founder. **Time:** about 2 h per paid assessment [S28]; [A] 30-45 min for a free receptionist audit.
- **Automate:** AI (generate report from transcript), Task (review), Email (deliver), Webhook (store figures for later ROI baseline, see 5.2).

### 2.4 Proposal and pricing
- **Trigger:** audit delivered or request.
- **Steps:** pick package -> generate proposal -> send with e-sign link. Pricing evidence (all vendor/educator unless noted):
  - Autocalls: $149-$499/month retainer, $300-$1,000 setup, overage $0.25-$0.50/min vs platform cost about $0.09/min [S33].
  - GrowwStacks: $300-$500/month; $397/month with 3-month minimum and 30-day money-back; $197 first month trial [S30]; a second post lists $497/$750/$1,000 tiers (unverified) [S31].
  - Broader AI automation: setup $2,000-$10,000 plus $500-$3,000/month retainer [S37].
  - 90% of agencies use retainers; most common is under $5,000/month [S4].
  - GHL cost basis for margin: AI Employee $50 or $97 per sub-account per month; Voice AI engine $0.045/min plus TTS $0.015-$0.170/min plus LLM and telephony [S11]. Third parties quote conflicting all-in numbers ($0.13/min, $0.163/min); use [S11] only [S22][S23].
- **Who:** founder. **Time:** [A] 30-45 min manually. PandaDoc claims a 65% cut in document creation time (vendor) [S55].
- **Automate:** AI (draft from CRM fields), Task (founder review), Email (send), Wait/Branch (open tracking -> nudge).
- **Tools:** PandaDoc [S55]; HighLevel payment links/SaaS plans [S13].

### 2.5 Proposal follow-up
- **Trigger:** proposal sent.
- **Steps:** day 0 send; day 1-2 SMS/email check; day 3-5 call; day 7 breakup/ROI reminder; then nurture. One vendor claims 80% of "yeses" come after the 3rd contact (unverified) [S30].
- **Who:** founder/setter. **Time:** [A] 15 min per deal.
- **Automate:** SMS, Email, Task (call), Wait/Branch (stop on reply/sign).

### 2.6 Close: contract, e-sign, first payment
- **Trigger:** verbal yes.
- **Steps:** contract (term, minimum, scope, cancellation, data/recording consent, TCPA/A2P responsibility) -> e-sign -> collect first payment -> create onboarding record. Stripe (US): cards 2.9% + 30 cents; ACH debit 0.8% capped at $5; invoicing 0.4% per paid invoice (capped $2); Stripe Billing 0.7% of volume on pay-as-you-go [S25]. On a $400 invoice that is about $11.90 by card vs $3.20 by ACH (my arithmetic from [S25]). HighLevel SaaS mode can take the payment through a sale link and auto-create the sub-account [S17][S13].
- **Who:** founder. **Time:** [A] 15-30 min.
- **Automate:** Email (contract), Webhook (payment success -> Closed-Won -> onboarding), Task (countersign).

### 2.7 Lost / not-now nurture
- **Trigger:** closed-lost or silent after follow-up.
- **Steps:** tag reason -> 60/90-day check-in -> seasonal re-engage. **Automate:** Email/SMS, Task. **Time:** [A] minimal.

---

## Stage 3. Client onboarding

What the platform does vs what the agency must do (HighLevel SaaS mode, a common base for these agencies): on payment the platform creates the sub-account, applies the snapshot, sends login credentials and shows the account as active [S17][S13]. The agency still must register A2P, have the client connect Google/Facebook, set domain and calendar, and import contacts [S17]. Expected support load is about 30 minutes per client per week initially, falling as templates improve [S17]. HighLevel says it does not provide client onboarding; the agency must build it [S21].

### 3.1 Kickoff trigger and client record
- **Trigger:** first payment succeeds.
- **Steps:** create company/contact, deal -> Paid stage, sub-account/agent workspace created, welcome email+SMS, internal task list generated. A welcome sequence pattern: day 0 welcome email+SMS, day 1 preview video, day 3 booking link, day 5 prep, day 7 escalation if no booking [S18].
- **Who:** automation. **Time:** [A] 15-30 min manually.
- **Automate:** Webhook, Email, SMS, Task.

### 3.2 Data and access collection
- **Trigger:** contract signed / paid.
- **Steps:** intake form collects: legal and friendly business name, address, owner name/email, business phone, timezone, language, EIN (for A2P), contact CSV, logo, domain/social credentials, calendar availability, extra users [S21]. For receptionist clients add: services and prices, service area, hours, emergency rules and escalation phone numbers, transfer rules, FAQs, booking system access, current call-forwarding carrier [A]. Chase if missing after 48 hours [A; a similar 48-hour rule appears in a search snippet from ustechautomations.com, page not read].
- **Who:** AM/VA. **Time:** [A] 30-60 min per client of chasing.
- **Automate:** Form, Email/SMS reminders, Wait/Branch, Task (flag missing), AI (validate EIN format, check website for opt-in language).

### 3.3 Compliance setup: A2P 10DLC, consent, recording notice
- **Trigger:** intake complete.
- **Steps (A2P):** each client is its own legal entity, so each sub-account needs its own brand (client's EIN) and campaign; agency-level registration does not cover client numbers [S19]. Path in HighLevel: Settings -> Phone Numbers/Trust Center -> start registration -> choose type -> campaign details, consent info, website compliance checklist -> AI compliance review -> submit [S14][S20]. Official HighLevel limits: low volume 6,000 SMS segments/day, high volume 600,000 [S14]; HighLevel adds no markup to carrier fees [S14]. Timelines are vendor-reported only: brand minutes to 1 business day; campaign vetting 3-7 business days, up to 5-10 or 7-14 in backlog; plan about one week end to end [S19][S20]. Fees reported: brand $4-$15 (up to $44), vetting about $15, campaign $1.50-$10 (up to $15) per month [S20]; verify at go-live. Common rejection causes: EIN/name mismatch, missing visible opt-in or privacy policy, vague samples [S19][S20]. Twilio docs: anyone sending via 10DLC must register; brand types are sole proprietor, low-volume standard, standard [S49]. HighLevel's help article does not state timelines [S14].
- **Steps (voice):** recording notice and AI disclosure in the greeting; consent language; state rules (11 all-party-consent states: CA, DE, FL, IL, MD, MA, MT, NV, NH, PA, WA [S42]); for law clients add confidentiality handling (see 8.3).
- **Who:** AM + founder review. **Time:** [A] 30-45 min prep per client.
- **Automate:** Form (fields), Task (submit, check status daily), Webhook (poll status if the platform exposes it), SMS/Email (client updates), AI (draft sample messages and opt-in page text).

### 3.4 Phone number, forwarding, calendar
- **Trigger:** intake complete.
- **Steps:** choose mode: backup (AI answers missed calls only; easiest adoption), direct answer (all calls), or after-hours only [S30]. Configure number and call forwarding, connect calendar (Google Calendar or booking software) [S30][S33]. If the client keeps their number, set up conditional forwarding or port [A].
- **Who:** builder + client IT/owner. **Time:** 15-30 min with client on a call [A].
- **Automate:** Task, Email (carrier-specific forwarding instructions), Wait/Branch (verify forwarding by test call).

### 3.5 Data import and knowledge base
- **Trigger:** intake complete.
- **Steps:** CSV contact import [S21][S17]; knowledge base built by scraping the client's website, then edited [S30]; load FAQs, prices, service area.
- **Who:** builder/AI. **Time:** setup about 10 minutes with templates [S30].
- **Automate:** AI (scrape, draft FAQ), Webhook (import), Task (client approves).

### 3.6 Build from template
- **Trigger:** intake complete.
- **Steps:** apply industry call flow (HVAC, plumbing, roofing, law) and snapshot; set greeting, voice, booking rules, transfer rules, SMS follow-ups [S30]. Time to configure: first client about 1 hour, later same-industry 10-15 minutes [S30]; 15-30 minutes per client [S33]. One vendor claims a manual setup costs 40+ hours vs 3 hours automated (vendor marketing, unverified) [S32].
- **Who:** builder. **Time:** 0.25-1 h per client [S30][S33].
- **Automate:** Task, Webhook (deploy template), AI (fill prompts from intake).

### 3.7 Testing
- **Trigger:** build complete.
- **Steps:** scripted test calls (normal booking, emergency, price question, wrong number, angry caller, after-hours, spam), confirm calendar entry, SMS, transfer, recording notice; client approves test recording [S33].
- **Who:** builder + client. **Time:** [A] 30-60 min.
- **Automate:** AI (simulated callers), Task (checklist), Webhook (log results).

### 3.8 Go-live and training
- **Trigger:** tests pass and A2P approved (or SMS disabled until approved).
- **Steps:** soft launch (after-hours or missed calls first) -> expand after a few clean days [A, consistent with the modes in S30] -> train staff on reading call summaries; sessions as a series of short Zoom calls plus written guides [S21]. Many agencies include basic onboarding and sell extra training (example $50 per additional call) [S21].
- **Who:** AM. **Time:** [A] 30-60 min.
- **Automate:** Task, Email (how-to + video), SMS (go-live notice), Wait/Branch.

### 3.9 First-30-days hypercare
- **Trigger:** go-live.
- **Steps:** day 7 snapshot (3 numbers + one transcript), day 30 report [S34]; day 3 and 14 check-ins [A]. Expected issue map: week 1 login problems; weeks 1-2 A2P delays; month 1 integration questions; ongoing wallet funding and subscription changes [S17].
- **Automate:** Email/SMS, AI (summarise first calls), Task (anomaly review).

**Time-to-value targets (vendor):** CRM + automation only 3-5 days (unoptimised 10-14); reputation management 3-5 days; lead-gen funnels 5-7; full marketing suite 7-10 [S18]. For a voice-only receptionist the build is hours, but A2P and forwarding set the real critical path [S19][S30].

---

## Stage 4. Delivery and ongoing operations

Time per client: 1-2 hours per month [S30] (but the same post says 5-10 hours/month at 10 clients and 10-15 at 25, which is inconsistent; treat as order of magnitude). Autocalls: 2-3 hours/week for 10 clients (about 9-13 h/month) covering call logs, hours updates, reports and upsell spotting; solo owner 5-8 h/week for 1-10 clients; add a VA ($500-$1,000/month) at 10-30 clients [S33].

### 4.1 Call review and QA of AI calls
- **Trigger:** weekly cadence; also any flagged call.
- **Steps:** sample calls (by agent, date, duration or post-call fields; set a sampling percentage and weekly cap) -> score on audio quality, language accuracy (hallucinations, knowledge-base recall, transcription errors, sentiment) and performance (resolution rate, tool-call accuracy, transfers, latency) -> note fixes [S35]. Retell prices AI QA at $0.10/min (first 100 min free) [S35]. Human spot checks of 1-2% of calls are described as the industry norm in vendor material (snippet, vendor) [S35].
- **Who:** builder/AM. **Time:** [A] 3-6 h/month saved.
- **Automate:** AI (score every call), Task (review only failures), Webhook (alert on low score/transfer failure).
- **Tools:** Retell, Vapi [S35], HighLevel conversation logs.

### 4.2 Tuning and change requests
- **Trigger:** QA finding or client request.
- **Steps:** log -> classify (script, knowledge, routing, integration) -> change in staging -> re-test -> deploy -> log version. **Who:** builder. **Time:** [A] 15-30 min per change.
- **Automate:** Form (client request), AI (draft prompt diff), Task, Email (confirm). Model as ticket pipeline.

### 4.3 Support tickets and incidents
- **Trigger:** client message, failed test call, or alert.
- **Steps:** triage -> fix -> confirm -> close. Common causes: forwarding turned off, wallet empty (services halt at negative balance [S12]), A2P rejected, calendar sync broke, login issues [S17].
- **Automate:** AI (first reply and categorisation), Task, SMS (status).

### 4.4 Usage, wallet and uptime monitoring
- **Trigger:** continuous.
- **Steps:** HighLevel wallet pre-loads from the agency card and auto-recharges below a threshold; services halt if it goes negative [S12]. Rebilling to clients is available on $297+ plans, markup only on $497 [S12]. Auto-recharge "does not support 3DS-only cards" and cancelled sub-accounts lose their wallet, so the agency must refund manually [S17].
- **Automate:** Webhook (balance alerts), SMS/Email (client top-up request), Task.

### 4.5 Seasonal and hours updates
- **Trigger:** calendar (storm season, holidays, shift changes).
- **Automate:** Email/SMS prompt to client (form with new hours/promos) -> Task -> AI drafts config change. **Time:** [A] 10 min per client per season.

### 4.6 Client-side follow-up automations
- **Trigger:** missed call, new lead, job complete, quote sent.
- **Steps:** missed-call text-back (SMS fired within about 60 seconds, AI bot takes over when the lead replies) [S60 snippet]; quote follow-up; reactivation of old customers; review requests after job; appointment reminders. These are the CRM/follow-up half of the offer.
- **Automate:** SMS, Email, AI, Wait/Branch. Model as per-client automation templates with variables.

### 4.7 Template and snapshot maintenance
- **Trigger:** improvement or platform change.
- **Steps:** edit in a master source account (never sold), test in a staging account, refresh the snapshot, push selected assets to specific sub-accounts; no rollback, only version records [S17].
- **Time:** [A] 1-2 h/month.

---

## Stage 5. Reporting

Benchmarks (agencies in general, vendor survey n=494) [S1]: reporting cadence monthly 69%, weekly 11%, bi-weekly 8%, live dashboard 5%, quarterly 3%. Time to build a report: under 30 min 46%, 30-60 min 27%, 1-2 h 16%, 2+ h 11%. 70% say reporting is critical to retention (2025 survey, vendor) [S2].

### 5.1 Day-7 snapshot and Day-30 report
- **Trigger:** go-live +7 / +30 days.
- **Steps:** day 7: three numbers and one call transcript; day 30: full template report with before/after framing [S34].
- **Automate:** Report generation (AI summarises, pulls CRM/call data), Email, Task (founder skim).

### 5.2 Monthly ROI report
- **Trigger:** within the first three business days of the billing cycle [S34].
- **Steps:** five metrics: total calls handled (month-over-month), business-hours vs after-hours split, appointments booked by AI with conversion rate, estimated revenue recovered, average response time [S34]. Formula: qualified calls answered by AI in unavailable periods x realised average job value x measured conversion rate; the example is 104 calls x $350 x 30% = $10,920 against a $400 fee [S34]. Follow-ups: send days 3-5 with a personal note, contact anomalies day 7, check unopened reports day 14 [S34]. Vendor KPI targets: answer rate 95%+, appointment conversion 40% typical and 60% best, transfer rate under 15% [S61 snippet, vendor].
- **Who:** AM or automation. **Time:** 2-3 h per month for 10 clients with templates [S34]; baseline manual [A] about 1 h per client.
- **Automate:** AI (narrative), Webhook (pull data), Email (send), Task (anomalies).
- **Tools:** HighLevel dashboards, Retell/Vapi analytics [S35], AgencyAnalytics-style tools (marketing focus) [S1].

### 5.3 Review call
- **Trigger:** report sent and client opts in, or health score drops.
- **Steps:** 15-30 minute call: results, three fixes, next quarter ideas, upsell. Retainer models for consulting AI services run two 45-minute strategy calls per month [S28]; for $300-$500 receptionist clients [A] quarterly 15-20 minutes is realistic.
- **Automate:** SMS/Email (booking link), Task (prep sheet via AI), AI (notes).

### 5.4 Agency KPI dashboard
- Internal report: see the KPI section below.

---

## Stage 6. Retention and growth

### Evidence on churn
- Client lifespans (agencies, n=494) [S1]: 2-5 years 43%, 5+ years 19%, 1-2 years 24%, 6-12 months 12%, under 6 months 2%.
- Churn reasons agencies cite [S1]: budget cuts 42%, client-side internal changes 37%, lack of perceived value 32%, performance not meeting expectations 31%, misaligned onboarding expectations 24%.
- Annual churn by model (secondary aggregator citing Focus Digital; vendor; method unknown) [S6]: retainer 18%, hybrid 28%, performance-based 33%, project 42%. Red flag for retainers: above 20% annual churn [S5].
- Subscription benchmarks (Recurly network, July 2026) [S27]: average 3.60% churn with 35% involuntary; business and professional services 3.44%; accounts paying $250+ per month show 3.07% total, 0.18% involuntary. The period (monthly vs annual) is not clear in the text I retrieved; Recurly's benchmarks are conventionally monthly. Verify before using. Involuntary churn is about 22% of SaaS churn and 16% in B2B (vendor) [S26].
- AI-specific: successful automation becomes invisible after about three clean months, which prompts clients to question the retainer [S38]. Other drivers: client cannot maintain it, no visible value, low trust in automation [S37]. No independent churn figure for AI-receptionist agencies was found.

### 6.1 Renewal and term management
- **Trigger:** 30 days before term end (3-month minimum is common [S30]); annual prepay with a 2-month discount improves cash flow [S33].
- **Automate:** Email/SMS, Task, Wait/Branch. Model as renewal pipeline: Upcoming -> Renewal sent -> Renewed / At risk / Churned.

### 6.2 Churn early-warning and save play
- **Trigger:** health score crosses a threshold.
- **Leading indicators (marketing agencies; vendor) [S5]:** response time to your messages up 50%+ (30-90 days ahead); main contact leaves (51% churn probability within 12 months); payments slip from 10 to 30+ days (90-180 days ahead); decision-makers skip reviews and juniors attend (60-90 days); language like "evaluating options" (60-90 days); requests to downgrade (90-180 days). Top reasons clients leave: lack of proactive guidance 68%, poor communication 57%, cannot see value 53% [S5].
- **AI-receptionist signals [A]:** call volume to the AI drops (forwarding removed), no report opened for 2 reports, wallet repeatedly empty, A2P rejected or SMS disabled, support tickets spike, owner stops answering.
- **Save play [A]:** within 48 hours, send recovered-revenue numbers -> offer free tuning session -> fix root cause (forwarding, wallet, hours) -> offer pause or downgrade rather than cancel -> founder call.
- **Automate:** AI (score), Task (assign), Email/SMS (templated outreach), Webhook (billing + call-volume signals).

### 6.3 Upsell / expansion
- **Options named by vendors:** SMS reminders, review requests, payment collection [S30]; WhatsApp and website chat, overage minutes, custom scripting $200-$500 [S33]; AI Employee rebilled at roughly double the $97 cost (about $197) [S22]; more locations; outbound reactivation campaigns [A].
- **Trigger:** strong report, high usage, or new location. **Model as:** expansion pipeline.

### 6.4 Case study and testimonial capture
- **Trigger:** day 60-90, positive report. A 90-day launch plan puts "publish a case study" at days 71-85 [S38]. Vendors say case studies and testimonials are their main sales tools [S33].
- **Steps:** ask -> short form or recorded call -> approval -> publish -> drop into outbound sequences. Review volume matters to local buyers: BrightLocal's Feb 2026 survey (n=1,002 US adults) reports 97% read reviews, 85% more likely to use a business after positive reviews, 80% more likely if the business replies to all reviews (via summary snippet) [S52].
- **Automate:** Email/SMS, Form, AI (draft case study), Task (approval).

### 6.5 Referral ask
- **Trigger:** positive report or NPS. 85% of agencies cite referrals as a source [S1]; 56% say existing clients bring 40%+ of revenue [S1]. Combine with 1.6.

### 6.6 Cancellation and offboarding
- **Trigger:** cancel request or prolonged non-payment.
- **Steps:** exit survey -> export call logs/data -> release or port numbers -> disable AI -> final invoice -> refund wallet balance manually (HighLevel deletes wallet on cancel) [S17] -> tag win-back date.
- **Automate:** Form, Task list, Email, Webhook.

---

## Stage 7. Billing and finance

### 7.1 Setup invoice and subscription creation
- **Trigger:** contract signed. Setup fee plus monthly retainer (see 2.4). HighLevel SaaS mode requires the $497 Agency Pro plan [S10]; it supports Stripe (V1) or an agency sub-account payment setup (V2, which does not support proration) [S13]. Without SaaS mode, use Stripe subscriptions plus a webhook into the CRM [A]. Stripe fees in 2.6 [S25].

### 7.2 Recurring billing and usage rebilling
- **Trigger:** monthly cycle.
- **Steps:** charge retainer; usage overage (minutes, SMS) via wallet or invoice. HighLevel: agency wallet is billed first and the agency re-bills the sub-account; carrier and A2P charges pass at cost, no markup [S12][S14]. Vendor margin examples: $50/month platform cost per client [S30], 78-85% margins at 10 clients [S33].

### 7.3 Failed payments and dunning
- **Trigger:** payment fails (Stripe `invoice.payment_failed`).
- **Steps:** Smart Retries (recommended default 8 tries within 2 weeks; custom schedule up to 3 retries); hard declines such as stolen or lost card need a new payment method; after the last try, choose cancel, unpaid, leave past_due or pause; ACH can auto-retry insufficient-funds failures 2 times within 40 days [S24]. Send dunning emails and a payment-update link. Vendor data (Churnkey with Stripe): Smart Retries alone recovered 51% of failures; each dunning email in a sequence recovered 2.8%, 1.9%, 1.7%, then 1.5% each; the combination recovered 70% of detected involuntary churn; insufficient funds is 40.56% of failures [S26]. HighLevel can auto-pause a SaaS sub-account when the subscription is canceled/past_due/incomplete, locks out client users, and reactivates when the agency resumes it or the client pays at the lockout screen [S15]. HighLevel retries failed payments automatically on Stripe but publishes no schedule or rates [S16].
- **Automate:** Webhook, Email, SMS, Task (call after the 2nd failure), Wait/Branch (pause AI after N days) [A]. Model as a billing-status automation.

### 7.4 Refunds, trials, guarantees, disputes
- **Steps:** vendors sell 30-day money-back guarantees and $197 first-month trials [S30]; refund via payment processor; Stripe's Smart Disputes charges 30% of the amount you win [S25]. **Time:** [A] low.

### 7.5 Contractor and VA payouts
- **Trigger:** pay period; year-end.
- **Steps:** collect W-9 before the first payment [A]; pay via bank/transfer app [A]; Form 1099-NEC is required for payments made on or after 2026-01-01 when a payee reaches $2,000 (up from $600), furnished and filed by January 31 [S48]. VA benchmarks (staffing vendors): entry $3-$4.50/h, mid $4.50-$7.50/h; OnlineJobs.ph subscription $69-$99/month; managed-agency VAs $8-$15/h [S54]. Autocalls expects a VA at $500-$1,000/month once past 10 clients [S33].
- **Automate:** Task (pay run), Form (W-9), Email (reminders).

### 7.6 Bookkeeping and margin per client
- **Steps:** reconcile Stripe, wallet spend and tool costs; compute gross margin per client. Platform costs to include: HighLevel $97/$297/$497 [S10]; AI Employee $50/$97 per sub-account [S11]; voice engine plus LLM per minute [S11][S35]; Vapi $0.05/min hosting with typical all-in $0.082-$0.129/min at 1,000 min/month [S35]; Retell engine $0.055/min plus LLM, TTS and telephony, concurrency free to 20 [S35]; Twilio/A2P fees [S20]. **Automate:** Report.

---

## Stage 8. Internal operations

### 8.1 Hiring and contractor onboarding
- **Triggers seen in sources:** VA at 10+ clients [S30] or 10-30 clients [S33]; dedicated success manager at 30-100 clients and a small team at 100+ [S33]; hire "when you are turning away work you already know how to deliver" [S38]. In one case study, junior implementation contractors came in by client six [S36]. 49% of agencies in the AgencyAnalytics 2026 sample have 1-10 employees [S1].
- **Steps:** role scorecard -> post -> trial task -> access via role-based logins (never share the owner login) [A] -> SOP training -> first-week review. **Model as:** hiring pipeline + onboarding checklist.

### 8.2 SOP creation and upkeep
- **Trigger:** any task done twice. 92% of 7-8-figure agencies use project-management/time-tracking tools [S4]. SOPs are listed as part of onboarding tooling [S18]. **Automate:** AI drafts SOP from a screen recording or transcript [A]; Task for quarterly review.

### 8.3 Compliance register and checks

| Area | Rule | Source | What the workflow needs |
|---|---|---|---|
| AI voice in calls | FCC (2024-02-08): AI-generated voices are "artificial" under the TCPA; consent required first | [S39] | Do not AI-dial cold prospects; consent capture for any outbound AI |
| Telemarketing | Prior express written consent for artificial/prerecorded telemarketing; 8am-9pm local; National DNC; texts count as calls; no blanket B2B exemption | [S41] | DNC scrub, time-window guard, consent log |
| Consent standard | 11th Circuit (2025-01-24) vacated the FCC "one-to-one" consent rule; prior express written consent standard remains | [S40] | Keep signed consent records; some carriers still require 1:1 |
| Cold email | CAN-SPAM 7 rules, 10 business days to honor opt-out, up to $53,088 per email | [S46] | Footer, address, unsubscribe automation |
| Gmail/Yahoo bulk | SPF, DKIM, DMARC, one-click unsubscribe, spam rate under 0.10% | [S47] | Deliverability monitor |
| SMS | A2P 10DLC brand + campaign per client EIN; opt-in proof and opt-out language | [S19][S20][S49] | Per-client registration task (3.3) |
| Call recording | Federal one-party baseline; 11 all-party states (CA, DE, FL, IL, MD, MA, MT, NV, NH, PA, WA); for interstate calls follow the strictest rule | [S42] | Always announce recording in the greeting |
| AI + recording litigation | Taylor v. ConverseNow (N.D. Cal., 2025-08-11): CIPA wiretap claims proceeded against an AI call vendor that used caller data to improve its own services; advice: disclose recording and AI at call start, avoid using recordings for product improvement unless disclosed, audit | [S43] | Contract clause on data use; check platform terms |
| AI disclosure | Utah: disclose AI when asked; disclose at the start for services needing a state licence (fine up to $2,500 per violation); California SB 1001 requires clear disclosure of bots in commercial interactions; more states in 2026 | [S44][S64] | Disclosure line in every greeting |
| Law firms | ABA Formal Opinion 512 (2024-07-29): duties on competence, confidentiality, communication, supervision when using generative AI; may require client consent before inputting confidential information | [S45] snippet | Law-firm package with intake limits, no privileged detail captured without consent |

I did not verify state-level contractor licensing, HIPAA (not relevant to these niches), or the FCC consent-revocation rule changes for 2025-2026. Treat this table as a checklist to review with a lawyer, not legal advice.

### 8.4 Tool stack and cost tracking
Tools named in the sources, by job (all from vendor content unless noted):

| Job | Tools named |
|---|---|
| CRM / SaaS reselling | HighLevel ($97/$297/$497; SaaS mode only on $497) [S10]; Vendasta white-label [S28][S29] |
| Voice AI | HighLevel Voice AI [S11]; Retell [S35]; Vapi [S35]; Simple AI [S30]; ChatDash wrapper [S32]; Autocalls [S33]; Trillet [S34] |
| Cold email | Instantly [S7] |
| Proposals / e-sign | PandaDoc [S55] |
| Payments | Stripe (cards, ACH, Billing, Smart Retries) [S25][S24]; HighLevel also lists NMI, Authorize.net, Square in snippets [S65] |
| Booking | Google Calendar, Calendly [S30][S31] |
| SMS | HighLevel LC Phone, SimpleTexting [S31] |
| Reporting | AgencyAnalytics, Swydo (marketing-focused) [S1][S5] |
| Notes / AI | AI note-taker plus an LLM for report writing [S28] |
| Knowledge / comms | Notion hub, Voxer (consulting retainer) [S28] |

### 8.5 Vendor and platform change monitoring
- **Trigger:** vendor notice. Example: HighLevel stopped marking up carrier and A2P charges [S12]; Voice AI pricing differs by source and date [S11][S22][S23]. **Task:** quarterly re-price check against current vendor docs. **Automate:** Task, Email digest [A].

---

## KPIs agencies track (with benchmarks where sourced)

| KPI | Definition | Benchmark / note | Source |
|---|---|---|---|
| Reply rate (cold email) | Replies / delivered | avg 3.43%, top quartile 5.5%+ | [S7] |
| Meeting-booked rate | Meetings / emails | SMB 1.0-2.5% | [S9] |
| Cost per meeting (CAC proxy) | Spend / meetings | email $152.73; SMB target < $150; calling $2,777.78 | [S7] |
| Dials per meeting | Dials / meetings | about 370 | [S8] |
| Lead to close | Closed / qualified leads | 25-49% reported by 39% of agencies (secondary) | [S56] |
| Pitch win rate | Won / pitches | 22% average (secondary) | [S56] |
| Sales cycle | Days first touch to signature | "weeks" | [S3] |
| Pipeline coverage | Pipeline value / revenue target | most agencies hold up to 25% of revenue | [S3] |
| CAC | Sales + marketing spend / new clients | no niche benchmark found; compute from cost per meeting / close rate [A] | [S7] |
| MRR / ARR | Sum of monthly recurring fees | reference prices $149-$1,000/month (vendor) | [S30][S33][S31] |
| Gross margin | (Revenue - platform and contractor cost) / revenue | 78-85% at 10 clients (vendor claim) | [S33] |
| Logo churn | Clients lost / clients at start | retainer annual 18% (secondary); red flag > 20% | [S6][S5] |
| Revenue churn / NRR | MRR lost / start MRR; NRR incl. expansion | formulas | [S5] |
| Involuntary churn share | Failed-payment cancels / all cancels | 16-35% depending on source | [S26][S27] |
| Failed-payment recovery | Recovered / failed | Smart Retries about 51%; full stack 70% (vendor) | [S26] |
| Client lifetime value | Avg monthly revenue x avg lifespan | 43% of agencies: 2-5 years | [S5][S1] |
| Time to go-live | Paid to full go-live | 3-5 days for CRM-only (vendor); build takes hours; A2P about one week | [S18][S19][S30] |
| A2P approval time | Submit to approved | campaign vetting 3-7 business days typical (vendor) | [S20] |
| Hours per client per month | Delivery hours / active clients | 1-2 h | [S30] |
| Client outcomes | Calls handled, after-hours calls, appointments booked, revenue recovered, response time | answer rate 95%+, conversion 40-60%, transfer < 15% (vendor) | [S34][S61] |
| Payback | CAC / (monthly gross profit per client) | standard definition [A] | n/a |

---

## Gaps and caveats

- **No independent data on AI-receptionist agencies** (close rate, churn, CAC, hours). Everything niche-specific is from vendors or educators. Benchmarks borrowed from marketing agencies, SaaS and cold-outreach vendors are proxies.
- **Not accessed or not obtained:** Reddit (not used); Promethean Research's 2025 State of Digital Services (only a headline seen in search, no numbers); SPP.co (Service Provider Pro) benchmark report (search found only a case-study page); WordStream (HTTP 403), Twilio support (403), Justia 50-state survey (403), Indie Hackers (403), aibusiness.vc (429), HighLevel article 155000003670 (404 on fetch; only snippet seen); Breakcold templates (404 on fetch). YouTube/Skool agency-owner content was not reachable.
- **Conflicting figures:** HighLevel Voice AI cost differs between official docs ($0.045/min engine plus TTS and LLM) and third-party posts ($0.13 or $0.163/min all-in). Use the official page and re-check [S11]. GrowwStacks quotes both 1-2 h/month per client and 5-10 h/month at 10 clients [S30]. Recurly churn period is unclear [S27].
- **Snippet-only sources** (search-result text, page not read in full): [S45] ABA 512, [S52] BrightLocal, [S53] video outreach, [S54] VA rates, [S55] PandaDoc stats, [S57] pipeline templates, [S58] CPL, [S60] missed-call text-back, [S61] KPI targets, [S62] speed-to-lead, [S63] walk-in claims, [S64] California bot law, [S65] HighLevel payment processors. Re-verify before they appear in product copy.
- **Not researched:** sales tax on setup fees and SaaS, insurance (E&O/cyber), contract templates, per-state contractor-licence advertising rules, Canada.
- Dates: sources are mostly 2025-2026; ServiceTitan booking rates are June 2022 and Clio is the 2024 report.

---

## Sources

Type key: **P** = primary/official (platform docs, statute, regulator, court-summary by law firm), **S** = survey/benchmark, **V** = vendor/seller content (sells a tool, course or services), **X** = secondary aggregator or snippet only.

S1. AgencyAnalytics, 2026 Marketing Agency Benchmarks (n=494, Feb-Apr 2026). https://agencyanalytics.com/agency-benchmarks-2026 [S, V]
S2. AgencyAnalytics, 2025 benchmarks press page (220+ leaders). https://agencyanalytics.com/company/newsroom/2025-marketing-agency-benchmarks-report [S, V]
S3. SparkToro, State of Digital Agencies (n=612, Jan 2025). https://sparktoro.com/blog/the-state-of-digital-agencies-in-2024-client-referrals-drive-agency-new-business-but-is-it-enough-and-are-sales-pipelines-a-cause-for-concern [S]
S4. Predictable Profits, 2025 Agency Growth Benchmark (300+ 7-8 figure agencies; method undisclosed; coaching firm). https://predictableprofits.com/2025-agency-growth-benchmark-key-metrics-from-300-7-8-figure-agencies/ [S, V]
S5. Swydo, client churn KPIs (reporting-software vendor). https://www.swydo.com/?p=21556 [V]
S6. Agiled, client retention statistics (aggregator citing Focus Digital; vendor). https://agiled.app/statistics/client-retention-statistics [X, V]
S7. Instantly, Email Sequence Benchmarks 2026. https://instantly.ai/blog/email-sequence-benchmarks-2026-whats-a-good-open-rate-reply-rate-and-cost-per-meeting/ [V]
S8. Belkins, B2B cold calling benchmarks (175,000+ dials). https://belkins.io/blog/cold-calling-benchmarks [V]
S9. Cleverly, cold email benchmarks by industry. https://www.cleverly.co/blog/cold-email-benchmarks-by-industry [V]
S10. HighLevel, pricing page. https://www.gohighlevel.com/pricing [P, V]
S11. HighLevel help, AI Product Pricing. https://help.gohighlevel.com/support/solutions/articles/155000006652-ai-product-pricing [P]
S12. HighLevel help, Rebilling, Reselling and Wallets Explained. https://help.gohighlevel.com/support/solutions/articles/155000002095-rebilling-reselling-and-wallets-explained [P]
S13. HighLevel help, Getting started with the SaaS Configurator. https://help.gohighlevel.com/en/support/solutions/articles/155000008015-getting-started-with-the-saas-configurator [P]
S14. HighLevel help, A2P Campaign Registration step-by-step. https://help.gohighlevel.com/support/solutions/articles/155000004539-campaign-registration-step-by-step-guide-and-faqs [P]
S15. HighLevel changelog, pause sub-accounts when SaaS subscriptions fail. https://ideas.gohighlevel.com/changelog/pause-sub-accounts-automatically-when-saas-subscriptions-fail [P]
S16. HighLevel, Recover Failed Payments. https://www.gohighlevel.com/post/recover-failed-payments [P, V]
S17. Brandblast, HighLevel SaaS mode operations (vendor selling content to HL agencies). https://www.brandblast.com/blog/highlevel-saas-mode [V]
S18. ECOSIRE, GoHighLevel client onboarding automation (consultancy). https://ecosire.com/blog/gohighlevel-client-onboarding-automation [V]
S19. ECOSIRE, GoHighLevel A2P 10DLC guide. https://ecosire.com/blog/gohighlevel-a2p-10dlc-compliance-guide [V]
S20. GHL Experts, A2P 10DLC guide. https://www.ghlexperts.com/guides/gohighlevel-a2p-10dlc [V]
S21. Supplygem, GoHighLevel client onboarding checklist. https://supplygem.com/gohighlevel-client-onboarding-checklist/ [V]
S22. NetPartners Marketing, HighLevel Voice AI and Conversation AI pricing (HighLevel affiliate). https://netpartners.marketing/gohighlevel-voice-ai-conversation-ai-pricing-2026/ [V]
S23. BotPenguin, HighLevel AI pricing explained. https://botpenguin.com/blogs/gohighlevel-ai-pricing [V]
S24. Stripe docs, Automate payment retries / Smart Retries. https://docs.stripe.com/billing/revenue-recovery/smart-retries [P]
S25. Stripe, pricing. https://stripe.com/pricing [P]
S26. Churnkey (with Stripe), involuntary churn benchmarks. https://churnkey.co/blog/involuntary-churn-benchmarks [V]
S27. Recurly, churn rate benchmarks (July 2026). https://www.recurly.com/research/churn-rate-benchmarks [S, V]
S28. Vendasta, How to Sell AI Services ($999 assessment). https://www.vendasta.com/blog/how-to-sell-ai-services/ [V]
S29. Vendasta, home services solutions. https://www.vendasta.com/industry/home-services/ [V]
S30. GrowwStacks, How to sell AI receptionists to local businesses. https://growwstacks.com/blog/how-to-sell-ai-receptionists-to-local-businesses/ [V]
S31. GrowwStacks, "How I sold 87 AI receptionists in 30 days" (self-reported, unverified). https://growwstacks.com/blog/how-i-sold-87-ai-receptionists-in-30-days/ [V]
S32. GrowwStacks, voice AI agency client deployment playbook (promotes ChatDash). https://growwstacks.com/blog/voice-ai-agency-client-deployment-playbook [V]
S33. Autocalls, how to start an AI calling agency. https://autocalls.ai/article/how-to-start-ai-calling-agency [V]
S34. Trillet, monthly ROI reports for AI voice agent clients. https://trillet.ai/blogs/how-to-create-monthly-roi-reports-for-ai-voice-agent-clients [V]
S35. Retell AI QA https://retellai.com/features/ai-qa ; Retell pricing https://retellai.com/pricing ; Vapi pricing https://vapi.ai/pricing [P, V]
S36. MindStudio, AI automation business case studies (illustrative; platform vendor). https://www.mindstudio.ai/blog/start-ai-automation-business-case-studies [V]
S37. Moxo, starting an AI automation agency. https://www.moxo.com/blog/starting-ai-automation-agency [V]
S38. Husnain Bukhari (individual consultant), how to start an AI automation agency. https://www.husnainbukhari.com/blog/how-to-start-an-ai-automation-agency [V]
S39. Brownstein Hyatt Farber Schreck, FCC declares AI-generated calls subject to TCPA. https://www.bhfs.com/insight/fcc-declares-ai-generated-calls-subject-to-tcpa/ [P]
S40. Kelley Drye, Eleventh Circuit vacates TCPA one-to-one consent rule. https://www.kelleydrye.com/viewpoints/blogs/ad-law-access/eleventh-circuit-vacates-tcpa-11-consent-rule.md [P]
S41. Cornell LII, 47 CFR 64.1200. https://www.law.cornell.edu/cfr/text/47/64.1200 [P]
S42. Rev, phone call recording laws by state (Nov 2025; transcription vendor, secondary legal). https://www.rev.com/blog/phone-call-recording-laws-state [V, X]
S43. WSGR, Taylor v. ConverseNow CIPA ruling. https://www.wsgrdataadvisor.com/2025/09/u-s-federal-court-allows-cipa-class-action-against-ai-customer-service-provider-to-proceed/ [P]
S44. Orrick, Utah AI disclosure laws. https://www.orrick.com/en/Insights/2024/04/Utah-AI-Laws-Require-Consumer-Facing-Disclosures-Starting-May-1 [P]
S45. ABA Formal Opinion 512 coverage (snippet only). https://www.americanbar.org/groups/litigation/resources/newsletters/ethics-professionalism/generative-ai-lawyers-part-2-maintaining-confidentiality/ [P, X]
S46. FTC, CAN-SPAM compliance guide. https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business [P]
S47. Google, email sender guidelines (bulk senders). https://support.google.com/a/answer/81126 [P]
S48. IRS, instructions for Forms 1099-MISC and 1099-NEC. https://www.irs.gov/instructions/i1099mec [P]
S49. Twilio docs, A2P 10DLC. https://www.twilio.com/docs/messaging/compliance/a2p-10dlc [P]
S50. ServiceTitan, call booking rate data (June 2022). https://www.servicetitan.com/blog/data-call-booking-rates [P, V]
S51. Oklahoma Bar Journal, law firm responsiveness (cites Clio 2024 Legal Trends). https://www.okbar.org/lpt_articles/answering-the-call-why-responsiveness-is-critical-for-law-firm-success/ [S]
S52. BrightLocal, Local Consumer Review Survey 2026 (snippet only). https://www.brightlocal.com/research/local-consumer-review-survey/ [S, X]
S53. Prospeo, video cold email (snippet only). https://prospeo.io/s/video-cold-email [V, X]
S54. Stealth Agents, Philippines VA cost research 2026 (snippet only). https://stealthagents.com/research/cost-of-hiring-a-virtual-assistant-in-the-philippines-2026 [V, X]
S55. PandaDoc, proposal software claims (snippet only). https://pandadoc.com/sales-proposal-software [V, X]
S56. SHNO, client acquisition statistics for agencies (aggregator of AgencyAnalytics, SparkToro, R3, RSW). https://www.shno.co/marketing-statistics/client-acquisition-statistics-for-agencies [X]
S57. Breakcold, sales pipeline template for digital marketing agency (snippet only). https://www.breakcold.com/blog/sales-pipeline-template-for-digital-marketing-agency [V, X]
S58. Search Engine Land, Google Ads cost report 2025 (snippet only; page 403). https://searchengineland.com/google-ads-costs-keep-rising-but-conversion-rates-improved-in-2025-477927 [X]
S60. Supplygem, HighLevel missed-call text-back (snippet only). https://supplygem.com/gohighlevel-missed-call-text-back/ [V, X]
S61. MyAIFrontDesk, AI receptionist performance metrics (snippet only). https://www.myaifrontdesk.com/blogs/ai-receptionist-performance-metrics [V, X]
S62. PipelineOn, roofing lead response time (cites MIT/InsideSales study; snippet only). https://pipelineon.com/blog/roofing-lead-response-time/ [V, X]
S63. GrowwStacks / Smallest.ai walk-in guidance (snippet only). https://growwstacks.com/blog/sell-ai-receptionists-local-businesses/ [V, X]
S64. Perkins Coie, California SB 1001 bot disclosure (snippet only). https://perkinscoie.com/insights/update/i-am-robot-californias-new-law-requires-disclosure-use-bots [P, X]
S65. HighLevel help, SaaS plan creation, sales and onboarding (snippet only; page 404 on fetch). https://help.gohighlevel.com/en/support/solutions/articles/155000003670-guide-to-saas-plan-creation-sales-and-customer-onboarding [P, X]
