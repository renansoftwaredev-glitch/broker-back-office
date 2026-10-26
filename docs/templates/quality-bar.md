# Quality bar for workflow templates

Every workflow template a pack installs (the shared ones in `packs/shared/workflows.json` and each pack's own) must meet this bar. The test
`tests/unit/packs/template-quality.test.ts` checks every rule marked **checked**. A rule marked **by hand** is for the person who writes or
reviews a template.

The evidence behind each rule is in the template research (engine ledger, `template-research.md`, 2026-10-15). Its source ids (S1 to S91)
are the ones used below. Each wait's own source is in `packs/template-sources.json`.

## What the engine already does (so templates need not)

- Texts go only from 09:00 to 20:00 in the contact's time zone, and from 12:00 on Sundays. Owners can narrow the window, never widen it.
- At most 3 marketing texts and 5 texts in all per contact per day.
- A text needs consent for its purpose. STOP and other opt-out words end texting at once.
- The first text gets the business name and "Reply STOP to opt out." when it lacks them.
- Card numbers, social security numbers, Reg Z credit terms in marketing and promises of revenue are blocked when a message is sent.
- Marketing email gets an unsubscribe link and one-click unsubscribe headers. **It does not get a postal address.**
- A missed-call workflow sends one text, before any wait.
- The engine cannot text the team. Team alerts go by task, email and the in-app alert.

## The rules

Each rule says what a template must do, how the test checks it, and why.

### Messages and consent

- **Q3 Purpose (checked).** Every message says whether it is marketing or transactional, and the purpose fits the template's type.
  Marketing: review requests, estimate follow-up, nurture, win-back, reactivation, referral asks. Transactional: reminders,
  confirmations, receipts, invoice and failed-payment notices, status messages, replies to a person's own request. A message that mixes
  the two is marketing. Why: the federal telemarketing rules (47 CFR 64.1200, S15) and CAN-SPAM (S89) treat them differently.
- **Q4 First text (checked).** The first text of a workflow has the business name and "Reply STOP" in its own words, even though the
  engine adds them. Why: carriers want the sender and the opt-out in the first message (CTIA, S84; Twilio, S64), and the words you write
  decide the length.
- **Q7 Length (checked).** A text is counted in segments, not characters, with each value at its longest (the table below). One segment is
  160 characters. A text with a tracked link may use 2 segments (306 characters). Longer fails. Why: Twilio splits longer texts and bills
  each part (S88).
- **Q8 Plain characters (checked).** Texts use plain characters only: no emoji, curly quotes, long dashes or other symbols outside the
  GSM-7 set. One such character cuts a segment from 160 to 70 characters (S88).
- **Q9 Words never used (checked).** No words carriers filter (sex, alcohol, firearms, tobacco, cannabis, gambling: S87). No guarantees.
  No incentive in a review request (discount, free, gift card, reward: Google, S33). No legal threats in a payment reminder (lawsuit,
  collections, credit report). In roofing, nothing that suggests a deductible is waived or covered (Florida 489.147, S66; Texas, S70).
- **Q10 Links (checked).** No public link shortener (bit.ly and the like) and no typed web address: only the app's own link values. A
  text with a link names the business. Why: shared shorteners fail carrier vetting (S85, S86). The review link is never a Yelp address:
  the connections page refuses one, and a Yelp link saved before that counts as no link (the ask fails closed). Why: Yelp forbids asking
  for reviews (S34).
- **Q11 Marketing email (checked).** Every marketing email, a marketing text's email too, carries `{{business.address}}` and the business
  name, and its subject is honest (no "Re:" or "Fwd:", not all capitals). Why: CAN-SPAM needs a postal address in every commercial email,
  with fines per email (S89). The Workflows list says when a client has no address yet.
- **Q12 Quiet hours stay on (checked).** A template's sending hours stay inside 09:00 to 20:00 (Sundays from 12:00). "Send on closed days"
  is used only on the missed-call reply and an appointment confirmation, never on marketing. Why: state laws (Florida, Oklahoma,
  Maryland, Washington: 8 a.m. to 8 p.m.; Texas Sundays from noon: S76 to S81).

### Shape of a sequence

- **Q1 Goals (checked).** A template with two or more messages has goals that end it, and the goals its type needs (table below).
- **Q2 Stop on a reply (checked).** Sales, rebooking, estimate, nurture, win-back, referral, chase and review sequences stop when the
  person replies (or end on a reply goal). Reminders that read C and R may keep going.
- **Q5 How many messages (checked).** Each type has a limit on texts, emails and call tasks on its longest path (table below).
- **Q6 Every wait has a reason (checked).** Each wait in a template, and the days of a "deal has been in a stage" trigger, has an entry in
  `packs/template-sources.json` naming its source, or marked as our assumption with the test that will replace it.
- **Q13 Spacing (checked).** Two marketing texts are at least 24 hours apart, and a payment or estimate reminder goes at most once a day.
- **Q14 A person at the end (checked).** A sales or payment sequence of two or more messages ends with a task, a team alert or an exit.
  No customer message stops the whole run when it fails.
- **Q15 Once is enough (checked).** Invoice, estimate and failed-payment templates never start twice for one record. Review, referral,
  rebook and win-back templates keep an "asked" tag, in this order: check the tag first; end the person's other runs of this workflow
  when it runs per record (a job, an invoice, a visit), because two runs started together both pass the check; then the waits and the
  checks after them, with the tag read again after the wait (a run started meanwhile may have asked); then set the tag, just before the
  message. A tag set before a wait would stay set when a reply or a goal ends the run there, and that person would never be asked; a run
  that starts inside the wait ends the waiting one and asks once, a little later.
- **Q29 Speed (checked).** Speed to lead, missed calls and partner referrals tell the team by email and in the app and make a call task due
  now. Why: contact odds fall about 5 times between minute 5 and minute 10 (S1).

### By type

- **Q19 Reviews (checked).** One message for everyone: no sorting by rating or mood before the review link (a branch reads only the
  asked tags, or whether the paid invoice is a part payment of a plan: a deposit is not the work paid for), no incentive, at most two asks, and the ask starts when the work is done or paid, never
  when a deal is won: a visit completed, an invoice paid, or a deal entering one of the listed done-or-paid stages (Delivery's Paid,
  Completed or Live, Onboarding's eight visits, Past client's review requested, Funded). Why: Google forbids selective asking and
  incentives (S33, S35); the FTC reviews rule (S38).
- **Q20 Payment and estimate reminders (checked).** They end on payment, dispute, reply or void (estimates: accepted, declined, expired),
  and every message carries the invoice's or estimate's link.
- **Q21 Renewal notices (checked).** A pack that reminds before a renewal also has a notice 30 or more days before an annual plan
  renews, and every renewal message states the amount, how often, and how to cancel. Why: California (15 to 45 days, S8; content, S10),
  Massachusetts (5 to 30), Utah (30 to 60) (S9).
- **Q22 Deposits (checked).** A deposit uses the client's deposit setting, which the state caps (California: the lesser of $1,000 or 10%;
  Maryland and Pennsylvania: one third; S2, S3, S4). No template fixes its own percent.
