# Outbound engine (2e): what trygtm's product does, and our version

## 1. Source

- Read 2026-10-08: https://trygtm.com/product (all eight sections), https://trygtm.com/, /pricing, /agencies, /security, and the docs pages that explain the sections: https://docs.trygtm.com (intro), /platform/sourcing, /platform/search, /platform/compliance, /platform/agents, /platform/credits, /getting-started/quickstart, /getting-started/connect-a-channel, /getting-started/operate, /mcp, /api. Not read: the blog, the signed-in app.
- All eight anchors are on one readable page. Pages came back through a text summarizer, so wording is secondhand; numbers below are ones the pages state, cross-checked where two pages cover the same thing. "trygtm says" marks a claim from their pages that we did not test. "Inference" marks our own reasoning.
- Repo inputs: `docs/product/ROADMAP.md` (row 2e, Flagships), `docs/superpowers/specs/2026-10-09-automation-engine-design.md` (connectors §6, send gate §5, AI step §8, scope additions), `docs/product/AGENCY-WORKFLOWS.md` (rows 1.2, 1.4, 1.5 already name cold email, DM tasks and the missed-call test), `docs/research/cross-cutting/compliance-and-hosting.md` (CAN-SPAM, Gmail/Yahoo bulk rules).
- Where trygtm's own pages disagree (we use the cautious reading):
  - Money: the pricing page shows a flat monthly price plus pay-as-you-go credits; the credits docs describe a minimum monthly commitment, a one-time onboarding fee and no automatic overage.
  - LinkedIn pacing: the product page describes a built-in invite ramp; the docs intro says pacing is not enforced by the product.
  - Approval: the agents page describes one preview (audience and first three messages) then no per-message approval; the quickstart says no formal approval process, while the inbox page says any message can be read, edited or stopped before it goes.
  - Sources: the product page says database plus LinkedIn; the sourcing page describes LinkedIn search through the user's own account only.

How to read each section: **a** what they do, **b** our version, **c** build notes, **d** skip or change.

Names used for what we would build (all inference, none exist yet): `outbound_runs`, `outbound_leads`, `lead_facts`, `lead_signals`, `sender_domains`, `sender_mailboxes`, `email_suppressions`, `send_verdicts`. Sequences are engine workflows. Messages go in the engine's planned `messages` table.

Two kinds of run, used throughout (both are in the approved 2e scope):
- **Prospecting**: Trifecta finds home-service businesses and law firms that are not yet in its CRM (cold).
- **Reactivation**: a client emails its own dormant customers and unanswered leads (warm; no lead purchase; consent rows already exist in the CRM).

---

## 2. Find

### a. What they do (trygtm says)

- Two sources: a licensed database of 700M+ business contacts, and LinkedIn search that runs through the user's own connected LinkedIn account. The database job runs daily and finds up to 200 new people with emails per workspace; the LinkedIn search runs every minute.
- A size check first: fewer than 25 matches suggests a typo, over 4 million suggests the target is too wide, and spending stops when either shows.
- Every lead must carry an email before it is added; the address is verified before the first send.
- Every person gets a clear yes or no against the ideal-customer profile (ICP), with the reason recorded and no name in the record. A "maybe" counts as a no. People who fail never become contacts.
- Each fact keeps where, how and when it came from, per field. Retention counts from the day collected, not the last edit.
- Upload your own spreadsheet with column matching; they do not re-judge an uploaded list.
- A search screen over the database: filter by title, seniority, department, person and company location, company name, industry, SIC code, headcount, revenue, and which contact details exist. 25 results a page. Searching is free; exporting a person costs 8 data credits and a repeat person is not charged again.
- Extra filters on verified contacts: homeowner status, net worth, income range, children, marital status, age range.
- The LinkedIn side uses four search types (people who engaged with a keyword post, people who posted about a topic, people at companies posting jobs, plain people search). One sweep returns about 120 candidates per signal; most are expected to be rejected. The real limit is LinkedIn's own call limit of about 100 a day per account.

### b. Our version

- **Start with who, in plain words.** A "New run" screen asks: Prospecting or Reactivation? Then the audience.
  - Prospecting audience: pick trade (HVAC, plumbing, roofing, law, from the industry packs), city or radius, size band (review count as the first size proxy). The pack supplies the standard exclusions (national chains, current clients, anyone already in the CRM, anyone suppressed).
  - Reactivation audience: a simple filter over the client's own records, built on the segment-condition grammar the engine spec already uses for trigger filters (rulings 14, 15, 26): last job older than 18 months, estimate sent and never won, lapsed maintenance plan, no reply in 90 days. These are the same leaks the "Money left on the table" scan (Flagship 1, owner: audit tool) finds; each leak can have a "Start a run" button. No lead data is bought.
- **Sources, as a seam like the engine's connector list.** A lead source is anything that takes an audience and returns candidates with a cost estimate.
  1. The client's own CRM (reactivation).
  2. Google's official Places API for business name, rating, review count, website and phone (roadmap 2e already says "Google's official API, terms checked first"). Inference: this API does not return owner emails, and its terms limit how long some fields may be stored. Check both before building.
  3. A licensed lead-data provider for verified emails (provider not chosen; terms checked first, per 2e).
  4. CSV upload through the existing `import_contacts` fill-only path (ruling 42), with column matching.
