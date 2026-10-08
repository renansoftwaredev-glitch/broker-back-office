# Trifecta workflow automation engine: research for the spec

Checked 2026-10-08. Scope: what the engine must do to match or beat GoHighLevel (GHL) Workflows, and how to build it on Next.js 16 on Vercel plus Supabase.

Status tags used on every fact:

- **V** = vendor or official page fetched and read on 2026-10-08.
- **S** = seen only in a search-result summary (page not fetched, or the fetch failed). Lower confidence.
- **3P** = third-party page, used only where the vendor is silent.
- **D** = derived by me (a calculation or an inference), not a vendor statement.
- **unverified** = I could not check it.

IDs in brackets (for example [G6]) point to the Sources section at the end.

Blocks met and not bypassed: eCFR redirected to a bot-check page (`unblock.federalregister.gov`), so I read the Cornell LII copy of the CFR instead. The ActiveCampaign help center returned 403. The GHL "Loop Lockouts" article returned 404 on fetch, so its thresholds are tagged S.

---

## Summary

1. **GHL surface.** The official lists show 89 triggers in 14 categories [G1] and 71 actions in 14 categories [G2], plus marketplace, company and custom-object actions [G23]. The control-flow core is small: If/Else, Wait (8 kinds, no maximum), Goal Event, Split, Go To, Drip, Remove from Workflow, Custom Code, Custom/Inbound Webhook.
2. **GHL price.** Premium actions cost $0.01 per execution; Workflow Pro tiers are $10, $25 and $50 per month for 10,000, 30,000 and 65,000 executions; each sub-account gets 100 free lifetime executions [G3][G4]. Workflow AI actions cost $0.01 each; external AI models are billed by tokens [G5].
3. **GHL weak spots (sourced).** Logs are queryable for 30 days only [G10][GI4]. A loop silently puts a workflow into Draft without a notice [GI1]. There is no loop primitive (26 votes) [GI2] and no queued re-entry (9 votes) [GI3]. The official docs show no retry or resume for failed enrollments [G10]. The docs call Test Workflow "not 100% perfect" [G18]. A carrier-filtered SMS can show as sent [G21].
4. **Where others beat GHL.** Zapier autoreplay (5 attempts, 60-day window) [Z1], Make auto-retry (8 attempts) [MK1], HubSpot code-action retry for 3 days [H4], per-step error paths (Zapier [Z2], n8n [N1]), longer logs (HubSpot 90 days actions / 6 months enrollments [H1]), loops (n8n [N5]).
5. **Build fit.** Vercel Workflow, Inngest and Temporal are code-first engines with per-run size caps (Vercel 25,000 events and 10,000 steps per run [VC2]; Inngest 1,000 steps per function and a 30/90/366-day run length by plan [IN2]; Temporal 51,200 events or 50 MB history [TP3]). A GHL-style engine runs user-built graphs with waits that have no maximum [G7]. Vendor history is shorter than an audit needs (Vercel Pro 7 days [VC2]; Inngest trace history 24 h to 14 days [IN1]).
6. **Recommendation.** Make Postgres the system of record and the executor: one row per enrollment, a lease-based claim (the pattern the repo already uses for sync jobs), a tick from the existing pg_cron + pg_net + Next.js route, and idempotent step executors behind a seam that lets Vercel Workflow or Inngest take over dispatch later. Details in B5.
7. **Cost at two sizes (D, assumptions in B3).** 50,000 steps per month / 2,000,000 steps per month: Postgres-native about $0 marginal; Inngest $99 / about $120 to $170; Trigger.dev under $1 / about $24 of usage (Pro plan $50); Vercel Workflow $3 / $120 plus compute and queue operations; Temporal $3.50 / $140 plus a $500 minimum on the Business plan plus worker hosting.
8. **Cost when wrong.** A message sent without consent, after STOP, or outside the calling window is a statutory claim of $500, up to $1,500 if willful, per message [L2]. Engine bugs that cause it (stale consent check, wrong time zone, duplicate send after retry) matter more than any vendor fee in this document.
9. **Open items.** Official GHL list of premium actions (only third-party lists found); GHL custom-code timeout; Supabase-installed pgmq version (FIFO groups); Vercel Queues unit price; state quiet-hour windows (Florida time text not surfaced); Twilio message-create idempotency.

---

# Part A: Feature set

## A1. GHL Workflows: what exists

### A1.1 Triggers (official list, 89 across 14 categories) [G1, V]

| Category | Count | Triggers |
|---|---|---|
| Contact | 12 | Birthday Reminder, Contact Changed, Contact Created, Contact DND, Contact Tag, Custom Date Reminder, Note Added, Note Changed, Task Added, Task Reminder, Task Completed, Contact Engagement Score |
| Events | 22 | Inbound Webhook, Scheduler, Call Details, Email Events, Customer Replied, Conversation AI Trigger, Custom Trigger, Form Submitted, Survey Submitted, Trigger Link Clicked, Facebook Lead Form Submitted, TikTok Form Submitted, Video Tracking, Number Validation, Messaging Error - SMS, LinkedIn Lead Form Submitted, Funnel/Website PageView, Quiz Submitted, New Review Received, Prospect Generated, Click To WhatsApp Ads, External Tracking Event |
| Appointments | 4 | Appointment Status, Customer Booked Appointment, Service Booking, Rental Booking |
| Opportunities | 5 | Opportunity Status Changed, Opportunity Created, Opportunity Changed, Pipeline Stage Changed, Stale Opportunities |
| Affiliate | 4 | Affiliate Created, New Affiliate Sales, Affiliate Enrolled In Campaign, Lead Created |
| Courses | 12 | Category Started/Completed, Lesson Started/Completed, New Signup, Offer Access Granted/Removed, Product Access Granted/Removed, Product Started/Completed, User Login |
| Payments | 12 | Invoice, Payment Received, Order Form Submission, Order Submitted, Documents & Contracts, Estimates, Subscription, Refund, Coupon Code Applied / Redemption Limit Reached / Expired / Redeemed |
| Ecommerce Stores | 6 | Shopify Abandoned Cart (deprecating), Shopify Order Placed, Shopify Order Fulfilled (deprecating), Order Fulfilled, Product Review Submitted, Abandoned Checkout |
| IVR | 1 | Start IVR Trigger |
| Facebook/Instagram | 2 | Facebook comment on a post, Instagram comment on a post |
| Communities | 5 | Group Access Granted/Revoked, Private Channel Access Granted/Revoked, Leaderboard Level Changed |
| Certificates | 1 | Certificates Issued |
| Communication | 2 | TikTok comment on a video, Transcript Generated |
| Google Ads | 1 | Google Lead Form Submitted |

Notes: the page marks no trigger as premium, although Inbound Webhook is premium on its own article [G14]. The page URL slug (`...-workflow-actions-and-triggers-premium-and-standard`) differs from the page title ("A List of Workflow Triggers"). Company and custom-object triggers are documented separately [G23]. Marketplace apps add more triggers and actions, and every marketplace execution counts as a premium execution [G3].

### A1.2 Actions (official list, 71 across 14 categories) [G2, V]

| Category | Actions |
|---|---|
| Contact (15) | Create Contact, Find Contact, Update Contact Field, Add/Remove Contact Tag, Assign to User, Remove Assigned User, Edit Conversation, Disable/Enable DND, Add Note, Add Task, Copy Contact, Delete Contact, Modify Engagement Score, Add/Remove Contact Followers |
| Communication (16) | Send Email, Send SMS, Send Slack Message, Call, Messenger, Instagram DM, Manual Action, GMB Messaging, Send Internal Notification, Send Review Request, Conversation AI, Facebook Interactive Messenger, Instagram Interactive Messenger, Reply in Comments, WhatsApp, Send Live Chat Message |
| Send Data (2) | Webhook/Custom Webhook, Google Sheets |
| Internal Tools (11) | If Else, Wait Step, Goal Event, Split, Update Custom Value, Go To, Remove from Workflow, Arrays, Drip Mode, Text Formatter, Custom Code |
| Workflow AI (1) | AI Prompt (GPT-3 powered) |
| Eliza (2) | Eliza AI Appointment Booking, Send to Eliza Agent Platform |
| Appointments (2) | Update Appointment Status, Generate One Time Booking Link |
| Opportunities (2) | Create/Update Opportunity, Remove Opportunity |
| Payments (3) | Stripe One-Time Charge, Send Invoice, Send Documents and Contracts |
| Marketing (5) | Add to Google Analytics, Add to Google AdWords, Add/Remove Custom Audience (Facebook), Facebook Conversion API |
| Affiliate (3) | Add to Affiliate Manager, Update Affiliate, Add/Remove from Affiliate Campaign |
| Courses (2) | Course Grant Offer, Course Revoke Offer |
| IVR (5) | Gather Input on Call, Play Message, Connect to Call, End Call, Record Voicemail |
| Communities (2) | Grant Group Access, Revoke Group Access |

