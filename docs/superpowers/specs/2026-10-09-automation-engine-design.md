# Automation engine and first connectors (sub-project 4): design

Date: 2026-10-09. Status: draft for Renan's review.

Short names used below: **AE** `docs/research/agency-ops/automation-engine.md` (its bracketed ids, such as [G7], are that file's sources); **CN** `docs/research/agency-ops/connectors.md`; **CW** `docs/product/CLIENT-WORKFLOWS.md`; **AW** `docs/product/AGENCY-WORKFLOWS.md`; **CH** `docs/research/cross-cutting/compliance-and-hosting.md`; **R n** ruling n in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md`. **[A]** is an assumption (a default the owner can change); **[D]** is derived or computed here.

## 1. Why

Renan: "anything a business needs, we can create and automate" (`docs/product/ROADMAP.md` §4). He wants workflows that clients and the agency can show in demos, so the engine moved ahead of the Claude panel, the audit tool, the content studio and the brand kit (ROADMAP line 13). Mission check: it gives owners back time (CW lists 21 client workflows; AW puts a ceiling of hours saved on each of 52 agency workflows, all labelled) and money (for example, estimate follow-up puts $1,880–$3,750 a month at stake for HVAC, computed in CW §2).

The engine also has to beat GoHighLevel (GHL) where GHL is weak (AE A2): logs kept 30 days, silent loop locks, no retry or resume, an approximate test run, and edits that change in-flight runs. The cost of getting it wrong is set by law, not vendor fees: a text without consent, after STOP or outside the calling window is $500, up to $1,500 if willful, per message (AE summary item 8).

## 2. Scope

In:
1. The engine: workflow model, versions, the lease-based tick, idempotent steps, retries, dead letters, loop guards, an audit log.
2. Compliance gates enforced inside the engine at send time.
3. Five connectors, in this order: signed webhooks (in and out); Gmail send-only plus Google Calendar; Stripe; Twilio SMS with A2P 10DLC (ISV model); Google Business Profile reviews.
4. Six first templates, shipped in packs and installed switched off.
5. An AI step seam, plus a basic AI step (Decision 2).
6. UI: workflow list, builder, test run, execution log, and an HQ flag "Workflow failing".

Out (each named so nobody assumes it): custom objects (ROADMAP #4 lists them; CW-2.8, 2.11 and 2.12 need them; separate spec); custom code steps; a public API and a native Zapier app (webhooks cover Zapier, Make and n8n, CN rank 3); conversations inbox, AI receptionist and calls (#3); slot booking (#8); A/B split and drip batches; reading email (Gmail read scopes are Restricted and need a yearly CASA assessment, CN §9); missed-call text-back (on hold, §5).

## 3. Workflow model

**Definition.** A workflow is a tree stored as JSON and validated by a zod 4 schema (`src/lib/automation/definition.ts`):
- one trigger;
- settings;
- goals;
- `nodes`, an ordered list.

A node has a stable id (`n_` plus random characters). An if/else node holds `branches: [{ label, when, nodes }]` and an `else` list. The else list cannot be removed (GHL parity, AE A1.3). A branch's list ends by rejoining the steps after the if/else, unless it ends with `exit`. `go_to` jumps back to an earlier node, with a required `max` (default 3, at most 20 [A]). That gives a counted loop, which GHL lacks (AE A2 #4).

**Triggers (v1).**
- Contact created.
- Webhook received (a named inbound endpoint).
- Deal entered a stage (pipeline and stage).
- Tag added or removed.
- Appointment booked, changed, marked no-show or completed.
- Invoice overdue or paid.
- Agency subscription payment failed.
- Task completed.
- Review received.
- A2P status changed.
- Schedule: a daily time or a monthly day, in the client's time zone.
- Manual: started from a contact.

A trigger can carry a filter written in the segment condition grammar (rulings 14, 15 and 26). These triggers cover the first templates (§7) and the AE A4 parity list, except for call, reply-classification and segment-entry triggers, which need #3 or later work.

**Steps (v1).**
- Messages: send email, send SMS.
- Internal notice: a task plus an email to staff.
- Records: create task, add stage checklist, add note, add or remove tag, set field, move stage, create deal, assign owner.
- Outbound webhook.
- Stripe: create payment link or invoice.
- Google Calendar: create event.
- AI: `ai_classify` and `ai_draft` (§8).
- `approval`.
- Control: wait, if/else, go_to, exit.

**Waits.** There are three kinds:
- a duration;
- until a date, or an offset from a record date such as appointment start − 24 h or invoice due date + 1 day;
- until an event (reply, paid, booked, link clicked), with a timeout path.

Every wait has a maximum: 90 days by default, 365 at most [A]. When it is reached, the run takes a fallback path, so no run waits forever (AE A2 #7). If the target time has already passed, the author picks continue, skip or exit (GHL options, AE A1.3). A record-offset wait is recomputed when its record changes. A moved appointment moves its reminders.

**Goals and stops.** A workflow lists up to five goals `{ on: event, then: exit | go_to <node> }` [A]. Examples: paid, booked, replied, review link clicked, stage reached. A matching event pulls the run forward from wherever it is (AE A1.3). STOP always ends every SMS step for that contact (§5).

**Re-entry.** Settings:
- `subject`: one run per contact, deal, invoice or appointment. Several runs per contact are possible (CW §4.3).
- `reentry`: `never`, `after_end` or `queue`. Queue keeps one pending start for when the live run ends; GHL users have asked for this (GI3 in AE).
- `stop_on_reply`.

A unique index allows one live run per (workflow, subject).

**Versions and drafts.**
- Editing changes the draft.
- **Publish** validates the draft and makes an immutable version n+1.
- Each run is pinned to the version it started on (AE B4 #10). GHL instead applies edits to later steps of in-flight contacts (AE A1.5).
- "Move running contacts to this version" shows which runs would move: those at a node id that still exists. Runs at a removed node stay on the old version.
- Every version is kept (GHL keeps 10 versions or 30 days, AE A1.5). Restoring an old version copies it into the draft.

**Publish checks.** Publish refuses to make a version when any of these fails:
- every placeholder is known (§3, Placeholders);
- every send step declares a purpose (marketing or transactional);
- every wait has a maximum;
- every `go_to` has a `max`;
- no step is unreachable;
- `ai_draft` output that reaches a customer passes through `approval`;
- no SMS step sits in a workflow triggered by a call (§5);
- the workflow is within the size limits below.

**Placeholders.** `src/lib/automation/placeholders.ts` is one registry of `key → { label, resolve(context) }`:
- `business.name`, `business.phone` and `business.address` (first location);
- `business.timezone`;
- `business.booking_link` and `business.review_link` (new nullable `clients.booking_url` and `clients.review_url`);
- `contact.first_name`;
- `appointment.when` (local time);
- `invoice.pay_link`;
- `owner.name`.

The brand kit (1b) adds keys to the same registry and changes nothing else. A placeholder that resolves empty when the step runs fails that step permanently with a code such as `MISSING_VALUE business.booking_link`. That step's `on_fail` then applies (§4), so nothing ever sends "Hi ,". GHL's silent skips drew 102 votes (AE A2 #2).

**Published limits** (GHL publishes none, AE A2 #16) [A]:

| Limit | Value |
|---|---|
| Steps per workflow | 100 |
| Branches per if/else | 10 |
| Nesting depth | 5 |
| Webhook timeout | 10 s |
| Inbound payload | 256 KB (Vercel's body limit is 4.5 MB, AE B2) |
| Goals per workflow | 5 |

## 4. Execution

Postgres is the record and the executor, reusing the sync worker's pattern (AE B5). The worker it follows is `src/lib/sync/worker.ts`, `src/app/api/worker/route.ts` and `supabase/migrations/20261008050126_worker_batch_state.sql`.

**4.1 Events to runs.**
- Database triggers on contacts (insert, tag change), opportunities (stage change), tasks (done), appointments and invoices insert a row into `automation_events`.
- Webhook routes insert rows there too, after verifying the signature.
- A step's own writes are stamped with `caused_by_enrollment_id`, from a transaction setting that `engine_apply` sets (§4.3).
- The tick claims unprocessed events (`for update skip locked`) and finds enabled workflows by `(client_id, trigger_kind)`. It evaluates each filter and the re-entry rule, then inserts runs (`enrollments`) under the unique live-run index.
- Schedules use `workflows.next_fire_at`. A daily sweep emits `invoice.overdue` for open invoices past their due date, so a missed Stripe event cannot lose a chase.

**4.2 Tick and lease.**
- A second pg_cron job, `engine-tick`, runs every minute. It runs every 30 seconds if the hosted Postgres is 15.1.1.61 or later, which second-level schedules need (AE B2).
- The job calls `private.call_engine_tick()`. This is a copy of `call_sync_worker` (`supabase/migrations/20261008053927_worker_cron_trim.sql`): it reads Vault `engine_url` and the existing `worker_secret`, trims both, and does nothing when either is unset.
- The route `src/app/api/engine/route.ts` takes POST only, checks `bearerMatches`, and has `maxDuration = 60` with a 35 s budget (R46). It is added to the `src/proxy.ts` matcher exclusions, as `api/worker` is.
- `runEngine` loops until the budget runs out:
  1. claim events and match them;
  2. fire due schedules;
  3. `engine_claim(25)`: due runs `where next_run_at <= now() and status = 'active' and (locked_until is null or locked_until < now())`, ordered by `next_run_at`, `for update skip locked`, with at most one run per contact in a batch (`distinct on (contact_id)`). Each claim sets a 120 s lease [A]: one node is at most one 10 s provider call plus writes. The sync worker's 180 s lease covers longer batches (R44).
- Every write of a run's result is guarded by the claimed `locked_until`, as `saveJob` does.
- The tick is reconciliation-style: it takes whatever is due, so a lost pg_net call or a doubled tick does no harm (AE B4 #2, #9).
- **Kick.** Speed-to-lead promises a reply within a minute (CW-2.2), so intake routes start `runEngine({ enrollmentIds, budgetMs: 8_000 })` after their commit. The lease makes a race with the tick harmless. Read Next 16's docs on post-response work first (`AGENTS.md`).
- A cleanup cron trims `cron.job_run_details`, which Supabase does not clean (AE B5).

**4.3 Idempotent steps, at-least-once delivery.**

Every node visit has the key `enrollment_id:node_id:visit_no`. `step_runs` is unique on it (AE B4 #1).
- **Internal steps** (tag, field, task, note, checklist, stage move, deal) run in one service-role RPC, `engine_apply`, in one transaction. It:
  - checks the lease;
  - inserts the step run (a conflict means the step is already done, so it only advances);
  - applies one effect from a fixed list;
  - writes the audit event;
  - advances the run.

  The result is exactly-once. Checklists reuse `checklistTasks` (`src/lib/checklists.ts`) and the `tasks_checklist_once` constraint (`supabase/migrations/20261008181313_stage_checklists.sql`). Stage moves follow `move_opportunity` (R20).
- **External steps.** `engine_begin` commits the step run as `started`, plus a `messages` row as `sending` for SMS and email. Then the provider call runs, then `engine_finish`. A run reclaimed with a stale `started` row is handled by step kind:

| Step | On a lost outcome | Why |
|---|---|---|
| SMS, email, calendar event | Marked `unknown`, never re-sent automatically; the run continues. Twilio's status callback carries our message id (no contact data) and later sets delivered or failed. | At-most-once for messages (AE B4 #1, CW §4.7). Twilio and Google idempotency is unverified (AE B5). R35 already refuses blind retries of creates. |
| Outbound webhook | Re-sent with the same `webhook-id` | The receiver dedupes (Standard Webhooks, CN §1) |
| Stripe create | Re-sent with `Idempotency-Key` = step key | Stripe returns the first result for 24 h (AE B4 #1) |

**4.4 Per-contact concurrency.**
- One lease per run means one step at a time per run.
- One run per contact per claim batch.
- Every send decision takes `pg_advisory_xact_lock(hashtextextended('send:' || contact_id, 0))`, the R24 pattern, inside the send gate (§5). Two workflows therefore cannot both send to one contact past a cap (AE B4 #4).

**4.5 Errors, backoff, dead letters, resume.**

| Class | Examples | Engine does |
|---|---|---|
| Permanent | 4xx validation, Twilio 21610 (after STOP), missing consent, missing placeholder | The node's `on_fail` |
| Auth | 401 or 403, revoked token | Marks the connection invalid. Steps that need it wait (up to 72 h [A]) with reason `CONNECTION_INVALID` and the HQ flag fires. Reconnecting resumes them. |
| Rate limit | 429 | Waits for `Retry-After`; uses no attempt (R44, R45) |
| Transient | 5xx or timeout on an idempotent call | Retries at about 1 min, 5 min, 30 min, 2 h, 8 h and 24 h, with full jitter, capped at 72 h total [A]. The ladder sits between Zapier's 5 replays, Make's 8 attempts and HubSpot's 3 days (AE A3). |
| Unknown | 5xx or timeout on a send | `unknown`, as in 4.3 |

Each action node has `on_fail`, a per-step error path (Zapier and n8n have these, AE A3):
- `stop` is the default for webhooks, Stripe and AI. The run becomes `failed`, which is the dead letter.
- `continue`.
- `path`: an error branch.
- Sends blocked by a gate default to a task fallback ("Text not sent: no SMS consent. Contact them another way."), so a block becomes a person's job, never a silent skip (CW §4.3).

Failed runs can be retried from the failed node, have the step skipped, or be removed, for one run or in bulk. GHL documents none of these (AE A2 #8, #9). "Send again" after an `unknown` message is a deliberate new visit (a new key).

**4.6 Loop guards** (AE B4 #5), defaults [A]:

| Guard | Default | Basis |
|---|---|---|
| Node visits per run | 500 | [A] |
| `go_to` | its own `max` | §3 |
| Runs per (workflow, contact) | 10 per 24 h | GHL locks at 50 in 30 min (AE A1.10, search summary); ActiveCampaign 10 in 24 h (AE A3, search summary) |
| Self-trigger | An event caused by a run of workflow W never starts W again | `caused_by_enrollment_id` |
| Sends per contact | §5 caps | CH §3 |

When a guard fires, only that run pauses, with a reason code. An audit event is written and the HQ flag fires. The workflow stays on. GHL silently moved such workflows to Draft (AE A2 #3).

**4.7 Audit and retention.** `enrollment_events` is append-only: the worker role and users get no update or delete grant. Each row holds:
- the actor;
- the node and the version;
- the event kind and a reason code;
- `detail` with ids and codes only: the branch taken and why, the consent row id, the window inputs (zone, local time, rule) and the provider id.

It never holds field values or message bodies. Permanent delete therefore never rewrites history, the rule of the parity pack's audit log (`2026-10-08-ghl-parity-pack-design.md` §5.5). The table is partitioned by month (AE B4 #8). Retention:
- operational events and message metadata: 13 months (Decision 5);
- consent and opt-out records: 5+ years (CH §3, §7);
- inbound webhook payloads: cleared once processed, and after 7 days at the latest [A].

## 5. Compliance gates (enforced in the engine, not the UI)

Every customer message runs `private.send_gate(contact, channel, purpose)` at send time, never at enrollment (CW rule 1). It runs in the database, under the per-contact lock, in the order below. The first failure decides the outcome. A gate that cannot be evaluated holds the step 15 minutes [A], then blocks and creates the task (fail closed, CW §4.4).

| # | Gate | Rule | When it fails |
|---|---|---|---|
| 1 | Text-back block | A platform constant: no SMS step may run in a workflow whose trigger is a call event. Publish refuses it, and the executor refuses it too. Counsel has not confirmed the consent basis (`docs/offers/starter/FACT-CHECK.md`, "Still open"). | Refused; the contact and the callback task are still created (CW-2.1) |
| 2 | Counsel holds | Per-client and per-workflow flags in `messaging_settings.holds` (CW §4.4 #6) | Block → task |
| 3 | Consent | Latest row per (contact, channel, purpose), the `consentsInForce` rule (`src/lib/consents.ts`). SMS needs `granted`. Transactional email needs "not revoked". Marketing email needs `granted` (CW-2.4). A step whose purpose counsel has not ruled on uses marketing (CW rule 7). | Block → email if allowed, else task |
| 4 | Opt-out | A revoked row, or the phone's SHA-256 in `sms_suppressions` (which survives contact deletion, §14 item 4) | Block (permanent) |
| 5 | A2P (SMS) | `messaging_settings.a2p_status = 'approved'`. Unregistered 10DLC traffic is blocked by carriers (error 30034, CH §2). | Block → email, else task (CW rule 3) |
| 6 | Quiet hours (customer SMS, every purpose; CW rule 2) | Contact's IANA zone, at send time; one national window, Mon–Sat 9:00–20:00 and Sun 12:00–20:00 local (Decision 3). It is the overlap of the state rules in CH §3 (CT 9–20, FL and MD 8–20, TX Sunday from noon, federal 8–21) [D], so no contact state is needed. Unknown zone: 12:00–20:00 ET, Sun 15:00–20:00 ET, the overlap of the continental zones [D, method of AE B4 #6]. Unknown zone with a 907 or 808 area code: hold and a task "Set this contact's time zone". | Hold to the next open slot (no attempt used) |
| 7 | Frequency caps | Marketing SMS ≤ 3 per 24 h per contact everywhere (the FL, OK and MD rule, CH §3). All SMS ≤ 5 per 24 h [A]. One chase message per day per contact across invoice and estimate runs (CW-1.2). | Hold to when the cap allows |
| 8 | Content | The first SMS to a contact gets the business name and "Reply STOP to opt out" (Twilio policy, CH §2). Card numbers (regex plus Luhn) block and alert (CH §8). Reg Z trigger terms block in marketing (CH §9). The pack's `ai_scripts.never` phrases apply. No revenue promises (CW rule 4). | Block → task |

Revocation:
- An inbound STOP (Twilio's keywords) or a plain-language opt-out from a fixed phrase list [A] inserts revoked `sms` rows for both purposes and adds the phone to `sms_suppressions` before the next tick.
- One confirmation goes out within 5 minutes (CH §3), unless Twilio's own STOP reply is on. The plan checks which.
- Error 21610 is treated the same way (AE B4 #7).
- Queued sends need no cancel job: every held or waiting send re-runs the gate when it wakes.
- A "revoke all channels" switch is built and left off. The FCC rule is delayed to 2027-01-31 (CH §3).

Alerts to staff are internal and not held. Staff opt in at setup, and their STOP is honoured (CW rule 2).

## 6. Connectors v1

| Connector | Auth | Where secrets live | Events in | Rate limits (CN) | Approval Renan starts |
|---|---|---|---|---|---|
| **Webhooks, in** | Standard Webhooks HMAC-SHA256 (`webhook-id`, `webhook-timestamp`, `webhook-signature`), or a per-endpoint key in a header or (Google Ads) the payload's key field. Never in the URL. Timestamp tolerance 5 min [A, Stripe's library default, CN §1]. | Signing secret in Vault `conn_hook_<endpoint id>` | `/api/hooks/in/<public id>`: read the raw body and verify before parsing; dedupe on `webhook-id` or the provider's id (unique per endpoint); 200 fast; field mapping to contact fields and a consent row; find-or-fill via `import_contacts` fill-only (R42) | Ours | None |
| **Webhooks, out** | Standard Webhooks signature, secret per endpoint | Vault | n/a | 10 s timeout | None |
| **Gmail send-only + Google Calendar** (one OAuth app) | OAuth 2.0, offline access. Scopes `gmail.send` (Sensitive, not Restricted, so no CASA) and `calendar.events` (narrowest; sensitivity unverified) | Refresh token in Vault `conn_google_<client id>`; access token kept in memory only | Calendar: poll changed events every 5 min [A] with incremental sync (push channels need renewal and "are not 100% reliable", CN §8); no Gmail read | Gmail 6,000 units/min per user, a send costs 100 (60 sends a minute [D]); Workspace 2,000 messages a day per user; Calendar 600 requests/min per user | Google Cloud project and consent screen. It needs the live domain, privacy policy and terms (AW, approval clocks #2). Review takes 3–5 or 10 business days; plan for 10. An unverified app is capped at 100 users for life. |
| **Stripe**: agency billing | Platform secret key (Renan's account) | Vercel env `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | `@self` subscription and invoice events write `client_billing.billing_status` (the same four words, Agency OS §4) plus new `stripe_customer_id` and `stripe_subscription_id`; each event re-fetches the object, because order is not guaranteed and duplicates happen | 100 req/s live, 25 per endpoint | None documented |
| **Stripe**: client payments | Connect Standard OAuth; keep only `stripe_account_id`. The OAuth tokens are deprecated: calls use the platform key plus `Stripe-Account` (CN §7). | `connections.account_ref` | `@accounts` events update an `invoices` mirror; payment links and invoices are created with an idempotency key | as above; read allocation per account | Platform profile for Connect (time unverified) |
| **Twilio SMS + A2P (ISV)** | Parent account API key; one subaccount per client (1,000 by default). Exact subaccount auth to be verified (CN §12 marks it unverified). | Vercel env for the parent key; subaccount and Messaging Service SIDs in `connections` | Inbound message and status callbacks, verified with `X-Twilio-Signature` (HMAC-SHA1 over URL and parameters). The A2P intake form collects the CH §2 brand and campaign fields and submits Secondary Customer Profile, Brand, Messaging Service and Campaign. A daily status poll writes `a2p_status`. | REST concurrency gives 429 (number unverified); 225 or 120 messages a second per campaign by Trust Score; Sole Proprietor about 3,000 a day | Twilio account, Trifecta's Primary Customer Profile, and Trifecta's own brand and campaign (week 0). Vetting is 3–7 business days, vendor-reported (AW), unverified at Twilio (CN §12). |
| **Google Business Profile** | OAuth `business.manage`, added to the same Google app (sensitivity unverified) | Same Vault secret | Poll reviews every 30 min per location [A] instead of Pub/Sub in v1 (Decision 9); new review → event; the approved AI reply is posted by the approver's action | 300 QPM after approval (0 before); edits 10/min per profile | Access request form; needs a profile verified 60+ days. Review time is "14 days" in a search excerpt (unverified). |

All provider calls go through one helper that maps provider errors to codes before anything is stored or logged (a provider message can quote a phone number, the `failureCode` rule in `src/lib/sync/worker.ts`).

**Build order.**

| Phase | What it ships | Outside wait |
|---|---|---|
| E1 | Engine, internal steps, webhooks in and out, UI, HQ flag, agency onboarding template, demo | None |
| E2 | Gmail plus Calendar: email steps, appointments, reminders, digest | Google verification. Built and tested earlier with Renan's own accounts as test users (keep it to a few: the 100-user cap is for life). |
| E3 | Stripe: agency billing first, then Connect and the invoice chaser | None documented |
| E4 | Twilio, A2P intake, SMS steps, STOP | Per-client vetting |
| E5 | Google Business Profile and the AI step | Access approval |

Webhooks and email come first, as asked. Renan starts the Twilio, Google and Business Profile approvals in week 0, because those waits are outside our control (CN, "Start the clocks"). He also pastes `ANTHROPIC_API_KEY` into Vercel himself. Claude never creates accounts or enters keys (AW).

## 7. First templates

Picked from CW's top-10 by pain count, plus the brief's list. The highest two are left out because they cannot run yet: CW-2.9 needs AI voice (#3), and CW-2.1 is on hold. Templates live under a new validated `workflows` key in packs (`src/lib/packs/schema.ts`, the way the Proposal Generator added `roi`). Base packs carry the universal templates, and overlays replace by key (R13). Packs stay at version 1 (R17). Installing a pack creates each template as **published version 1, switched off**. A person tests it and turns it on (Decision 7).

| Template | Trigger → steps (v1) | Before A2P | After A2P adds |
|---|---|---|---|
| Speed-to-lead (CW-2.2, rank 3) | Inbound lead webhook or contact created from a form → find or create the contact and deal with source and consent evidence → reply now (SMS if the gates pass, else email; a held SMS goes at the next open slot) → wait 15 min for a reply [A] → one nudge → task for a person. AI qualifying waits for #3. | Email reply + task | Texts |
| Reminders and no-show rebook (CW-2.3, rank 9) | One run per appointment → confirmation → reminders 24 h and 2 h before [A] → staff call task if no confirmation → on no-show: rebook message within 1 h [A], second after 2 days [A], then a task | Email + tasks | Texts; reply keywords C or R [A] |
| Invoice chaser (CW-1.2, rank 7) | One run per invoice, invoice overdue → reminders at 1, 7 and 14 days with the pay link [A] → task to call at 30 days [A]; goals: paid, dispute, reply. Needs Stripe Connect (E3). Its companion CW-1.1 (payment link on job complete; staff-entered amount, never AI) ships with it. | Email | Texts |
| Review request (CW-2.5) | Deal reaches Paid, or appointment completed → wait 1 day [A] → the same ask to every customer, with a tracked review link (no gating, no incentive) → one reminder after 3 days [A]; goal: link clicked, or a new review when the Business Profile is connected. Purpose: marketing (CW default). | Email | Texts |
| Daily digest (CW-3.1, rank 10) | Schedule 7:00 in the client's zone [A] → counts from queries → a fixed sentence template (mode A in v1; numbers come from queries only) → email the owner; skip days with nothing to report | Email | Text to an opted-in owner |
| Agency onboarding (AW 3.1–3.9; Agency OS §6) | Trifecta's deal enters any Onboarding stage, or Discovery held, Proposal sent, Contract out or Live → add that stage's checklist tasks (the manual button's logic, run automatically). A2P status changed → write the onboarding deal's `a2p_status` field and add a task. | All internal | n/a |

Once Stripe is live, the agency's own dunning (AW 7.3) is the next template: payment failed → `past_due`, which fires the existing "Payment problem" flag → email → task after the second failure. Every template's SMS steps fail closed into email or tasks until A2P is approved, so all six run usefully before approval.

## 8. AI step

**Seam.** `src/lib/ai/step.ts` exposes `runAiStep({ kind, input, guardrails }) → { output, model, tokens }`. The Claude panel (2b) reuses the same module later.

| Kind | Input | Output | Default model [A] |
|---|---|---|---|
| `classify` | Whitelisted fields | One label from a closed list, plus `none` | `claude-haiku-4-5-20251001` |
| `draft` | Whitelisted fields | Text | `claude-sonnet-5-5` |
| `summarize` | Whitelisted fields | A note | `claude-sonnet-5-5` |

- `claude-opus-5-5` is available per step for hard drafts.
- Inputs are whitelisted record fields, the stage text and the client's approved facts (CW §4.5).
- Output is checked against a zod schema. A label outside the list counts as `none`.
- The AI never writes an amount; amounts come from fields (CW §4.5).
- The guardrails are the pack's `ai_scripts.never` list.
- **AI drafts, a human approves**: an `ai_draft` that reaches a customer must pass an `approval` node. The node names an approver, has a timeout and an escalation, and a timeout never sends (CW §4.3). Mode B (sending inside an approved script) waits for #3.

**Rules.**
- Prompts and outputs are never logged. The log keeps the model, token counts and the label.
- A per-client monthly AI cap applies [A].
- With no key set, AI steps fail closed into their `on_fail` with "AI not configured".
- Healthcare is excluded (CH §1).

## 9. UI

Design-pass rules apply: tables scroll inside cards, labels are words not colours, and every form uses `method="post"` (R32).

- **Workflow list** at `/clients/[clientId]/workflows`. Columns:
  - name and trigger;
  - On or Off;
  - version;
  - active, waiting and failed runs;
  - last run;
  - "Needs" in plain words, such as "Texts wait for A2P approval" or "Connect Google to send email".

  Owners and admins see the switch. A banner lists failing workflows.
- **Builder** at `…/workflows/[workflowId]`. It is a vertical list of step cards: the trigger card first, branches as indented lists under their condition, and native inputs.
  - Why a list and not a canvas: it is the stored tree drawn one-to-one. It works by keyboard, with a screen reader and at 375 px (the AA bar the Proposal spec set). It needs no graph library. Every first template is linear with if/else.
  - Cost if wrong: a canvas can later draw the same tree.
  - Each card shows its 30-day counts: reached, held, failed (AE A1.6 per-node stats).
  - Publish shows the validator's errors inline.
- **Test run.** Pick a contact through the POST search RPC, so the term never appears in a URL (R48). The run evaluates branches and gates, renders every message with real data, and fast-forwards waits ("would wait until Tue 9:00 America/Chicago"). It applies nothing and sends nothing. It writes the normal log format with `test = true`, which fixes the approximate test GHL warns about (AE A2 #12).
- **Execution log.** Runs per workflow, filtered by status, version and date. Each run shows a timeline in plain words, from `src/lib/automation/describe.ts` (like `src/lib/sync/describe.ts`), for example "Held: quiet hours, sends 9:00 Tue (contact's zone America/Chicago)" or "Blocked: no SMS consent → task created". There are bulk Retry, Skip step and Remove actions. The contact page gets an "Automations" section. Names are joined in at render time and never stored in events.
- **HQ flag "Workflow failing".** It fires when a client has at least one failed run, a run paused by a loop guard, or an invalid connection that a workflow needs. Basis: product fact, like "Sync failed". Changes:
  - `agency_hq_summary` gains a `workflow_problems` count;
  - `clientFlags` (`src/lib/hq/flags.ts`) gains `workflow_failing`, with the label "Workflow failing";
  - staff see the flag.

  Agency owners and admins also get one email a day per failing workflow [A], from the agency's connected Gmail.
- **Connections** at `/clients/[clientId]/settings/connections`: the Google, Stripe, Twilio and A2P intake, Business Profile and webhook endpoints, each with a status and its outside wait.

## 10. Data

Migrations are made with `supabase migration new` and never edited after commit. Every grant is explicit, every function in `public` revokes execute from `public` and `anon`, and definers use `search_path = ''` (R6, R7, R11, R12).

| Table | Key columns | Users may |
|---|---|---|
| `workflows` | client_id, key, name, draft (jsonb), enabled (default false), current_version_id, trigger_kind, next_fire_at | Members: select; insert and update the draft (column grant without `enabled` and `current_version_id`) |
| `workflow_versions` | workflow_id, version (unique per workflow), definition, published_by/at | Select only; created by `workflow_publish` |
| `enrollments` | workflow_id, version_id, contact_id, subject_type/id, status (`active`, `paused`, `failed`, `completed`, `exited`), node_id, visit_no, next_run_at, locked_until, attempt, wait (jsonb), error_code, reentry_pending, test | Select |
| `step_runs` | enrollment_id, node_id, visit_no (unique together), status, attempt, provider_ref, error_code | Select |
| `enrollment_events` | partitioned by month; ids, kind, reason_code, detail (ids and codes), actor | Select; nobody updates or deletes |
| `automation_events` | kind, source, external_id (unique per client and source), subject ids, payload (cleared once processed), caused_by_enrollment_id, processed_at | None |
| `messages` | contact_id, enrollment_id, channel, direction, purpose, status (…, `unknown`, `demo`), provider_id, error_code, body | Select. The send also writes an `activities` row (type `sms` or `email`), so the timeline shows it. |
| `connections` | provider, status, account_ref, scopes, vault_secret_name, last_error_code | Select status; writes through owner/admin RPCs |
| `messaging_settings` | one per client: a2p_status and SIDs, holds, caps | Owners and admins write |
| `webhook_endpoints` | direction, public_id, url (out), mapping, auth_mode, enabled | Owners and admins write |
| `sms_suppressions` | client_id, phone_sha256, source; no foreign key to contacts | None (definer only) |
| `appointments` | contact_id, opportunity_id, starts_at, ends_at, status, google_event_id | Members, like tasks |
| `invoices` | contact_id, opportunity_id, stripe_invoice_id (unique), amount_cents, due_on, status, hosted_url | Select |

New columns:
- `contacts.timezone` (IANA, nullable; Decision 4);
- `clients.booking_url` and `clients.review_url`;
- `client_billing.stripe_customer_id` and `stripe_subscription_id`.

Every client table's select policy is `client_id = any (array(select private.accessible_client_ids()))` (R8). Owner/admin writes use `private.admin_client_ids()`.

Functions:
- Users call (security definer; first statement checks client access, role and aal2):
  - `workflow_publish`;
  - `workflow_set_enabled` (owner or admin);
  - `enrollment_retry`, `enrollment_skip` and `enrollment_remove` (owner or admin; bulk takes an id array).
- The engine calls (service_role only):
  - `engine_claim`, `engine_claim_events`, `engine_apply`, `engine_begin` and `engine_finish`;
  - `send_gate`;
  - `connection_secret_store` and `connection_secret_read`, the `ghl_token_store` pattern (`supabase/migrations/20261008025704_sync_infra.sql`), whose secret is deleted with its row by trigger.

Code lives in `src/lib/automation/`: definition, placeholders, executors, gate client, describe and runEngine. Service-role database access goes through `scopedDb` (`src/lib/sync/scoped-db.ts`).

## 11. Security

- **RLS** on every new table, as in §10. Staff read everything about their clients. They edit drafts and run tests. Only owners and admins publish, turn on, retry, skip, remove, connect accounts or edit webhook endpoints (Decision 1). These rules live in the database, not the UI.
- **Service role** is confined to the engine route, the webhook routes and the OAuth callbacks, through `scopedDb`. Every engine query filters `client_id`, because the service key bypasses RLS (AE B4 #8). When the parity pack's trash lands, engine queries also filter `deleted_at is null`, and trashing a contact ends its runs (parity spec §5.6).
- **Secrets.**
  - Per-client secrets live in Vault and are read for one call only.
  - Platform keys live in Vercel env and are set by Renan.
  - Every secret comparison is constant-time (`bearerMatches`).
  - OAuth `state` is single-use and bound to the session.
  - No secret or token is ever logged.
- **No contact data in URLs or logs** (R30, R48).
  - Public links carry an HMAC-signed token only: `/u/<token>` for one-click unsubscribe (POST, RFC 8058 headers on marketing email, CH §6) and `/r/<token>` for the tracked review link.
  - Console logs carry codes and ids.
  - Events carry ids and codes.
  - Prompts are not logged.
  - The new public routes are excluded from the proxy, like `/p/`, and serve `Cache-Control: no-store`.
- **No new anon function.** The public routes use the service role after checking a signature or token, so the guard in `supabase/tests/rls.test.sql` is unchanged.
- **Outbound webhook SSRF.**
  - HTTPS on port 443 only.
  - The host is resolved with Node's `https.request` `lookup` option, and the request refuses any address that is loopback, private (10/8, 172.16/12, 192.168/16), link-local (169.254/16, which includes cloud metadata), CGNAT (100.64/10), multicast or reserved, or IPv6 ::1, fc00::/7, fe80::/10, or an IPv4-mapped form of any of these.
  - The connection goes to the checked address, so DNS rebinding cannot swap it.
  - Redirects are not followed.
  - The response is read up to 64 KB, and only its status is stored.
  - Only owners and admins set URLs.
  - The body is built from an explicit field list, so contact data leaves only by choice.
- **Abuse.** At go-live, add Vercel Firewall rate limits on `/api/hooks/*`, `/u/*` and `/r/*` (the Proposal spec §12 approach). Inbound bodies over 256 KB are refused.

## 12. Costs

All figures below are labelled. The engine options use AE B3's assumption: 5 steps per run, S = 50,000 steps a month, L = 2,000,000 [D].

| Option | S | L | Notes |
|---|---|---|---|
| **Postgres-native (chosen)** | about $0 marginal | about $0 marginal; tick invocations about $0.03; at most about $63 of CPU if every tick used 41 s | Supabase Pro $25 is already paid (AE B3) |
| Inngest | $99 | $120–$169 | Runs capped at 90 days on Pro |
| Trigger.dev | about $0.59 | Pro $50 | |
| Vercel Workflow | $3 | $120, plus compute | Pro keeps 7 days of run data |
| Temporal Cloud | $3.50 | $140, plus a $500 minimum on Business | Workers cannot run on Vercel |
| *GHL reference* | Workflow Pro $10, $25 and $50 a month for 10k, 30k and 65k premium executions; $0.01 each pay as you go (AE A1.9) | | |

| Usage cost | Figure | Source |
|---|---|---|
| SMS | $0.0083 a segment, plus carrier $0.0035–$0.005; local number $1.15 a month | CN §12; CH §2 |
| 10DLC | Brand $4.50 (low-volume) or $46 (standard, with vetting); campaign vetting $15; $1.50–$10 a month per campaign | CN §12 (†); CH §2 |
| Gmail, Calendar, Business Profile | No per-call fee found; quotas as in §6 | CN §8, §9, §25 |
| Stripe | Card 2.9% + 30¢; Billing 0.7% pay as you go, or Invoicing 0.4% per paid invoice; Payment Links included; Connect Standard ("Stripe handles pricing") adds no platform fee | CN §7 |
| AI, per 1M input / output tokens | Haiku 4.5 $1 / $5; Sonnet 5.5 $2 / $10; Opus 5.5 $4 / $20 | Anthropic's rate card as cached in the Claude API reference on 2026-09-25. Not a repo file: verify before the plan. |
| AI, per call [D] | Classify (1,000 in, 50 out, Haiku): about $0.0013. Draft (2,000 in, 300 out, Sonnet): about $0.007. GHL charges $0.01 per Workflow AI action (AE A1.7). | Token counts [A] |
| Worked example [D] | 600 one-segment reminder texts a month: $7.08–$7.98, plus $1.15 for the number, plus $1.50–$10 for the campaign | Rows above |

## 13. Testing

**Unit (Vitest):**
- The definition schema and every publish check.
- Placeholder rendering, including that an empty value fails the step.
- The quiet window across both DST changes, an unknown zone, Sundays, and the 907 and 808 holds.
- The retry ladder and error classification (21610 permanent, 429 free of attempts, a 5xx on a send gives `unknown`).
- Standard Webhooks signing and verifying: round trip, wrong secret, old timestamp.
- The SSRF classifier, over every IPv4 and IPv6 range and the mapped forms.
- Loop-guard counters.
- Every pack's templates against the schema.
- `clientFlags` with `workflow_failing`.

**pgTAP:**
- RLS on every new table, for owner, admin, staff and outsider.
- Staff cannot enable, publish or retry.
- Versions and events are immutable.
- `engine_claim` skips locked rows, honours the lease and takes one run per contact.
- `step_runs` uniqueness.
- The `send_gate` truth table: latest consent wins; revoked; suppression after a contact delete; A2P not approved; a hold; the caps; fail closed.
- `agency_hq_summary` counts, and the existing `hq_scale` bounds.
- No new function executable by anon.

**Integration** (`tests/integration`, R3; mock providers in the style of `tests/e2e/mock-ghl.ts`):
- Speed-to-lead from a signed webhook: email within the kick.
- A duplicate delivery makes one run.
- Two ticks at once run each step once.
- A crash between send and record leaves `unknown` and no resend.
- The retry ladder ends in a dead letter, and a retry resumes it.
- A quiet-hours hold, then the send.
- STOP blocks a queued SMS.
- A tag workflow that feeds itself pauses with a notice and stays on.
- Version pinning, and moving runs to a new version.
- An invalid connection holds steps; reconnecting resumes them.
- An SSRF target is refused.

**E2E (Playwright):**
- Installing a pack lists its workflows as Off.
- Staff cannot see the switch.
- Edit, publish, then a test run shows the log and sends nothing.
- Bulk retry of failed runs.
- The HQ flag appears.
- 375 px has no sideways scroll.
- An axe scan.

**Demo** (`docs/demo.md` rules):
- Demo agencies (`agencies.is_demo`) run workflows for real, but providers are swapped for a recorder, and every message shows "Demo: not sent" (Decision 10).
- Add the seed records and their test to `tests/unit/scripts/demo-data.test.ts`.

## 14. Where the sources disagree, and the resolution

1. **Build order.** ROADMAP rows 2b and 1b still say the Claude panel and the brand kit come before the engine. ROADMAP line 13 (updated 2026-10-08) and the brief put the engine first. Resolution: engine first. Placeholders come from the client record, and the brand kit adds keys later.
2. **Quiet hours.** CW rule 2 uses 8:00–20:00 [A] with per-state overrides. Contacts store no state or address, and CW's open decision 4 lists Texas two ways. Resolution: one national window, the overlap of the CH §3 state rules (Mon–Sat 9–20, Sun 12–20). It needs no state data and covers both Texas readings. Cost: 8–9 a.m. and Sunday mornings are lost where the law allows them.
3. **A2P status.** It exists only as the agency onboarding deal's `a2p_status` field (CW §4.6; `packs/overlays/ai-agency.json`). Resolution: `messaging_settings.a2p_status`, fed by Twilio, is the one the gate reads. A template copies it to the deal field.
4. **Consent retention.** Consents cascade-delete with their contact (`supabase/migrations/20261007210134_core_schema.sql`), and the parity pack's purge deletes them. CH §3 and §7 require 5+ years of opt-out records. Resolution: `sms_suppressions` keyed by a phone hash, not linked to contacts.
5. **Workflow count.** Agency OS §7 says 49 agency workflows; AW has 52 rows. Resolution: AW's 52.
6. **"No service-role code in src"** (Agency OS §9) against an engine that must run without a user. Resolution: the sync worker's precedent (R9, `scopedDb`), confined to the engine and webhook routes.
7. **Approval times.** Google says 3–5 business days in one place and 10 in another (CN). A2P is "3–7 business days" per AW, unverified per CN §12. Resolution: plan on 10 business days and 7+ business days.
8. **Tick interval.** AE B5 recommends 30–60 s; CW-2.2 wants a reply within one minute. Resolution: a one-minute cron (30 s if Postgres allows it) plus the intake kick.
9. **Reply detection.** CW workflows stop on a reply, but Gmail is send-only, and read scopes are Restricted and need CASA (CN §9). Resolution: SMS replies are seen through Twilio. Email replies go to the owner's inbox, and staff press "Mark replied", which emits the event.
10. **Pack "never" wording.** "Take card numbers; send a payment link" (CW open decision 2). Resolution: the engine sends links and the AI never takes numbers. The `workflows` pack change rewrites those lines to read "Never take card numbers; send a payment link instead".
11. **Haiku model id.** The brief gives `claude-haiku-4-5-20251001`. The Claude API reference lists the alias `claude-haiku-4-5`. Resolution: the brief's id, which names a fixed version.

## 15. Decisions for Renan

1. **Who may edit and switch on.** (Recommended: staff edit drafts and run tests. Owners and admins publish, turn on or off, retry, skip, remove, connect accounts and edit webhooks. Turning on sends real messages, with $500–$1,500 per-message exposure; this matches ruling 10 and Proposal decision 6.)
2. **AI step in v1.** (Recommended: include a basic step, `classify` on Haiku and `draft` on Sonnet, but only behind an `approval` node, under a per-client monthly cap, as the last phase (E5), so cutting it delays nothing. About $0.001–$0.007 a call [D] against GHL's $0.01. Seam only is the fallback if the Claude panel spec changes the client module.)
3. **Quiet window.** (Recommended: Mon–Sat 9:00–20:00 and Sun 12:00–20:00 in the contact's zone; 12:00–20:00 ET when the zone is unknown. Owners may narrow it, not widen it. Counsel confirms it with the other open questions below.)
4. **Contact time zone.** (Recommended: add `contacts.timezone`; when it is empty, use the overlap window, never the location's zone. Resolves CW open decision 6.)
5. **Log retention.** (Recommended: 13 months for run events and message metadata, against GHL's 30 days; 5+ years for consent and opt-out records.)
6. **Builder v1 as a list with branches**, not a canvas. (Recommended: yes, for the reasons in §9.)
7. **Pack templates install as published version 1, switched off.** (Recommended: yes; a person test-runs each one and turns it on.)
8. **Email transport in v1.** (Recommended: Gmail send-only for every email, including staff notices, sent from the agency's or the client's own address. Add Resend or Postmark only when per-client sending domains are needed; that is CN rank 14, with DNS per client.)
9. **Business Profile reviews: polling in v1.** (Recommended: every 30 min per location; Pub/Sub when volume needs it.)
10. **Demo.** (Recommended: demo agencies run workflows for real with sends recorded as "Demo: not sent". The demo shows live automation and never claims a send.)
11. **Caps and retries** [A]. (Recommended:
    - SMS caps: 3 marketing SMS per 24 h per contact everywhere, 5 SMS of any kind, and one chase message a day across invoices and estimates;
    - retries at about 1 min, 5 min, 30 min, 2 h, 8 h and 24 h, within 72 h;
    - loop guards: 500 node visits per run and 10 runs per workflow per contact in 24 h.)
12. **Counsel questions to send now.** (Recommended:
    - the missed-call text-back basis (blocked until answered);
    - whether review requests and estimate follow-ups are marketing or informational (marketing until answered);
    - the quiet window;
    - Oklahoma's holiday list;
    - night texts to web-form leads in FL, OK, MD, NJ and TX.)

## Renan's answers (2026-10-09)

Approved as written, with every recommended default in "Decisions for Renan": staff edit drafts and run tests, owners and admins publish, switch on or off, retry, connect accounts and edit webhooks; a basic AI step in v1 behind an approval step with a per-client monthly cap, built last; the quiet window as proposed pending counsel; `contacts.timezone` with the overlap window when empty; 13-month run logs and 5+ year consent and opt-out records; a list builder with branches; pack templates installed as version 1, switched off; Gmail send-only for v1 email; Business Profile reviews polled every 30 minutes; demo agencies run workflows with every message recorded as "Demo: not sent"; the caps, retry ladder and loop guards as proposed (assumptions). The five counsel questions go to Renan's lawyer; missed-call text-back stays blocked until answered. AI prices and the open Twilio/Google items are re-checked against official pages before the plan.

## Scope addition (Renan, 2026-10-09): more connectors

Renan chose every connector group and "any others that businesses will need". After E1–E5, the engine adds, ordered by `docs/research/agency-ops/connectors.md` score (S effort before M before L), each gated by its outside approval:
- E6 cheap pack on webhooks: Zapier / Make / n8n recipes, Slack alerts, Google Ads lead forms, Calendly, Clio Grow lead push.
- E7 leads and calls: Meta Lead Ads (App Review + Business Verification), CallRail.
- E8 docs and office: BoldSign e-sign (fills the Proposal Generator's e-sign seam), Outlook / Microsoft 365 via Graph (publisher verification).
- E9 business systems: QuickBooks Online (connect, paid-invoice sync; Intuit questionnaire), Jobber, Housecall Pro (MAX plan; partner OAuth).
- E10 others: Retell or Vapi AI voice, Resend or Postmark, Google Ads API reporting, Clio Manage, ServiceTitan, Xero, DocuSign / Dropbox Sign / PandaDoc, Telnyx, Google Drive (`drive.file`), Cal.com.
Every connector task verifies its API facts against the provider's official docs first; nothing marked † or unverified in the research is built on until checked.

## Rule (Renan, 2026-10-09): every connector must be useful

"Make sure the connectors we add are useful in some way with our software, it's not just there to connect and do nothing." Every connector ships with at least one concrete use wired end to end — an engine trigger, an engine action, a shipped workflow template, a number on a screen (HQ, client dashboard, monthly report) or a Proposal Generator feature — plus an integration or e2e test proving that use against the provider's sandbox or a mock. A connector whose only effect is "connected" is cut or folded into one that has a use (for example Telnyx becomes a provider option on the SMS action).

## Scope addition (Renan, 2026-10-09): payment processors

A payment-provider seam: every provider implements create/send/record (and refund where supported) plus one inbound webhook feeding the engine triggers "payment received" and "payment failed". Payments mark the deal paid, write the timeline, feed the "money recovered" report and HQ, and fill the Proposal Generator's take-first-payment seam; the invoice chaser, deposit/milestone and failed-payment templates work with any connected provider. Providers in order: Stripe (E3), Square, PayPal, QuickBooks Payments (via QuickBooks Online), LawPay for law firms (held behind counsel review of trust-account rules, ROADMAP G3), and one consumer-financing provider for HVAC, roofing and remodel jobs (ROADMAP G2), chosen after verifying which offer a public API. Card numbers never touch Trifecta (provider-hosted links and checkouts only). Every provider's API, webhook signing, fees and approval gate are verified against official docs before coding; no fee is invented.

## Scope addition (Renan, 2026-10-09): texting through the connected GHL account

Trifecta is already A2P-approved on its GoHighLevel number. Add a third SMS provider option alongside Twilio and Telnyx: **send through the client's connected GHL account**, using GHL's conversations API (endpoint, scopes and rate limits verified against marketplace.gohighlevel.com docs in a "Verify first" step; nothing built on an unverified endpoint). Every send still passes the full send gate (consent, opt-out, closed days, quiet hours, caps, content). A2P status for this provider comes from the connected GHL account. This lets texting work before a Trifecta-owned Twilio number is registered; moving to Twilio later needs its own A2P registration (to verify whether an existing brand carries over).