- **Preview before you spend.** The Find step shows the count, 10 sample businesses, the estimated cost and one plain sentence of advice ("Only 12 match. Check the spelling or widen the area." / "Too wide for one run. Add a city."). Thresholds are ours to set (assumption: warn under 25, and over a per-run ceiling such as 5,000 for local lists), not their 25 and 4 million, which fit a national B2B database.
- **A yes or no with a visible reason.** Each lead keeps a one-line reason and the fact it rests on ("Roofing, Tampa, 38 reviews, 4.6 stars"). Borderline cases go to a short "Check these" list capped per day, so a person decides in one click instead of the system silently dropping or accepting them. No contact-level personal wealth or family data is used.
- **No email, no email run.** A business with no verified email is not dropped: it becomes a "phone-only" lead with a task for a person to call (fits AGENCY-WORKFLOWS 1.3 cold calling).
- **Provenance and deletion.** Every fact is stored with source, source id or URL, fetched time and an expiry date. A "Why am I seeing this lead?" view lists them. A deletion request removes the person and leaves only a one-way hash in the suppression list.
- **Uploaded lists still pass our checks.** We skip only the ICP check; suppression, duplicates and the send gate still apply.
- **Finding never sends.** A new run starts in Draft, goes to Review (a person looks at the lead list), and only then can be started. This keeps their useful rule that a bad list can be caught before any mail goes.
- Better than theirs: reactivation exists (their product is cold only); the lead list is explained in words with sources; uploads are still safety-checked; the audience works for local businesses, not only job-title searches.

### c. Build notes

- Store: `outbound_runs` (client_id, kind, audience jsonb, status, daily cap, window, sequence workflow id), `outbound_leads` (run, optional contact/company link, source, verdict, reason, email status, state), `lead_facts` (lead, kind, value, source, URL, fetched_at, expires_at).
- Screens: Outbound home; New run (audience step); Find preview; Review leads table with reason column and "Check these".
- Must exist first: the engine (sub-project 4, phase E1) and the CRM contacts and companies tables (done). The lead-data provider and Places terms are outside waits. Reactivation does not need the audit tool, so it can ship first.
- Retention: leads never contacted expire after a set number of days (assumption: 90); contacted leads follow the engine's 13-month and 5-year rules.

### d. Skip or change

- LinkedIn search and all four LinkedIn search types: skipped. LinkedIn's User Agreement bans automated activity (stated in the brief; not re-read here), and trygtm's own method runs on the user's account, so the account carries the risk.
- Consumer-data filters (homeowner, net worth, income, children, marital status, age): skipped. Not needed to find a roofer, and profiling owners' personal finances or family adds privacy risk.

---

## 3. Qualify

### a. What they do (trygtm says)

- A heat score from 1 to 5 per person; everyone starts at 1. Only 4 and 5 get outreach.
- The score uses each person's strongest signal, not a running total. A reply is the strongest. Next come a post about a tracked keyword in the last 3 days and a like on a matching post (both LinkedIn).
- Two quiet weeks (14 days) lower the score.
- Email opens and clicks never count; they say they do not track them.
- LinkedIn watching has caps (the page wording is terse: 5 at a time and 50 a day).
- Hiring posts and news mentions are extra signal types in the docs (a hiring post gives a dated trigger and the company domain).
- Signal sweeps run every minute; the heat job recomputes every minute.

### b. Our version

- **Ready, with proof.** A lead is Ready when it passes the ICP yes/no and has at least one live piece of evidence. The scale stays 1 to 5 inside; screens use words: Fits, Weak sign, Clear problem, Asked (replied). Only Clear problem and Asked are queued, mirroring their 4 and 5.
- **Evidence is a finding we can show, not a like.** Sources, strongest first:
  1. Replied or asked for something (5).
  2. Audit tool (2c) findings, verified by a check: the test call was not answered or not returned (4), the last reviews have no owner reply (4), the website has no booking path (3). These are exactly the 2e examples ("unanswered test call, unreplied reviews").
  3. Public change: a new unanswered negative review in the last 7 days (3 to 4). Hiring posts need a licensed source; later.
  4. Optional: the prospect opened our own audit-report page (4). This is a visit to a page we host, not an email-open pixel; owners can turn it off.
- **Strongest wins, not a sum**, as theirs. Evidence expires: a 14-day quiet cool-down, and any audit finding older than 30 days is re-checked before it is quoted (both are assumptions to set). A person can also mark a lead Ready by hand with a note ("I know the owner").
- **The reason is a sentence with a link.** "Test call Tue 2:14 pm rang out, no callback in 48 hours" with the call record. It shows in the lead table, the lead page and the drafted email, so the pitch, the message and later the proposal's "what we found" use one set of facts.
- **Reactivation evidence is the client's own data**: last job date, open estimate value, lapsed plan end date, with the dollar figure when the data has it.
- Better than theirs: evidence the prospect can verify, a visible reason on every lead, stale proof is re-checked before use, and no social-network surveillance.

### c. Build notes

