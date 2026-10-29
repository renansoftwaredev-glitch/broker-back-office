# AI staff by job role (internal)

Date: 2026-10-28. Status: **Approved 2026-10-28 (Renan): all prices and the §7 decisions are launch defaults; re-check after the first 5–10 clients.** Cost and time figures inside stay labelled [A]. Internal file: tool and vendor names are fine here, never in the client sheets.
Code checked: `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `origin/feat/automation-engine` at `9448112b` (merged, reviewed code only; the local R6d-2 work was ignored). Paths below are in that repo.

**Renan's ruling (2026-10-28, via the coordinator):** we sell everything the competitor sold, plus everything we can build. What is not in the code yet is **built to order** when a client buys it (§5). Client sheets list everything with no ready/not-ready split, and each carries one line: "Some workflows are built for your business after you sign; your proposal states the build time for each."

Labels, as in `docs/offers/pricing.md`: a linked figure is **sourced**; **[A]** is our assumption; **[computed]** is arithmetic on labelled inputs. People time is $50 an hour (pricing.md §2.4, approved decision 8).

Files: this README and seven client sheets: [job-and-estimate.md](job-and-estimate.md), [appointment.md](appointment.md), [membership.md](membership.md), [high-ticket-consult.md](high-ticket-consult.md), [hospitality-retail.md](hospitality-retail.md), [b2b-coaching.md](b2b-coaching.md), [property-management.md](property-management.md).

---

## 1. The offer in one paragraph

We sell office work by job title, the way a competitor's "$96k AI deal" sold four "agents" (Accountant, Finance Agent, Property Manager, Sales Agent at $4,000 build + $900 a month each, plus an "OS" at $8,000 + $2,400 a month: $96,000 in year one). We copy the packaging, not their features. Seven roles: the everyday **Front Desk, Sales Assistant, Billing Clerk and Office Manager**, and the custom, money-touching **Accountant, Finance Agent and Property Manager**. Each is 5–6 named workflows. The CRM and its automations are in every package (pricing.md §4, FR62), so a role charges only for work: the **build fee** pays for the done-for-you build (set up, write in the client's voice, test, switch on) and the **monthly fee** for running it (watch, fix, tune, a monthly report, the AI it uses). A role needs a package (Starter $497 or higher). Their "OS" is our package: the CRM is the command centre (client home, Results page, Agency HQ), the industry pack plus the client's details and saved replies is the knowledge layer, and the role fees pay for the running.

---

## 2. The roles

**S** = set up from an existing template. **H** = heavier, custom build; every built-to-order workflow is H. REF numbers are the same on every sheet; wording changes by business type (§2.6). "BTO" = needs a built-to-order part from §5 first.

### 2.1 Proof: building blocks that exist in the code

Any client can add any pack's template from the gallery, switched off, except the funding and credit-repair ones (`src/lib/automation/gallery.ts`, `galleryFor`). Live modules: `crm`, `automations`, `inbox`, `calendar`, `billing` (`src/lib/proposals/modules.ts`); core in every plan: crm, automations, inbox, calendar (`src/lib/plans/setup.ts`, `CORE_MODULE_KEYS`). `modules.ts` still marks `campaigns` as planned, but the reminder, follow-up and review templates run on the live engine, and the win-back page's `campaigns` module is in every plan's defaults (`INCLUDED` in `setup.ts`). No custom objects exist in `src` or `supabase/migrations` (searched 2026-10-28).

| Block | What it is | Proof |
|---|---|---|
| P1 Inbox | One thread per contact: texts, emails sent, calls, voicemails, notes. No inbound email | `src/app/(app)/clients/[clientId]/conversations/page.tsx`; `src/lib/conversations/inbox.ts`; channels in `src/lib/conversations/words.ts`; `docs/superpowers/specs/2026-10-16-conversations-design.md` |
| P2 AI text replies | Suggest reply; Auto-pilot answers texts only while open, hands over on "a person", money words, 3 a day per thread, unsure | `src/lib/conversations/suggest.ts`, `autopilot.ts`, `autopilot-rules.ts` (`UNLOCK_AT = 20`, `AUTO_PER_DAY = 3`); `settings/ai-replies` |
| P3 Missed call | Text, email after 20 min, alert + call-back task | `packs/shared/workflows.json` `missed_call_text_back`; `call.missed` (`src/lib/automation/catalog.ts`) |
| P4 New lead | Deal, tag, alert, call task, email + text reply, chasers | shared `speed_to_lead` (law-firm overlay has its own); `lead.received` (`src/lib/connectors/webhooks/spec.ts`, inbound webhook from the client's own forms) |
| P5 Booking | Personal and round-robin booking pages, groups, one-time links, confirm/cancel/reschedule; reminders −3 d, −1 d, −2 h | `src/app/(public)/b/...`; `src/lib/calendars/words.ts` (`hasBookingPage`, `bookingSoon`); shared `appointment_reminders` |
| P6 No-show | Text after 1 h, call tasks, email, booking-link text | shared `no_show_rebook` |
| P7 After hours | Owner's greeting + voicemail; transcripts with "Wanted / Agreed / Next step" summary (per-number switch, client's Twilio pays $0.024/min); hours and closed days; texts only 09:00–20:00 | `src/lib/connectors/twilio/voice.ts`; `src/lib/calls/transcripts.ts`, `words.ts`; `src/lib/conversations/hours.ts`; `supabase/migrations/20261011050735_send_gate.sql` |
| P8 Pipeline | Pack pipelines; deal not moved 1–365 days; deal entered a stage | `packs/base/*.json`, `packs/overlays/*.json`; `opportunity.stale`, `opportunity.stage_entered` (`catalog.ts`) |
| P9 Estimates | Accept or decline online; acceptance makes the invoice; 90-day follow-up; call task when opened | `src/lib/payments/estimates.ts`; `src/app/(public)/e/[token]/`; shared `estimate_follow_up`, `estimate_viewed_nudge` |
| P10 E-sign | Templates, send to sign with reminders, bulk send, signed/declined triggers | `signing.send`, `document.*` (`catalog.ts`); `src/app/(app)/clients/[clientId]/documents/`; `src/app/(public)/s/[token]/` |
| P11 Stage messages | Text or email when a deal enters a stage | `opportunity.stage_entered`; roofing `storm_check_in`, law-firm `conflict_check_notice` |
| P12 Lost-deal win-back | 30/60/90 days by lost reason | job-estimate `win_back_lost` |
| P13 Win-back page | Email consented past customers; the rest a call list | `src/app/(app)/clients/[clientId]/win-back/page.tsx`; shared `winback_2` |
| P14 Referral ask | Job: text 14 days after paid, email 14 days later. Consult: text at the referral stage, email 14 days later | job-estimate and consult `referral_ask` |
| P15 Nurture | 6 monthly emails; tag-started | b2b `lead_nurture` |
| P16 Next visit, late cancel | Rebook text 2 days after a visit; alert on a cancel under 2 days ahead | appointment `second_visit_rebook`, `late_cancel_refill` |
| P17 Members | Welcome series; lapsed win-back; cancellation-save and onboarding pipelines | membership `member_welcome`, `win_back_lapsed`, pipelines |
| P18 Job money | Deposit link when won; pay link when done | job-estimate `deposit_on_won`, `payment_link_on_complete`; `src/lib/payments/deposit-caps.ts` |
| P19 Invoices | Invoices, payment links, pay pages; Stripe and Authorize.net only | `src/app/(app)/clients/[clientId]/invoices/page.tsx`; `src/app/(public)/i/[token]`, `pay/[token]`; `src/lib/payments/capabilities.ts` |
| P20 Due and past due | Email −3 days and on the day; past-due texts day 0, 6, 13, call task + alert ~day 30, alert at once at $500+ | shared `invoice_reminders`, `invoice_chaser` |
| P21 Plans | Installments (up to 24, optional deposit), repeating invoices, subscriptions (Stripe), pre-charge reminder, yearly notice, plan change | `src/lib/payments/schedule.ts`, `subscriptions.ts`; shared `subscription_reminder`, `renewal_notice_annual`, `plan_change` |
| P22 Failed payment | Email, card retry, text, call task; bank-refusal path | shared `failed_payment`, `payment_recovered`; `payment.retry` |
| P23 Receipt | Email when paid | shared `payment_receipt` |
| P24 Tasks and summary | Tasks with due times; owners' email at 07:00 | `src/app/(app)/tasks/`; `src/lib/actions/tasks.ts`; shared `daily_digest` |
| P25 Stage checklists | A stage's to-do list as tasks; written into the client's pack (no settings screen) | `add_stage_checklist`; `src/lib/checklists.ts`; `src/components/checklist-button.tsx` |
| P26 Key dates | Deal not moved N days (max 365); waits on appointment start or invoice due; recurring; fixed dates; subscription renewal notice. No date-field trigger | hvac `seasonal_tune_up`; waits in `src/lib/automation/definition.ts` |
| P27 Review request | Text (24 h or 72 h split), email 72 h later | `review_request` in each base pack; `business.review_link` (`src/lib/automation/placeholders.ts`) |
| P28 Review replies | AI draft → approval → posted on Google; low-star alert | shared `review_reply`, `low_star_review_alert`; `src/lib/connectors/google/spec.ts`; reviews page |
| P29 Team alerts | Task, email or in-app; no texts to the team | shared `reply_alert`; `internal_notice` (`NOTICE_CHANNELS`) |
| P30 Event-day staff reminder | Wait to before the booking, tell the team | `appointment.booked` + wait `record` + `internal_notice` |
| P31 Monthly report | Results page and monthly email; time given back is an [A] estimate | `src/app/(app)/clients/[clientId]/results/`; `src/lib/results/month.ts`, `minutes.ts` |
| P32 AI sorting | Sort a message or review into labels and tag the contact | `ai_classify` (`catalog.ts`) |
| P33 No card numbers in messages | Card numbers and SSNs are blocked from every message | `hasCardNumber` (`src/lib/automation/content.ts`) |

### 2.2 Everyday roles

| REF | Front Desk | Tier | Blocks | REF | Sales Assistant | Tier | Blocks |
|---|---|---|---|---|---|---|---|
| FD-1 | Inbox with AI replies: texts, calls, emails in and out, web chat, Facebook and Instagram | H | P1, P2 + BTO B3, B4, B5 | SA-1 | Pipeline + stalled-deal tasks | H | P8 (+ B18 for job sheet's field-service sync) |
| FD-2 | Missed-call text-back | S | P3 | SA-2 | Quote / estimate follow-up | S | P9 |
| FD-3 | New-lead reply and forms | H | P4 + BTO B6 | SA-3 | Quotes accepted, agreements signed online | H | P9, P10 |
| FD-4 | Booking and reminders (one person, team; classes and service menus) | S | P5 (+ BTO B7 on the appointment and membership sheets) | SA-4 | Milestone messages | H | P11 |
| FD-5 | No-show rebook | S | P6 | SA-5 | Win-back / nurture (hospitality: point-of-sale regulars, H) | S | P12, P13, P15, P17 (+ BTO B18, B9 hospitality) |
| FD-6 | AI receptionist, day and night | H | P7 + BTO B1, B2 | SA-6 | Referral / welcome / nurture / next visit | S | P14, P15, P16, P17 |

| REF | Billing Clerk | Tier | Blocks | REF | Office Manager | Tier | Blocks |
|---|---|---|---|---|---|---|---|
| BC-1 | Invoices, pay links or deposit | S | P18, P19 (+ BTO B19 if the client's processor is Square, PayPal or NMI) | OM-1 | Tasks + daily summary | S | P24 |
| BC-2 | Due-date or pre-charge reminders | S | P20, P21 | OM-2 | Stage checklists | H | P25 |
| BC-3 | Past-due chaser | S | P20 | OM-3 | Key-date reminders (birthdays, contract and warranty dates) | H | P26 + BTO B9 (membership: + B18 gym software) |
| BC-4 | Payment plans, memberships, retainers, rent | H | P21 | OM-4 | Review requests | S | P27 |
| BC-5 | Failed-payment recovery, job-done link or balance invoice | S | P18, P19, P22 | OM-5 | Review replies + low-star alerts | S | P28 |
| BC-6 | Receipt when paid | S | P23 | OM-6 | Team alerts in the app, by email or by text | S | P29 + BTO B8 |

### 2.3 Custom roles (all H, all built to order)

| REF | Accountant | Blocks | REF | Finance Agent | Blocks | REF | Property Manager | Blocks |
|---|---|---|---|---|---|---|---|---|
| AC-1 | Card spend matched to receipts; gaps chased | B11, B12, B14, B8 | FA-1 | Monday cash and loan summary | B11, B15, B10 | PM-1 | Resident requests sorted, urgent repairs alerted | P1, P32, B10, B8 |
| AC-2 | Supplier invoices read, coded, routed for approval | B11, B12, B13 | FA-2 | Spend against budget per job or project | B11, B15 | PM-2 | Maintenance jobs to fixed, with hours and cost | P8, P11, B20, B10 |
| AC-3 | Customer payments (rent, dues, retainers) matched | B11, B14 | FA-3 | Monthly and quarterly reports, covenant checks | B11, B15 | PM-3 | Answers drafted from the files, approved before sending | P2 approval, B16 |
| AC-4 | Supplier statements checked against the books | B11, B12, B14 | FA-4 | Every deadline with reminders | B9, B10 | PM-4 | Payment check before approval | B12, B13, B20 |
| AC-5 | Weekly bank reconciliation | B11, B14 | FA-5 | One register of companies, loans, advisers | B10 | PM-5 | Lease and tenant schedules | B9, B10 |
| | | | FA-6 | Lead source to paid revenue | B17, B11 | PM-6 | Move-in and move-out checklists | P25, B10 |

### 2.4 Our hours per role [A]

Basis [A]: S 1.5 h, H 4 h, the voice receptionist 6 h per client (the approved $497 receptionist setup's 6 h, pricing.md §5), 2 h per role for kickoff, test and training, Billing +1 h for the card processor. Custom-role hours are per client once the §5 parts exist; the first client's §5 build is separate (§5).

| Role | Build hours | Build cost | Monthly hours | AI a month [A] |
|---|---|---|---|---|
| Front Desk | 3 × 1.5 + 2 × 4 + 6 + 2 = **20.5** | $1,025 | 3 | $34 typical (~1,150 replies and summaries × $0.006 + ~800 receptionist minutes × $0.03, pricing.md §2.3); $75 at the AI Pro caps |
| Sales Assistant | 3 × 1.5 + 3 × 4 + 2 = **18.5** (hospitality 21) | $925 | 2 | $2 |
| Billing Clerk | 5 × 1.5 + 4 + 3 = **14.5** | $725 | 1.5 | $0 |
| Office Manager | 4 × 1.5 + 2 × 4 + 2 = **16** | $800 | 2 | $2 |
| Accountant | connect and map 4, AC-1 6, AC-2 8, AC-3 6, AC-4 6, AC-5 6, accountant sign-off and two-week side-by-side run 10, overhead 3 = **49** | $2,450 | 6 (weekly reconciliation review ~4.3, report and tuning) | $10 (~250 documents read at ~$0.013 each [A], plus matching) |
| Finance Agent | connect and map 4, FA-1 5, FA-2 7, FA-3 10, FA-4 5, FA-5 6, FA-6 5, review with owner and accountant 4, overhead 3 = **49** | $2,450 | 5 | $5 |
| Property Manager | units and residents 6, PM-1 5, PM-2 8, PM-3 8, PM-4 6, PM-5 5, PM-6 4, overhead 3 = **45** | $2,250 | 6 | $10 |

### 2.5 AI tier each role needs

Front Desk, Office Manager, Accountant, Finance Agent and Property Manager need AI Plus (in every package). Front Desk on Starter gets AI Pro's caps (5,000 replies, 1,500 receptionist minutes) at no charge (decision 7).

### 2.6 Wording by business type

| REF | Job and estimate | Appointment | Membership | High-ticket consult | Hospitality and retail | B2B and coaching | Property |
|---|---|---|---|---|---|---|---|
| FD-1…6 | P1–P7 + B1–B6 | same; FD-4 + B7 service menu | same; FD-4 + B7 classes | same; FD-3 law intake | same | same | same; FD-3 rental applications (B6) |
| SA-1 | P8 + B18 field-service sync | P8 `new_client` | P8 `acquisition` | P8 `intake` | P8 `special_orders` | P8 b2b `sales` | — |
| SA-2 | P9 | P9 | P9 | P9 | P9 | P9 | — |
| SA-3 | P9 + P10 | P9 + P10 | P10 | P10 | P9 + P10 | P10 | — |
| SA-4 | P11 | P11 | P8 + P11 `cancellation_save` | P11 | P11 | P11 | — |
| SA-5 | P12 | P13 | P17 | P15 | B18 + B9 + P13 (H) | P13 | — |
| SA-6 | P14 | P16 | P17 | P14 | P15 | P15 | — |
| BC-1…6 | P18 deposit, P20, P21 + P22, P18 job-done link, P23 | P19–P23 | P19, P21, P20, P21, P22, P23 | P19–P23 | P18 (re-pointed), P20, P21, P19, P23 | P19–P23 | P21 repeating rent invoices, P20, P21, P22, P23 |
| OM-1…6 | P24, P25, P26 + B9, P27, P28, P29 + B8 | same; OM-6 + P16 | same; OM-3 B18 attendance | same; OM-3 deadlines entered | same; OM-3 P30 + B9 | same | — |
| AC, FA | as §2.3 | as §2.3 | as §2.3 | as §2.3 | as §2.3 | as §2.3 | as §2.3; FA-6 listing sources to leases |

Delivery notes: review requests need the client's review link; review replies need Google connected and the owner's switch; card retries and subscriptions need Stripe until B19; win-back email only to marketing-consented contacts; law firms bill earned fees only and keep AI on suggest-only until the firm signs off (decision 10).

---

## 3. Prices and margins [A]

Hosting and the package's AI tier are in the package cost (pricing.md §2.7). A role adds people time, its extra AI and the card fee on its monthly price (2.9% + 30¢). Build margins exclude card fees, as §0 does for setup fees.

| Role | Build price | Build margin | Monthly price | Monthly cost (people + AI + card fee) | Monthly margin |
|---|---|---|---|---|---|
| Front Desk | **$1,997** | 49% | **$497** | $150 + $34 + $14.71 = $198.71 | 60% (52% at the AI Pro caps) |
| Sales Assistant | **$1,997** | 54% (hospitality 47%) | **$297** | $100 + $2 + $8.91 = $110.91 | 63% |
| Billing Clerk | **$1,497** | 52% | **$197** | $75 + $0 + $6.01 = $81.01 | 59% |
| Office Manager | **$1,497** | 47% | **$297** | $100 + $2 + $8.91 = $110.91 | 63% |
| Accountant | **$4,997** | 51% | **$897** | $300 + $10 + $26.31 = $336.31 | 63% |
| Finance Agent | **$4,997** | 51% | **$897** | $250 + $5 + $26.31 = $281.31 | 69% |
| Property Manager | **$4,497** | 50% | **$897** | $300 + $10 + $26.31 = $336.31 | 63% |

**Bundles** (one kickoff, one test and one report; accounting connected and mapped once):

| Bundle | Roles | Build | One by one | Our build cost | Margin | Monthly | One by one | Our monthly cost | Margin |
|---|---|---|---|---|---|---|---|---|---|
| **Core office** | FD, SA, BC, OM | **$5,997** | $6,988 | 64.5 h = $3,225 | 46% | **$1,097** | $1,288 | 7.5 h $375 + AI $38 + $32.11 = $445.11 | 59% |
| **Back office** | AC, FA | **$8,497** | $9,994 | 91 h = $4,550 | 46% | **$1,497** | $1,794 | 10 h $500 + AI $15 + $43.71 = $558.71 | 63% |
| **Whole office** | all six | **$14,997** | $16,982 | 153.5 h = $7,675 | 49% | **$2,497** | $3,082 | 17 h $850 + AI $53 + $72.71 = $975.71 | 61% |
| **Property office** | PM, FD, BC, AC, FA | **$14,997** | $17,985 | 165 h = $8,250 | 45% | **$2,697** | $3,385 | 20 h $1,000 + AI $59 + $78.51 = $1,137.51 | 58% |

**Standalone or package:** every role **needs a package** (Starter or higher); any single role may be added. Reason: each role runs on the CRM, inbox, calendar and invoices the package pays for, so the role fee pays only for work and nothing is charged twice.

**By business type** (§7.1 setup tiers as the guide). Monthly prices are the same everywhere. The custom roles cost the same everywhere.

| Build tier | Types | FD | SA | BC | OM | Core office | Whole office | Margins |
|---|---|---|---|---|---|---|---|---|
| Ready and base | HVAC, plumbing, roofing, law firm; auto repair, veterinary, gym, boutique studio, restaurant, coach, consultant, marketing agency, insurance, real-estate team; pet groomers, home-visit services, property managers [A: not in §7.1, priced as base] | $1,997 | $1,997 | $1,497 | $1,497 | $5,997 | $14,997 | as above |
| Light | cleaning, salon and barber, retail, martial arts | $1,497 | $1,497 | $997 | $997 | $4,497 | $13,497 | FD 17 h 43%, SA 14 h 53%, BC 11 h 45%, OM 12 h 40%; core 49 h 46% |
| Heavy compliance | solar, mortgage | $2,997 | $2,997 | $2,497 | $2,497 | $8,997 | $17,997 | +8 h compliance review per role; core 96.5 h 46% |
| Healthcare | dental, med spa, chiropractic and PT | not sold | | | | | | until the HIPAA cell and counsel (§11 decision 6, FR78) |

Light types often fail the §7.1 fit rule (§11 decision 5): lead them with one everyday role; sell Accountant and Finance Agent there only to multi-location owners [A].

---

## 4. Rules for every role that touches money (Billing Clerk, Accountant, Finance Agent, Property Manager)

1. **A person approves every payment and every ledger posting.** Postings wait in an approval queue (B13) that names the approver and keeps a log. Nothing posts without it.
2. **The system never moves money on its own.** It pays no supplier, makes no transfer or payout, and holds no client money. A person pays from their own bank or accounting tool after approving. Customer card charges happen only on invoices or plans the client set up and the customer agreed to, through the client's own processor; the automatic card retry (BC-5, `payment.retry`) is switched on only if the client chooses it at setup (decision 5).
3. **No accounting or tax advice.** Coding rules, matching rules and report definitions come from the client and its accountant; **the client's accountant signs off the setup** before switch-on, and the sign-off is kept. Covenant checks and reports are arithmetic on the client's own books, labelled as such. Tax dates are the ones the accountant gives us.
4. **Accounting access is read-only until the client approves write access** in writing; write access then covers only postings that passed the approval queue.
5. **Unchanged rules:** healthcare is not sold (FR78); funding is offered only to a client's business with its consent and never by text, and never on these sheets: the Finance Agent never suggests loans, lenders or funding; credit repair stays on hold. Card numbers never go into a message (P33).
6. **Property:** AI drafts to prospects and residents use wording the client approved; AI makes no screening, approval or rent decision; rent reminders and late notices follow the client's state rules as its lawyer approves them (add to the lawyer packet).

---

## 5. Built to order

When a client buys a workflow that needs one of these parts, we build the part, then the client's workflow. **The first client's build becomes a reusable template:** later clients pay only the per-client hours in §2.4, so later builds cost us less. Proposed [A] (decision 4): Trifecta carries each first build as platform work, as §11 decision 13 does for new overlays, and the buying client waits the weeks shown, stated in its proposal.

| Part | What we must build | First build [A] | Weeks [A] | Roadmap row or task | Used by |
|---|---|---|---|---|---|
| B1 Voice receptionist | Call audio to our server, speech-to-text, text-to-speech, booking, message and transfer tools, scripts, minute caps, recording notice | 160 h | 6–8 | ROADMAP #3 (receptionist; flagship 3); `ai_agents`; parity G2 | FD-6 |
| B2 AI texts after hours | A setting that lets AI answer while closed (texts still held 20:00–09:00 by the send gate) | 6 h | under 1 | change to Ruling EN358 | FD-6 |
| B3 Inbound email | Inbound address per client, threading into the inbox, AI email replies | 30 h | 2 | ROADMAP #3 (conversations spec "Later"); parity E4 | FD-1, AC-2 (invoices by email) |
| B4 Web chat | Website widget, offline capture, AI replies | 40 h | 2–3 | ROADMAP #3 (web chat, R5); parity E9 | FD-1 |
| B5 Facebook and Instagram | Meta app and app review, page connection, 24-hour window rules | 40 h | 3–5 (Meta review [A]) | ROADMAP #3 later; parity E6 | FD-1 |
| B6 Forms and surveys | Form builder: intake, quote, consent, application forms; spam protection | 80 h | 3–4 | ROADMAP #7; `website_forms`; parity K4, K7 | FD-3 |
| B7 Class and service-menu booking | Seats per slot, class roster, service pick first | 40 h | 2–3 | ROADMAP #8, Task R5c-2; parity D3, D5 | FD-4 |
| B8 Team text alerts | Text channel for `internal_notice`, staff consent and opt-out | 10 h | 1 | ROADMAP #11 (push alerts with the app later) | OM-6, AC-1, PM-1 |
| B9 Date-field triggers | "A date field is N days away or passed" on contacts, deals and records | 20 h | 1–2 | ROADMAP #4 trigger list (parity H2) | OM-3, FA-4, PM-5, SA-5 hospitality |
| B10 Custom records | Units, leases, companies, loans, policies, advisers, linked to contacts | 60 h | 3 | ROADMAP #4 (custom objects); parity C1–C5 | FA-1, FA-4, FA-5, PM-1/2/5/6 |
| B11 Accounting connector | QuickBooks Online (60 h) and Xero (40 h): accounts, bank lines, bills, invoices, payments; read-only first; check each vendor's app review and API fees before building (unverified) | 100 h | 3–4 each | Task 54; ROADMAP #10 | AC-1…5, FA-1…3, FA-6 |
| B12 Document reading | Read receipts, supplier invoices, statements and leases (email, upload or texted photo) into fields, with a review screen for doubtful fields | 40 h | 2–3 | none yet | AC-1, AC-2, AC-4, PM-4 |
| B13 Approval queue | Every posting and payment waits for a named person; log of who approved what | 24 h | 1–2 | none yet (extends engine Task 32's approval step) | AC-2, PM-4, every posting |
| B14 Matching and reconciliation | Rules plus AI suggestions to match receipts, income, statements and bank lines; exception list | 50 h | 2–3 | none yet (after Task 54) | AC-1, AC-3, AC-4, AC-5 |
| B15 Finance reports | Weekly cash and loan summary, budget against actual per job, monthly and quarterly pack, covenant ratios | 50 h | 2–3 | none yet (after Task 54) | FA-1, FA-2, FA-3 |
| B16 Answers from the files | Store the client's leases, rules and notices; AI drafts answers from them for approval | 40 h | 2–3 | none yet (nearest ROADMAP 2b) | PM-3 |
| B17 Lead source to revenue | Lead source carried to booked job, signed lease and paid invoice | 40 h | 2–3 | ROADMAP #6 (flagship 2); `attribution` | FA-6 |
| B18 Software connections | Field service (Jobber, Housecall Pro, ServiceTitan), point of sale (Square, Clover, Shopify, Toast), gym (ABC, Mindbody), door access; priced by the approved connection add-on ($497 + $97, $197 gated) | 30–60 h each | 2–4 each (partner-gated longer) | ROADMAP #10; `integrations` | SA-1 job, SA-5 hospitality, OM-3 membership |
| B19 More card processors | Square, PayPal, NMI (30 h each). LawPay and trust accounts only after counsel (gap G3), not on any sheet | 90 h | 2 each | Tasks 39, 40, 42 (LawPay Task 44) | BC-1…6 |
| B20 Work-order template | Maintenance job with unit, vendor, hours, cost and approved amount | 16 h | 1 | none yet (uses B10) | PM-2, PM-4 |
| **Total if every part is built** | | **about 936 h ≈ $46,800** [computed], plus 30–60 h per connection | | | |

Payback [computed]: the money parts B11–B16 are 304 h ($15,200); each back-office sale keeps $3,947 over our build cost, so about 4 back-office sales repay them.

---

## 6. Comparisons

**Against the competitor** (their table, as Renan described it):

| | Competitor | Ours [A] | Ours vs theirs [computed] |
|---|---|---|---|
| Accountant | $4,000 + $900/mo | $4,997 + $897 | build 25% more, monthly the same |
| Finance Agent | $4,000 + $900 | $4,997 + $897 | build 25% more, monthly the same |
| Property Manager | $4,000 + $900 | $4,497 + $897 | build 12% more, monthly the same |
| Sales | $4,000 + $900 | $1,997 + $297 | build 50% less, monthly 67% less |
| Their four agents, first year | $16,000 + 12 × $3,600 = $59,200 | AC + FA + PM + SA: $16,488 + 12 × $2,988 = $52,344 | 12% less |
| With their OS / our Starter (ready pack, $497 setup) | $24,000 + 12 × $6,000 = $96,000 | Whole office: $15,494 + 12 × $2,994 = $51,422 | 46% less |
| Property: their four + OS / our property office + Starter ($997 base setup) | $96,000 | $15,994 + 12 × $3,194 = $54,322 | 43% less |
| Front Desk, Billing, Office Manager | not sold by them | $1,997 + $497; $1,497 + $197; $1,497 + $297 | |

The client also pays its own Twilio (about $31 a month for a 5-truck shop [A], §2.6) and card processor.

**Against a part-time hire** (wage only; payroll taxes, benefits, hiring, training and cover are left out because no sourced figure was checked). 20 hours a week [A] = 86.7 hours a month. BLS Occupational Outlook Handbook, May 2025 medians, read 2026-10-28. Internal only: client copy must not say a role replaces a person (starter sales kit "never say").

| Role | Closest BLS job | Median | 20 h a week | Our monthly |
|---|---|---|---|---|
| Front Desk | [Receptionists](https://www.bls.gov/ooh/office-and-administrative-support/receptionists.htm) | $18.27/h | $1,583 | $497 |
| Sales Assistant | [Customer service representatives](https://www.bls.gov/ooh/office-and-administrative-support/customer-service-representatives.htm) [A: closest] | $21.53/h | $1,866 | $297 |
| Billing Clerk | [Billing and posting clerks](https://www.bls.gov/ooh/office-and-administrative-support/financial-clerks.htm), $48,500 ÷ 2,080 h | $23.32/h [computed] | $2,021 | $197 |
| Office Manager | [Secretaries and administrative assistants](https://www.bls.gov/ooh/office-and-administrative-support/secretaries-and-administrative-assistants.htm) | $23.23/h | $2,013 | $297 |
| Accountant | [Bookkeeping, accounting and auditing clerks](https://www.bls.gov/ooh/office-and-administrative-support/bookkeeping-accounting-and-auditing-clerks.htm) | $24.36/h | $2,111 | $897 |
| Finance Agent | [Accountants and auditors](https://www.bls.gov/ooh/business-and-financial/accountants-and-auditors.htm) [A: closest] | $40.23/h | $3,487 | $897 |
| Property Manager | [Property, real estate and community association managers](https://www.bls.gov/ooh/management/property-real-estate-and-community-association-managers.htm) | $33.65/h | $2,916 | $897 |

**Against our own add-ons** (pricing.md §0): automations care $197 + builds $997–$2,997 is for option C clients (roles are option A only); reviews services-only $147 + $297 sits under Office Manager's $297 for six workflows; reactivation runs ($147, in Complete) overlap SA-5; lead-to-paid tracking ($147 + $397, in Growth) overlaps FA-6; the AI receptionist (in the AI tier + $497 setup) is now inside Front Desk's build; extra work is $125 an hour, role builds come to $94–$108 an hour [computed]; package included hours stay for changes.

---

## 7. Decisions (approved by Renan 2026-10-28 as launch defaults, with each recommendation taken)

1. **Everyday roles:** Front Desk $1,997 + $497 (now with the voice receptionist), Sales Assistant $1,997 + $297, Billing Clerk $1,497 + $197, Office Manager $1,497 + $297.
2. **Custom roles:** Accountant $4,997 + $897, Finance Agent $4,997 + $897, Property Manager $4,497 + $897.
3. **Bundles:** core office $5,997 + $1,097; back office $8,497 + $1,497; whole office $14,997 + $2,497; property office $14,997 + $2,697.
4. **First builds:** Trifecta carries them (about 936 h, $46,800, if every part is built; plus connections), with no first-client surcharge; the first buyer waits the stated weeks. Recommended: yes, and build in the order clients buy.
5. **Card retries and subscription charges** are switched on only if the client chooses, so "never moves money on its own" holds. Recommended: yes.
6. **Package required;** any single role may be added. Names: Front Desk, Sales Assistant, Billing Clerk, Office Manager, Accountant, Finance Agent, Property Manager.
7. **Front Desk on Starter includes AI Pro's caps** (gives away the $47 upgrade; worst case $75 a month in AI). Recommended: yes.
8. **By type:** light −$500 and heavy +$1,000 per everyday role; custom roles and monthly prices the same everywhere.
9. **Overlaps:** do not also sell reactivation runs with the Sales Assistant, or lead-to-paid tracking with the Finance Agent.
10. **Law firms:** AI stays on suggest-only until the firm signs off; trust accounting (LawPay) is not offered until counsel.
11. **Property management:** a new pack (no overlay exists), priced at the base setup tier; Fair Housing wording and state late-notice rules go into the lawyer packet.

---

## 8. Suggested rows for pricing.md §0 (not edited there)

| Item | Monthly (per location) | Setup / one-time | Our cost / month | Margin | Basis |
|---|---|---|---|---|---|
| **AI staff roles** (done for you, need a package): Front Desk · Sales Assistant · Billing Clerk · Office Manager · Accountant · Finance Agent · Property Manager | $497 · $297 · $197 · $297 · $897 · $897 · $897 | build $1,997 · $1,997 · $1,497 · $1,497 · $4,997 · $4,997 · $4,497 (everyday roles: light −$500, heavy compliance +$1,000) | $199 · $111 · $81 · $111 · $336 · $281 · $336 | 60% · 63% · 59% · 63% · 63% · 69% · 63%; builds 47–54% | [A] `docs/offers/ai-staff/README.md` |
| **Role bundles**: core office · back office · whole office · property office | $1,097 · $1,497 · $2,497 · $2,697 | build $5,997 · $8,497 · $14,997 · $14,997 | $445 · $559 · $976 · $1,138 | 59% · 63% · 61% · 58%; builds 45–49% | [A] same |