- **Q23 Roofing (checked as part of Q9).** No deductible waiver, rebate or "covered" wording.
- **Q24 Law firms (checked).** No text asks for the facts of a matter (ABA Formal Opinion 510, S71), and no law template starts without
  the person's own inquiry (Pennsylvania counts texts as solicitation, S73).
- **F1 Funding (checked).** A funding client's offers, estimates, nurture and win-back never go by text.
- **F1b Funding (by hand).** Funding is never offered to consumers (the funding offer policy). No check can tell a business from a
  consumer in a template.
- **O1 Prospecting (checked).** Trifecta's prospecting sequence sends each email exactly as a checked draft wrote it: the subject
  `{{draft.<name>_subject}}` and the body `{{draft.<name>}}` of an outreach draft, nothing added. Its footer (sender, company, postal
  address, why they got it, the way out) is the renderer's and the send gate's, so Q11 does not apply to it (lead engine spec "Footer").

### By hand

- **Q16** Waits in a sensible order; a sequence longer than 90 days ends in an exit. Checked: a reminder never waits until after the visit
  (a positive offset on the visit's time).
- **Q17** Appointment messages say when, where, who, and how to change it; reminders 3 days and 1 day before (S5).
- **Q18** Healthcare clients: texts of 160 characters or fewer, no money words, one a day and three a week (S15). Packs have no healthcare
  flag yet, so this is checked by hand for dental, med spa and chiropractic clients.
- **Q25** Old contacts: a call to a lead older than 3 months or a customer older than 18 months needs a do-not-call check first (S15).
- **Q26, Q27** Each template is measured: reply rate, goal rate and opt-out rate. An assumption becomes a benchmark only on real data
  (use the split step).
- **Q28** A value that can be empty (phone, booking link, review link, address) is filled in for the client; the Workflows list names any
  that are missing.
- Tone and truthfulness: short, personal, in the client's own voice; plain words; never copied from a vendor.

## Tables

### Goals each type needs

| Type | Goals |
|---|---|
| Speed to lead | a reply (or stop on reply), appointment booked, team replied |
| Appointment reminders | appointment cancelled, reschedule requested |
| No-show rebook | appointment booked |
| Review request | link clicked, review received |
| Estimate follow-up | accepted, declined, expired, a reply, voided |
| Invoice chase | payment received, disputed, a reply, voided |
| Failed payment | payment received, voided |
| Nurture, reactivation, win-back, referral | a reply, appointment booked |
| Prospecting | a reply, appointment booked |

### Message limits per type (texts, emails, call tasks)

Our assumptions [A] unless a source is named.

| Type | Texts | Emails | Calls | Window |
|---|---|---|---|---|
| Speed to lead | 3 in 7 days | 5 in 30 days (S11) | 6 (S11) | 30 days |
| Missed call | 1 (engine) | 1 | 1 | 1 day |
| Appointment reminders | 4 | 2 | 1 | to the visit |
| No-show rebook | 2 | 2 | 2 | 7 days |
| Review request | 1 | 1 | 0 | 5 days |
| Estimate follow-up | 3 | 5 in the first 30 days (S11) | 2 | 90 days |
| Invoice chase | 3 | 3 | 1 | 30 days |
| Failed payment | 3 | 4 | 1 | 14 days |
| Renewal notice | 1 | 2 | 0 | 30 days |
| Nurture | 1 a month | 2 a month | 0 | 12 months |
| Reactivation | 1 | 2 | 1 | 21 days |
| Win-back | 1 | 2 (lead engine spec "Sequences": "Win-back, 2 emails") | 1 | 30 days |
| Referral ask | 1 | 1 | 0 | 14 days |
| Prospecting | 0 | 3 | 0 | the sequence (lead engine spec "Sequences") |

### Longest value, for counting a text's length [A]

| Value | Characters |
|---|---|
| `{{contact.first_name}}`, `{{event.caller}}` | 15 |
| `{{business.name}}` | 35 |
| `{{business.phone}}` | 14 |
| `{{appointment.when}}` | 30 |
| `{{invoice.number}}`, `{{estimate.number}}` | 12 |
| `{{event.renews_on}}` and other event values | 20 |
| `{{business.booking_link}}` | 60 |
| `{{review.link}}`, `{{invoice.link}}`, `{{estimate.link}}`, `{{invoice.pay_link}}` | 110 |

A first text without the business name or "Reply STOP" is counted with what the engine adds.

## What no test can check

Whether a message is true for the business, its tone, a state's legal sign-off, and whether a number holds for one client. Those need a
person, and the client's own results over time.