- Store: `lead_signals` (lead, kind, strength 1 to 5, finding id, seen_at, expires_at, proof ref). Score is computed from live signals.
- Contract needed from the audit tool (not yet specified): a finding has id, kind, severity, measured_at, proof reference and a plain sentence.
- Engine: new trigger `lead.ready`; a daily decay sweep through the engine's schedule trigger.
- Screen: "Why Ready" card on the lead page; Ready tab on the run page.
- Must exist first: audit tool 2c for prospecting; nothing new for reactivation.

### d. Skip or change

- LinkedIn likes and post watching: skipped (automated LinkedIn activity is banned). Replacement: Google-side public signals and audit findings above, plus tasks for a human to look at a prospect's LinkedIn by hand.
- Hiring and news signals: later, only through a licensed source; nothing verified about one yet.

---

## 4. Write

### a. What they do (trygtm says)

- Each message is written for one person from what the system knows about them and why they look ready, not filled from a template. Messages are written as soon as the person is queued.
- Three rules cannot be turned off: no invented claims, no pretending you have spoken before, and the safety check before sending.
- A separate part grades each step every hour (reply rates and whether it reaches people). Weak steps are rewritten every 6 hours; strong ones are left alone.
- The writing style can be customized and reset.
- Sequences: choose steps, the channel per step (email or LinkedIn), the wait between steps, or take the default sequence.
- One human checkpoint: preview the audience and the first three messages, then it runs alone. Any message can be read, edited or stopped in the inbox before it goes. Plain-language change requests apply to later messages.
- Writing is tried up to three times, then stops with an explanation and can be retried without losing the sourced contacts.

### b. Our version