The list page gives no premium, beta or price marks. Other official pages add: AI Translate, AI Summarize, AI Intent Detection and AI Decision Maker [G16][GI-AI], Find Object Record, Add/Remove Associated Records, Associate Records for company and custom-object workflows [G23].

### A1.3 Control flow

| Feature | What GHL does | Src |
|---|---|---|
| Wait | 8 kinds: fixed duration (seconds to days; fixed or dynamic value; "advance window" for allowed days and hours); specific date or time (proceed on, before or after); recurring schedule (weekly, monthly, yearly); appointment, booking or invoice-due time; contact reply (SMS, email and others); contact action (link click, email open, click, bounce); conditions met (AND/OR segments); user reply. Reply and action waits take an optional timeout that moves the contact on. If the date has already passed you choose: continue, exit, skip to a step, or bypass outbound actions. No maximum wait duration is stated. Contacts already waiting keep their original timing when the Wait is edited. | G7 V |
| If/Else | Multiple branches, AND/OR groups, numeric, date, select and monetary fields. A "None" (else) branch is created automatically, cannot be removed, cannot hold conditions, can be renamed. No branch maximum stated. | G11 V |
| Goal Event | The page says 11 goal types and lists 10: form submitted, payment received, invoice paid, document status, email events, trigger link clicked, review request clicked, tag added or removed, appointment status, user replied; a changelog adds task status (created, completed). A contact who meets the goal is moved to the goal step from anywhere in the workflow. If the goal is not met when reached: end the workflow, continue anyway, or wait until met. One Goal Event per workflow. A contact cannot trigger the same goal twice in one workflow. | G8 V, GI-GOAL S |
| Split | Splits contacts across paths by percentage or at random (A/B testing). | X3 3P |
| Go To | Sends a contact to any other step; used for loops. No loop counter. | X3 3P |
| Drip Mode | Releases contacts in batches. Batch size 1 to 10,000. Interval 1 to 60 minutes, 1 to 24 hours, or 1 to 7 days. Moving the workflow to Draft pauses the drip, and republishing resumes it without a burst. | G12 V |
| Remove from Workflow, Update Custom Value, Arrays, Text Formatter | Utility actions in the Internal Tools category. | G2 V |

### A1.4 Re-entry and enrollment settings [G6, V]

- **Allow Re-entry.** On: a contact can re-enter after fully completing the workflow or being removed. Off: one entry only. Appointment-triggered and invoice-triggered workflows always allow re-entry whatever the toggle says.
- **Allow multiple Opportunities.** On (default for new workflows): each opportunity of one contact enters as its own instance. Off (older workflows): only the first.
- **Stop on Response.** Ends the workflow for a contact who replies to a message sent from this workflow. Voicemail detection avoids false stops; it can be disabled per Call action.
- **Timezone.** Account timezone, or contact timezone with account timezone as the fallback.
- **Time Window.** Limits when communication actions run; held actions resume at the next open slot. It applies one start and end to all selected days; it cannot differ by weekday. It does not affect internal actions such as tags or fields. A change to the account timezone does not affect contacts already active.
- **Sender defaults** (from name, from email, from number) and "mark conversations as read".

### A1.5 Drafts and versioning [G9, V]

- Draft and Publish are separate states. Restoring an old version opens it as a new draft; the published workflow does not change until you publish.
- History keeps up to 10 versions or 30 days, whichever limit comes first. A version is recorded on manual save, on confirming unsaved changes, on "Save Version", and on any Draft/Publish status change. Auto-saves alone do not create one.
- Restore needs the workflow to be in Draft with no enrolled contacts.
- In-flight contacts pick up edits to later steps. Edits to a Wait action do not change contacts already waiting.
- You can create a new workflow from a previous version.

### A1.6 Testing, execution logs, stats

| Item | Facts | Src |
|---|---|---|
| Test | "Test Workflow" button: pick a contact, click Run Test. The docs warn it "isn't 100% perfect", especially when the same contact is reused. | G18 V |
| Execution logs and enrollment history | Per contact: enrolled, current action, status, link to execution detail. Status values include "Workflow Completed", "Removed by Workflow Action", "Removed by External Workflow Action", "Removed by - Snapshot Refresh". Errors are highlighted on the Status field and the View Details link, and on the "Highlight Contact Path" view. Pages of 10, 25 or 50 rows. Custom date range maximum 30 days. No retry, resume or bulk action is described. | G10 V |
| Retention | 30-day window for logs. Users ask for 3 to 12 months because they cannot troubleshoot older bookings. | G10 V, GI4 V |
| Stats | Trigger stats: attempted, matched, unmatched, last 30 days. Communication actions show delivery and engagement statistics. | G18 V |
| Error notifications | Shipped after a 102-vote request; the request asked that steps never skip silently. | GI5 V |
| Stuck contacts | Contacts waiting on a step deleted by a snapshot refresh are now removed automatically and logged. | GI7 V |

### A1.7 AI steps

| Step | Facts | Src |
|---|---|---|
| Workflow AI actions (Translate, Summarize, Intent Detection, Decision Maker) | Premium, $0.01 per execution. Intent Detection returns POSITIVE, NEGATIVE or NONE branches. Decision Maker maps text to one of your predefined options, each a workflow path. No confidence score or reasoning is exposed. | G16 V, G5 V, GI-AI S |
| AI Prompt (GPT) action | Billed by tokens, outside the $0.01 premium rate. | G4 V |
| External AI models in workflows | Token-billed. GPT-4o listed at $2.50 input and $10.00 output per 1M tokens; GPT-4o-mini $0.15 and $0.60. | S (search summary of GHL help) |
| Conversation AI action | Sends a configured question, waits for a reply within a timeout, lets the AI continue a multi-turn exchange, then routes to a matching branch, the timeout path, or a fallback. Settings: bot response limit (then "No Condition Met"), timeout in minutes, hours or days. Channels: SMS, Facebook, Instagram, WhatsApp, Live Chat. | G17 V |
| Conversation AI pricing | Token-based: GPT-5 $1.25 per 1M input and $10.00 per 1M output; GPT-5 Mini $0.25 and $2.00. Voice AI engine $0.045 per minute (from 2026-05-20). AI Employee plans $50 (Growth) or $97 (Unlimited) per location per month. | G5 V |
| Eliza actions | Two actions listed (Eliza AI Appointment Booking, Send to Eliza Agent Platform). | G2 V |

### A1.8 Webhooks and code

| Item | Facts | Src |
|---|---|---|
| Inbound Webhook trigger | Premium. POST, GET or PUT. JSON only. Keys cannot contain spaces. You send a sample, choose a reference payload, and map fields to contact fields or custom values. Email or phone is needed to create or find a contact, but the workflow can run without contact data. No rate or payload limit is stated. | G14 V |
| Custom Webhook action | Premium. GET, POST, PUT, DELETE. Auth: Bearer, API key, Basic, OAuth2, none with custom headers. Variables in URL, headers, query and body. Optional "save response". Retry behavior, timeout and payload limit are not stated in the official article. A third party says a failure either skips or retries with exponential backoff. | G15 V, X4 3P |
| Custom Code | Premium. JavaScript. Inputs arrive in `InputData`. Output must be an object or an array of objects. Testing is mandatory before the output can be used in later steps. HTTP calls allowed. Timeout, memory and library list are not stated. A third-party page reports a 3-second limit (unverified). | G13 V |