- **Facts in, claims out.** The writer gets a fact sheet: only items with a receipt (audit finding, CRM field, public listing field), each with an id. A separate claims check maps every factual sentence in the draft to a fact id and blocks anything unmapped. This reuses the idea behind the Proposal Generator's `factsCheck` (it blocks a number that has no source).
- **Rules the owner cannot edit** (platform constants, plus the pack's `ai_scripts.never` list): no invented numbers or results, no revenue promises (roadmap rule from the FTC Air AI case), no "Re:" or "following up" on a first message, no false urgency, a real sender name and a truthful subject, and the CAN-SPAM footer with a postal address. Owners may add stricter phrases, never remove one.
- **The writer is the engine's `ai_draft` step** (spec §8: whitelisted fields in, prompts never logged, per-client monthly cap, fails closed with no key). The Claude panel (2b) reuses the same module.
- **Sender voice.** Three to five sample emails the sender wrote or approved, plus a few do and don't lines, plus a "Reset" button. The Claude panel takes changes in plain words ("shorter, less salesy") and applies them to future drafts.
- **Preview with real people.** Before Start, the run shows the audience and the first three real drafts for real leads, with a small tag on each factual sentence that shows its source on hover.
- **Review queue by default.** The engine rule is that an `ai_draft` reaching a customer passes an `approval` step and a timeout never sends. So drafts land in "To review": edit any, skip any, or "Approve all that passed the checks" in one click. See open question 1 for a lighter option.
- **Grading that respects sample size.** Weekly, and only for a step with enough sends to mean something (assumption: 100). It scores positive replies, stop requests, bounces and complaints, and proposes a rewrite as a side-by-side change that a person accepts or ignores.
- **Default sequences** (assumptions): prospecting is three emails (the finding; a new fact or short question after 3 business days; a short closing note), stop on reply. Reactivation is two. They are stored as engine workflow templates, installed switched off (spec Decision 7), with goals "replied" and "booked" and `stop_on_reply` on.
- **LinkedIn steps become tasks**: "Send this note to this person yourself", with the draft and the profile link.
- Better than theirs: claims are checked against receipts, voice is set by the sender with examples, grading cannot rewrite on noise, and nothing reaches a stranger without a person's decision by default.

### c. Build notes

- Store: drafts and sent messages in `messages` (status draft, approved, sent, held, blocked); `message_facts` (message, sentence index, fact id); a claims-check verdict per message.
- Screens: Run preview, To review queue (diff, fact tags), Sender voice, Rules page (platform rules read-only).
- Must exist first: engine E1 (`approval` node) and E5 (AI step); the Claude panel is not required but shares the module.

### d. Skip or change

- Hourly grading and automatic 6-hour rewrites: changed to weekly suggestions (reason: Trifecta's volumes are tens of sends a day, so hourly rates are noise; and wording that reaches strangers should not change without a person).
- Fully autonomous after three messages: changed to a review queue by default (reason: engine rule and per-message legal exposure).
- LinkedIn as a sequence channel: changed to human tasks (see Send).

---

## 5. Send

### a. What they do (trygtm says)

- Email goes from a separate outreach domain, never the main mailbox; each sending address is tracked on its own.
- Sender setup detects the DNS host and adds records automatically for 18+ hosts, or shows values to copy; it checks SPF, DKIM and DMARC. A healthy domain does not prove a mailbox is ready.
- Built-in warm-up: its own outreach addresses send real mail to each other to build history. They state this cannot make Gmail or Outlook trust you.
- A send window (the example is 9:00 to 17:00) and a ramped start are on by default. Daily caps are enforced before sending; hitting the plan allowance pauses the agent.
- LinkedIn invites ramp from 5 a day in week one to 10 until day 30, 20 until day 60, then the user's limit; about 20 to 25 a day at the top.
- Nothing skips the safety check. Every message is checked against the blocklist; a database rule requires a recorded verdict and an unsubscribe link before a message can be marked sent; if the check cannot run, the message waits.
- A stop request is honored before anything else and permanently, across channels, in two scopes (workspace and platform). A one-click List-Unsubscribe header is always added and cannot be switched off.
- Reconnecting an expired account does not override a pause, a budget, a suppression or the send window.
- The sender job is the only job that contacts anyone. Sending from a connected mailbox costs no action credits.

### b. Our version

- **"Add a sending domain" wizard.** Enter the domain; we show the exact DNS records in plain steps; a live check turns each of SPF, DKIM and DMARC green or red with a plain fix line. Pushing records by API to common DNS hosts is a later nicety. Then connect a mailbox by Google sign-in (engine E2: Gmail send-only plus Calendar, one OAuth app). Each mailbox is a row in the engine's `connections` table with its secret in Vault.
- **Mailbox status in words**: "Ramping, day 3 of 28", "Healthy", "Slow down: bounces high", "Paused: needs you". Ramp is a per-mailbox daily cap that climbs weekly (assumption: 5, 10, 20, 30 a day) and slows on bounce spikes or any complaint (thresholds are ours; the repo's compliance notes suggest pausing around 0.1 to 0.3 percent spam rate).
- **Send window** in the recipient's local business hours, Monday to Friday 9 to 17, using `contacts.timezone` (engine Decision 4) or the lead's address zone, with random spread. A held send goes at the next open slot without using a try (the engine's quiet-hours behavior).
- **One gate.** Extend the engine's `private.send_gate(contact, channel, purpose)` for `email` and a new purpose `outreach`:
  - suppression by email hash and by domain, workspace scope and platform scope, kept after a person is deleted (like `sms_suppressions`);
  - the run is running and under its cap; the mailbox is healthy and under its cap;
  - the claims-check verdict exists;
  - a counsel-hold flag (`messaging_settings.holds` exists);
  - content: unsubscribe link, postal address, no "Re:" on a first message, no card numbers.
  - A message cannot become `sent` without a verdict id and an unsubscribe URL (a database check, as theirs). A gate that cannot decide holds 15 minutes, then blocks (engine rule).
- **Consent gate difference (needs counsel).** The engine's gate 3 requires `granted` for marketing email, which a cold prospect cannot have. Cold outreach needs its own purpose with its own rule. CAN-SPAM has no business-to-business exception and works on opt-out, but whether it is acceptable for us is a counsel question (open question 4). Reactivation to a client's own customers keeps the existing marketing rule: consent in force.
- **Stops.** Keyword stop-detection runs on every inbound before any AI label; the person is suppressed before the next tick; the hosted unsubscribe page and the one-click header both write to `email_suppressions`. Honored immediately, stricter than the 10 business days in CAN-SPAM and the 2 days Yahoo asks for.
- **"Today's sends" board**: per mailbox, the cap, sent, held (with the reason), and next send. A big Pause stops sending and holds the queue; nothing sends until a person presses Start.
- Better than theirs: plain health words, a counsel switch per run, immediate stops, a visible reason for every held message, and no pretend conversations to fake trust.

### c. Build notes

- Store: `sender_domains` (domain, DNS check results, checked_at), `sender_mailboxes` (connection, address, daily cap, ramp start, health, paused reason), `email_suppressions` (client or platform scope, hash, source), `send_verdicts` (message, gate results).
- Screens: Settings > Sending (domains, mailboxes, health), Today's sends.
- Must exist first: engine E1 and E2, the engine's send gate (§5). Outside: Renan buys the outreach domains and mailboxes; Google verification of the OAuth app (spec §6); the counsel answer.
- Gmail limits from the spec: 100 units a send, so 60 sends a minute, and 2,000 messages a day per Workspace user; far above what we plan.

### d. Skip or change

- LinkedIn invites and their ramp: skipped as automation (LinkedIn's User Agreement bans automated activity; brief). Offered instead: assisted drafts plus a daily task list for a human to send.
- Cold texts and AI voice calls to owners' cells: never built in 2e (TCPA risk to Trifecta; approved limit). Texts to a client's own consented customers stay ordinary engine workflows behind the send gate, not part of this.
- Mailbox-to-mailbox warm-up: not in v1. Reason: it cannot be verified as safe or effective (they say so themselves), and inference only: fake exchanges may breach mailbox providers' rules. We ramp volume honestly and watch health. Revisit with our own deliverability data.

---

## 6. Book

### a. What they do (trygtm says)

- One inbox for email and LinkedIn replies, with filters: needs attention, awaiting reply, drafts to review, send failures, all, pipeline.
- A reply poller pulls inbound mail every minute, runs keyword opt-out detection first, then classifies the reply.
- Any reply cancels every pending step for that contact.
- It writes an answer, runs it through the safety check, and queues at most one answer per conversation. A person can read, edit or stop it.
- Booked calls sync to Google Calendar, Calendly or Cal.com (Go High Level is also listed); a calendar invite goes out when a booking is confirmed (product page). The docs do not explain how the booking itself happens (inference: the reply carries a calendar link).
- CRM notes for replies, stop requests and booked calls go to HubSpot, Salesforce, Pipedrive, Attio, Zoho or Go High Level, with retry on failure. A Slack message goes out when a call is booked.

### b. Our version

- **Replies board inside Outbound**: Needs you, Waiting on them, Drafts to approve, Send problems, Booked. It reads the engine's `messages` table (direction in), so the later Conversations inbox (#3) shows the same rows with no data move.
- **How replies arrive** is an engineering choice with a cost (open question 3). The engine spec says Gmail read scopes are Restricted and need a yearly security assessment, so v1 email has no reply reading. Options: (A) replies go to a reply address on a Trifecta-controlled domain handled by an inbound-email provider that posts each reply to us as a signed webhook (no mailbox permission needed; inference: Resend and Postmark are named in connector research for sending, their inbound options not verified); (B) Gmail read access with the assessment; (C) for Trifecta's own mailboxes only, a Google app marked internal to Trifecta's Workspace (inference: may avoid public verification; verify). Staff pressing "Mark replied" stays as the fallback.
- **Classify** with `ai_classify` (Haiku) after the stop-keyword check, into a closed list: interested, wants a time, has a question, not now (with a date), not interested, wrong person (who instead), out of office, bounce or auto-reply, stop. Anything else is `none` and goes to Needs you.
- **What each label does**: any human reply ends the sequence (`stop_on_reply`); out of office pauses and resumes after the return date; bounce marks the address invalid and suppresses it; stop suppresses at once; not now schedules a return on the date given.
- **Drafted answer**: `ai_draft` with `approval`, one open draft per conversation, with the booking link (`business.booking_link`, from `clients.booking_url`), the facts used, and the audit finding. Never auto-sent.
- **Booking**: calendar changes arrive from the engine's Google Calendar poll (every 5 minutes) or a Calendly or Cal.com webhook (E6, E10). An `appointment.booked` event runs a workflow: attach to the contact, move the deal to a "Discovery booked" stage, create a prep task with the audit findings attached, send the confirmation and reminders (the engine's reminders and no-show template), and alert Slack (E6).
- **CRM is us.** A lead becomes a contact, company and deal at the first positive reply, not at find. Every send and reply is an `activities` row, so the timeline shows it. For clients still on GoHighLevel, the existing sync worker carries the contact.
- **Booked call to proposal.** When the call is held, a "Start proposal" button opens the Proposal Generator on that deal (one proposal per deal), pre-filled with the audit findings as "what we found". The proposal's follow-up task already exists.
- Better than theirs: no sync to an outside CRM to break, the booked call carries its evidence into the proposal, and every held or blocked message says why.

### c. Build notes

- Store: reply label on `messages`, `appointments` (planned in the engine), the reply-capture webhook endpoint and its address.
- Screens: Replies board, Reply detail (draft, facts, audit), "Start proposal" button on the deal.
- Must exist first: engine E2 (calendar), E5 (AI step), the `approval` node; Proposal Generator (done) and audit tool for the proposal prefill; the reply-capture decision.

### d. Skip or change

- LinkedIn replies in the inbox: none, because there is no automation. A person who gets a LinkedIn reply taps "Log reply" on the lead, which stops the sequence.
- Native sync to HubSpot, Salesforce, Pipedrive, Attio and Zoho: skipped. Trifecta is the CRM, and the signed outbound webhook plus Zapier recipes (E6) reach those tools for anyone who needs it. Spec rule: a connector must have a concrete use.
- Auto-sending drafted replies: not offered (engine rule: AI drafts, a human approves).

---

## 7. Run

### a. What they do (trygtm says)

- After the first preview approval, campaigns run on their own. Plain-language requests change later messages.
- A monthly dashboard shows sourced, contacted, replies and booked calls, by step and signal, for any period. Their headline is counting booked calls, not emails sent. Costs come from supplier numbers, not estimates.
- Usage is metered in two credit types: data credits for facts about a person, action credits for work (picking leads, writing, sending, answering replies). Finding one contact is 8 data credits, writing one email is 2 action credits, sending is free. Plans: Solo $297 a month, Agency $497 a month; credits included, extra credits sold per 1,000. Each action is billed once.
- An AI assistant connects through MCP (73 read tools and 128 write tools); roles decide what it sees. It can draft replies, queue steps and start campaigns, but no tool reaches a prospect's inbox. An API (120 requests a minute per key, keys scoped read or write, optionally pinned to one client) leaves out sending outside approval workflows.
- Agency plan: 5 client workspaces (extra at $99 a month each), the agency's logo, 10 connected accounts, 5 team seats, a credit limit per client.

### b. Our version

- **Start, Pause, Stop.** Start shows one summary first: who, how many a day, from which mailbox, in which window. Pause is instant and holds the queue. Stop removes waiting steps. Owners and admins start and stop; staff review replies and edit drafts (engine Decision 1).
- **Plain-words changes through the Claude panel (2b).** "Skip roofers under 10 reviews" or "make step 2 shorter" produce a proposed change the user confirms (the 2b rule). The panel drafts and edits; no send action exists in it.
- **Run page, counting calls**: Found, Fits, Ready, Contacted, Replied, Interested, Booked, Held, Proposal sent, Won. Cut by step and by evidence type; dollars from the deals table. An Agency HQ tile and flag "Outbound needs you" join the existing HQ flags.
- **Costs shown honestly.** AI cost from the engine's logged model and token counts; lead-data cost from the provider's numbers; domain and mailbox cost entered by hand and labelled "entered". Cost per booked call. Estimates labelled as estimates.
- **Caps with no surprise bills**: a monthly AI cap per client (engine §8) and a monthly lead-data budget that stops, never auto-overruns. Every paid lookup has a unique key per run, lead and kind, so a retry cannot pay twice.
- **No credits product.** Trifecta sells one flat fee; clients never see credit math.
- Better than theirs: the booked call is followed to the proposal and the won deal, not just counted; reactivation shows dollars recovered from the client's own records.

### c. Build notes

- Store: `outbound_costs` (run, kind, units, unit cost, source: measured or entered, time).
- Screens: Outbound home, Run page, HQ tile, a monthly summary that #6 reporting can later absorb.
- Must exist first: engine log and events, Claude panel (2b) for plain-word changes; reporting #6 only for the monthly roll-up.

### d. Skip or change

- A public API and MCP server for outsiders: not in 2e (the engine spec lists a public API as out of scope; webhooks cover automation). The Claude panel is the assistant.
- Credit packs, overage and per-client credit selling: skipped (flat fee model).

---

## 8. Integrations

### a. What they do (trygtm says)

- Calendars: Google Calendar, Calendly, Cal.com, Go High Level.
- CRMs: HubSpot, Salesforce, Pipedrive, Attio, Zoho CRM, Go High Level. Notes are added for replies, stop requests and booked calls, with retry.
- Slack, Zapier and webhooks receive the same updates.
- Each connection is tested when you connect it; "Connected" means a real call worked. Outbound updates carry a signature that proves origin.
- Plus the email sender and LinkedIn account, covered above.

### b. Our version

| trygtm connects to | Ours |
|---|---|
| Google Calendar | Engine E2 (one Google app with Gmail send-only). Used for booking and reminders. |
| Calendly | Engine E6, over webhooks (a paid Calendly plan is needed for webhooks, per the connector research). |
| Cal.com | Engine E10. |
| Go High Level | The existing GHL sync worker; texting through GHL is a separate, approved engine addition. |
| HubSpot, Salesforce, Pipedrive, Attio, Zoho | No native sync. Signed outbound webhook and Zapier, Make and n8n recipes (E6). |
| Slack | Engine E6 alerts: booked call, reply that needs you, run paused. |
| Zapier, webhooks | Engine E1 signed webhooks in and out (Standard Webhooks signature). |

- **Test on connect.** A connection shows Connected only after a real call succeeds (calendar: list calendars; mailbox: a test message to the owner; webhook: a signed ping). The spec has `connections.status` and `last_error_code` and a Connections page; the explicit test-on-save step is our addition (inference: the spec does not state it).
- **Events we send out** (signed): `lead.ready`, `message.sent`, `reply.received` (with label), `call.booked`, `opt_out`. Each has a plain example on the Connections page.
- **New connector kinds 2e adds**: a lead source (Places API, licensed provider) and an inbound-reply endpoint. Each satisfies the "must be useful" rule: one finds leads, one captures replies.

### c. Build notes

- Reuses `connections`, `webhook_endpoints` and Vault from the engine (§10). Needs a small event catalog and test calls per connector.
- Must exist first: engine E1, E2, E6.

### d. Skip or change

- Native CRM syncs to the five outside CRMs: skipped (Trifecta is the CRM; connector usefulness rule).
- Any LinkedIn or Instagram connector: not built.

---

## 9. Runtime (what runs when)

### a. What they do (trygtm says)

Eleven single-purpose background jobs: checkup (every 15 min: clears stuck work, checks health); new leads (daily 08:00); LinkedIn search (every minute); heat scores (every minute); queue (every minute: adds warm contacts and writes messages); sender (every minute; the only job that contacts people); replies (every minute); grading (hourly); rewriting (every 6 hours); account health (every 6 hours: checks connected accounts and resets daily counts); cleanup (daily 03:30: deletes expired data). Their stated design reason: finding, lining up and sending are separate on purpose, so a bad list can be caught before any email goes. Each job keeps records so the same action is not charged twice. A failed build can be retried with its saved contacts kept.

### b. Our version

One engine tick, not eleven jobs. The engine already provides a Postgres executor with a lease, retries, dead letters, a one-live-run rule and schedule triggers (spec §4). Mapping:

| trygtm job | Ours |
|---|---|
| Checkup | Engine lease expiry and dead letters, plus a "run is stuck" flag on Agency HQ. |
| New leads (daily) | Run schedule trigger starts the source step, capped per day. |
| LinkedIn search | None. |
| Heat scores | `lead_signals` written on events; a daily decay sweep. |
| Queue | `lead.ready` trigger enrolls the lead in the sequence workflow. |
| Sender | The engine's email step, through the one gate and one sender function; no other code path sends. |
| Replies | Reply-capture endpoint, then keyword stop-check, then `ai_classify`. |
| Grading | Weekly schedule writes rewrite suggestions. |
| Rewriting | None (suggestions only). |
| Account health | Every 6 hours per mailbox: DNS check, token valid, bounce rate; sets the plain health word. |
| Cleanup | Daily: expire lead facts and processed payloads; never delete suppression or consent records. |

- **Run states**: Draft, Review, Running, Paused, Done. Find and Review cannot send; only Running can.
- **Idempotence**: the engine's unique step key (enrollment, node, visit) and our unique key on paid lookups.
- **One "Health" panel** on the Outbound home: each part (finding, sending, replies, calendar) green or amber, with the time of its last good run.

### c. Build notes

- Almost all reuse. New: schedule triggers for the daily source step, weekly grading, 6-hour mailbox health and daily cleanup, and the run state machine.
- Must exist first: engine E1.

### d. Skip or change

- Eleven separate jobs: changed to the engine tick plus schedule triggers (reason: less to run and watch; the engine exists).
- Nothing else is blocked by a platform rule or the approved limits.

---

## 10. All capabilities

Size: S = days of work on top of the engine, M = about a week or two, L = several weeks or an outside wait. Rough, relative, and an inference.

| # | Section | capability | trygtm | ours | depends on | size |
|---|---|---|---|---|---|---|
| 1 | Find | Lead database lookup | Licensed 700M+ contacts, up to 200 a day | Pluggable sources: client CRM, Places API, licensed email provider | Engine E1, provider terms | L |
| 2 | Find | LinkedIn activity search | Every minute via user's account | Skipped (no LinkedIn automation) | n/a | n/a |
| 3 | Find | Size check before spending | Under 25 or over 4M stops | Preview with count, sample, cost, plain advice | Find step | S |
| 4 | Find | Verified email before saving | Required | Verified or becomes phone-only task | Email-check source | M |
| 5 | Find | Yes/no ICP verdict with reason | Reason kept, no names | Reason and fact kept; "Check these" list for borderline | Industry packs | M |
| 6 | Find | Fact provenance | Per field source, how, when | Per fact with source, URL, expiry; "Why this lead" | `lead_facts` | S |
| 7 | Find | Spreadsheet upload | Column matching, not re-judged | Same, still suppression and gate checked | `import_contacts` | S |
| 8 | Find | Database filter search | Title, size, location, SIC, revenue | Trade, city, size band from packs | Packs, Places | M |
| 9 | Find | Consumer-data filters | Wealth, family, age | Skipped (privacy, not needed) | n/a | n/a |
| 10 | Qualify | Heat score 1 to 5 | Per contact | Ready levels in words, evidence-based | Audit tool 2c | M |
| 11 | Qualify | Only 4 to 5 get outreach | Threshold | Only Clear problem or Asked queued | `lead.ready` trigger | S |
| 12 | Qualify | Strongest signal, not a total | Yes | Same | Score function | S |
| 13 | Qualify | Signals: reply, keyword post, like | LinkedIn-based | Reply, audit findings, new review, optional report view | 2c, Places | M |
| 14 | Qualify | Cool-down after 14 quiet days | Yes | Same, plus re-check stale findings | Schedule trigger | S |
| 15 | Qualify | LinkedIn watch limits | 5 at a time, 50 a day | Skipped | n/a | n/a |
| 16 | Qualify | No open tracking | Opens never count | Same; first-party report page visits only (optional) | Hosted report page | S |
| 17 | Qualify | Hiring and news signals | Docs list them | Later, licensed source only | Source not chosen | M |
| 18 | Write | Per-person message from known facts | Yes | Fact sheet with receipts, claims check | Engine E5 | L |
| 19 | Write | Rules that cannot be switched off | 3 rules | Platform constants plus pack `never` list | Pack schema | S |
| 20 | Write | Hourly grading | Reply and reach rates | Weekly, minimum sample | Messages data | M |
| 21 | Write | Auto-rewrite every 6 hours | Yes | Suggestions a person accepts | Grading | M |
| 22 | Write | Style setting and reset | Yes | Sender voice from examples, Reset, Claude panel changes | 2b helps | M |
| 23 | Write | Sequence steps, channels, waits | Email or LinkedIn | Email steps; LinkedIn as human tasks | Engine workflows | M |
| 24 | Write | Preview then run alone | Audience and first 3 messages | Preview, then review queue by default | `approval` node | M |
| 25 | Send | Separate outreach domain | Yes | Domain wizard, plain DNS status | Domains bought | M |
| 26 | Send | Per-address tracking | Yes | Mailbox rows with cap and health word | `connections` | M |
| 27 | Send | DNS setup help | Auto for 18+ hosts | Show records and live check; API push later | None | M |
| 28 | Send | Mailbox warm-up | Between its own addresses | Honest volume ramp only | Mailbox health | M |
| 29 | Send | Send window | 9 to 17 example | Recipient's business hours, spread | `contacts.timezone` | S |
| 30 | Send | LinkedIn invite ramp | 5, 10, 20 a day | Skipped; human task list | n/a | n/a |
| 31 | Send | Safety check on every send | Blocklist, verdict, unsubscribe link in DB | One gate plus claims check, DB rule | Engine send gate | M |
| 32 | Send | Stop requests honored first | Two scopes, permanent | Same, immediate | `email_suppressions` | S |
| 33 | Send | One-click unsubscribe header | Always on | Same plus hosted page | Sender function | S |
| 34 | Send | Daily cap and allowance pause | Yes | Per-mailbox and per-run caps, Pause | Run state | S |
| 35 | Book | Unified inbox | Email and LinkedIn | Replies board on `messages`; later joins #3 | Reply capture | L |
| 36 | Book | Reply classification | Stop-keywords first, then labels | Same, closed label list | Engine E5 | M |
| 37 | Book | Reply stops pending steps | Yes | `stop_on_reply`; out-of-office pauses | Engine E1 | S |
| 38 | Book | Drafted, checked answer | One per conversation | Same, human approves | `approval`, E5 | M |
| 39 | Book | Calendar booking and invite | Google, Calendly, Cal.com | Google first; Calendly E6; Cal.com E10 | Engine E2, E6 | M |
| 40 | Book | CRM update | 6 outside CRMs | Native (we are the CRM); GHL via sync worker | Contacts, deals | S |
| 41 | Book | Slack notice on booking | Yes | E6 Slack alert | Engine E6 | S |
| 42 | Book | Opt-out check before AI | Yes | Same | Stop keywords | S |
| 43 | Run | Start after preview, then autonomous | Yes | Start summary, Pause, Stop; review queue default | Run states | M |
| 44 | Run | Plain-language changes | Yes | Claude panel proposes, user confirms | 2b | M |
| 45 | Run | Monthly dashboard of booked calls | By step and signal | Funnel to won deals, by step and evidence | `opportunities`, #6 later | M |
| 46 | Run | Real cost shown | Supplier numbers | Measured or entered, labelled | `outbound_costs` | S |
| 47 | Run | Assistant and API, cannot send | MCP 73 read, 128 write | Claude panel; no public API in 2e | 2b | S |
| 48 | Run | Client workspaces and credit caps | 5 spaces, per-client limit | Existing clients; per-client AI and data caps | Engine caps | S |
| 49 | Integrations | Calendars | Google, Calendly, Cal.com, GHL | Google, Calendly, Cal.com, GHL sync | E2, E6, E10 | M |
| 50 | Integrations | CRMs | HubSpot, Salesforce, Pipedrive, Attio, Zoho, GHL | Native CRM; webhooks and Zapier for others | E1, E6 | S |
| 51 | Integrations | Slack, Zapier, webhooks | Yes | E1 and E6 | Engine | S |
| 52 | Integrations | Test on connect | "Connected" means works | Real test call before Connected | `connections` | S |
| 53 | Integrations | Signed outbound updates | Yes | Standard Webhooks signature | Engine E1 | S |
| 54 | Runtime | 11 background jobs | Fixed cadences | One engine tick plus schedules | Engine E1 | M |
| 55 | Runtime | Find, queue, send kept apart | Yes | Run states Draft, Review, Running | Run states | S |
| 56 | Runtime | Stuck-work checkup | Every 15 min | Lease, dead letters, HQ flag | Engine | S |
| 57 | Runtime | Account health check | Every 6 hours | Mailbox health every 6 hours | Mailbox rows | S |
| 58 | Runtime | Daily purge of expired data | By collected date | Same; suppression and consent kept | Retention rules | S |
| 59 | Runtime | Retry a failed build keeping contacts | Yes | Engine retry and "Retry run" | Engine | S |

---

## 11. Open questions for Renan

1. **Approval.** Do you want every outbound message approved in a one-click batch queue (matches the engine rule), or approve the audience and first three messages, then let messages that pass the claims check go on their own? The second is faster to run and carries per-message legal risk; it changes the engine's publish rule.
2. **Where do prospect emails come from?** Google's Places API gives no owner emails (inference, to verify). Will you pay a monthly amount for a licensed email-data provider? If not, prospecting in v1 is business details, uploaded lists and phone tasks, and email only goes to lists you upload.
3. **How do we read replies?** Pick one: a reply address on a Trifecta domain with an inbound-email provider (small monthly cost, no Google review); Gmail read access with a yearly security assessment; or only Trifecta's own mailboxes under an internal Google app (to verify). Without one, staff mark replies by hand.
4. **Counsel.** Add to the five engine questions: may Trifecta send US-only cold email to business owners under CAN-SPAM's opt-out rules, and is a client's reactivation email to old customers "marketing" or "relationship"? Until answered, cold runs stay behind a counsel hold and reactivation uses the marketing consent rule.
5. **Reactivation sender.** Confirm clients' reactivation emails go from the client's own Google address with low caps and no separate outreach domain (only Trifecta's own prospecting gets new domains). This keeps client setup to one sign-in.