### A1.9 Premium (paid) actions and price [V unless tagged]

| Item | Price | Src |
|---|---|---|
| Premium trigger or action execution (pay as you go) | $0.01 per execution, charged to the agency wallet | G4 V |
| Free allowance | 100 lifetime executions per sub-account | G3 V |
| Workflow Pro Starter | $10/month, 10,000 executions, then $0.008 | G3 V |
| Workflow Pro Growth | $25/month, 30,000 executions, then $0.006 | G3 V |
| Workflow Pro Scale | $50/month, 65,000 executions, then $0.004 | G3 V |
| What counts | "Premium Triggers/Actions, Marketplace apps, and LC Apps". Standard actions and external AI model steps do not count. Unused executions do not roll over. | G3 V |
| Some premium actions priced differently | The pricing guide says "Some premium Workflow actions, such as ChatGPT, have different pricing". | G4 V |
| Confirmed premium by an official page | Custom Code [G13], Inbound Webhook [G14], Custom Webhook and Google Sheets and Slack [GI-PREM], Intent Detection and other Workflow AI actions [G16][G5] | V |
| Reported premium set (not an official list) | Custom Webhook, Google Sheets, Slack, Copy Contact, Custom Code, Arrays, date/number/text formatters, the four Workflow AI actions. Standard (included): email, SMS, tags, pipeline moves, waits, conditions. | X1 3P, X2 S. Official full list: unverified |
| Messaging unit prices | Email $0.675 per 1,000. SMS at Twilio rates. Email validation $2.50 per 1,000. | G4 V |

### A1.10 Platform guard rails in GHL

- **Loop lock.** Workflows, triggers and campaigns lock at 50 starts or executions for the same contact in under 30 minutes; the user must contact Support to unlock [G19 S, fetch failed]. Users report that a workflow put in Draft by this guard gives no notice and cannot be reactivated by the user [GI1 V, 9 votes, 2023].
- **API.** 100 requests per 10 seconds and 200,000 per day, per app per sub-account or agency; the doc does not say what happens at the limit [G20 V].
- **Bulk actions.** Reported cap of 10,000 contacts per bulk action and 100 active bulk actions per account [X5 3P].

## A2. GHL limitations and owner complaints

| # | Complaint or limit | Evidence | Src |
|---|---|---|---|
| 1 | **Short history.** Logs and enrollment history cover 30 days; a 3 to 12 month request has 4 votes (Dec 2025). | Date filter capped at 30 days. "Difficult to troubleshoot errors, booking failures without accessing logs beyond a month." | G10 V, GI4 V |
| 2 | **Silent failures.** Request for "hard error" instead of silent skip drew 102 votes; notifications have since shipped. | Missing template, skipped action, failed trigger all went unflagged. | GI5 V |
| 3 | **Silent loop guard.** A looping workflow is moved to Draft with no notice; owners found out weeks later; 9 votes. | "There was no way for me to reactivate this workflow." | GI1 V |
| 4 | **No loop primitive.** Request for a loop limiter with "repeat until" and safety controls; 26 votes, merged April 2026. Go To is the only loop tool. | Use case: retry Conversation AI twice if it times out. | GI2 V |
| 5 | **No queued re-entry.** A reply while the contact is inside the workflow cannot start a new run, so owners build a workflow per response; 9 votes (Oct 2025). | "since they're already inside, they can't re-enter" | GI3 V |
| 6 | **No rate cap per contact or workflow.** Request for "max N runs per period per contact" to stop runaway workflows. | 4 votes (Jan 2025) | GI6 V |
| 7 | **Stuck contacts.** Waits with a condition that never becomes true, appointment offsets after the appointment was deleted, steps deleted under waiting contacts. | GHL fixed the snapshot-refresh case only. | GI7 V, X6 3P |
| 8 | **No recovery path.** Request: "no way to pick back up" for thousands of contacts when an automation fails. No retry or resume is documented in enrollment history. | Marked Bug on the ideas board (6 votes). | GI9 V, G10 V |
| 9 | **Bulk failures.** Failed contacts show in an Error tab but cannot be re-run in one click. | Feature request. | GI-BULK S |
| 10 | **Wait logic gaps.** No AND/OR across month and day in one Wait; one owner's Thanksgiving email went out at Christmas. | 16 votes. | GI8 V |
| 11 | **Duplicates and races.** Repeated triggers, parallel workflows and non-transactional execution cause duplicate messages and contacts that skip steps. GHL itself had to add locks to stop duplicate workflows being created from snapshots. | Third-party agency write-ups; GHL changelog for the snapshot lock. | X7 3P, GI-DUP S |
| 12 | **Test is approximate.** "Test Workflow ... isn't 100% perfect." | Official docs. | G18 V |
| 13 | **Time Window is one range for all days;** timezone applies to the whole workflow, not per step. | Official docs. | G6 V |
| 14 | **Silent carrier loss.** SMS can show as sent while a carrier filters it; unregistered A2P traffic shows error codes 30032 to 30034. | Official troubleshooting. | G21 V |
| 15 | **Premium metering surprises.** Counts each premium run including marketplace actions; free allowance is lifetime, not monthly; token-billed AI sits outside the $0.01 rate. | Official pricing. | G3 V, G4 V |
| 16 | **Undocumented limits.** No official maximum on actions per workflow, branches per If/Else, webhook retry/timeout, custom-code timeout or inbound-webhook rate. | Searched; not found. | unverified |

## A3. Other engines: what they do better than GHL

| Engine | Capability | Fact | Src |
|---|---|---|---|
| HubSpot | Re-enrollment separate from enrollment | Default is enroll once. You add re-enrollment triggers. A record cannot re-enroll while enrolled. Turning re-enrollment off blocks past records permanently, including manual enrollment. Up to 250 enrollment triggers per workflow. | H5 V, H3 V |
| HubSpot | Logs | Action logs kept 90 days; enrollment history 6 months; filter by workflow version and by step reached; export to a list. Logs of success events stop after 100,000 per day, error logs continue. Action log has a "Diagnose" option (S). | H1 V, H3 V |
| HubSpot | Code action | Node.js or Python (beta). 20 seconds, 128 MB, 50 properties, secrets up to 1,000 characters. On 429 or 5xx the action is retried for up to three days, first after one minute, gaps growing to a maximum of eight hours. | H4 V |
| HubSpot | Revision history | Who changed what and when; filter enrollments by revision. Weakness: revert is not allowed on workflows with webhook or custom code actions. | H2 V |
| Zapier | Replay | Autoreplay of errored runs: 5 attempts at 5 minutes, then 30 minutes, 1 hour, 3 hours, 6 hours after each previous attempt. Replay window 60 days. Autoreplay on Professional and above; manual replay of errors on all plans. | Z1 V |
| Zapier | Error paths | An error handler on a step splits the Zap into success and error paths; nested handlers; Professional and above. Weakness: no manual replay of runs with handlers, no error emails when a handler runs, maximum 100 steps per Zap. | Z2 V |
| n8n | Error workflow | A separate workflow starts from an Error Trigger when a run fails; "Stop and Error" node forces a failure. Per node: Retry On Fail with max tries and wait between tries; On Error can continue with regular or error output (S). | N1 V, N6 S |
| n8n | Long waits | Wait node resumes after an interval, at a time, on a webhook call or on a form. Runs under 65 seconds stay in memory; longer waits are offloaded to the database. Webhook and form waits can set a maximum wait. | N3 V |
| n8n | Scale | Queue mode: main instance, Redis broker, workers (default concurrency 10 each), PostgreSQL required. | N2 V |
| n8n | Loops | Loop Over Items node with a done branch. Docs warn that a loop with no valid termination condition runs forever. | N5 V |
| n8n | Retention | Execution pruning on by default: 336 hours, 10,000 executions. | N4 V |
| Make | Automatic retry | Rate-limit, connection and module-timeout errors retry automatically with exponential backoff: 8 attempts at 1, 10, 10, 30, 30, 30, 180, 180 minutes (cumulative 7 h 51 min). The Retry handler defaults to 3 attempts at 15 minutes. Maximum 3 incomplete-execution retries in parallel per scenario. Final state Resolved or Unresolved. | MK1 V |
| ActiveCampaign | Go-to loop limits | 3 uses without a Wait and 10 within 24 hours with a Wait (search summary; page fetch returned 403). | X8 S |

---

## A4. What Trifecta must do (requirements derived from A1 to A3) [D]

**Match (parity)**

1. Triggers: contact created or changed, tag, DND, form, reply, appointment status, opportunity stage, inbound webhook, scheduler, date-field reminder (birthday, custom date), call details, messaging error. This is the subset GHL owners use daily (the full 89 are not needed for the first niches; the industry docs under `docs/research/industries` decide the order).
2. Actions: send SMS, send email, tag, field update, task, note, assign, opportunity create or move, internal notification, outbound webhook, wait, branch, goal, go to, remove from workflow, custom code, AI step.
3. Waits of all 8 kinds, with no maximum, with timeouts on reply and action waits, and a fallback when the target date has passed (continue, exit, skip, bypass sends).
4. Multi-branch If/Else with an undeletable None branch.
5. Goal event that pulls a contact forward from anywhere.
6. Re-entry toggle, multiple-opportunity toggle, stop on response, contact-timezone window with account fallback.
7. Draft and publish, version history, test run.
8. Execution log and enrollment history per contact, stats per node.
9. Premium metering and rebilling only if Trifecta resells execution; otherwise skip (pricing is a product decision, not an engine need).

**Beat (each tied to a sourced GHL gap)**

| Gap | Engine behavior |
|---|---|
| Silent skip, silent loop Draft (A2 #2, #3) | Every skip, failure, lock and auto-pause creates a visible event and a notification. Nothing is disabled silently. |
| 30-day history (#1) | Keep run and audit data for the length the compliance rules need (see B4 audit log), not the vendor's default. |
| No retry or resume (#8, #9) | Failed steps retry with backoff, then park as "failed" and can be retried or skipped for one contact or in bulk. |
| No loop primitive (#4) | A Repeat node with a count and a fallback path, plus engine-level loop guards (B4). |
| No queued re-entry (#5) | Optional "queue re-entry": a trigger that fires during an active run is stored and starts one run after the active run ends. |
| No per-contact cap (#6) | Rate cap per contact per workflow and a global per-contact send cap, in settings. |
| Edits change in-flight contacts (A1.5) | Pin each enrollment to the published version it started on by default; offer an explicit "move in-flight contacts to the new version" action with a preview. |
| Test is approximate (#12) | Dry-run that evaluates branches and renders messages with the real data but sends nothing, and writes the same log format. |
| Stuck contacts (#7) | Every wait has a visible reason and, by default, a maximum with a fallback path; a "stuck" report lists waits that can no longer be satisfied. |
| Silent carrier loss (#14) | Store delivery status callbacks per message and show them in the same log; treat provider "blocked" codes as permanent. |
| Undocumented limits (#16) | Publish numeric limits in the product (steps per workflow, branches, webhook timeout, code timeout). |

---

# Part B: How to build it

## B1. Trifecta starting point (read from the repo)

- `supabase/migrations/20261008050127_worker_cron.sql` and `20261008053927_worker_cron_trim.sql`: pg_cron job `sync-worker` runs `* * * * *`, calls `private.call_sync_worker()`, which reads `worker_url` and `worker_secret` from Supabase Vault and calls `net.http_post` with a 60,000 ms timeout. It does nothing when a secret is missing.
- `src/app/api/worker/route.ts`: POST checks a bearer secret, runs `runWorker`, `export const maxDuration = 60`, run budget about 35 to 41 seconds.
- `src/lib/sync/worker.ts`: claims one job at a time with `claim_sync_job` (a lease with `locked_until`); writes results only if status is still `running` and the lock value still matches; an expired lease lets another run claim the job again.
- `docs/research/cross-cutting/compliance-and-hosting.md` already holds the TCPA, CTIA and Twilio policy table; B4 below does not repeat it.
- Next.js 16 caveat: `AGENTS.md` says this Next.js has breaking changes and to read `node_modules/next/dist/docs/` before writing code. I did not verify any Next.js 16 behavior in this research; check those docs when the spec turns into code.

## B2. Platform constants that bound every option [V]

| Platform | Fact | Src |
|---|---|---|
| Supabase Cron | At most 8 jobs run concurrently; each job should run under 10 minutes; second-level schedules such as `'30 seconds'` need Postgres 15.1.1.61 or later; `cron.job_run_details` is not cleaned up automatically. | SB4 V, SB5 V |
| pg_net | Intended for at most 200 requests per second ("increasing the rate can introduce instability"); default timeout 2,000 ms; responses kept 6 hours (`pg_net.ttl`); the request starts only after the transaction commits; requests and responses live in unlogged tables, lost on a crash; JSON POST bodies only. | SB6 V |
| Supabase Queues (pgmq) | Needs Postgres 15.6.1.143 or later. "Exactly once" delivery within a visibility timeout. Send with delay, read with visibility timeout, `pop` is at-most-once, archive keeps history, partitioned queues exist. Exposed through the Data API only if you enable it and turn on RLS. Docs show a pull pattern: cron triggers an Edge Function that reads, processes and deletes. | SB1 V, SB2 V, SB3 V, SB9 V |
| pgmq upstream | Supports Postgres 14 to 18; FIFO queues with message-group keys; three grouped read modes; the installed Supabase version of these is unverified. | P6 V, P6b S |
| Supabase compute | Pro from $25/month with $10 compute credit; Micro $10, Small $15, Medium $60, Large $110, XL $210 per month; Micro has 60 direct and 200 pooler connections. | SB7 V |
| Supabase Edge Functions | 256 MB; wall clock 150 s (free) or 400 s (paid); CPU 2 s per request; ports 25 and 587 blocked. | SB8 V |
| Supabase RLS | The service key has `bypassrls`, so a worker using it must enforce tenant isolation in its own queries. | SB10 V |
| Vercel Functions (Fluid) | Default 300 s. Maximum 800 s on Pro and Enterprise (GA); 1,800 s is beta. Hobby: 300 s. Body 4.5 MB. | VC6 V |
| Vercel Cron | 100 cron jobs per project on every plan; Hobby once per day with hour-level precision; Pro once per minute. Delivery is best effort; the same run can occur more than once or be missed; no retry on failure; two instances can overlap. Vercel says to use locks and idempotent, reconciliation-style work. | VC7 V, VC8 V |
| Vercel Pro | $20/month platform fee, includes $20 usage credit. Invocations $0.60 per million (docs example). Iad1 Active CPU $0.128 per hour; memory $0.0106 per GB-hour. | VC9 V, VC10 V |

## B3. Durable execution options compared

**Cost model for comparison [D].** Assumption (mine, not sourced): one enrollment is a run with 5 steps (for example SMS, wait, branch, email, tag). Small case S = 10,000 enrollments per month = 50,000 steps. Large case L = 400,000 enrollments per month = 2,000,000 steps. Retries are ignored. All results are my arithmetic from the vendor prices cited.

| | Postgres-native (pg_cron + tables or pgmq + Next.js worker) | Inngest | Trigger.dev | Vercel Workflow (+ Queues) | Temporal Cloud |
|---|---|---|---|---|---|
| **Status** | Extensions are available now on Supabase (pgmq needs Postgres 15.6.1.143+) [SB9]. | Free, Pro, Business and Enterprise plans on the pricing page [IN1]. | Hosted cloud and self-host [TD5]. | Workflow GA 2026-04-16 [VC11]; the SDK 5 line is still tagged beta in June 2026 changelog entries (S); Queues is Beta [VC3]. | Generally sold; 99.9% SLA, 99.99% with HA [TP2]. |
| **Where code runs** | Your Next.js route on Vercel, called by pg_net. | Your Next.js `/api/inngest` route; Inngest calls it over HTTP; signing key required [IN6]. | Trigger.dev's own infrastructure, from a Docker image you deploy [TD5]. | Your Vercel functions; each step is its own route [VC5]. | Your own long-lived worker processes, outside Vercel serverless [TP5]. |
| **Model** | Rows and leases; interpreter loops over a stored graph. | Code with `step.run`, `step.sleep`, `step.waitForEvent`; completed steps are memoized [IN4][IN9]. | Tasks with `wait.for` / `wait.until`, state checkpointed [TD5]. | `"use workflow"` and `"use step"` directives, event-sourced replay [VC5]. | Workflow and activity code, deterministic replay [TP6]. |
| **Price, S (D)** | about $0 marginal | 60,000 executions (10,000 x (5+1)) exceeds the 50,000 free; **$99** (Pro) | **about $0.59** usage (runs $0.25 + compute $0.34 at an assumed 2 s per run on Micro) | **$3.00** (150,000 events at 3 per step, $0.02 per 1K) plus compute and queue operations | **$3.50** (70,000 actions: 1 start + 5 activities + 1 timer per run, $50 per 1M) |
| **Price, L (D)** | about $0 marginal; tick endpoint 43,200 invocations per month at one per minute, about $0.03; Active CPU at most about $63 if every tick used 41 s of CPU, far less for I/O-bound work | 2,400,000 executions; Pro includes 1M; 1.4M overage at $0.000015 to $0.000050 = $21 to $70; **about $120 to $169** | usage about $23.52 (runs $10 + compute $13.52); Hobby credit is $10, Pro $50; **Pro $50** | **$120** (6,000,000 events) plus data written and retained ($0.50 per GB, $0.50 per GB-month), function compute, queue operations (price regional, unverified) | **$140** (2,800,000 actions) plus a $500 per month Business minimum if you take support, plus worker hosting (unquantified) |
| **Plan floor** | Supabase Pro $25 (already in use for Trifecta) | Free (50k executions, 5 concurrent steps) / Pro from $99 / Business from $499 | Free $0 ($5 credit), Hobby $10, Pro $50 | Vercel Pro $20 (includes $20 credit); Hobby has 50,000 events free | Pay as you go, no base fee; Business: greater of $500 or 10% of usage |
| **Key limits** | pg_cron 8 concurrent jobs; pg_net 200 requests per second; Vercel function 800 s max; no run-length or history cap. | 1,000 steps per function; step output 4 MiB; run state 32 MiB; `step.sleep` up to 1 year; max run length **30 days (Free), 90 (Pro), 366 (Business)**; event 256 KiB Free, 3 MiB paid; concurrent steps 5 / 100 / 500; trace history 24 h / 7 d / 14 d / 90 d [IN1][IN2] | 20 / 50 / 200+ concurrent runs; 3 MB trigger payload, 10 MB output; batch 1,000; queue 10,000 / 250,000 / 1,000,000; logs 1 / 7 / 30 days; "no maximum on delay" yet also "maximum TTL of 14 days" for runs (the page does not explain how these fit) [TD1][TD2] | 25,000 events per run, 10,000 steps per run, 200 event creations per second per run, 50 MB payload, no maximum run or sleep duration; **stored run data kept 1 / 7 / 30 days after completion** (Hobby / Pro / Enterprise); replay attempt must finish in 240 s; runs stay on the deployment that started them [VC2][VC5] | 500 actions per second default; 2 MB payload; history 51,200 events or 50 MB (warning at 10,240 events or 10 MB); retention 30 days default, 90 maximum [TP3] |
| **Per-contact concurrency** | Own design: lease per enrollment row; advisory lock per contact (B4). | `concurrency: { key: "event.data.contactId", limit: 1 }` [IN3] | `concurrencyKey` with `perKey` limit [TD4] | Not found in the docs I read (unverified); Queues has "max concurrency per consumer group" [VC4] | One workflow per ID; duplicate starts with the same ID are free and de-duplicated [TP4] |
| **Idempotency built in** | Yours: unique keys and conditional writes. | Event ID de-dup 24 h; function-level `idempotency` key; external calls need their own keys [IN5] | Trigger idempotency keys, 30-day default TTL, scopes run / attempt / global; failed runs clear their key [TD3] | Steps are at-least-once; make calls idempotent [VC13]; Queues sends with an idempotency key cost 2x units [VC4] | Activities are at-least-once; make them idempotent [TP6] |
| **Retries** | Yours. | 4 retries by default after the first attempt (0 to 20 configurable), backoff with jitter, `NonRetriableError`, `RetryAfterError` [IN4] | Per-task config, for example max attempts 5, factor 2 [TD5] | 3 retries by default (4 attempts), `FatalError`, `RetryableError(retryAfter)` [VC13] | Default activity policy: 1 s initial, x2, cap 100 s, unlimited attempts [TP6] |
| **Audit and history you keep** | Everything, in your tables, under your retention. | Trace history is plan-limited; export needed. | Log retention is plan-limited. | 7 days on Pro, so you need your own tables. | 30 to 90 days; export needed. |
| **Vendor lock-in** | Low. pg_cron and pgmq are open-source Postgres extensions; pg_net and Vault are Supabase-specific. | Medium. SDK-shaped code. Self-hosting exists as a single binary, with no direct support guaranteed and no automatic cleanup of old runs [IN7]. | Medium. Separate build and deploy; self-host option [TD5]. | Medium. The Workflow SDK is open source with a Postgres World built on Graphile Worker for self-hosting, but that world targets long-running server processes, not Vercel serverless [VC14]. | Medium to high. Needs Temporal-specific workers; the server is not hosted for you on Vercel. |
| **Data leaving your boundary** | None beyond Supabase and Vercel. | Event and step payloads (up to 3 MiB). | Task payloads and logs run on their infrastructure. | Run inputs, outputs, errors; encrypted; owners read them [VC1]. | Payloads in event history; can be encrypted with a data converter (unverified here). |
| **Fit for a user-built graph** | Best. Each node visit is a row; no history growth; stats and "who is at step X" are plain SQL. | Medium. Needs one generic interpreter function; 1,000 steps and run-length caps bite for long loops and waits over 90 days on Pro. | Medium. Same interpreter issue; 14-day TTL statement unclear. | Medium. Same interpreter issue; 10,000 steps and 25,000 events per run; new deploys do not change in-flight runs. | Good for correctness, heavy for this team; history caps force Continue-As-New. |
| **Fit for Trifecta now** | Matches the worker that exists. | Reasonable later for AI-agent steps. | Reasonable for heavy compute. | Strong if you want code-first durable agent steps on Vercel. | Not suited to Vercel-only hosting. |

Cost notes:

- Inngest counts an execution as one function run or one step, so executions = runs x (steps + 1) [IN10, S]; the overage tiers are only given as a range ($0.000050 down to $0.000015) [IN1].
- Vercel Workflow's page gives the formula: a normal step produces three events (`step_created`, `step_started`, `step_completed`) and each retry adds a `step_retrying` event [VC2]. Run start, finish and sleep events add to my count; the real bill is above my figure.
- Temporal counts workflow starts, activity starts and retries, timers, signals, queries, updates and schedule runs as Actions; de-duplicated starts with the same workflow ID are free [TP4].
- Trigger.dev pricing page says waits longer than 5 seconds checkpoint and cost no compute; the how-it-works page says waits under 60 seconds do not checkpoint. The two pages disagree [TD1][TD5]. Check before relying on it.

### Why the code-first engines fit this problem less well [D, built on the limits above]

GHL waits have no maximum [G7]. A Wait of 6 months on a Trifecta enrollment exceeds the Inngest Pro run length of 90 days [IN2], and holds an old deployment alive on Vercel Workflow because runs stay on the deployment that started them (a rolled-back or deleted deployment leaves such runs retrying or never finishing) [VC5]. One generic "interpreter" workflow per enrollment would also accumulate events with each node visit and each Go To loop, against 25,000 events [VC2], 1,000 steps [IN2], or 51,200 events [TP3]. A Postgres row per enrollment holds the same state with no history cap.

## B4. Patterns the engine needs

| # | Pattern | What the sources say | What Trifecta must do [D] |
|---|---|---|---|
| 1 | **Idempotent steps** | Stripe saves the status and body of the first request for a key and returns it for repeats, including 500s; keys up to 255 characters; pruned after 24 hours; reusing a key with different parameters is an error [P1 V]. Vercel Workflow: "ensure those calls are idempotent" [VC13 V]. Inngest: "a request can succeed before Inngest records the step result" [IN5 V]. Vercel Cron: prefer "set status to active" over "increment credit" [VC8 V]. | Give every node visit a key `enrollment_id:node_id:visit_no`. Insert a `step_runs` row with a unique constraint on that key before any side effect. Pass the key to providers that accept one (Stripe yes; Twilio message-create unverified). For SMS and email, record "sending" before the call and the provider id after; on a crash between the two, mark the visit "unknown" and do not resend automatically (choose at-most-once for texts). |
| 2 | **Exactly-once vs at-least-once** | pgmq: "exactly once" only within the visibility timeout; `pop` gives at-most-once [SB2 V, P6 V]. Vercel Queues: at-least-once [VC3 V]. Inngest and Temporal: steps and activities can run again [IN4 V][TP6 V]. Vercel Cron: runs can be missed or duplicated [VC8 V]. pg_net: unlogged tables, lost on crash; requests start after commit [SB6 V]. | Design for at-least-once delivery with idempotent effects. The tick must be reconciliation-based: it selects whatever is due, so a lost pg_net call or a duplicated tick does no harm. Leases expire and work is reclaimed (the repo's `claim_sync_job` already does this). |
| 3 | **Retries with backoff** | Use exponential backoff with jitter; cap retries; retries amplify load (243x in a five-layer example) [P2 V]. Zapier, Make, HubSpot, Temporal, Inngest schedules in A3 and B3. | Classify errors. Permanent: 4xx validation, STOP / error 21610, missing consent. Transient: 429, 5xx, timeouts. Backoff with full jitter, honor `Retry-After`, cap attempts and total age, then park as "failed" with a notification and a manual retry. Retry in one layer only. |
| 4 | **Per-contact concurrency** | Inngest `concurrency.key` gives each key its own slot [IN3 V]; Trigger.dev `concurrencyKey` with `perKey` [TD4 V]; Temporal one workflow per ID [TP4 V]. Postgres: `FOR UPDATE SKIP LOCKED` suits queue-like tables with many consumers, with an inconsistent view of the data [P3 V]. Advisory locks: transaction-level locks release at the end of the transaction; session-level locks survive a rollback [P4 V]. | One active step per enrollment (lease on the row). Across workflows, serialize the "should I send to this contact now" decision with `pg_advisory_xact_lock(hash(contact_id))` or a per-contact send-guard row. Use transaction-level locks (my inference: safer behind a pooler; the pooler warning was not in the page I read). |
| 5 | **Loop protection** | GHL locks at 50 executions per contact in 30 minutes [G19 S]. ActiveCampaign: 3 without a Wait, 10 within 24 hours with a Wait [X8 S]. n8n warns loops need a termination condition [N5 V]. GHL users asked for a visible notice when a loop guard fires [GI1 V]. | Three guards: per-enrollment step budget; per (workflow, contact) enrollment rate; per node visit count. Trigger-feedback detection (an action that fires its own trigger, such as "add tag" feeding "tag added"). When a guard fires: pause that enrollment only, write an audit event, notify the owner. Never put the whole workflow into Draft. |
| 6 | **Quiet hours and time zones (TCPA)** | Federal rule: no telephone solicitation before 8 a.m. or after 9 p.m. local time at the called party's location (47 CFR 64.1200(c)(1)); the CFR defines "call" to include a text message [L1 V; paragraph number from a summary, verify]. Florida and Maryland are reported as 8 a.m. to 8 p.m. in the existing compliance doc; my fetch of Fla. Stat. 501.059 did not surface the time text [L6, unverified here]. Postgres `AT TIME ZONE` honors DST; `interval '1 day'` is not always 24 hours [P5 V]. GHL: contact timezone with account fallback; one window for all days [G6 V]. | Store an IANA zone per contact (never a UTC offset). Evaluate the window at send time with `AT TIME ZONE`, not at enrollment. If the zone is unknown, use the safest fallback: for the continental US the overlap of 8:00 to 21:00 in every zone is 11:00 to 21:00 Eastern (8:00 to 18:00 Pacific) [D arithmetic]; Alaska and Hawaii need their own check. Make the default window narrower than the federal limit (existing doc proposes 8:00 to 20:00 as policy). Held sends resume at the next open slot, per GHL behavior. Marketing versus transactional status decides which rule applies: ask counsel (unverified). |
| 7 | **SMS consent checks before sending** | Prior express written consent is required for autodialed marketing texts (47 CFR 64.1200(a)(2)) [L1 V]. Consent can be revoked by "any reasonable method", including texting STOP, honored within ten business days [L1 V]. The "revoke all" extension is delayed to 2027-01-31 (FCC order DA 26-12, 2026-01-06) [L3 V]. Twilio blocks sends after STOP (error 21610) per Messaging Service [L4 V]. A2P 10DLC registration needs opt-in, opt-out and help flows [L5 V]. GHL blocks outbound after STOP until opt-in [G21 V]. | Check at send time: (a) active consent record for this channel and purpose, (b) no STOP or DND on that channel, (c) inside the window, (d) frequency cap. Fail closed: if any check cannot run, the step waits or fails; it does not send. Inbound STOP and natural-language opt-outs update the contact before the next tick and cancel queued sends. Treat provider 21610 as permanent and set DND. Compliance policy detail already lives in `compliance-and-hosting.md`. |
| 8 | **Audit log** | Federal do-not-call requests must be honored for 5 years [L1 V]. Supabase pgaudit logs to the Postgres log, is configurable only at role level and cannot log parameters, so it does not replace an application log [SB11 V]. Vendor retention: Vercel Pro 7 days [VC2], Inngest trace 7 days on Pro [IN1], Temporal 30 to 90 days [TP3], GHL 30 days [G10]. | Append-only `enrollment_events` table written in the same transaction as each state change: who or what acted, node, version, branch and why, inputs hash, consent snapshot id, window calculation inputs, provider id, result. No UPDATE or DELETE grants for the worker role. Keep consent and opt-out records at least 5 years (my proposal from the DNC rule); keep operational events for a shorter, stated period. Partition by month. The worker uses the service key, which bypasses RLS [SB10 V], so every query needs an explicit tenant filter. |
| 9 | **Reconciliation of lost ticks** | Vercel says to process "all work since the last successful run" [VC8 V]. | A due-time index on `next_run_at`; the tick claims `where next_run_at <= now() and (locked_until is null or locked_until < now())` with `FOR UPDATE SKIP LOCKED`. A "backlog age" metric alerts when the oldest due row is more than a set number of seconds old. |
| 10 | **Version pinning** | Vercel Workflow pins runs to the starting deployment [VC12 V]; GHL applies later-step edits to in-flight contacts [G9 V]. | Store `workflow_version_id` on each enrollment. Publish creates a new immutable version; in-flight enrollments stay on theirs unless the owner migrates them. |
| 11 | **Secrets** | The tick uses a bearer secret from Vault [B1]. Vercel cron uses `CRON_SECRET` [VC8 V]. | Keep the existing Vault + bearer pattern; use constant-time comparison (the repo's `bearerMatches` is already there). |

## B5. Recommendation for Trifecta

**Decision.** Build the engine as a Postgres-native interpreter that reuses the existing tick: pg_cron every 30 to 60 seconds, pg_net POST to a Next.js route, the route claims due enrollments with a lease, executes one node per claim inside a budget, and writes the next state and the audit event in one transaction. Put the node executors behind a small interface, `execute(enrollmentId, nodeId, visitNo) -> result`, so a different dispatcher can call them later.

Reasons (each tied to a fact above):

1. **State is relational and user-facing.** Execution logs, enrollment history, stats per node, "contacts waiting at step X", bulk retry and bulk remove are core GHL UX [G10][G18]. In Postgres they are queries. In an external engine they need a second copy of the state.
2. **Workflows are data.** Tenants author graphs; they are not deployed code. Code-first engines make an interpreter per run, and each hits a per-run cap [VC2][IN2][TP3].
3. **Waits have no maximum in GHL** [G7]. Row-based waits cost nothing while sleeping and survive deploys; Inngest Pro caps a run at 90 days [IN2]; Vercel Workflow keeps old deployments alive [VC5].
4. **The audit must outlive vendor retention.** Vercel Pro keeps run data 7 days [VC2]; GHL 30 days [G10]. You need your own tables in every option, so the vendor's store is a second copy.
5. **Cost.** About $0 marginal against $99 to $169 (Inngest), $120 (Vercel Workflow events), $140 plus $500 minimum (Temporal) at L (B3, D).
6. **Reuse.** The repo already has the cron, the Vault secrets, the bearer check, the lease pattern and the "do nothing when unconfigured" behavior [B1].
7. **Smallest portable pieces.** pg_cron and pgmq are open-source Postgres extensions; the interface in the decision keeps the option to move dispatch to Vercel Workflow or Inngest.

Use tables with a lease for the "due enrollments" queue. Add pgmq only for outbound dispatch if you need separate retry, archive or per-contact FIFO (the group keys exist upstream; the Supabase-installed version is unverified). Two queue systems from day one is extra surface.

Limits to design around:

- pg_net: send one tick request, not one request per step (200 per second cap) [SB6].
- pg_cron: one or two jobs; the 8-concurrent limit is not a constraint [SB4].
- Tick budget: stay under the route's `maxDuration` (60 s now; Vercel allows up to 800 s on Pro) [VC6].
- Run-details table: add a cleanup job for `cron.job_run_details` [SB5].

### Cost when the recommendation is wrong

| Wrong in this way | What it costs | Evidence |
|---|---|---|
| Scheduler bug sends outside consent, after STOP, or outside the window | $500 per message, up to $1,500 if willful or knowing; also state claims (Florida $500 or actual damages, whichever is greater) | L2 V, L6 V |
| Duplicate or missed sends from a bad lease or tick | Customer-visible errors; GHL owners already report this class of bug | A2 #11 (3P) |
| Throughput outgrows the Postgres worker | Move dispatch to a vendor. Vendor fees are small next to engineering time: Inngest from $99/month, Vercel Workflow about $120/month at L events, Temporal $140 plus $500 minimum (D). The data model and the executors stay. Engineering effort for the move is my estimate: unquantified here. | B3 D |
| Wrongly choosing Vercel Workflow now | 7-day stored run data on Pro, so a second audit store anyway; in-flight runs pinned to old deployments; Queues still Beta; event bill rises with steps | VC2 V, VC3 V, VC5 V |
| Wrongly choosing Inngest now | Run length capped at 90 days on Pro for long waits; 24-hour trace history on Free, 7 days on Pro; contact data in event payloads leaves your boundary | IN1 V, IN2 V |
| Wrongly choosing Temporal now | Workers cannot run on Vercel serverless; history caps need Continue-As-New; $500 minimum for the Business plan | TP5 V, TP3 V, TP1 V |

### Trip-wires to revisit the decision [proposed thresholds, D]

- Oldest due enrollment older than 60 seconds for more than 15 minutes.
- Claim query p95 above 200 ms, or database CPU above 60% sustained.
- A product need for sub-second step latency or fan-out above 200 requests per second.
- A need for agent-style steps that run longer than the route limit (use Vercel Workflow for those steps only).
- Three or more production incidents from the scheduler in a quarter.

### Unverified items and what to do about them

| Item | Why it matters | Action |
|---|---|---|
| Official GHL premium action list | Pricing parity | Ask GHL support or read the agency wallet usage screen |
| GHL custom-code timeout | Custom code design | Test in a sandbox sub-account |
| Supabase-installed pgmq version (FIFO group reads) | Per-contact FIFO | Run `select extversion from pg_extension where extname='pgmq'` |
| Vercel Queues unit price | Cost if Queues is used | Read https://vercel.com/pricing for the region |
| State quiet-hour windows (FL, MD and others) | Default window | Counsel; compliance doc lists FL and MD at 8 to 8 |
| Twilio message-create idempotency | Duplicate SMS protection | Test with Twilio; until then guard in your own table |
| Whether Vercel Workflow has per-key concurrency | Per-contact limit | Read the Workflow SDK docs on flow control before choosing it |
| Trigger.dev checkpoint threshold (5 s vs 60 s) and 14-day TTL meaning | Cost and wait design | Ask Trigger.dev support |
| Next.js 16 behavior for route handlers and `proxy.ts` | Worker route code | Read `node_modules/next/dist/docs/` before coding |

---

# Sources

Tags: V = fetched and read 2026-10-08; S = search summary only; 3P = third party.

## GHL official help center and docs

- G1 V https://help.gohighlevel.com/support/solutions/articles/155000002292-workflow-actions-and-triggers-premium-and-standard (page title: A List of Workflow Triggers)
- G2 V https://help.gohighlevel.com/support/solutions/articles/155000002294 (What Are Workflow Actions? Complete List)
- G3 V https://help.gohighlevel.com/support/solutions/articles/155000003971-workflows-pro-plan-new-pricing-tiers
- G4 V https://help.gohighlevel.com/support/solutions/articles/155000001156-highlevel-pricing-guide
- G5 V https://help.gohighlevel.com/support/solutions/articles/155000006652-ai-product-pricing-update
- G6 V https://help.gohighlevel.com/support/solutions/articles/48001239875-workflow-settings-overview
- G7 V https://help.gohighlevel.com/support/solutions/articles/155000002470-action-wait-time-delay
- G8 V https://help.gohighlevel.com/support/solutions/articles/155000003328 (Goal Event)
- G9 V https://help.gohighlevel.com/support/solutions/articles/155000006656 (Version History and Restore)
- G10 V https://help.gohighlevel.com/support/solutions/articles/155000003992 (Execution Logs and Enrollment History)
- G11 V https://help.gohighlevel.com/support/solutions/articles/155000002471 (If/Else)
- G12 V https://help.gohighlevel.com/support/solutions/articles/155000003360-workflow-action-drip
- G13 V https://help.gohighlevel.com/support/solutions/articles/155000002253-custom-code
- G14 V https://help.gohighlevel.com/support/solutions/articles/48001237383-how-to-use-the-inbound-webhook-workflow-premium-trigger
- G15 V https://help.gohighlevel.com/support/solutions/articles/155000003305/ (Custom Webhook)
- G16 V https://help.gohighlevel.com/support/solutions/articles/155000005885-workflow-action-intent-detection
- G17 V https://help.gohighlevel.com/support/solutions/articles/155000001358-workflow-actions-conversation-ai
- G18 V https://help.gohighlevel.com/support/solutions/articles/155000001254-workflow-builder-walkthrough
- G19 S https://help.gohighlevel.com/support/solutions/articles/48001193281-loop-lockouts (fetch returned 404; thresholds from the search summary)
- G20 V https://marketplace.gohighlevel.com/docs/other/rate-limits/
- G21 V https://help.gohighlevel.com/support/solutions/articles/48000981696-sms-not-sending-delivering-to-contacts
- G22 V https://help.gohighlevel.com/support/solutions/articles/155000003270-workflow-action-dnd-contact
- G23 V https://help.gohighlevel.com/support/solutions/folders/155000001360 (CRM workflow actions folder)

## GHL ideas board and changelog (user requests and shipped changes)

- GI1 V https://ideas.gohighlevel.com/automations/p/ghl-puts-looping-wf-in-draft-send-notification
- GI2 V https://ideas.gohighlevel.com/automations/p/workflow-loop-repeat-limiter-step
- GI3 V https://ideas.gohighlevel.com/automations/p/please-add-an-option-to-queue-contacts-who-want-to-re-enter-a-workflow-but-are-a
- GI4 V https://ideas.gohighlevel.com/crm/p/data-retention-policy-workflow-audit-logs-etc
- GI5 V https://ideas.gohighlevel.com/automations/p/custom-workflow-error-notifications
- GI6 V https://ideas.gohighlevel.com/automations/p/new-setting-needed-limit-of-workflow-runs-per-x
- GI7 V https://ideas.gohighlevel.com/changelog/workflows-snapshot-improvements-no-more-stuck-contacts
- GI8 V https://ideas.gohighlevel.com/automations/p/and-or-in-wait-action
- GI9 V https://ideas.gohighlevel.com/automations/p/cant-create-a-workflow-for-existing-customers-thats-insaane-worklfows-only-work
- GI-PREM V https://ideas.gohighlevel.com/changelog/introducing-premium-triggers-actions-the-next-level-of-workflow-automation
- GI-AI S https://ideas.gohighlevel.com/changelog/ai-actions-in-workflows-now-more-powerful
- GI-GOAL S https://ideas.gohighlevel.com/changelog/goal-event-enhancements-now-with-support-for-task-status
- GI-DUP S https://ideas.gohighlevel.com/changelog/fixed-duplicate-workflows-created-from-snapshots
- GI-BULK S https://ideas.gohighlevel.com/bulk-actions

## Third-party pages on GHL (used only where GHL is silent)

- X1 3P https://marketingnativo.com/en/gohighlevel-premium-actions-cost/ (premium action list; states it was checked in July 2026; cites no GHL page)
- X2 S https://hlgrowthpartner.com/post/gohighlevel-premium-workflow-actions-costs-2026
- X3 S https://growthable.io/gohighlevel-tutorials/workflows/split-action-on-workflow-in-gohighlevel/ and https://growthable.io/gohighlevel-tutorials/workflows/workflow-action-in-gohighlevel-go-to/
- X4 S https://mastermind.helpscoutdocs.com/article/1203-troubleshooting-guide-for-custom-webhook-actions-in-workflows
- X5 S https://consultevo.com/gohighlevel-bulk-contact-actions-guide/
- X6 S https://www.newmotionit.com/blog/automation/gohighlevel-contacts-not-entering-workflow
- X7 S https://consultevo.com/gohighlevel-workflow-race-condition-fix/
- X8 S https://help.activecampaign.com/hc/en-us/articles/360021809200-Limits-per-Go-to-action-in-automation (fetch returned 403)

## Other automation engines

- H1 V https://knowledge.hubspot.com/workflows/workflow-enrollment-history
- H2 V https://knowledge.hubspot.com/workflows/view-workflow-changes
- H3 V https://knowledge.hubspot.com/workflows/workflows-faq
- H4 V https://developers.hubspot.com/docs/api-reference/latest/automation/workflow-actions/custom-code-actions
- H5 V https://knowledge.hubspot.com/workflows/add-re-enrollment-triggers-to-a-workflow
- Z1 V https://help.zapier.com/hc/en-us/articles/19220226086797-What-is-replay and https://help.zapier.com/hc/en-us/articles/8496241726989-Replay-Zap-runs
- Z2 V https://help.zapier.com/hc/en-us/articles/22495436062605-Set-up-custom-error-handling
- N1 V https://docs.n8n.io/flow-logic/error-handling/
- N2 V https://docs.n8n.io/hosting/scaling/queue-mode/
- N3 V https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.wait/
- N4 V https://docs.n8n.io/hosting/configuration/environment-variables/executions/
- N5 V https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.splitinbatches/
- N6 S https://docs.n8n.io/workflows/components/nodes/ (Retry On Fail and On Error settings, from a search summary)
- MK1 V https://help.make.com/automatic-retry-of-incomplete-executions

## Supabase

- SB1 V https://supabase.com/docs/guides/queues
- SB2 V https://supabase.com/docs/guides/queues/pgmq
- SB3 V https://supabase.com/docs/guides/queues/consuming-messages-with-edge-functions
- SB4 V https://supabase.com/docs/guides/cron
- SB5 V https://supabase.com/docs/guides/cron/quickstart
- SB6 V https://supabase.com/docs/guides/database/extensions/pg_net
- SB7 V https://supabase.com/pricing
- SB8 V https://supabase.com/docs/guides/functions/limits
- SB9 V https://supabase.com/docs/guides/queues/quickstart
- SB10 V https://supabase.com/docs/guides/database/postgres/row-level-security
- SB11 V https://supabase.com/docs/guides/database/extensions/pgaudit

## Vercel

- VC1 V https://vercel.com/docs/workflows (page is "Vercel Workflows"; the URL I first requested, /docs/workflow, resolves to it)
- VC2 V https://vercel.com/docs/workflows/pricing
- VC3 V https://vercel.com/docs/queues
- VC4 V https://vercel.com/docs/queues/pricing
- VC5 V https://vercel.com/docs/workflows/concepts
- VC6 V https://vercel.com/docs/functions/limitations
- VC7 V https://vercel.com/docs/cron-jobs/usage-and-pricing
- VC8 V https://vercel.com/docs/cron-jobs/manage-cron-jobs
- VC9 V https://vercel.com/docs/plans/pro-plan
- VC10 V https://vercel.com/docs/functions/usage-and-pricing
- VC11 V https://vercel.com/blog/a-new-programming-model-for-durable-execution (GA 2026-04-16)
- VC12 V https://workflow-sdk.dev/docs/foundations/versioning
- VC13 V https://workflow-sdk.dev/docs/foundations/errors-and-retries
- VC14 V https://workflow-sdk.dev/docs/configuration/worlds

## Inngest

- IN1 V https://www.inngest.com/pricing
- IN2 V https://www.inngest.com/docs/usage-limits/inngest
- IN3 V https://www.inngest.com/docs/guides/concurrency
- IN4 V https://www.inngest.com/docs/features/inngest-functions/error-retries/retries
- IN5 V https://www.inngest.com/docs/guides/handling-idempotency
- IN6 V https://www.inngest.com/docs/learn/serving-inngest-functions
- IN7 V https://www.inngest.com/docs/self-hosting
- IN8 V https://www.inngest.com/docs/guides/flow-control
- IN9 V https://www.inngest.com/docs/features/inngest-functions/steps-workflows/wait-for-event
- IN10 S https://www.inngest.com/docs/learn/how-functions-are-executed (execution definition, from a search summary)

## Trigger.dev

- TD1 V https://trigger.dev/pricing
- TD2 V https://trigger.dev/docs/limits
- TD3 V https://trigger.dev/docs/idempotency
- TD4 V https://trigger.dev/docs/queue-concurrency
- TD5 V https://trigger.dev/docs/how-it-works

## Temporal

- TP1 V https://docs.temporal.io/cloud/pricing
- TP2 V https://temporal.io/pricing
- TP3 V https://docs.temporal.io/cloud/limits
- TP4 V https://docs.temporal.io/cloud/actions
- TP5 V https://docs.temporal.io/workers
- TP6 V https://docs.temporal.io/encyclopedia/retry-policies

## Patterns, Postgres, law

- P1 V https://docs.stripe.com/api/idempotent_requests
- P2 V https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/ (301 to https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter)
- P3 V https://www.postgresql.org/docs/current/sql-select.html (locking clause)
- P4 V https://www.postgresql.org/docs/current/explicit-locking.html (advisory locks)
- P5 V https://www.postgresql.org/docs/current/functions-datetime.html (AT TIME ZONE)
- P6 V https://github.com/pgmq/pgmq
- P6b S https://docs.pgedge.com/pgmq/v1-12-0/fifo-queues/ (FIFO read modes)
- L1 V https://www.law.cornell.edu/cfr/text/47/64.1200 (eCFR redirected to a bot-check page and was not followed)
- L2 V https://www.law.cornell.edu/uscode/text/47/227
- L3 V https://www.burr.com/telephone-consumer-protection-act/the-fcc-delays-effective-date-of-tcpa-revoke-all-rule-until-january-31-2027 (law-firm summary of FCC order DA 26-12; FCC original not fetched)
- L4 V https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out
- L5 V https://www.twilio.com/docs/messaging/compliance/a2p-10dlc
- L6 V (no time-window text found) http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0500-0599/0501/Sections/0501.059.html

## Local files read

- C:\Users\Renan\Desktop\AI CRM Platform\supabase\migrations\20261008050127_worker_cron.sql
- C:\Users\Renan\Desktop\AI CRM Platform\supabase\migrations\20261008053927_worker_cron_trim.sql
- C:\Users\Renan\Desktop\AI CRM Platform\src\app\api\worker\route.ts
- C:\Users\Renan\Desktop\AI CRM Platform\src\lib\sync\worker.ts (grep only)
- C:\Users\Renan\Desktop\AI CRM Platform\docs\research\cross-cutting\compliance-and-hosting.md (grep only)
