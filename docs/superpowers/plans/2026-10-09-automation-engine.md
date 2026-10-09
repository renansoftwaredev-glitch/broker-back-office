# Automation Engine and Connectors (sub-project 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Trifecta's workflow engine (versioned workflows, a lease-based tick inside Postgres, idempotent steps, retries, dead letters, loop guards, an audit log, compliance gates at send time) and the connectors that give it real work to do: signed webhooks, Gmail and Google Calendar, Stripe and a payment-provider seam with more processors, Twilio SMS with A2P, Google Business Profile, a basic AI step, and the E6–E10 connector groups, each wired to a trigger, an action, a template or a number on a screen.

**Architecture:** Postgres is the record and the executor, on the sync worker's pattern: pg_cron calls `POST /api/engine` every minute; the route claims due runs with a 120 s lease and walks one node per claim. Internal steps commit in one service-role RPC (`engine_apply`), so they happen exactly once; external steps are `engine_begin` → provider call → `engine_finish`, and a lost outcome is handled by delivery class (messages are never re-sent automatically). Every customer message passes `private.send_gate` inside `engine_begin`, under a per-contact advisory lock. Connectors plug into one registry (`src/lib/automation/catalog.ts`): each one declares its triggers and actions, and the builder, the publish checks and the executor read the registry, never a hard-coded list. All service-role access goes through `scopedDb`.

**Tech Stack:** Next.js 16.4 App Router, React 19.3, TypeScript strict, Tailwind 4.3 (shadcn/base-ui), Supabase Postgres with RLS, pg_cron, pg_net, Vault, zod 4.6, Vitest 5 (`npm test`, `npm run test:int`), Playwright 1.64, pgTAP. New dependencies, each added by the task that first needs it, with `--save-exact`: `stripe` (Task 25) and `@anthropic-ai/sdk` (Task 33). Every other provider is called with `fetch`.

**Spec:** `docs/superpowers/specs/2026-10-09-automation-engine-design.md` is the authority, including its final sections ("Renan's answers (2026-10-09)", which approves every recommended default, and the three 2026-10-09 scope additions: more connectors, "every connector must be useful", payment processors). Later instructions from Renan on 2026-10-09 (GHL screens in `docs/research/agency-ops/ghl-seen-in-app.md`; payments match and beat lists in `docs/research/agency-ops/ghl-payments-and-integrations.md`) are folded in below and listed under "Amendments". The rulings in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` are binding. `AGENTS.md` applies: this Next.js differs from training data. The plan relies on these docs in `node_modules/next/dist/docs/01-app/`, read for it:
- `03-api-reference/03-file-conventions/route.md`: Route Handlers; `request.text()` gives the raw body (needed before any signature check); a `POST` handler is never cached; dynamic segments arrive as a Promise in `params`.
- `03-api-reference/04-functions/after.md`: `after(callback)` runs after the response, inside the route's `maxDuration`, even when the handler threw. It is the kick (§4.2).
- `03-api-reference/03-file-conventions/02-route-segment-config/maxDuration.md`: `export const maxDuration = 60` on the engine route; for Server Actions it is set on the page.
- `03-api-reference/03-file-conventions/proxy.md` § Matcher: excluded paths skip the session gate; Server Functions are POSTs to their page route.
- `02-guides/server-actions.md` and `02-guides/caching-without-cache-components.md`: actions run one at a time per client; ruling 4 keeps Cache Components off, so every page renders per request.

**Execution:** subagent-driven. Tasks run strictly in sequence, 1 → 66, one at a time, in one worktree: there is one local database and one e2e port (3000), and every task may reset the database. Each phase ends with its own full gate.

**Amendments (2026-10-09), folded into the task text so each brief carries them:**
- A1 Scope: connector phases E6–E10 after E5 (spec "Scope addition: more connectors"), plus a payments phase P after E5 (spec "Scope addition: payment processors"; Renan's order Stripe, Square, PayPal, Authorize.net, NMI, QuickBooks Payments, LawPay held, one financing provider; manual and offline payments; one default provider per client; no Razorpay, Adyen or Mercado Pago).
- A2 Rule: every connector is useful (spec "Rule"): each connector task has a **Used by** block and a test proving that use end to end; the cut list is below.
- A3 GHL-informed items: a per-client closed-days calendar read by the gate (Task 5) with optional per-workflow pause (Task 9); builder auto-save (Task 13); the describe-it seam (Task 18); the connector registry (Task 1); a usability acceptance line on every new screen.
- A4 GHL payments "match" list (invoices with late fees, tips, installments, deposits and reminders; recurring invoices; estimates; payment links; text-to-pay; coupons; refunds; taxes; triggers and actions for each) and "beat" list (subscription reminders, a Cancel Subscription action, failed-payment retry for every provider), in Phase P. Processing charges and fees by payment method (surcharging) are **not built**: `docs/product/GHL-PARITY.md` row M23 is SKIP for legal risk until counsel confirms; Task 34 only reserves a column fixed at 0, and the question is on the lawyer list. Every fee or limit keeps its basis tag from that file; nothing it marks unverified is built on before its Verify first step.

## Before Task 1

- Work on branch `feat/automation-engine`, created from `main` **after the Proposal Generator (plan `2026-10-08-proposal-generator.md`, Tasks 1–13) is merged**. That plan adds ruling 52, the anon allow-list in `rls.test.sql`, `src/lib/proposals/build.ts` (`ProposalContent.next_steps.actions`) and the `/p/` proxy exclusion; Tasks 25 and 52 extend them. The GHL parity pack is **not** built: no task uses roles UI, trash, `audit_log` or `private.require_*`. When parity lands, engine queries add `deleted_at is null` and trashing a contact ends its runs (spec §11).
- Rulings: this plan appends **ruling 53** (Task 10). The parity ledger already uses 51 and the Proposal Generator 52; reserve 53 in the parity ledger so its next ruling takes 54.
- Local Supabase must be running. After every migration run `npm run gen:types`. Pack content changes keep `version: 1` (ruling 17); a task that changes packs re-seeds with `npx supabase db reset && npm run seed:packs`.
- Migrations are created only with `npx supabase migration new <name>`; the plan writes `<stamp>_<name>.sql`.
- A pgTAP count that a guard file holds today (`select plan(n)`) is not repeated here: each task says by how much it grows.

## Global Constraints

From the spec (verbatim):
- "Every customer message runs `private.send_gate(contact, channel, purpose)` at send time, never at enrollment (CW rule 1)." "A gate that cannot be evaluated holds the step 15 minutes [A], then blocks and creates the task (fail closed, CW §4.4)." (§5)
- "Marked `unknown`, never re-sent automatically; the run continues." (§4.3, SMS, email, calendar event) "R35 already refuses blind retries of creates."
- "Every write of a run's result is guarded by the claimed `locked_until`, as `saveJob` does." (§4.2)
- "When a guard fires, only that run pauses, with a reason code. An audit event is written and the HQ flag fires. The workflow stays on." (§4.6)
- "`enrollment_events` is append-only: the worker role and users get no update or delete grant." "It never holds field values or message bodies." (§4.7)
- "A placeholder that resolves empty when the step runs fails that step permanently with a code such as `MISSING_VALUE business.booking_link`." (§3)
- "All provider calls go through one helper that maps provider errors to codes before anything is stored or logged." (§6)
- "Migrations are made with `supabase migration new` and never edited after commit. Every grant is explicit, every function in `public` revokes execute from `public` and `anon`, and definers use `search_path = ''` (R6, R7, R11, R12)." (§10)
- "Every client table's select policy is `client_id = any (array(select private.accessible_client_ids()))` (R8). Owner/admin writes use `private.admin_client_ids()`." (§10)
- "Users call (security definer; first statement checks client access, role and aal2)." (§10)
- "Service role is confined to the engine route, the webhook routes and the OAuth callbacks, through `scopedDb`. Every engine query filters `client_id`." (§11)
- "Per-client secrets live in Vault and are read for one call only." "Platform keys live in Vercel env and are set by Renan." "Every secret comparison is constant-time (`bearerMatches`)." "OAuth `state` is single-use and bound to the session." "No secret or token is ever logged." (§11)
- "No contact data in URLs or logs (R30, R48)." "Public links carry an HMAC-signed token only." "The new public routes are excluded from the proxy, like `/p/`, and serve `Cache-Control: no-store`." "No new anon function." (§11)
- Outbound webhook SSRF rules exactly as §11 lists them (HTTPS on 443 only; refused address classes; connection to the checked address; no redirects; 64 KB read; status only stored; owners and admins set URLs; explicit field list).
- "Design-pass rules apply: tables scroll inside cards, labels are words not colours, and every form uses `method="post"` (R32)." (§9)
- "Prompts and outputs are never logged." "With no key set, AI steps fail closed into their `on_fail` with "AI not configured"." "Healthcare is excluded (CH §1)." (§8)
- "Claude never creates accounts or enters keys (AW)." (§6)
- "Every connector ships with at least one concrete use wired end to end ... plus an integration or e2e test proving that use against the provider's sandbox or a mock." (Rule)
- "Card numbers never touch Trifecta (provider-hosted links and checkouts only). Every provider's API, webhook signing, fees and approval gate are verified against official docs before coding; no fee is invented." (Payment processors)
- "Every connector task verifies its API facts against the provider's official docs first; nothing marked † or unverified in the research is built on until checked." (More connectors)

From the rulings and earlier plans (binding):
- Functions use `set search_path = ''` and schema-qualified names. Definer helpers live in `private`, are `stable security definer`, check `aal2`, revoke execute from `public, anon, authenticated` and grant only what they need (rulings 8, 11, 12). Service-role functions revoke from `public, anon, authenticated` and grant to `service_role`.
- Tables start closed; every grant is explicit (rulings 6, 7, 11). Policies use `client_id = any (array(select private.<helper>()))` (ruling 8). Children reference parents with composite `(client_id, id)` foreign keys, so the database refuses cross-tenant links (core schema).
- Every new pgTAP file opens with `begin;`, then `select plan(n);`, then the exact guard block that `tests/unit/scripts/pgtap-guard.test.ts` checks (copy `supabase/tests/rls.test.sql` lines 9–14). Fixture ids go in temp table `fx` with `grant select on fx to authenticated`; roles switch with `set local request.jwt.claims` and `set local role`, with the five UUIDs of `rls.test.sql` (M owner `1111…`, M2 `2222…`, O outsider `3333…`, S staff `4444…`, D admin `5555…`).
- Every new public table gets, in its own task: a fixture row in `rls.test.sql` (the "member sees every table" check), its policy verbs in the `rls.test.sql` verb `case`, and its grant line in the `schema.test.sql` grant-matrix `case` (both only when different from the default full set).
- Server actions validate with zod (`begin`), take the actor from the session (ruling 20), map database errors with `dbFailure` (code and message only).
- Service-role code reaches the database only through `scopedDb(admin, clientId)` (ruling 9; ruling 53 lists the files allowed to create the admin client).
- Search terms and contact data never go in a URL (rulings 30, 48); the test-run contact picker uses `search_contacts` (POST).
- E2E: each spec has its own members with their own TOTP factors (rulings 29, 32); `hydrated(page)` before the first fill or click; `workers: 1`; a `test.describe.serial` file runs whole.
- Stage only the task's own files (`git add <paths>`), never `git add -A`.
- Money is integer cents; dates are `"YYYY-MM-DD"`; times are `timestamptz`; time zones are IANA names.
- Logs carry codes and ids only: `console.error("<where>", { code, ids })`.

## Review Focus

1. **A text sent without consent, after STOP, on a closed day, outside the quiet window, or before A2P approval.** Inputs: the latest consent row revoked after an older grant; a suppression row whose contact was deleted and re-imported with the same phone; a2p_status `submitted`; 08:59 and 20:00 local in Chicago, both DST change days, Sunday 11:59; an unknown zone at 11:59 ET; an unknown zone with a 907 number; a closed day that repeats yearly across New Year; a queued SMS whose contact texts STOP while it waits. Expected: no provider call; the step holds to the next open slot or blocks into email or a task, with the reason in plain words. Tests: Task 5 pgTAP `latest consent wins: a revoke after a grant blocks`, `suppression survives a contact delete`, `A2P not approved blocks SMS and offers email`, `20:00 Chicago is closed and holds to 09:00 next day`, `the spring-forward Monday opens at 09:00 local`, `Sunday after fall-back opens at 12:00 CST`, `unknown zone opens only at 12:00 ET`, `an unknown 907 number holds with ZONE_NEEDED`, `a yearly closed range across New Year holds every message to Jan 2 local midnight`, `send_anyway passes a closed day but not the quiet window`. Task 28 integration `STOP blocks a queued SMS`.
2. **A duplicate send after a retry, a doubled tick, or a duplicate webhook delivery.** Expected: each step key runs once; a lost send outcome becomes `unknown` and is never re-sent; a webhook delivered twice makes one run. Tests: Task 7 pgTAP `a second engine_apply of the same visit changes nothing`, `engine_begin of a started visit reports it, never a second message`. Task 9 integration `two ticks at once run each step once`, `a crash between send and record leaves unknown and no resend`. Task 11 integration `a duplicate delivery makes one run`.
3. **A runaway loop** (a tag workflow that adds its own trigger tag; a go_to without end; two workflows feeding each other). Expected: that run pauses with a reason, an audit event and the HQ flag; the workflow stays on; no 11th run in 24 h. Tests: Task 6 pgTAP `an event caused by a run of W never starts W again`, `the 11th run for one contact in 24 h is refused with RUNS_PER_DAY`. Task 7 pgTAP `the 501st node visit pauses the run`, `go_to counts are kept per node`. Task 9 integration `go_to past its max takes the next node`, `a tag workflow that feeds itself pauses with a notice and stays on`.
4. **A webhook, run or step reaching another client.** Inputs: client A's secret on client B's endpoint; a mapping that names another client's contact id; an engine effect naming a stage of another client; an OAuth callback state from another user. Expected: 401 or a refused write, nothing created. Tests: Task 11 integration `client A's signature on client B's endpoint is refused`. Task 7 pgTAP `an effect naming another client's record is refused (23503)`. Task 3 pgTAP RLS matrix. Task 20 integration `a state made by another user is refused`.
5. **SSRF through an outbound webhook.** Inputs: `https://127.0.0.1`, `https://[::ffff:10.0.0.1]`, a host that resolves to 169.254.169.254, a host whose second lookup would change, `http://`, port 8443, a 302 to an internal address, a 10 MB response. Expected: refused before connecting, or status only stored after 64 KB. Tests: Task 12 unit `isBlockedAddress refuses %s`, `a literal private address is refused without a lookup`, `the socket connects to the address that was checked`, `a redirect is not followed`, `the response is read up to 64 KB`; Task 12 integration `an SSRF target is refused and the run follows on_fail`.

Also pinned (outside the five): secrets and contact data in logs (Task 9 integration `no log line carries the token, the phone or a body`), and a demo message actually sent (Task 19 integration `a demo agency's send calls no provider and records Demo: not sent`).

---

## Connector value

Every connector below is wired to at least one use in the same task (rule A2). "Gate" is what Renan starts himself; lead times are in "For Renan". Basis tags are those of `docs/research/agency-ops/connectors.md` (CN) and `ghl-payments-and-integrations.md` (GP).

| Connector (task) | What the business gets | Trigger, action or screen it powers | Template it unlocks | Gate |
|---|---|---|---|---|
| Webhooks in (11) | Leads from any form or tool become contacts in seconds | Trigger "Webhook received"; contact find-or-fill with consent | Speed-to-lead | None |
| Webhooks out (12) | Hand records to Zapier, Make, n8n or any tool | Action "Send webhook" | Any (hand-off step) | None |
| Gmail send-only (21) | Email from the owner's own address | Action "Send email"; staff notices; daily failing alert | Speed-to-lead, reminders, review request, digest, invoice chaser | Google OAuth verification |
| Google Calendar (22) | Bookings show and reminders move with them | Triggers "Appointment booked/changed/no-show/completed"; action "Create calendar event"; record-offset waits | Reminders and no-show rebook | Google OAuth verification |
| Stripe, agency billing (25) | Trifecta's own clients' billing status stays current; first payment from a proposal | `client_billing.billing_status`; HQ "Payment problem"; trigger "Agency subscription payment failed"; Proposal "pay" action | Agency dunning | None documented |
| Stripe Connect (26) | Clients take card payments by link or invoice | Actions "Create payment link", "Send invoice", "Refund"; triggers "Payment received/failed", "Invoice overdue/paid"; HQ and dashboard "Collected this month" | Invoice chaser; payment link on job complete | Platform profile (time unverified) |
| Manual and offline (24) | Cash and checks count like card payments | Action "Record payment"; same payment triggers and effects | Invoice chaser stops on a recorded check | None |
| Twilio SMS + A2P (27–30) | Texts that respect consent, STOP, A2P and quiet hours | Action "Send SMS"; triggers "Reply received", "A2P status changed"; STOP handling | SMS paths of every template; agency onboarding A2P step | Twilio account, Trifecta's profile, brand and campaign; per-client vetting |
| Google Business Profile (31, 33) | New reviews seen and answered | Trigger "Review received"; review goal; dashboard "New reviews this month"; reply posted on approval | Review request (goal); AI review reply | GBP API access form; profile verified 60+ days |
| Claude AI step (33) | Drafts and labels a person approves | Actions "AI classify", "AI draft", "AI summarize" | AI review reply; digest summary | `ANTHROPIC_API_KEY` set by Renan |
| Square (39) | Trades already on Square get paid through workflows | Payment provider: link, invoice, refund, webhook | Invoice chaser, deposits, failed payment | Verify first: developer app |
| PayPal (40) | Customers pay with PayPal or Venmo where PayPal offers it | Payment provider: link or invoice, refund, webhook | Invoice chaser, deposits | Verify first: REST app |
| Authorize.net (41) | Merchants on Authorize.net (Renan's own account) | Payment provider: hosted payment page, refund, webhook | Invoice chaser, failed payment | Verify first: hosted page, signature key |
| NMI (42) | Merchants on NMI gateways | Payment provider, only if a provider-hosted page exists | Invoice chaser, failed payment | Verify first: hosted payment option |
| Consumer financing (43) | HVAC, roofing and remodel buyers apply for financing from a link | Action "Send financing application"; trigger "Financing approved/declined" | Estimate follow-up with financing | Merchant or partner agreement; counsel on Reg Z wording |
| LawPay (44, held) | Law firms take fees into operating or trust accounts correctly | Payment provider for law clients | Law invoice chaser, deposits | Counsel on IOLTA rules first (ROADMAP G3); LawPay partner access |
| Zapier, Make, n8n recipes (45) | Any of 7,000+ tools in and out with no code | Recipe docs plus mapping presets on Webhooks in/out | Speed-to-lead from any form tool | None (Zapier webhooks need a paid Zapier plan, CN §3) |
| Slack (46) | The team sees new leads and failures where it works | Action "Post to Slack"; HQ failing alert copy | Speed-to-lead staff alert | None |
| Google Ads lead forms (47) | Ad leads reach the owner within a minute | Trigger "Webhook received" with the Google Ads preset (`google_key`, `lead_id` dedupe) | Speed-to-lead | None (key per form) |
| Calendly (48) | Bookings made on Calendly enter the CRM | Booking source → appointments and "Appointment booked/cancelled" | Reminders and no-show rebook; agency discovery-call checklist | Client's paid Calendly plan (webhooks, CN §5) |
| Clio Grow (49) | Law intake leads land in Clio's inbox | Action "Push lead to Clio Grow" | Law speed-to-lead | Client's inbox token |
| Meta Lead Ads (50) | Facebook and Instagram leads, natively | Trigger "Meta lead received" → speed-to-lead | Speed-to-lead | App Review + Business Verification |
| CallRail (51) | Calls and forms with their marketing source | Timeline call entries with source; trigger "Tracked call/form"; monthly report "leads by source" numbers | Speed-to-lead from forms; missed-call task | API key per account |
| BoldSign (52) | Contracts signed online, then the deal moves | Action "Send for e-signature"; trigger "Document signed"; Proposal "sign" action | Deposit and milestone invoices (CW-1.4); agency contract-out | BoldSign API plan |
| Microsoft 365 (53) | Outlook users send and book from their own account | Email provider option; calendar provider option | All email and reminder templates | Publisher verification |
| QuickBooks Online + QuickBooks Payments (54) | Books stay current without re-keying; QuickBooks invoices can be paid | Paid invoice → QuickBooks; QuickBooks invoice paid → deal paid; payment provider | CW-1.6 paid invoices to QuickBooks; invoice chaser | Intuit questionnaire |
| Jobber (55) | Field jobs drive follow-ups | Triggers "Job completed", "Client created" | Payment link on job complete; review request | Review above 5 paying accounts † |
| Housecall Pro (56) | Same, for Housecall Pro users | Triggers "Job completed", "Customer created" | Payment link on job complete; review request | Client's MAX plan; partner OAuth |
| Retell AI voice (57) | AI-answered calls on the timeline, with follow-up tasks | Trigger "AI call ended"; calls table | After-hours hand-off (tasks only; texts blocked by gate 1) | None (account and key) |
| Resend (58) | System email from the client's own domain | Email provider option | All email templates | Per-client DNS (SPF, DKIM) |
| Telnyx (59) | A lower-cost sender for the same SMS steps | SMS provider option (not a separate connector) | All SMS paths | 10DLC carrier review |
| Google Ads API (60) | Ad spend next to leads and won value | Monthly report "cost per lead"; HQ tile "Ad spend this month" | None (report numbers) | Developer token (Basic/Standard) |
| Clio Manage (61) | Matters drive the law pipeline | Trigger "Matter stage changed"; action "Create matter" | Law intake hand-off | Developer application review |
| ServiceTitan (62) | Leads booked into ServiceTitan; jobs back | Action "Book in ServiceTitan"; trigger "Job status changed" | Speed-to-lead → booking; review request | Partner program; Leads platform setup |
| Xero (63) | Paid invoices into Xero | Paid invoice → Xero invoice and payment | CW-1.6 for Xero users | Certification (plan-dependent, unverified) |
| DocuSign, Dropbox Sign (64) | Clients who already pay for them sign through them | E-sign provider options on "Send for e-signature" | Same as BoldSign | DocuSign Go-Live; Dropbox Sign app approval |
| Google Drive (65) | Signed contracts filed in the client's Drive | Action "Save file to Drive" (`drive.file`) | E-sign signed → save PDF | None beyond the Google app |
| Cal.com (66) | Bookings from Cal.com, like Calendly | Booking source option | Reminders and no-show rebook | None for webhooks |

**Cut, with the reason (rule A2):**
- **Vapi:** a second AI-voice vendor with the same use as Retell (call events); CN §14 recommends picking one and starting with Retell. Add it as a voice option only when a client needs it.
- **Postmark:** a second transactional-email vendor with the same use as Resend; nothing it adds is used by any template.
- **PandaDoc:** its distinct value is proposals, which the Proposal Generator does; signing is covered by BoldSign, DocuSign and Dropbox Sign; CN §18 says build only if clients ask.
- **Razorpay, Adyen, Mercado Pago:** not US providers or excluded by Renan (GP A1; Renan 2026-10-09).
- **Telnyx as a stand-alone connector:** folded into the SMS action as a provider option (Task 59).
- **Gmail read, native Zapier app, custom code steps:** out of scope in the spec §2.

---

## Task map

| # | Phase | Builds (spec) | Type |
|---|---|---|---|
| 1 | E1 | Action and trigger registry; workflow definition schema (§3, A3) | logic |
| 2 | E1 | Placeholders, rendering, publish checks (§3) | logic |
| 3 | E1 | Engine tables, closed days, guards (§10, A3) | DB |
| 4 | E1 | Workflow and run functions for people (§3 versions, §4.5, §10) | DB |
| 5 | E1 | Messaging tables and the send gate (§5, A3) | DB |
| 6 | E1 | Event capture, matching, schedules, loop guards on start, the claim (§4.1, §4.2, §4.6) | DB |
| 7 | E1 | Step functions: apply, hold, stop, begin, finish (§4.3, §4.6, §4.7) | DB |
| 8 | E1 | Error classes, retry ladder, provider fetch, content gate (§4.5, §5 gate 8, §6) | logic |
| 9 | E1 | `runEngine`: internal and control steps, waits, goals (§4) | logic + integration |
| 10 | E1 | Engine route, cron, maintenance, kick, proxy, ruling 53 (§4.2, §4.7) | route + DB |
| 11 | E1 | Webhooks in (§6) | route + integration |
| 12 | E1 | Webhooks out and the SSRF guard (§6, §11) | logic + integration |
| 13 | E1 | Workflow list and builder with auto-save (§9, A3) | UI |
| 14 | E1 | Test run, execution log, bulk actions, contact Automations (§9) | UI |
| 15 | E1 | Connections and Closed days settings (§9, A3) | UI |
| 16 | E1 | HQ "Workflow failing" (§9) | DB + logic + UI |
| 17 | E1 | Pack templates installed Off; agency onboarding; "never" lines (§7, §14.10) | packs + DB |
| 18 | E1 | Describe-it seam (A3) | logic |
| 19 | E1 | Demo recorder and seed; **E1 gate** (§13 Demo) | integration + gate |
| 20 | E2 | Google OAuth, Vault refresh token, the poll seam (§6) | connector |
| 21 | E2 | Email through Gmail, unsubscribe and review links, staff notices, daily failing alert (§6, §9, §11) | connector |
| 22 | E2 | Appointments and Google Calendar (§3 waits, §6) | connector |
| 23 | E2 | E2 templates, "Mark replied"; **E2 gate** (§7, §14.9) | packs + gate |
| 24 | E3 | Payment seam, invoices, payments, default provider, manual payments, HQ and dashboard numbers (A1) | DB + logic |
| 25 | E3 | Stripe agency billing, agency dunning, Proposal "pay" (§6, §7) | connector |
| 26 | E3 | Stripe Connect, overdue sweep, invoice chaser; **E3 gate** (§6, §7) | connector + gate |
| 27 | E4 | Twilio connection, subaccounts, Send SMS, status callbacks (§6) | connector |
| 28 | E4 | Inbound texts, STOP, opt-out phrases, 21610 (§5 revocation) | connector |
| 29 | E4 | A2P intake and status poll (§6) | connector + UI |
| 30 | E4 | SMS paths in templates; **E4 gate** (§7) | packs + gate |
| 31 | E5 | Google Business Profile reviews (§6) | connector |
| 32 | E5 | Approval step and approvals (§8) | logic + UI |
| 33 | E5 | AI step, monthly cap, review reply; **E5 gate** (§8) | logic + gate |
| 34–44 | P | Payments depth (A4) and processors (A1); **P gate** in 44 | mixed |
| 45–49 | E6 | Zapier/Make/n8n, Slack, Google Ads leads, Calendly, Clio Grow; **E6 gate** in 49 | connectors |
| 50–51 | E7 | Meta Lead Ads, CallRail; **E7 gate** in 51 | connectors |
| 52–53 | E8 | BoldSign, Microsoft 365; **E8 gate** in 53 | connectors |
| 54–56 | E9 (Part 2) | QuickBooks Online + Payments, Jobber, Housecall Pro; **E9 gate** in 56 | connectors |
| 57–66 | E10 (Part 2) | Retell, Resend, Telnyx, Google Ads API, Clio Manage, ServiceTitan, Xero, DocuSign/Dropbox Sign, Google Drive, Cal.com; **E10 gate** in 66 | connectors |

Order: strictly 1 → 66. A phase gate is `npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`, all PASS, with the pass counts per suite recorded in the task report.

## File structure

```
src/lib/automation/
  registry.ts        T1   ActionSpec, TriggerSpec, Delivery, ConnectorKey, actionSpec(), triggerSpec(), listActions(), listTriggers()
  catalog.ts         T1+  the one registry: core specs plus one import line per connector
  definition.ts      T1   workflowSchema, parseDefinition, node helpers, LIMITS
  placeholders.ts    T2   PLACEHOLDERS, placeholderKeys, renderText
  publish-check.ts   T2   publishErrors
  needs.ts           T13  neededConnectors, workflowNeeds
  errors.ts          T8   ProviderError, classify, retryDelayMs
  content.ts         T8   contentCheck (gate 8), hasCardNumber
  run.ts             T9   runEngine, ENGINE_BUDGET_MS, KICK_BUDGET_MS, EngineDeps
  step.ts            T9   runStep (one node of one claimed run)
  executors.ts       T9+  server-only map kind -> executor; one line per connector
  kick.ts            T10  kickEngine
  webhooks.ts        T11  signStandardWebhook, verifyStandardWebhook, mapPayload, PRESETS
  net.ts             T12  isBlockedAddress, safePost
  describe.ts        T14  plain-words timeline
  test-run.ts        T14  simulateRun
  describe-it.ts     T18  draftFromSentence seam
  links.ts           T21  linkToken, readLinkToken (/u/, /r/)
src/lib/connectors/
  http.ts            T8   providerFetch
  recorder.ts        T19  demo recorder
  google/ (T20–22, T31, T65)  stripe/ (T25–26)  twilio/ (T27–30)  ai/ -> src/lib/ai/step.ts (T33)
  slack/ calendly/ clio/ meta/ callrail/ esign/ microsoft/ quickbooks/ jobber/ housecallpro/ retell/ resend/ telnyx/ googleads/ servicetitan/ xero/ calcom/   (E6–E10)
src/lib/payments/    T24+ provider.ts, capabilities.ts, invoice-math.ts (T34), providers/{manual,stripe,square,paypal,authorizenet,nmi,quickbooks,lawpay}.ts, financing.ts (T43)
src/lib/actions/{workflows,connections,payments,approvals}.ts
src/app/api/engine/route.ts, src/app/api/hooks/** , src/app/api/oauth/**/callback/route.ts
src/app/(public)/u/[token]/page.tsx, src/app/(public)/r/[token]/route.ts
src/app/(app)/clients/[clientId]/workflows/{page.tsx,[workflowId]/page.tsx,[workflowId]/runs/page.tsx}
src/app/(app)/clients/[clientId]/settings/{connections,closed-days,messaging}/page.tsx, .../payments/page.tsx
src/components/{workflow-list,workflow-builder,step-card,test-run,run-log,connections-panel,closed-days-form,contact-automations,approval-card,invoice-editor}.tsx
supabase/migrations/<stamp>_<name>.sql   one per DB task, names given in each task
supabase/tests/{engine_tables,workflow_functions,send_gate,engine_events,engine_steps,engine_cron,webhook_endpoints,payments,...}.test.sql
tests/unit/automation/*, tests/unit/connectors/*, tests/unit/payments/*
tests/integration/{engine,engine-route,hooks,connectors-*,payments}.test.ts, tests/integration/mocks/*.ts
tests/e2e/{workflows,connections,payments,messaging}.spec.ts
packs/shared/workflows.json   T17   the universal templates every base inherits
docs/connectors/recipes.md     T45
```

## Verify first (index)

Each item is checked in its owning task before code, against the official page, and the finding (fact, URL, date read) goes in the task report. If the fact differs from the spec, the task follows the official page and records the change in "Decisions" of its report; if the page cannot be read, the task stops and reports BLOCKED.

| Item | Task | Where | Exact fact to confirm |
|---|---|---|---|
| Hosted Postgres version for 30-second cron | 10 | Supabase dashboard (Settings → Infrastructure), `select version()` | ≥ 15.1.1.61 → schedule `'30 seconds'`; else `'* * * * *'` (AE B2) |
| Google scope classes | 20 | https://developers.google.com/workspace/gmail/api/auth/scopes ; Cloud Console → Google Auth Platform → Data access scope picker | `gmail.send` Sensitive (not Restricted); class of `calendar.events` and `business.manage` |
| Gmail send and quota | 21 | https://developers.google.com/workspace/gmail/api/reference/quota | `messages.send` = 100 units; 6,000 units/min per user |
| Calendar incremental sync | 22 | https://developers.google.com/workspace/calendar/api/guides/sync | `syncToken` flow; 410 Gone means full resync |
| Stripe API version, Connect OAuth for Standard | 25, 26 | https://docs.stripe.com/connect/oauth-reference ; https://docs.stripe.com/upgrades | OAuth still offered for connecting existing Standard accounts (the Stripe skill now routes new platforms to Accounts v2); `Stripe-Account` header; current API version (skill: `2026-08-26.dahlia`) |
| Twilio subaccount auth | 27 | https://www.twilio.com/docs/iam/api/subaccounts ; https://www.twilio.com/docs/iam/api-keys | whether a parent API key can send for a subaccount (subaccount SID in the URL) or each subaccount needs its own key |
| Twilio Messages idempotency | 27 | https://www.twilio.com/docs/messaging/api/message-resource | whether create accepts an idempotency key; without one, sends stay at-most-once (`unknown`) |
| Twilio STOP auto-reply | 28 | https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out | default STOP reply on Messaging Services, and whether it can be turned off or edited; decides if Trifecta sends its own confirmation |
| Twilio A2P ISV API steps | 29 | https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/onboarding-isv-api | resource names and order: Secondary Customer Profile, Brand, Messaging Service, Campaign; status values |
| GBP reviews API | 31 | https://developers.google.com/my-business/content/review-data ; prereqs page [B1] | list-reviews endpoint, reply endpoint, 300 QPM after approval |
| AI prices and model ids | 33 | https://platform.claude.com/docs/en/about-claude/pricing ; https://platform.claude.com/docs/en/about-claude/models/overview | `claude-haiku-4-5-20251001` $1/$5, `claude-sonnet-5-5` $2/$10, `claude-opus-5-5` $4/$20 per 1M input/output tokens; structured outputs on all three |
| Tips on each provider's hosted page | 34, 39–42 | each provider's docs | whether the hosted page offers tips (surcharging is not researched: M23 SKIP) |
| Each processor (Square, PayPal, Authorize.net, NMI, QuickBooks Payments, LawPay) | 39–42, 54, 44 | listed in each task | API, auth, hosted checkout or link, webhook signing, refunds, fees, approval gate |
| Financing providers with a public API | 43 | listed in the task | which provider sends an application link by API; pick one or cut |
| Each E6–E10 connector | 45–66 | listed in each task | every † or unverified CN fact the task uses |

---

# Part 1

## Phase E1: engine core and webhooks

### Task 1: Action and trigger registry, workflow definition schema

**Files:**
- Create: `src/lib/automation/registry.ts`, `src/lib/automation/catalog.ts`, `src/lib/automation/definition.ts`, `tests/unit/automation/definition.test.ts`, `tests/unit/automation/registry.test.ts`

**Interfaces:**
- Consumes: `segmentFilterSchema`, `SegmentFilter` (`src/lib/segments/schema.ts`).
- Produces (`registry.ts`, no server imports, safe in client components):
  - `CONNECTOR_KEYS = ["core", "webhooks"] as const` (each connector task appends its key); `type ConnectorKey`.
  - `type Delivery = "internal" | "at_most_once" | "idempotent_key" | "same_id_resend"` (spec §4.3 table: messages and calendar events at most once; Stripe and payment creates idempotency key; outbound webhook same `webhook-id`).
  - `type SubjectType = "contact" | "opportunity" | "invoice" | "appointment" | "client"` (`client` is the subject of schedule workflows such as the digest).
  - `type Needs = "email_provider" | "sms_provider" | "payment_provider" | "calendar_provider" | "esign_provider" | ConnectorKey`.
  - `type ActionSpec = { kind: string; connector: ConnectorKey; group: "Messages" | "Records" | "Payments" | "Calendar" | "AI" | "Hand-off"; label: string; params: z.ZodType; delivery: Delivery; sends?: "sms" | "email"; needs?: Needs; defaultOnFail: OnFailMode; textFields?: string[]; fields: ParamField[]; describe(params: unknown): string }`, with `type ParamField = { key: string; label: string; input: "text" | "textarea" | "number" | "select" | "checkbox" | "stage" | "tag" | "field" | "endpoint" | "user"; options?: string[]; help?: string }` (the builder draws a step's form from `fields`, so a connector's action needs no UI code).
  - `type TriggerSpec = { kind: string; connector: ConnectorKey; label: string; subjects: SubjectType[]; params: z.ZodType; call?: true; vars?: string[]; fields: ParamField[]; describe(params: unknown): string }`. `call: true` marks a call-event trigger (gate 1); `vars` names the values its events carry for `{{event.<name>}}`.
  - `defineAction<P>(spec)` and `defineTrigger<P>(spec)`: identity helpers for type inference.
- Produces (`catalog.ts`): `ACTIONS: ActionSpec[]`, `TRIGGERS: TriggerSpec[]`, `actionSpec(kind: string): ActionSpec | undefined`, `triggerSpec(kind: string): TriggerSpec | undefined`, `listActions(connected?: Set<ConnectorKey>)`, `listTriggers()`. It holds the core specs and one spread line per connector (`...webhookActions` in Task 11). Core actions (kind → label): `send_email` "Send email" (sends email, needs `email_provider`, at most once), `send_sms` "Send text" (sends sms, needs `sms_provider`), `internal_notice` "Notify the team" (task plus staff email), `create_task` "Create a task", `add_stage_checklist` "Add the stage's checklist", `add_note` "Add a note", `add_tag` "Add a tag", `remove_tag` "Remove a tag", `set_field` "Set a field", `move_stage` "Move the deal to a stage", `create_deal` "Create a deal", `assign_owner` "Assign an owner". Core triggers: `contact.created` "Contact created", `contact.tag_added` "Tag added", `contact.tag_removed` "Tag removed", `opportunity.stage_entered` "Deal entered a stage" (params `{ pipeline_key: string; stage_key?: string }`), `task.completed` "Task completed", `schedule` "On a schedule" (params `{ daily_at: "HH:MM" } | { monthly_day: 1–28; at: "HH:MM" }`), `manual` "Started from a contact". Records and stages are named by **key**, never by id, so a definition is portable across clients and packs.
- Produces (`definition.ts`):
  - `LIMITS = { steps: 100, branches: 10, depth: 5, goals: 5, waitDefaultDays: 90, waitMaxDays: 365, gotoDefault: 3, gotoMax: 20 } as const` (spec §3, [A]).
  - `GOAL_EVENTS` (event kinds a goal or an event wait may name; tasks append): `message.replied`, `payment.received`, `appointment.booked`, `link.clicked`, `review.received`, `opportunity.stage_entered`.
  - `type OnFail = { mode: "stop" } | { mode: "continue" } | { mode: "task"; title?: string } | { mode: "path"; nodes: WorkflowNode[] }`.
  - Nodes (`id` matches `^n_[a-z0-9]{6,16}$`, unique in the whole tree):
    - `{ id; type: "action"; kind: string; params: unknown; on_fail?: OnFail; purpose?: "marketing" | "transactional"; send_anyway?: boolean }`
    - `{ id; type: "wait"; wait: { kind: "duration"; minutes: number } | { kind: "until"; at: string } | { kind: "record"; field: "appointment.starts_at" | "invoice.due_on"; offset_minutes: number } | { kind: "event"; event: string; on_timeout: WorkflowNode[] }; max_days: number /* default 90, 1–365 */; if_passed?: "continue" | "skip" | "exit" }`
    - `{ id; type: "if_else"; branches: { label: string; when: SegmentFilter; nodes: WorkflowNode[] }[] /* 1–10 */; else: WorkflowNode[] /* required key */ }`
    - `{ id; type: "go_to"; target: string; max: number /* default 3, 1–20 */ }`, `{ id; type: "exit" }`
    - `{ id; type: "approval"; approver: { role: "owner_or_admin" } | { user_id: string }; reviews: string[]; timeout_hours: number /* 1–168 */; on_timeout: WorkflowNode[] }` (executor in Task 32).
  - `type WorkflowDefinition = { schema: 1; trigger: { kind: string; params: unknown; filter?: SegmentFilter }; settings: { subject: SubjectType; reentry: "never" | "after_end" | "queue"; stop_on_reply: boolean; pause_on_closed_days: boolean }; goals: { on: string; then: { exit: true } | { go_to: string } }[]; nodes: WorkflowNode[] }`. Settings defaults: `contact`, `after_end`, `false`, `false`.
  - `type PublishError = { nodeId: string | null; code: string; message: string }`.
  - `parseDefinition(raw: unknown, mode: "draft" | "strict"): { ok: true; def: WorkflowDefinition } | { ok: false; errors: PublishError[] }`. `draft` checks structure only (node types, ids, nesting, `else` present), so an auto-saved half-filled step is storable. `strict` also checks limits, that every kind is registered, and each action's and trigger's params against its registered schema (code `INVALID_PARAMS`, message from the zod issue).
  - Tree helpers: `walkNodes(def): { node: WorkflowNode; depth: number; listPath: string }[]` (document order), `findNode(def, id)`, `firstNodeId(def): string | null`, `nextNodeId(def, id): string | null` (next sibling; at the end of a branch, an `on_fail` path, an event wait's `on_timeout` or an approval's `on_timeout`, the node after the parent; null at the end of the workflow), `newNodeId(random?: () => number): string`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/definition.test.ts — wf(nodes, extra) builds a contact.created workflow; a(kind, params) builds an action node with a fresh id
test("a linear workflow with a wait and two actions parses strictly", () =>
  expect(parseDefinition(wf([a("add_tag", { tag: "new" }), { id: "n_wait01", type: "wait", wait: { kind: "duration", minutes: 15 } }, a("create_task", { title: "Call", due_in_hours: 1 })]), "strict").ok).toBe(true));
test("the else list is required, even when empty", () => {
  expect(parseDefinition(wf([{ id: "n_if0001", type: "if_else", branches: [{ label: "VIP", when: { all: [] }, nodes: [] }] }]), "draft").ok).toBe(false);
  expect(parseDefinition(wf([{ id: "n_if0001", type: "if_else", branches: [{ label: "VIP", when: { all: [] }, nodes: [] }], else: [] }]), "draft").ok).toBe(true);
});
test("go_to max defaults to 3 and may not exceed 20", ...)   // parsed max === 3; max 21 → ok false
test("every wait gets max_days 90 by default and refuses more than 365", ...)
test.each([["101 steps", 101, 0, 0, 0], ["11 branches", 1, 11, 0, 0], ["depth 6", 1, 0, 6, 0], ["6 goals", 1, 0, 0, 6]])("strict refuses %s", ...)
test("an unknown action or trigger kind is refused and names the node", ...) // errors[0] = { nodeId: "n_bad001", code: "UNKNOWN_KIND", ... }
test("action params are checked by the registered schema in strict mode only", ...) // add_tag { tag: "" }: draft ok, strict INVALID_PARAMS
test("node ids are unique across the whole tree", ...)   // a duplicate inside a branch → DUPLICATE_ID
test("nextNodeId: a branch rejoins after its if_else, an on_fail path rejoins after its action, the last node ends", ...)
test("newNodeId makes ids the schema accepts", () => expect(newNodeId(() => 0.5)).toMatch(/^n_[a-z0-9]{6,16}$/));
// tests/unit/automation/registry.test.ts
test("action and trigger kinds are unique", ...)
test("labels are plain words: no underscores, no dots, starting with a capital", ...) // every ACTIONS/TRIGGERS label matches /^[A-Z][^_.]*$/
test("every send action has needs and at_most_once delivery", ...)
test("listActions(connected) marks actions whose connector is not connected", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the Interfaces. Recursive node schemas use zod 4 getters (`get nodes() { return z.array(nodeSchema) }`); the strict checks are one `.check` on the root that walks the tree.
- [ ] **Step 4: Run** the same command, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/registry.ts src/lib/automation/catalog.ts src/lib/automation/definition.ts tests/unit/automation/definition.test.ts tests/unit/automation/registry.test.ts`, then `git commit -m "feat(engine): workflow definition schema and the action and trigger registry"`.

---

### Task 2: Placeholders, rendering and publish checks

**Files:**
- Create: `src/lib/automation/placeholders.ts`, `src/lib/automation/publish-check.ts`, `tests/unit/automation/placeholders.test.ts`, `tests/unit/automation/publish-check.test.ts`

**Interfaces:**
- Consumes: Task 1 (`WorkflowDefinition`, `walkNodes`, `actionSpec`, `triggerSpec`, `PublishError`, `LIMITS`).
- Produces (`placeholders.ts`):
  - `PLACEHOLDERS: Record<string, { label: string; resolve(ctx: PlaceholderContext): string | null }>` with exactly the spec keys: `business.name`, `business.phone`, `business.address` (first location), `business.timezone`, `business.booking_link` (`clients.booking_url`), `business.review_link` (`clients.review_url`), `contact.first_name`, `appointment.when` (local, `Intl` in the client's zone: "Tue, Oct 13 at 9:00 AM"), `invoice.pay_link`, `owner.name`. The brand kit (1b) only adds keys here. Plus two dynamic families: `draft.<name>` (an earlier `ai_draft`'s output, Task 33) and `event.<name>` (a value the trigger's spec lists in `vars`, copied into the run at start, Task 6). `PlaceholderContext` carries them as `drafts` and `event: Record<string, string>`.
  - `type PlaceholderContext = { client: { name: string; timezone: string; booking_url: string | null; review_url: string | null }; location: { phone: string | null; address: string | null } | null; contact: { first_name: string | null } | null; appointment: { starts_at: string } | null; invoice: { hosted_url: string | null } | null; owner: { name: string | null } | null; drafts: Record<string, string> }`.
  - `placeholderKeys(text: string): string[]` (syntax `{{key}}`, whitespace allowed inside braces).
  - `renderText(text: string, ctx: PlaceholderContext): { ok: true; text: string } | { ok: false; code: "MISSING_VALUE" | "UNKNOWN_PLACEHOLDER"; key: string }`. An empty or whitespace value is missing (spec §3: nothing ever sends "Hi ,").
- Produces (`publish-check.ts`): `publishErrors(def: WorkflowDefinition): PublishError[]`, run after `parseDefinition(raw, "strict")` succeeds. Codes and messages (plain words, shown inline in the builder):

  | code | rule (spec §3 publish checks) | message |
  |---|---|---|
  | `UNKNOWN_PLACEHOLDER` | every `{{key}}` in an action's `textFields` is a registry key, or `draft.<name>` produced by an earlier `ai_draft` | "This step uses {{<key>}}, which is not a known value." |
  | `PURPOSE_MISSING` | every action whose spec `sends` has `purpose` | "Choose whether this message is marketing or transactional." |
  | `WAIT_TOO_LONG` | a duration wait is at most its `max_days` | "This wait is longer than its limit of <n> days." |
  | `GOTO_TARGET` | a `go_to` target exists and comes earlier in document order | "Go back to an earlier step." |
  | `UNREACHABLE` | no node follows an `exit` or `go_to` in the same list | "Nothing after this step can run." |
  | `AI_NEEDS_APPROVAL` | a send that uses `{{draft.X}}` comes after an `approval` whose `reviews` contains X, on the same path | "An AI draft must be approved before it is sent." |
  | `APPROVAL_TIMEOUT_SENDS` | an approval's `on_timeout` contains no send | "A timed-out approval never sends." |
  | `CALL_TRIGGER_SMS` | no `send_sms` when the trigger spec has `call: true` | "Texts cannot follow a call trigger until counsel confirms it." |

- [ ] **Step 1: Write the failing tests.**

```ts
// placeholders.test.ts — ctx() builds a full context for "Northside" in America/Chicago
test("renders every registry key", ...)                                   // each PLACEHOLDERS key renders non-empty with ctx()
test("an empty value fails the step with MISSING_VALUE and its key", () =>
  expect(renderText("Book here: {{ business.booking_link }}", { ...ctx(), client: { ...ctx().client, booking_url: null } })).toEqual({ ok: false, code: "MISSING_VALUE", key: "business.booking_link" }));
test("a blank first name never renders 'Hi ,'", () => expect(renderText("Hi {{contact.first_name}},", { ...ctx(), contact: { first_name: "  " } }).ok).toBe(false));
test("appointment.when is local time in the client's zone", () =>
  expect(renderText("{{appointment.when}}", { ...ctx(), appointment: { starts_at: "2026-10-13T14:00:00Z" } })).toEqual({ ok: true, text: "Tue, Oct 13 at 9:00 AM" }));
test("an unknown key is UNKNOWN_PLACEHOLDER", ...)
// publish-check.test.ts — one test per code row, each asserting exactly [{ nodeId, code }] for a minimal failing workflow
test.each(PUBLISH_CASES)("%s", (_name, def, expected) => expect(publishErrors(def).map(({ nodeId, code }) => ({ nodeId, code }))).toEqual(expected));
test("a clean template has no publish errors", ...)       // the Task 17 speed-to-lead definition
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same command and `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/placeholders.ts src/lib/automation/publish-check.ts tests/unit/automation/placeholders.test.ts tests/unit/automation/publish-check.test.ts`, then `git commit -m "feat(engine): placeholder registry and publish checks"`.

---

### Task 3: Engine tables, closed days and the guards

**Files:**
- Create: `supabase/migrations/<stamp>_engine_tables.sql` (`npx supabase migration new engine_tables`), `supabase/tests/engine_tables.test.sql`
- Modify: `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `src/lib/database.types.ts` (generated)

**Interfaces:**
- Produces (SQL), every client table with `client_id bigint not null references public.clients (id) on delete cascade`, `unique (client_id, id)`, `created_at`, `updated_at` and the `set_updated_at` trigger; children use composite `(client_id, <parent>_id)` foreign keys:
  - `public.workflows`: `id`, `key text` (pack template key; `unique (client_id, key)`), `name text not null check (char_length(name) between 1 and 120)`, `draft jsonb not null`, `enabled boolean not null default false`, `current_version_id bigint` (no FK; set only by `workflow_publish`, comment says so), `trigger_kind text` (of the current version), `next_fire_at timestamptz`, `alerted_on date` (Task 21), `created_by uuid default auth.uid() references auth.users on delete set null`. Grants: `select, delete` to authenticated; **column** grants `insert (client_id, name, draft)` and `update (name, draft)`. Policies: select, insert (with check), update (using and with check) on `accessible_client_ids()`; delete using `client_id = any (array(select private.admin_client_ids())) and not enabled`.
  - `public.workflow_versions`: `workflow_id`, `version int not null check (version >= 1)`, `definition jsonb not null`, `needs text[] not null default '{}'`, `published_by uuid`, `published_at timestamptz not null default now()`; `unique (workflow_id, version)`; FK `(client_id, workflow_id) → workflows on delete cascade`. Authenticated: select only.
  - `public.enrollments`: `workflow_id`, `version_id` (FK `(client_id, version_id) → workflow_versions`), `contact_id` (FK `(client_id, contact_id) → contacts on delete cascade`, nullable), `subject_type text not null check (subject_type in ('contact','opportunity','invoice','appointment','client'))`, `subject_id bigint not null`, `status text not null default 'active' check (status in ('active','paused','failed','completed','exited'))`, `node_id text`, `visit_no int not null default 1`, `next_run_at timestamptz`, `locked_until timestamptz`, `attempt int not null default 0`, `first_failed_at timestamptz`, `wait jsonb not null default '{}'`, `vars jsonb not null default '{}'`, `goto_counts jsonb not null default '{}'`, `error_code text`, `reentry_pending boolean not null default false`, `test boolean not null default false`, `caused_by_event_id bigint`, `started_at timestamptz not null default now()`, `ended_at timestamptz`. Indexes: `enrollments_one_live on (workflow_id, subject_type, subject_id) where status in ('active','paused','failed') and not test` (unique: one live run per subject; a failed run blocks a new one until a person retries, skips or removes it), `enrollments_due on (next_run_at) where status = 'active'`, `(client_id, contact_id)`, `(client_id, workflow_id, status)`. Authenticated: select.
  - `public.step_runs`: `enrollment_id` (FK `(client_id, enrollment_id) → enrollments on delete cascade`), `node_id text not null`, `visit_no int not null`, `status text not null check (status in ('started','done','failed','unknown','skipped'))`, `attempt int not null default 0`, `provider text`, `provider_ref text`, `message_id bigint`, `error_code text`; `unique (enrollment_id, node_id, visit_no)` (the step key). Authenticated: select.
  - `public.enrollment_events`, **partitioned by range (created_at)**: `id bigint generated always as identity`, `client_id`, `enrollment_id bigint` (nullable, **no FK**: history survives a run's or contact's deletion), `workflow_id bigint` (no FK), `version int`, `node_id text`, `kind text not null check (kind in ('started','step_done','step_failed','step_unknown','held','blocked','branch','waiting','resumed','goal','paused','failed','completed','exited','retried','skipped','removed','moved','approved','rejected'))`, `reason_code text`, `detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 2000)`, `actor_user_id uuid references auth.users on delete set null`, `test boolean not null default false`, `created_at`, `updated_at` (+ trigger), primary key `(id, created_at)`, index `(client_id, enrollment_id, created_at)`. Partitions live in schema `private` (closed to API roles): `private.ensure_event_partitions(p_months_ahead int default 2) returns void` creates `private.enrollment_events_YYYY_MM` for this month through `p_months_ahead`, plus `private.enrollment_events_default`; the migration calls it. Grants: authenticated `select`; service_role `select, insert` only (append-only for the engine as well).
  - `public.client_closed_days`: `label text not null check (char_length(label) between 1 and 80)`, `starts_on date not null`, `ends_on date not null check (ends_on >= starts_on)`, `repeats_yearly boolean not null default false`, `check (not repeats_yearly or ends_on - starts_on < 366)`. No count or length cap (GHL caps 15 ranges of 15 days, `ghl-seen-in-app.md`). Policies: select on `accessible_client_ids()`; insert, update, delete on `admin_client_ids()`.
  - `private.automation_events` (schema `private`; reached only through service-role functions): `id identity`, `client_id` (FK cascade), `kind text not null`, `source text not null`, `external_id text not null`, `subject_type text`, `subject_id bigint`, `contact_id bigint`, `payload jsonb not null default '{}'`, `caused_by_enrollment_id bigint`, `processed_at timestamptz`, `created_at`; `unique (client_id, source, external_id)`; index `(id) where processed_at is null`.
  - New columns: `contacts.timezone text check (timezone is null or char_length(timezone) between 1 and 64)` (IANA, validated by the contact actions with `timeZone` from `src/lib/actions/common.ts`; Decision 4); `clients.booking_url text`, `clients.review_url text`, each `check (… is null or … ~ '^https://')`; `tasks.engine_key text` with `unique (client_id, engine_key)` (engine-made tasks are made once).
- Guards: extend the catalog guards to partitioned tables: in `schema.test.sql` the RLS, created/updated and grant-matrix guards, and in `rls.test.sql` the select-policy and policy-verb guards, read `c.relkind in ('r', 'p')`. The grant-matrix expression becomes `case when c.relname = 'enrollment_events' then 'authenticated:SELECT,service_role:INSERT,service_role:SELECT' else (<the existing case> || 'service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE') end`, with new lines `workflows` → `'authenticated:DELETE,authenticated:SELECT,'` and `workflow_versions`, `enrollments`, `step_runs` → `'authenticated:SELECT,'`. Policy verbs: `workflow_versions`, `enrollments`, `step_runs`, `enrollment_events` → `'SELECT'`. `rls.test.sql` fixtures: one row per client in each new public table (a workflow with a version, a run, a step run, an event, a closed day). Plan counts do not change.

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/engine_tables.test.sql` (guard block; agency 1 with M owner, D admin, S staff; agency 2 with M2; outsider O; clients A (agency 1) and C (agency 2), each with a contact, a workflow with version 1 and a run).

```sql
-- S, aal2
select is((select count(*) from workflows), 1::bigint, 'staff reads their client''s workflows');
select lives_ok($$insert into workflows (client_id, name, draft) select a, 'Draft', '{}' from fx$$, 'staff creates a draft');
select throws_ok($$update workflows set enabled = true$$, '42501', null, 'staff cannot switch a workflow on');
select throws_ok($$update workflows set current_version_id = 1$$, '42501', null, 'staff cannot set the current version');
select is_empty($$delete from workflows returning id$$, 'staff cannot delete a workflow');
select throws_ok($$insert into workflow_versions (client_id, workflow_id, version, definition) select a, w, 9, '{}' from fx$$, '42501', null, 'nobody adds a version through the API');
select throws_ok($$insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Xmas', '2026-12-25', '2026-12-25' from fx$$, '42501', null, 'staff cannot add a closed day');
-- D, aal2
select lives_ok($$insert into client_closed_days (client_id, label, starts_on, ends_on, repeats_yearly) select a, 'Christmas', '2026-12-25', '2026-12-26', true from fx$$, 'an admin adds a yearly closed day');
select isnt_empty($$delete from workflows where name = 'Draft' returning id$$, 'an admin deletes a workflow that is off');
-- (superuser sets the fixture workflow enabled) D:
select is_empty($$delete from workflows where id = (select w from fx) returning id$$, 'an enabled workflow cannot be deleted');
-- M2 and O, aal2; M aal1
select is((select count(*) from enrollments), 1::bigint, 'another agency sees only its own runs');
select is((select count(*) from enrollment_events), 0::bigint, 'an outsider reads no run history');
select is((select count(*) from workflows), 0::bigint, 'a member without MFA reads nothing');
-- authenticated (M) and service_role
select throws_ok($$update enrollment_events set reason_code = 'x'$$, '42501', null, 'run history cannot be edited by members');
select throws_ok($$delete from enrollment_events$$, '42501', null, 'run history cannot be deleted by members');
-- set local role service_role
select throws_ok($$delete from enrollment_events$$, '42501', null, 'the engine role cannot delete run history either');
-- superuser
select is((select tableoid::regclass::text from enrollment_events where created_at > now() + interval '20 days' limit 1), 'private.enrollment_events_' || to_char(now() + interval '1 month', 'YYYY_MM'), 'next month''s events land in next month''s private partition');
select is((select tableoid::regclass::text from enrollment_events where created_at > '2099-01-01'), 'private.enrollment_events_default', 'an event with no month partition lands in the default partition');
select throws_ok($$insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id) select a, w, v, k, 'contact', k from fx$$, '23505', null, 'one live run per workflow and subject');
select lives_ok($$insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, test) select a, w, v, k, 'contact', k, true from fx$$, 'a test run never conflicts with a live run');
select throws_ok($$insert into tasks (client_id, title, engine_key) select a, t, 'zone:1' from fx, (values ('x'), ('y')) v (t)$$, '23505', null, 'an engine task key is used once per client');
select throws_ok($$update clients set booking_url = 'http://x.test' where id = (select a from fx)$$, '23514', null, 'booking links are https');
select ok(not has_table_privilege('authenticated', 'private.automation_events', 'select'), 'members cannot read the event queue');
select ok((select relrowsecurity from pg_class where oid = 'public.enrollment_events'::regclass), 'run history has row-level security');
```

- [ ] **Step 2: Extend the guards** in `rls.test.sql` and `schema.test.sql` as listed under Interfaces.
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL (`relation "workflows" does not exist`).
- [ ] **Step 4: Implement** the migration.
- [ ] **Step 5: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm run gen:types && npm run typecheck`. Expected: PASS, every pgTAP file.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_engine_tables.sql supabase/tests/engine_tables.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): workflows, versions, runs, step runs, partitioned run history, closed days"`.

---

### Task 4: Workflow and run functions for people

**Files:**
- Create: `supabase/migrations/<stamp>_workflow_functions.sql`, `supabase/tests/workflow_functions.test.sql`
- Modify: `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 3 tables.
- Produces (SQL, each `security definer set search_path = ''`, revoke from `public, anon`, grant to `authenticated`; the first statement checks client access, role and aal2; a role failure raises `42501`; error codes `WF001`–`WF004`):
  - `private.next_fire(p_params jsonb, p_tz text, p_after timestamptz) returns timestamptz` (stable): the next local `daily_at`, or the next local `monthly_day` at `at`, strictly after `p_after`, built as `(local_date + time) at time zone p_tz` so DST is right.
  - `public.workflow_publish(p_workflow_id bigint, p_expected_updated_at timestamptz, p_needs text[]) returns int`: owner or admin of the workflow's client. Locks the workflow `for update`; `updated_at <> p_expected_updated_at` → `WF001` ("the draft changed after it was checked"). Inserts version n+1 with `definition = draft` and `needs`, then sets `current_version_id`, `trigger_kind = draft #>> '{trigger,kind}'`, `next_fire_at = private.next_fire(...)` for `schedule`, else null. Returns n+1. The server action validates the draft first (Task 13); the executor re-validates every version and fails closed (Task 9), so an owner who calls the RPC directly with a bad draft only fails their own runs.
  - `public.workflow_set_enabled(p_workflow_id bigint, p_enabled boolean) returns void`: owner or admin. No current version → `WF003`. Off: every `active` run of the workflow becomes `paused` with `error_code 'WORKFLOW_OFF'` and an event. On: those runs return to `active` with `next_run_at = now()`.
  - `public.workflow_restore_version(p_workflow_id bigint, p_version int) returns void`: any member with access; copies that version's definition into `draft`.
  - `public.workflow_move_runs(p_workflow_id bigint, p_apply boolean) returns int`: owner or admin. Counts runs (`active`, `paused`, `failed`) on older versions whose `node_id` exists in the current version (`jsonb_path_exists(definition, '$.**.id ? (@ == $n)', jsonb_build_object('n', node_id))`); with `p_apply` moves them and writes a `moved` event each.
  - `public.enrollment_retry(p_ids bigint[]) returns int`, `public.enrollment_skip(p_ids bigint[]) returns int`, `public.enrollment_remove(p_ids bigint[]) returns int`: each acts only on runs of clients in `admin_client_ids()` (others are ignored, so staff get 0). Retry: `failed` or `paused` (not `WORKFLOW_OFF`) → `active`, `attempt 0`, `first_failed_at null`, `error_code null`, `visit_no + 1` (a new step key: "Send again" is a deliberate new visit, spec §4.5), `next_run_at now()`, event `retried`. Skip: same, plus `wait = '{"skip": true}'`; the executor then advances past the node with event `skipped`. Remove: `exited`, `error_code 'REMOVED'`, `ended_at now()`, event `removed`; history stays. All events carry `actor_user_id = auth.uid()`.
  - `public.enrollment_start_manual(p_workflow_id bigint, p_contact_id bigint) returns bigint`: any member with access (an owner already switched the workflow on); the workflow must be on with trigger `manual`, else `WF004`. Inserts a `manual` automation event (source `user`, external id `gen_random_uuid()`) for the contact and returns its id; the tick starts the run (Task 6).

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/workflow_functions.test.sql` (guard block; agency 1 with M, D, S; client A in Chicago; workflow `w` with a valid draft; runs `r1` active at node `n_keep01` and `r2` active at `n_gone01`, both on version 1).

```sql
-- S, aal2
select throws_ok($$select workflow_publish((select w from fx), (select updated_at from workflows where id = (select w from fx)), '{}')$$, '42501', null, 'staff cannot publish');
select throws_ok($$select workflow_set_enabled((select w from fx), true)$$, '42501', null, 'staff cannot switch a workflow on');
select is(enrollment_retry(array[(select r1 from fx)]), 0, 'staff retry changes nothing');
select lives_ok($$select workflow_restore_version((select w from fx), 1)$$, 'staff can restore a version into the draft');
-- D, aal2
select throws_ok($$select workflow_set_enabled((select w from fx), true)$$, 'WF003', null, 'a workflow with no version cannot be switched on');
select is(workflow_publish((select w from fx), (select updated_at from workflows where id = (select w from fx)), array['email_provider']), 1, 'the first publish makes version 1');
select throws_ok($$select workflow_publish((select w from fx), '2000-01-01', '{}')$$, 'WF001', null, 'a draft changed since it was checked is not published');
select is((select definition from workflow_versions where workflow_id = (select w from fx) and version = 1), (select draft from workflows where id = (select w from fx)), 'the version is the draft as it was');
select throws_ok($$update workflow_versions set definition = '{}'$$, '42501', null, 'versions are immutable');
select lives_ok($$select workflow_set_enabled((select w from fx), true)$$, 'an admin switches it on');
select lives_ok($$select workflow_set_enabled((select w from fx), false)$$, 'and off');
select is((select array_agg(distinct status || ':' || error_code) from enrollments where workflow_id = (select w from fx)), array['paused:WORKFLOW_OFF'], 'switching off pauses its active runs');
-- (switch on again)
select is((select array_agg(distinct status) from enrollments where workflow_id = (select w from fx)), array['active'], 'switching on resumes them');
-- (a version 2 without n_gone01 is published)
select is(workflow_move_runs((select w from fx), false), 1, 'the preview counts only runs at a step that still exists');
select is(workflow_move_runs((select w from fx), true), 1, 'moving applies to the same runs');
select is((select count(*) from enrollment_events where kind = 'moved'), 1::bigint, 'each moved run gets an event');
-- (r1 failed with error_code 'WEBHOOK_HTTP_500', visit_no 4)
select is(enrollment_retry(array[(select r1 from fx)]), 1, 'an admin retries a failed run');
select is((select row(status, visit_no, error_code, attempt)::text from enrollments where id = (select r1 from fx)), '(active,5,,0)', 'a retry is a new visit with the error cleared');
select is(enrollment_remove(array[(select r2 from fx)]), 1, 'an admin removes a run');
select is((select status || ':' || error_code from enrollments where id = (select r2 from fx)), 'exited:REMOVED', 'a removed run ends as exited');
select isnt_empty($$select 1 from enrollment_events where enrollment_id = (select r2 from fx)$$, 'its history stays');
-- S again: manual start
select throws_ok($$select enrollment_start_manual((select w from fx), (select k from fx))$$, 'WF004', null, 'a manual start needs a workflow that is on with a manual trigger');
-- catalog
select is((select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('workflow_publish','workflow_set_enabled','workflow_restore_version','workflow_move_runs','enrollment_retry','enrollment_skip','enrollment_remove','enrollment_start_manual') and prosecdef and proconfig @> array['search_path=""'] and has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')), 8::bigint, 'the eight functions are definers callable by authenticated only');
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL (functions missing).
- [ ] **Step 3: Implement** the migration.
- [ ] **Step 4: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_workflow_functions.sql supabase/tests/workflow_functions.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): publish, switch, restore, move runs, retry, skip, remove and manual start"`.

---

### Task 5: Messaging tables and the send gate

**Files:**
- Create: `supabase/migrations/<stamp>_send_gate.sql`, `supabase/tests/send_gate.test.sql`
- Modify: `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 3 (`client_closed_days`, `contacts.timezone`), `consents` (latest row per contact, channel and purpose: the `consentsInForce` rule, newest `captured_at` then highest `id`).
- Produces (tables; client-table conventions of Task 3):
  - `public.messages`: `contact_id` (FK cascade), `enrollment_id bigint`, `step_run_id bigint`, `channel text check (channel in ('sms','email'))`, `direction text check (direction in ('out','in'))`, `purpose text check (purpose in ('marketing','transactional','internal'))`, `kind text` (`'chase'` for invoice and estimate chases), `status text check (status in ('sending','sent','delivered','failed','unknown','blocked','demo','received'))`, `provider text`, `provider_id text`, `error_code text`, `subject text`, `body text`, `sent_at timestamptz`; `unique (client_id, provider, provider_id)`; index `(client_id, contact_id, created_at desc)`. Authenticated: select.
  - `public.connections`: `provider text not null`, `status text not null default 'pending' check (status in ('pending','connected','invalid'))`, `account_ref text`, `scopes text[] not null default '{}'`, `vault_secret_name text`, `last_error_code text`, `next_poll_at timestamptz`, `poll_locked_until timestamptz`, `poll_cursor text`, `connected_by uuid`; `unique (client_id, provider)` (the default payment provider lives in `payment_settings`, Task 24). Authenticated: select. A trigger deletes the row's Vault secret on delete (the `delete_ghl_secret` pattern).
  - `public.messaging_settings`: `client_id` primary key, `a2p_status text not null default 'not_started' check (a2p_status in ('not_started','submitted','approved','rejected','suspended'))`, `twilio_subaccount_sid text`, `messaging_service_sid text`, `sms_provider text not null default 'twilio' check (sms_provider in ('twilio','telnyx'))`, `email_provider text check (email_provider in ('gmail','microsoft','resend'))`, `holds jsonb not null default '{"all": false, "workflows": []}'`, `marketing_sms_per_day int not null default 3 check (marketing_sms_per_day between 0 and 3)`, `sms_per_day int not null default 5 check (sms_per_day between 0 and 5)`, `quiet_start time not null default '09:00' check (quiet_start >= '09:00')`, `quiet_end time not null default '20:00' check (quiet_end <= '20:00' and quiet_end > quiet_start)`, `sunday_start time not null default '12:00' check (sunday_start >= '12:00' and sunday_start < quiet_end)` (owners may narrow the window, never widen it: Decision 3), `stop_confirmation boolean not null default true`. Authenticated: select; column grants `insert (client_id, sms_provider, email_provider, holds, marketing_sms_per_day, sms_per_day, quiet_start, quiet_end, sunday_start)`, `update` of the same minus `client_id`; insert and update policies on `admin_client_ids()`.
  - `private.sms_suppressions`: `client_id` (FK cascade), `phone_sha256 bytea not null`, `source text not null check (source in ('stop','opt_out_phrase','21610','manual'))`, `created_at`; primary key `(client_id, phone_sha256)`; never trimmed (CH §3, §7: 5+ years). `private.phone_hash(p_phone text) returns bytea` = `sha256(convert_to(p_phone, 'UTF8'))` of the E.164 number.
  - `public.connection_secret_store(p_client_id bigint, p_name text, p_secret text) returns uuid` and `public.connection_secret_read(p_client_id bigint, p_name text) returns text` (service_role only; the `ghl_token_store` pattern with its advisory lock). The name must be `conn_<provider>_<p_client_id>` or `conn_hook_<endpoint id>` of an endpoint of `p_client_id` (Task 11), else `22023`.
- Produces (the gate):
  - `private.sms_open_at(p_zone text, p_at timestamptz, p_start time, p_end time, p_sunday_start time) returns timestamptz`: null when `p_at` is inside the window in `p_zone` (Mon–Sat `p_start`–`p_end`, Sun `p_sunday_start`–`p_end`), else the next opening instant, computed as `(local_date + start) at time zone p_zone`.
  - `private.quiet_until(p_zone text, p_phone text, p_at timestamptz, s public.messaging_settings) returns timestamptz`: known zone → `sms_open_at` in it. Unknown zone → open only when open in both `America/New_York` and `America/Los_Angeles` (the overlap of the continental zones: Mon–Sat 12:00–20:00 ET, Sun 15:00–20:00 ET with the defaults; spec §5 gate 6), iterating `sms_open_at` between the two until both agree (at most 10 rounds). Unknown zone with a `+1907` or `+1808` number raises `ZN001`.
  - `private.closed_until(p_client_id bigint, p_at timestamptz) returns timestamptz`: null unless the client's local date (`clients.timezone`) falls in a closed range (a yearly range is compared by month and day, also across New Year); then the local midnight after the range ends, repeated for adjacent ranges.
  - `private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint, p_kind text, p_send_anyway boolean, p_at timestamptz) returns jsonb` `{ decision: 'send'|'hold'|'block', reason, until?, fallback?: 'email'|'task'|'none', first_sms }`. The caller holds `pg_advisory_xact_lock(hashtextextended('send:' || p_contact_id, 0))` (Task 7). In order, the first failure decides:
    1. `TEXT_BACK_BLOCKED` (block, `task`): channel `sms` and the workflow's `trigger_kind like 'call.%'` (a platform constant; mirrors `TriggerSpec.call`).
    2. `COUNSEL_HOLD` (block, `task`): `holds->>'all'` true, or the workflow id in `holds->'workflows'`.
    3. Consent (latest row): SMS needs `granted`; transactional email needs "not revoked"; marketing email needs `granted`. Missing → `NO_CONSENT`; latest `revoked` → `OPTED_OUT`. Fallback: SMS `NO_CONSENT` → `email`; email `NO_CONSENT` → `task`; `OPTED_OUT` → `email` for an SMS step that has an email fallback (the email runs its own gate), otherwise the run goes on with no task (a person who asked not to be texted is not chased by staff; see Decisions).
    4. `OPTED_OUT` (block, fallback as in 3): SMS and `phone_hash(phone)` in `sms_suppressions` (Task 28 adds `lifted_at` for a later START and makes this check skip lifted rows).
    5. `A2P_NOT_APPROVED` (block, `email`): SMS and `a2p_status <> 'approved'`.
    6. `CLOSED_DAY` (hold until `closed_until`): any customer message unless `p_send_anyway`. Then for SMS `QUIET_HOURS` (hold until `quiet_until`); `ZN001` → hold `ZONE_NEEDED` 24 h [A] with fallback `task` ("Set this contact's time zone").
    7. Caps over `messages` of the last 24 h with status in (`sending`,`sent`,`delivered`,`unknown`,`demo`): marketing SMS ≥ `marketing_sms_per_day` → `CAP_MARKETING`; any SMS ≥ `sms_per_day` → `CAP_SMS`; `p_kind = 'chase'` and a chase message already today → `CAP_CHASE`; hold until the oldest counted message turns 24 h old.
    - `first_sms` = no earlier outbound SMS to the contact.
    - Any exception inside the gate → hold `GATE_ERROR` 15 min [A]; the executor turns a second `GATE_ERROR` on the same visit into a block with a task (fail closed, Task 9).
  - `public.send_gate_preview(p_client_id, p_contact_id, p_channel, p_purpose, p_workflow_id) returns jsonb`: definer, authenticated, first statement `private.has_client_access(p_client_id)` and aal2 (else `42501`); returns `private.send_gate(..., now())` without a lock. Used by the test run (Task 14).
  - `public.engine_closed_until(p_client_id bigint, p_at timestamptz) returns timestamptz`: service_role wrapper for the workflow-level closed-day pause (Task 9).
- Guards: fixtures for `messages`, `connections`, `messaging_settings`; verbs `messages`, `connections` → `'SELECT'`, `messaging_settings` → `'INSERT,SELECT,UPDATE'`; grant lines `messages`, `connections`, `messaging_settings` → `'authenticated:SELECT,'`.

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/send_gate.test.sql` (guard block; client A `America/Chicago`, messaging row `approved`; contacts `k` (Chicago, +12125550123, SMS and email granted), `u` (no zone, +12125550124), `ak` (no zone, +19075550125); `g(at, …)` is a pg_temp wrapper calling `private.send_gate` for `k` with defaults).

```sql
select is(g('2026-10-14 15:00Z') ->> 'decision', 'send', 'a Wednesday 10:00 in Chicago sends');
select is(g('2026-10-15 01:00Z') ->> 'until', '2026-10-15 14:00:00+00', '20:00 Chicago is closed and holds to 09:00 next day');
select is(g('2026-10-14 13:59Z') ->> 'reason', 'QUIET_HOURS', '08:59 Chicago is closed');
select is(g('2026-03-08 12:00Z') ->> 'until', '2026-03-08 17:00:00+00', 'Sunday opens at 12:00 (spring-forward day, 12:00 CDT)');
select is(g('2026-11-01 13:30Z') ->> 'until', '2026-11-01 18:00:00+00', 'Sunday after fall-back opens at 12:00 CST');
select is(g('2026-03-09 13:30Z') ->> 'until', '2026-03-09 14:00:00+00', 'the spring-forward Monday opens at 09:00 local');
select is(gu('2026-10-14 15:59Z') ->> 'until', '2026-10-14 16:00:00+00', 'unknown zone opens only at 12:00 ET');
select is(gu('2026-10-18 18:00Z') ->> 'until', '2026-10-18 19:00:00+00', 'unknown zone on Sunday opens at 15:00 ET');
select is(ga('2026-10-14 18:00Z') ->> 'reason', 'ZONE_NEEDED', 'an unknown 907 number holds with ZONE_NEEDED');
-- consent history: granted (older), revoked (newer)
select is(g('2026-10-14 15:00Z') ->> 'reason', 'OPTED_OUT', 'latest consent wins: a revoke after a grant blocks');
-- delete contact k2, re-create it with the same phone and a fresh grant; suppression from a STOP exists
select is(g2('2026-10-14 15:00Z') ->> 'reason', 'OPTED_OUT', 'suppression survives a contact delete');
-- messaging a2p_status = 'submitted'
select is(g('2026-10-14 15:00Z') - 'first_sms', '{"decision": "block", "reason": "A2P_NOT_APPROVED", "fallback": "email"}', 'A2P not approved blocks SMS and offers email');
select is(gmail('2026-10-14 15:00Z', 'transactional') ->> 'decision', 'send', 'transactional email needs only "not revoked"');
select is(gmail('2026-10-14 15:00Z', 'marketing') ->> 'reason', 'NO_CONSENT', 'marketing email needs a grant');
-- holds
select is(g('2026-10-14 15:00Z') ->> 'reason', 'COUNSEL_HOLD', 'a held workflow blocks into a task');
select is(gcall('2026-10-14 15:00Z') ->> 'reason', 'TEXT_BACK_BLOCKED', 'no text in a workflow triggered by a call');
-- closed days: Dec 31–Jan 1 yearly
select is(g('2027-12-31 18:00Z') ->> 'until', '2028-01-02 06:00:00+00', 'a yearly closed range across New Year holds every message to Jan 2 local midnight');
select is(gmail('2027-12-31 18:00Z', 'transactional') ->> 'reason', 'CLOSED_DAY', 'closed days hold email too');
select is(g('2027-12-31 18:00Z', send_anyway => true) ->> 'decision', 'send', 'send_anyway passes a closed day');
select is(g('2028-01-01 03:00Z', send_anyway => true) ->> 'reason', 'QUIET_HOURS', 'send_anyway passes a closed day but not the quiet window');
-- caps (marketing SMS at -23h, -10h, -1h)
select is(g('2026-10-14 15:00Z', purpose => 'marketing') ->> 'reason', 'CAP_MARKETING', 'the 4th marketing SMS in 24 h holds');
select is(g('2026-10-14 15:00Z', purpose => 'marketing') ->> 'until', '2026-10-14 16:00:00+00', 'until the oldest leaves the window');
select is(g('2026-10-14 15:00Z') ->> 'reason', 'CAP_SMS', 'the 6th SMS of any kind holds');
select is(g('2026-10-14 15:00Z', kind => 'chase') ->> 'reason', 'CAP_CHASE', 'one chase message per day');
select is(g('2026-10-14 15:00Z') ->> 'first_sms', 'false', 'first_sms turns false after one SMS');
-- contacts.timezone = 'Mars/Base'
select is(g('2026-10-14 15:00Z') ->> 'reason', 'GATE_ERROR', 'a gate that cannot be evaluated holds (fail closed)');
-- owner narrows to 10:00; widening fails the check
select is(g('2026-10-14 14:30Z') ->> 'reason', 'QUIET_HOURS', 'an owner''s narrower window is honoured');
select throws_ok($$update messaging_settings set quiet_start = '08:00'$$, '23514', null, 'an owner cannot widen the window');
-- S, aal2 / O, aal2
select is((send_gate_preview((select a from fx), (select k from fx), 'sms', 'transactional', null)) ? 'decision', true, 'staff can preview the gate for their client');
select throws_ok($$select send_gate_preview((select a from fx), (select k from fx), 'sms', 'transactional', null)$$, '42501', null, 'an outsider cannot');
select ok(not has_function_privilege('authenticated', 'public.connection_secret_read(bigint, text)', 'execute'), 'secrets are read by the service role only');
```

- [ ] **Step 2: Extend the guards** as listed. **Step 3: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 4: Implement** the migration.
- [ ] **Step 5: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_send_gate.sql supabase/tests/send_gate.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): messages, connections, messaging settings, suppressions and the send gate with closed days"`.

---

### Task 6: Event capture, matching, schedules and the claim

**Files:**
- Create: `supabase/migrations/<stamp>_engine_events.sql`, `supabase/tests/engine_events.test.sql`
- Modify: `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 3–5; `public.contacts_in_segment(bigint, jsonb)`; `public.import_contacts` as in `20261008143421_contacts_imported_at.sql`.
- Produces (SQL; service-role functions revoke from `public, anon, authenticated` and grant to `service_role`):
  - `private.engine_emit(p_client_id, p_kind, p_subject_type, p_subject_id, p_contact_id, p_payload jsonb) returns void`: inserts into `private.automation_events` (source `db`, external id `gen_random_uuid()::text`, `caused_by_enrollment_id = nullif(current_setting('engine.enrollment_id', true), '')::bigint`). It does nothing when `current_setting('engine.bulk', true) = 'on'`.
  - Row triggers (after): contacts insert with `imported_at is null` → `contact.created`; contacts update of `tags` → one `contact.tag_added` / `contact.tag_removed` per tag; opportunities insert and update of `stage_id` → `opportunity.stage_entered` with `payload.match = {pipeline_key, stage_key, stage_kind}` (keys and the stage's kind, never names: a shared template can say "any won stage"); tasks update of `done_at` from null → `task.completed`. Every event carries `payload.match` (the keys a trigger's params are compared with).
  - `public.import_contacts(...)` replaced with `create or replace`: the body copied exactly from `20261008143421_contacts_imported_at.sql`, the only change a first statement `perform set_config('engine.bulk', 'on', true);`. A CSV or GHL import of 5,000 rows starts no runs.
  - `public.engine_event_add(p_client_id bigint, p_kind text, p_source text, p_external_id text, p_subject_type text, p_subject_id bigint, p_contact_id bigint, p_payload jsonb) returns bigint`: insert … `on conflict (client_id, source, external_id) do nothing`; returns the id, or null for a duplicate.
  - `public.engine_contact_matches(p_client_id bigint, p_contact_id bigint, p_filter jsonb) returns boolean`: `exists (select 1 from public.contacts_in_segment(p_client_id, p_filter) c where c.id = p_contact_id)`; ponytail: scans the segment; add a single-contact predicate when a client passes 10,000 contacts.
  - `public.engine_match_events(p_limit int) returns setof bigint` (new run ids). Claims unprocessed events `order by id for update skip locked limit p_limit`, and for each:
    1. Resume: active runs of the same client and contact (or subject) whose `wait->>'event' = kind`, or whose version's `definition->'goals'` names the kind → `wait = wait || {"fired": kind, "event_id": id}`, `next_run_at = now()`. A `message.replied` event and `settings.stop_on_reply` → `wait.stop = 'REPLIED'`.
    2. Start: enabled workflows of the client with `trigger_kind = kind`, whose current version's `trigger.params <@ payload.match` (jsonb containment; empty params match any) and whose `trigger.filter` (if any) passes `engine_contact_matches`. Then the guards, each writing an event with `reason_code` when it refuses:
       - self-trigger: the event's `caused_by_enrollment_id` is a run of this workflow → no start, and that run becomes `paused` with `SELF_TRIGGER` (spec §4.6).
       - runs per (workflow, contact): ≥ 10 started in 24 h [A] → no start, workflow-level event `blocked` / `RUNS_PER_DAY` (enrollment id null).
       - re-entry: `never` → any earlier run of (workflow, subject) refuses; `after_end` → a live run refuses (the unique index); `queue` → a live run gets `reentry_pending = true` (one pending start).
       - Insert the run at `firstNodeId` (`definition #>> '{nodes,0,id}'`), `visit_no 1`, `next_run_at now()`, `caused_by_event_id`, `vars = coalesce(payload->'vars', '{}')` (ids and short values an event carries for `{{event.<name>}}`), event `started`.
    3. `processed_at = now()`, `payload = jsonb_build_object('match', payload->'match')` (spec §4.7: payloads cleared once processed).
  - `public.engine_fire_schedules(p_limit int) returns setof bigint`: enabled `schedule` workflows with `next_fire_at <= now()` (`for update skip locked`); start a `client`-subject run unless one is live; set `next_fire_at = private.next_fire(...)`.
  - `public.engine_claim(p_limit int) returns setof public.enrollments`: candidates `status = 'active' and next_run_at <= now() and (locked_until is null or locked_until < now())` ordered by `next_run_at`, `for update skip locked limit p_limit * 4`; then, in a loop, at most one per `coalesce(contact_id, -id)` up to `p_limit`, each set `locked_until = now() + interval '120 seconds'` [A]; returns the claimed rows (`DISTINCT ON` cannot be combined with `FOR UPDATE`).

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/engine_events.test.sql` (guard block; client A Chicago; pipeline `sales` with stages `new`, `won`; enabled published workflows: `wc` on `contact.created`, `wt` on `contact.tag_added` `{tag: "vip"}` with reentry `after_end`, `wn` on tag `new` with reentry `never`, `wd` (daily 07:00); `fx` holds ids; `pg_temp.match()` runs `engine_match_events(100)` and returns the count).

```sql
select is((select count(*) from private.automation_events where kind = 'contact.created'), 1::bigint, 'an inserted contact emits contact.created');
select is((select count(*) from private.automation_events where kind = 'contact.created' and contact_id = (select imported from fx)), 0::bigint, 'an imported contact does not');
select is((select array_agg(kind || ':' || (payload #>> '{match,tag}') order by kind) from private.automation_events where contact_id = (select k from fx) and kind like 'contact.tag%'), array['contact.tag_added:vip', 'contact.tag_removed:old'], 'adding and removing tags emits one event per tag');
select is((select payload -> 'match' from private.automation_events where kind = 'opportunity.stage_entered' order by id desc limit 1), '{"pipeline_key": "sales", "stage_key": "won", "stage_kind": "won"}', 'a stage move emits the pipeline and stage keys and kind, not names');
select is((select count(*) from private.automation_events where kind = 'task.completed'), 1::bigint, 'a task marked done emits task.completed once');
select is((select caused_by_enrollment_id from private.automation_events where external_id = (select caused from fx)), (select r from fx), 'a write made inside a run carries caused_by_enrollment_id');
select is(pg_temp.match(), 2, 'matching enabled workflows start one run each');
select is((select node_id || ':' || visit_no from enrollments where workflow_id = (select wc from fx)), 'n_first1:1', 'a run starts at its first node');
select is((select count(*) from enrollments where workflow_id = (select wt from fx)), 1::bigint, 'trigger params match by containment: the vip workflow ignores other tags');
-- filter {all:[{field:"source",op:"eq",value:"Google"}]} on wc; a contact with source Referral
select is((select count(*) from enrollments where contact_id = (select referral from fx)), 0::bigint, 'a filter the contact fails starts nothing');
select is((select count(*) from enrollments where workflow_id = (select off from fx)), 0::bigint, 'a disabled or unpublished workflow starts nothing');
-- reentry cases
select is((select count(*) from enrollments where workflow_id = (select wn from fx)), 1::bigint, 'reentry never: a later event after the run ended starts nothing');
select is((select count(*) from enrollments where workflow_id = (select wt from fx) and status = 'active'), 1::bigint, 'reentry after_end: no second live run');
select is((select reentry_pending from enrollments where workflow_id = (select wq from fx)), true, 'reentry queue keeps one pending start');
-- loop guards
select is((select status || ':' || error_code from enrollments where id = (select r from fx)), 'paused:SELF_TRIGGER', 'an event caused by a run of W never starts W again, and that run pauses');
select is((select reason_code from enrollment_events where kind = 'blocked' order by id desc limit 1), 'RUNS_PER_DAY', 'the 11th run for one contact in 24 h is refused with RUNS_PER_DAY');
-- resume and goals
select is((select wait ->> 'fired' from enrollments where id = (select waiting from fx)), 'message.replied', 'a reply event resumes a run waiting for a reply');
select is((select next_run_at <= now() from enrollments where id = (select goal_run from fx)), true, 'a goal event pulls a run forward');
select is((select payload from private.automation_events where id = (select hook_event from fx)), '{"match": {"endpoint_id": 7}}', 'a processed event keeps only its match keys');
-- schedules
select is((select next_fire_at from workflows where id = (select wd from fx)), ('2026-10-15'::date + time '07:00') at time zone 'America/Chicago', 'a daily schedule fires once and sets next_fire_at to tomorrow 07:00 local');
select is(private.next_fire('{"daily_at": "07:00"}', 'America/Chicago', '2026-10-31 13:00Z'), '2026-11-01 13:00:00+00', 'across fall-back, 07:00 local is still 07:00');
-- claim
select is((select count(*) from engine_claim(25)), 2::bigint, 'engine_claim takes one run per contact');
select is((select count(*) from engine_claim(25)), 0::bigint, 'a leased run is not claimed again');
select ok((select locked_until between now() + interval '119 seconds' and now() + interval '121 seconds' from enrollments where locked_until is not null limit 1), 'the lease is 120 seconds');
select is((select count(*) from pg_proc where proname in ('engine_event_add','engine_match_events','engine_fire_schedules','engine_claim','engine_contact_matches') and has_function_privilege('authenticated', oid, 'execute')), 0::bigint, 'engine functions are for the service role only');
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration.
- [ ] **Step 4: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm run gen:types && npm run typecheck && npm run test:int -- tests/integration/worker.test.ts`. Expected: PASS (the import change keeps the GHL import green).
- [ ] **Step 5: Commit** `git add supabase/migrations/*_engine_events.sql supabase/tests/engine_events.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): event capture, trigger matching, loop guards on start, schedules and the claim"`.

---

### Task 7: Step functions: apply, hold, stop, begin, finish

**Files:**
- Create: `supabase/migrations/<stamp>_engine_steps.sql`, `supabase/tests/engine_steps.test.sql`
- Modify: `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 3, 5, 6; `public.move_opportunity` semantics (ruling 20); `tasks_checklist_once` and `CHECKLIST_CONFLICT`.
- Produces (SQL, service_role only; every function takes `p_client_id` first so `scopedDb.rpc` can call it, and refuses a run of another client):
  - Common lease check: the run row `for update`, `client_id = p_client_id`, `status = 'active'`, `locked_until = p_lock`, and for step calls `node_id = p_node_id and visit_no = p_visit_no`; otherwise return `{"applied": false, "reason": "STALE"}` and change nothing (spec §4.2: every write is guarded by the claimed lease).
  - Visit guard: `visit_no >= 500` [A] → the run becomes `paused` with `LOOP_NODE_VISITS`, event `paused`, return `{"applied": false, "reason": "LOOP_NODE_VISITS"}`.
  - `public.engine_apply(p_client_id, p_enrollment_id, p_lock timestamptz, p_node_id text, p_visit_no int, p_effect jsonb, p_next jsonb) returns jsonb`. In one transaction: lease and visit checks; `insert into step_runs (… status 'done') on conflict (enrollment_id, node_id, visit_no) do nothing` (a conflict means the step already happened: skip the effect, still advance); `set_config('engine.enrollment_id', id, true)`; apply **one** effect from the fixed list, always inside `p_client_id`:

    | `p_effect.kind` | fields | does |
    |---|---|---|
    | `none` | | control nodes, skips |
    | `tag_add`, `tag_remove` | `tag` | on the run's contact (array union / remove; ≤ 50 tags) |
    | `field_set` | `object` (`contact`/`opportunity`), `key`, `value` | `custom = custom || {key: value}` on the run's record |
    | `task_create` | `title`, `due_at`, `assignee_user_id?`, `engine_key?`, `opportunity_id?` | insert task (on conflict of `engine_key` do nothing) |
    | `note_add` | `text` | activity `note` |
    | `checklist_add` | `rows` (from `checklistTasks`) | insert `on conflict (opportunity_id, checklist_stage_id, checklist_item) do nothing`; a stage with no checklist sends no rows and adds nothing |
    | `stage_move` | `pipeline_key`, `stage_key` | resolve the stage in the deal's pipeline by keys; the `move_opportunity` updates (stage, status, `closed_at`, `stage_change` activity) |
    | `deal_create` | `pipeline_key?`, `stage_key?`, `name`, `value_cents` | insert opportunity on the run's contact; without keys, the client's first pipeline (lowest position) and its first open stage |
    | `owner_assign` | `user_id` | only a member of the client's agency (else `CR` error `EN001`) |

    then write event `step_done` (`detail` = effect kind and ids only), and advance by `p_next`: `{ "node_id": string | null, "next_run_at"?: ts, "wait"?: jsonb, "goto"?: { "node": id, "count": int }, "vars"?: jsonb }`. `node_id null` → `completed`, `ended_at`, event `completed`, and when `reentry_pending` a new run for the same subject starts now. Otherwise `node_id`, `visit_no + 1`, `attempt 0`, `first_failed_at null`, `locked_until null`, `next_run_at` (default now), `wait` (default `{}`), `goto_counts` and `vars` merged.
  - `public.engine_hold(p_client_id, p_enrollment_id, p_lock, p_until timestamptz, p_reason text, p_detail jsonb, p_attempt int) returns boolean`: same node and visit; `next_run_at = p_until`, `attempt = p_attempt`, `first_failed_at = coalesce(first_failed_at, now())` for failure reasons (`TRANSIENT`, `CONNECTION_INVALID`, `GATE_ERROR`), `locked_until null`, event `held` with the reason.
  - `public.engine_stop(p_client_id, p_enrollment_id, p_lock, p_status text, p_reason text, p_detail jsonb) returns boolean`: `p_status in ('failed','paused','exited','completed')`; `ended_at` for `exited` and `completed` (and the queued re-entry start); event of the same kind.
  - `public.engine_begin(p_client_id, p_enrollment_id, p_lock, p_node_id, p_visit_no, p_provider text, p_send jsonb) returns jsonb`. Lease and visit checks. If a step run exists for the key: return `{"existing": status, "step_run_id", "message_id"}` (the executor applies the lost-outcome table; it never makes a second message). For a customer message (`p_send = { channel, purpose, kind?, send_anyway?, subject?, body }`): take `pg_advisory_xact_lock(hashtextextended('send:' || contact_id, 0))`, call `private.send_gate`; not `send` → return `{"go": false, …decision}` with no step run and no message. Otherwise insert the step run `started` (and for a send the `messages` row `sending` with the rendered body) and return `{"go": true, "step_run_id", "message_id", "first_sms"}`.
  - `public.engine_finish(p_client_id, p_enrollment_id, p_lock, p_step_run_id bigint, p_status text, p_provider_ref text, p_error_code text, p_next jsonb) returns boolean`: `p_status in ('done','failed','unknown')`. Updates the step run; for a message sets `sent` / `failed` / `unknown` / `demo` (`p_provider_ref = 'demo'`), `provider_id`, `sent_at`, and on `sent`/`demo` inserts an `activities` row (type `sms` or `email`, body `{"message_id": id}`: the timeline joins the message, the body is not copied). Event `step_done` / `step_failed` / `step_unknown`; then advances by `p_next` as `engine_apply` does (`unknown` advances: the run continues, spec §4.3).
  - `public.engine_connection_restored(p_client_id bigint, p_provider text) returns int`: runs `active` held with `CONNECTION_INVALID` whose `wait->>'provider' = p_provider` get `next_run_at = now()`.

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/engine_steps.test.sql` (guard block; clients A and C; contact `k` of A with email consent; deal `d` of A at `sales/new`; deal `dc` of C; run `r` of A at `n_step01` visit 3, leased by `pg_temp.lease(r)` which returns the lock).

```sql
select is((engine_apply((select a from fx), (select r from fx), '2000-01-01', 'n_step01', 3, '{"kind":"tag_add","tag":"vip"}', '{"node_id":"n_step02"}') ->> 'reason'), 'STALE', 'engine_apply with a stale lock changes nothing');
select is((engine_apply((select a from fx), (select r from fx), pg_temp.lease((select r from fx)), 'n_step01', 3, '{"kind":"tag_add","tag":"vip"}', '{"node_id":"n_step02"}') ->> 'applied'), 'true', 'the first apply adds the tag');
-- the same key again (lease re-taken, run reset to n_step01 visit 3 by superuser)
select is((select array_length(tags, 1) from contacts where id = (select k from fx)), 1, 'a second engine_apply of the same visit changes nothing');
select is((select row(node_id, visit_no)::text from enrollments where id = (select r from fx)), '(n_step02,4)', 'apply advances to the next node and visit');
select lives_ok($$select engine_apply(... '{"kind":"stage_move","pipeline_key":"sales","stage_key":"won"}' ...)$$, 'a stage move by keys');
select is((select status from opportunities where id = (select d from fx)), 'won', 'moving to the won stage closes the deal as move_opportunity does');
select throws_ok($$select engine_apply(... '{"kind":"task_create","title":"x","opportunity_id":' || (select dc from fx) || '}' ...)$$, '23503', null, 'an effect naming another client''s record is refused (23503)');
select throws_ok($$select engine_apply(... '{"kind":"owner_assign","user_id":"33333333-3333-3333-3333-333333333333"}' ...)$$, 'EN001', null, 'an owner who is not a member is refused');
select is((select caused_by_enrollment_id from private.automation_events where kind = 'contact.tag_added' order by id desc limit 1), (select r from fx), 'a step''s own writes carry its run id');
-- visit_no set to 500
select is((engine_apply(... visit 500 ...) ->> 'reason'), 'LOOP_NODE_VISITS', 'the 501st node visit pauses the run');
select is((select enabled from workflows where id = (select w from fx)), true, 'the workflow stays on');
select is((select goto_counts from enrollments where id = (select r2 from fx)), '{"n_goto01": 2}', 'go_to counts are kept per node');
select is((select count(*) from enrollments where workflow_id = (select wq from fx) and status = 'active'), 1::bigint, 'completing a run with a queued re-entry starts the next run');
-- sends
select is((engine_begin((select a from fx), (select s from fx), pg_temp.lease((select s from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"marketing","body":"Hi"}') ->> 'reason'), 'NO_CONSENT', 'engine_begin for a send runs the gate');
select is((select count(*) from messages) + (select count(*) from step_runs where enrollment_id = (select s from fx)), 0::bigint, 'a blocked send inserts no step run and no message');
select is((engine_begin(... transactional ...) ->> 'go'), 'true', 'a send that passes the gate begins');
select is((engine_begin(... same key ...) ->> 'existing'), 'started', 'engine_begin of a started visit reports it, never a second message');
select is((select count(*) from messages where enrollment_id = (select s from fx)), 1::bigint, 'still one message');
select lives_ok($$select engine_finish(... 'unknown', null, 'GMAIL_TIMEOUT', '{"node_id":"n_next01"}')$$, 'a lost outcome is finished as unknown');
select is((select status from messages where enrollment_id = (select s from fx)), 'unknown', 'the message is unknown and the run moved on');
select is((select count(*) from enrollment_events where detail ?| array['body', 'subject', 'text', 'phone', 'email']), 0::bigint, 'run history holds no message body or contact data');
select is((engine_hold(... 'RATE_LIMIT', '{}', 2) and (select attempt from enrollments where id = (select s2 from fx)) = 2), true, 'a rate-limit hold keeps the attempt the caller passes');
select is(engine_connection_restored((select a from fx), 'google'), 1, 'reconnecting wakes runs held for that connection');
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration.
- [ ] **Step 4: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_engine_steps.sql supabase/tests/engine_steps.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): idempotent step functions with lease guard, send gate on begin, loop guard on visits"`.

---

### Task 8: Error classes, retry ladder, provider fetch and the content gate

**Files:**
- Create: `src/lib/automation/errors.ts`, `src/lib/connectors/http.ts`, `src/lib/automation/content.ts`, `tests/unit/automation/errors.test.ts`, `tests/unit/connectors/http.test.ts`, `tests/unit/automation/content.test.ts`

**Interfaces:**
- Consumes: `Delivery` (Task 1).
- Produces (`errors.ts`):
  - `class ProviderError extends Error { constructor(readonly code: string, readonly status: number | null, readonly reached: boolean, readonly retryAfterMs: number | null) }`; `message === code`.
  - `type FailureClass = "permanent" | "auth" | "rate_limit" | "transient" | "unknown"`; `PERMANENT_CODES = new Set(["TWILIO_21610"])` (tasks add codes).
  - `classify(error: unknown, delivery: Delivery): FailureClass`: 401/403 → `auth`; 429 → `rate_limit`; other 4xx or a code in `PERMANENT_CODES` → `permanent`; `reached === false` → `transient`; 5xx, timeout or any non-`ProviderError` → `unknown` when `delivery === "at_most_once"`, else `transient` (spec §4.5 table).
  - `RETRY_LADDER_MS = [60_000, 300_000, 1_800_000, 7_200_000, 28_800_000, 86_400_000]`, `RETRY_TOTAL_MS = 72 * 3_600_000`, `AUTH_WAIT_MS = 72 * 3_600_000`, `GATE_ERROR_HOLD_MS = 15 * 60_000` (all [A], spec §4.5, §5).
  - `retryDelayMs(attempt: number, firstFailedAt: number | null, now: number, random: () => number = Math.random): number | null`: full jitter `max(1_000, floor(random() * RETRY_LADDER_MS[attempt]))`; null when `attempt >= 6` or the delay would pass 72 h since the first failure.
- Produces (`http.ts`): `providerFetch(provider: string, url: string, init: RequestInit, opts?: { timeoutMs?: number /* 10_000 */; deadline?: number; mapError?: (status: number, body: unknown) => string | null; fetchImpl?: typeof fetch }): Promise<Response>`. Non-2xx: read at most 16 KB of the body, `code = mapError?.(…) ?? \`${PROVIDER}_HTTP_${status}\``, throw `ProviderError(code, status, true, retryAfter)` (`Retry-After` seconds or HTTP date). Timeout → `${PROVIDER}_TIMEOUT` (reached). A connection error before any response (`ECONNREFUSED`, `ENOTFOUND`) → `${PROVIDER}_UNREACHABLE`, `reached: false`. Nothing from the URL query, headers or body goes into the error.
- Produces (`content.ts`): `contentCheck(text: string, opts: { channel: "sms" | "email"; purpose: "marketing" | "transactional" | "internal"; firstSms: boolean; businessName: string }): { ok: true; text: string } | { ok: false; code: "CARD_NUMBER" | "REG_Z_TERM" | "REVENUE_PROMISE" }` (spec §5 gate 8):
  - A first SMS gets `"<business name>: "` in front when the name is missing, and `" Reply STOP to opt out."` at the end when no `reply stop` is present (Twilio policy, CH §2).
  - `hasCardNumber(text)`: a run of 13–19 digits (spaces or dashes between) that passes Luhn → `CARD_NUMBER`.
  - Marketing only: `REG_Z_TERMS` [A] (12 CFR 1026.24, CH §9): an amount per month (`/\$\s?\d[\d,.]*\s*(\/|per|a)\s*mo(nth)?\b/i`), a number of payments, "down payment", "finance charge", "months financing" → `REG_Z_TERM`.
  - Every purpose: `REVENUE_PROMISES` [A] (CW rule 4): "guaranteed" or "guarantee" near revenue, jobs, leads, sales or savings; "double your"; "we will make you" → `REVENUE_PROMISE`.
  - The pack's `ai_scripts.never` lines are instructions, not phrases: they go to the AI step as guardrails (Task 33), not into this text filter (decision below).

- [ ] **Step 1: Write the failing tests.**

```ts
// errors.test.ts
test.each([
  [new ProviderError("X_HTTP_401", 401, true, null), "same_id_resend", "auth"],
  [new ProviderError("X_HTTP_429", 429, true, 5_000), "at_most_once", "rate_limit"],
  [new ProviderError("TWILIO_21610", 400, true, null), "at_most_once", "permanent"],
  [new ProviderError("X_HTTP_503", 503, true, null), "at_most_once", "unknown"],   // a 5xx on a send gives unknown
  [new ProviderError("X_HTTP_503", 503, true, null), "same_id_resend", "transient"],
  [new ProviderError("X_UNREACHABLE", null, false, null), "at_most_once", "transient"],
  [new Error("boom"), "at_most_once", "unknown"],
  [new Error("boom"), "idempotent_key", "transient"],
])("classify %o on %s is %s", (error, delivery, expected) => expect(classify(error, delivery as Delivery)).toBe(expected));
test("the ladder with full jitter: top of each rung, a 1 s floor, and no seventh try", () => {
  expect(RETRY_LADDER_MS.map((_, i) => retryDelayMs(i, 0, 0, () => 0.999999))).toEqual([59_999, 299_999, 1_799_999, 7_199_999, 28_799_999, 86_399_999]);
  expect(retryDelayMs(0, 0, 0, () => 0)).toBe(1_000);
  expect(retryDelayMs(6, 0, 0, () => 0.5)).toBeNull();
});
test("no retry is scheduled past 72 hours from the first failure", () => expect(retryDelayMs(5, 0, 50 * 3_600_000, () => 1)).toBeNull());
// http.test.ts (fetchImpl fakes)
test("a 500 becomes <PROVIDER>_HTTP_500 and the error holds no URL, header or body", async () => {
  const fake = async () => new Response(JSON.stringify({ to: "+12125550123", auth: "Bearer sk_live_x" }), { status: 500 });
  const error = await providerFetch("acme", "https://api.test/x?phone=%2B1212", { headers: { authorization: "Bearer sk_live_x" } }, { fetchImpl: fake }).catch((e) => e);
  expect(error).toMatchObject({ code: "ACME_HTTP_500", status: 500, reached: true });
  for (const leak of ["+1212", "sk_live_x", "api.test"]) expect(String(error) + JSON.stringify(error)).not.toContain(leak);
});
test("Retry-After 7 is 7000 ms; an HTTP date works too", ...)
test("a timeout is reached; ECONNREFUSED is not", ...)
test("mapError turns a provider body into its code", ...)  // { code: 21610 } → "TWILIO_21610"
// content.test.ts
test("a first SMS gets the business name and Reply STOP once", () => {
  expect(contentCheck("Hi Ana, we got your request.", { channel: "sms", purpose: "transactional", firstSms: true, businessName: "Northside" })).toEqual({ ok: true, text: "Northside: Hi Ana, we got your request. Reply STOP to opt out." });
  expect(contentCheck("Northside here. Reply STOP to opt out.", { ...sms, firstSms: true }).ok && /STOP.*STOP/.test(...)).toBe(false);
});
test.each(["4111 1111 1111 1111", "4111-1111-1111-1111"])("card number %s blocks", ...)
test.each(["4111 1111 1111 1112", "+1 (212) 555-0123", "Invoice 1234567890123"])("%s is not a card number", ...)  // Luhn fails / too short
test("Reg Z terms block marketing and pass transactional", ...)   // "Only $99/mo with 0 down payment"
test("revenue promises block every purpose", ...)                 // "We guarantee 20 more jobs"
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation tests/unit/connectors`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same and `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/errors.ts src/lib/connectors/http.ts src/lib/automation/content.ts tests/unit/automation/errors.test.ts tests/unit/connectors/http.test.ts tests/unit/automation/content.test.ts`, then `git commit -m "feat(engine): error classes, retry ladder with jitter, provider fetch that logs codes only, content gate"`.

---

### Task 9: The executor: `runEngine`, internal and control steps, waits and goals

**Files:**
- Create: `src/lib/automation/run.ts`, `src/lib/automation/step.ts`, `src/lib/automation/executors.ts`, `src/lib/automation/effects.ts`, `tests/integration/engine.test.ts`, `tests/integration/engine-fixture.ts`
- Modify: `tests/integration/db.ts` (add `Fixture.owner()`: a member with a TOTP factor and an aal2 session, reusing `enrollTotp` and `totp` from `tests/e2e/users.ts`)

**Interfaces:**
- Consumes: Tasks 1, 2, 5–8; `scopedDb`; `checklistTasks`, `checklistOf`; `failureCode` pattern of `src/lib/sync/worker.ts`.
- Produces:
  - `run.ts` (`import "server-only"` is not used: the route and the integration tests import it):
    - `ENGINE_BUDGET_MS = 35_000`, `KICK_BUDGET_MS = 8_000`, `CLAIM_BATCH = 25`, `EVENT_BATCH = 100` (R46 budget; spec §4.2).
    - `type Providers = { email?: EmailSender; sms?: SmsSender; payments?: PaymentRegistry; calendar?: CalendarProvider; esign?: EsignProvider }` (each interface is defined by the task that first needs it; absent → `CONNECTION_MISSING`).
    - `type EngineDeps = { admin: SupabaseClient<Database>; now?: () => number; random?: () => number; budgetMs?: number; providers?: Providers; post?: SafePost; log?: Pick<Console, "error"> }`.
    - `runEngine(deps: EngineDeps): Promise<{ events: number; started: number; steps: number }>`: until the budget is used: (1) `engine_match_events(EVENT_BATCH)`, (2) `engine_fire_schedules(10)`, (3) due polls (`engine_claim_polls`, Task 20; skipped until then), (4) `engine_claim(CLAIM_BATCH)`, then `runStep` for each claimed run, one `scopedDb(admin, run.client_id)` per run. Stops when a round claims nothing.
  - `step.ts`: `runStep(ctx: StepContext): Promise<void>` with `type StepContext = { db: ScopedDb; run: Tables<"enrollments">; def: WorkflowDefinition; now: number; random: () => number; demo: boolean; providers: Providers; post: SafePost; log: Pick<Console, "error"> }`. Order:
    1. `parseDefinition(version.definition, "strict")` fails → `engine_stop failed INVALID_DEFINITION` (fail closed; versions are cached per tick).
    2. `wait.stop` (`REPLIED`) → `engine_stop exited`. `wait.skip` → `engine_apply none` to `nextNodeId`, event `skipped`. `wait.fired` that is a goal → the goal's `then` (exit, or go to its node: `engine_apply none` with `p_next.node_id`).
    3. `settings.pause_on_closed_days` and `engine_closed_until` returns a time → `engine_hold` `CLOSED_DAY`.
    4. By node type: **wait** (duration → `next_run_at = now + minutes`; until → `at`; record → the record's date plus offset, read from the run's appointment or invoice; past → `if_passed`; beyond `max_days` → `exited` `WAIT_MAX`; event → `wait = { event, timeout_at }`, resumed by the event, else at `timeout_at` the `on_timeout` path), **if_else** (first branch whose `when` passes `engine_contact_matches`, else the else list; event `branch` with the branch index), **go_to** (`goto_counts[id] < max` → target, else next; count passed in `p_next.goto`), **exit** (`engine_stop exited`), **approval** (Task 32; until then `engine_stop failed NOT_BUILT`), **action**: `internal` delivery → `engine_apply` with the spec's effect (built by `effects.ts`: `buildEffect(kind, params, record, now): Effect`, e.g. `create_task` `due_in_hours` → `due_at`, `add_stage_checklist` → `checklistTasks` rows); external → `executorFor(kind)`, wrapped by the lost-outcome table and the classes:
       - `engine_begin` → `existing: started` → `at_most_once`: `engine_finish unknown` (never re-sent); `same_id_resend` and `idempotent_key`: call again with the same key; `existing` done/failed/unknown → advance.
       - not `go` → gate decision: `hold` → `engine_hold` (a second `GATE_ERROR` 15 min later → block); `block` → fallback: `email` when the node has `email_fallback` params and the email passes its own gate, else the node's `on_fail` (default `task` "Text not sent: no SMS consent. Contact them another way." with the reason in words; `OPTED_OUT` → `continue`).
       - Text steps render with `renderText` (`MISSING_VALUE` → permanent failure `MISSING_VALUE <key>`), then `contentCheck` (block → task).
       - Provider errors by `classify`: permanent → `on_fail`; auth → connection `invalid` (+ `last_error_code`), `engine_hold CONNECTION_INVALID` for up to 72 h, then `failed`; rate_limit → `engine_hold` until `retryAfterMs`, attempt unchanged; transient → `retryDelayMs` → hold with attempt + 1, or `failed` (dead letter) when null; unknown → `engine_finish unknown` and advance.
    5. `on_fail`: `stop` → `failed`; `continue` → next node; `task` → `engine_apply task_create` then next; `path` → its first node.
  - `executors.ts` (`import "server-only"`): `type Executor = (ctx: StepContext, node: ActionNode, key: string) => Promise<{ status: "done"; providerRef?: string; vars?: Record<string, string> }>` (throws `ProviderError` on failure); `EXECUTORS: Record<string, Executor>` (one line per connector task); `executorFor(kind): Executor | undefined`. `key` = `` `${run.id}:${node.id}:${run.visit_no}` `` (the step key).
  - `tests/integration/engine-fixture.ts`: `publishWorkflow(fx, client, def: WorkflowDefinition, opts?: { enabled?: boolean }): Promise<{ workflowId: number; versionId: number }>` (service role inserts the workflow and version 1), `tick(deps?)` = `runEngine({ admin, ...deps })`, `fakeEmail()` returning `{ sender: EmailSender; sent: { to: string; subject: string }[] }` (the `EmailSender` interface is declared here as `{ send(input: { clientId: number; to: string; subject: string; body: string; headers?: Record<string, string> }): Promise<{ providerId: string }> }`, Task 21 moves it to `src/lib/connectors/email.ts` unchanged).

- [ ] **Step 1: Write the failing integration tests** `tests/integration/engine.test.ts` (Fixture client with contacts; workflows published through `publishWorkflow`; time moved with `now`).

```ts
test("a contact-created workflow tags the contact and completes", async () => { ... expect(contact.tags).toContain("new_lead"); expect(run.status).toBe("completed"); });
test("two ticks at once run each step once", async () => {
  // 20 contacts, workflow: add_tag → create_task
  await Promise.all([tick(), tick()]);
  expect(await count("step_runs", { status: "done" })).toBe(40);
  expect(await count("tasks", { title: "Call them" })).toBe(20);
});
test("a crash between send and record leaves unknown and no resend", async () => {
  // fakeEmail; after the first tick, the test sets the step run back to 'started' and expires the lease (a crash after the provider call)
  expect(email.sent).toHaveLength(1);
  expect(message.status).toBe("unknown");
  expect(run.node_id).toBe("n_after1"); // the run continued
});
test("the retry ladder ends in a dead letter, and a retry resumes it", async () => {
  // a webhook step whose post always answers 503; now advances past each hold
  expect(run.status).toBe("failed"); expect(run.error_code).toBe("WEBHOOK_HTTP_503"); expect(holds).toHaveLength(6);
  await owner.rpc("enrollment_retry", { p_ids: [run.id] });   // Fixture.owner(), aal2
  post.answer = 200; await tick();
  expect(run.status).toBe("completed");
});
test("a tag workflow that feeds itself pauses with a notice and stays on", async () => {
  // trigger tag_added 'vip', steps: remove_tag 'vip' → add_tag 'vip'
  expect(run.status + ":" + run.error_code).toBe("paused:SELF_TRIGGER");
  expect(workflow.enabled).toBe(true);
  expect(await count("enrollments", { workflow_id })).toBe(1);
});
test("version pinning: a run on v1 finishes on v1 after v2 is published", ...)
test("moving runs to v2 continues at the same node id", ...)
test("an invalid connection holds steps; reconnecting resumes them", async () => {
  // fakeEmail throws ProviderError 401 → connections.status 'invalid', run held CONNECTION_INVALID; engine_connection_restored → sent
});
test("a closed-day hold, then the send", ...)  // closed day today; hold until local midnight; now moves → sent once
test("a wait for an event times out into its timeout path; the event pulls it forward instead", ...)
test("go_to past its max takes the next node", ...)   // go_to max 2 → the target runs twice, then the node after the go_to; goto_counts {"n_goto01": 2}
test("a workflow switched off pauses its runs; switched on, they continue", ...)
test("a step with a missing placeholder fails permanently into its on_fail task", ...) // MISSING_VALUE business.booking_link → task, no send
test("no log line carries the token, the phone or a body", async () => {
  // fakeEmail throws an Error whose message quotes "+12125550123" and "sk_test_secret"; deps.log is a spy
  for (const call of log.error.mock.calls) expect(JSON.stringify(call)).not.toMatch(/\+1212|sk_test_secret|Hi Ana/);
});
```

- [ ] **Step 2: Run** `npm run test:int -- tests/integration/engine.test.ts`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run test:int && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/run.ts src/lib/automation/step.ts src/lib/automation/executors.ts src/lib/automation/effects.ts tests/integration/engine.test.ts tests/integration/engine-fixture.ts tests/integration/db.ts`, then `git commit -m "feat(engine): runEngine with idempotent internal steps, waits, goals, loop guards and the retry ladder"`.

---

### Task 10: Engine route, cron, maintenance, the kick, proxy and ruling 53

**Files:**
- Create: `src/app/api/engine/route.ts`, `src/lib/automation/kick.ts`, `src/lib/automation/providers.ts`, `supabase/migrations/<stamp>_engine_cron.sql`, `supabase/tests/engine_cron.test.sql`, `tests/integration/engine-route.test.ts`, `tests/unit/automation/admin-client-guard.test.ts`
- Modify: `src/proxy.ts` (matcher), `tests/unit/proxy-matcher.test.ts`, `docs/go-live.md` (§3 Vault secrets, §6 Vercel), `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` (ruling 53), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `runEngine`, `ENGINE_BUDGET_MS`, `KICK_BUDGET_MS` (Task 9); `bearerMatches`, `failureCode` (`src/lib/sync/worker.ts`); `createAdminSupabase`.
- Produces:
  - `src/lib/automation/providers.ts` (`import "server-only"`): `liveProviders(): Providers` (returns `{}` here; each connector task adds its sender).
  - `POST /api/engine` (`src/app/api/engine/route.ts`): `export const maxDuration = 60`; `WORKER_SECRET` trimmed, missing → 500 "Engine not configured"; `bearerMatches` fails → 401; `runEngine({ admin: createAdminSupabase(), providers: liveProviders() })` → `Response.json({ events, started, steps })`; an error → 500 "Engine failed" and `console.error("engine failed", { code: failureCode(error) })`. `GET` → 405 with `Allow: POST`.
  - `kickEngine(): void` (`kick.ts`): `after(() => runEngine({ admin: createAdminSupabase(), providers: liveProviders(), budgetMs: KICK_BUDGET_MS }).catch((error) => console.error("engine kick failed", { code: failureCode(error) })))`. Intake routes call it after their commit so speed-to-lead answers within the minute (CW-2.2); the lease makes a race with the cron tick harmless (spec §4.2).
  - Migration `engine_cron`:
    - `private.call_engine_tick() returns bigint`: a copy of `private.call_sync_worker` in `20261008053927_worker_cron_trim.sql`, reading Vault `engine_url` and the existing `worker_secret`, trimmed the same way, doing nothing when either is unset; revoke from `public, anon, authenticated, service_role`.
    - Schedule `engine-tick`: `'30 seconds'` when `(select string_to_array(extversion, '.')::int[] from pg_extension where extname = 'pg_cron') >= '{1,5}'`, else `'* * * * *'` (Verify first, below).
    - `private.engine_maintenance() returns void`, scheduled `engine-maintenance` at `'17 3 * * *'`: `ensure_event_partitions(2)`; drop `private.enrollment_events_YYYY_MM` partitions older than 13 months and delete default-partition rows older than 13 months (Decision 5); delete `messages` older than 13 months; set `payload = jsonb_build_object('match', payload->'match')` on events older than 7 days and delete processed events older than 7 days (spec §4.7); delete `cron.job_run_details` older than 7 days [A] (AE B5: Supabase does not clean it). Consent rows and `sms_suppressions` are never touched (5+ years).
  - `src/proxy.ts` matcher: add `api/engine(?:/|$)`, `api/hooks/`, `u/` and `r/` to the exclusions, beside `api/worker` and `p/`.
  - Ruling 53, appended after ruling 52: "Ruling 53 (extends ruling 9): service-role code may live only in the files listed in `tests/unit/automation/admin-client-guard.test.ts` — the worker and engine routes, `src/lib/automation/kick.ts`, `src/app/api/hooks/**`, `src/app/api/oauth/**`, the public link routes `src/app/(public)/u/**` and `src/app/(public)/r/**`, `src/lib/actions/ghl.ts`, and connector server actions that must read a provider secret after an access check; each reaches the database through `scopedDb`; the test fails when any other file imports `@/lib/supabase/admin` — the engine runs without a user (spec 2026-10-09 §14.6) — cost if wrong: a new service-role file needs its own reviewed line in the allow-list."
- **Verify first:** in the pg_cron README (https://github.com/citusdata/pg_cron#readme) confirm that `'[1-59] seconds'` schedules exist from pg_cron 1.5; and in the hosted Supabase project (Database → Extensions) read the pg_cron version and the Postgres version (≥ 15.1.1.61, AE B2). Record both in the report.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/proxy-matcher.test.ts: add to "goes through the proxy": "/api/engines", "/api/hooksx", "/users", "/reports", "/rx"
// and to "skips the proxy": "/api/engine", "/api/hooks/in/abcdefghijklmnopqrstuvwx", "/api/hooks/twilio/status", "/u/tok", "/r/tok"
// tests/unit/automation/admin-client-guard.test.ts
test("only the allowed files import the service-role client", () => {
  const files = globSync("src/**/*.{ts,tsx}").filter((f) => /from "@\/lib\/supabase\/admin"/.test(readFileSync(f, "utf8")));
  expect(files.filter((f) => !ALLOWED.some((pattern) => minimatch(f, pattern)))).toEqual([]); // ALLOWED: the ruling 53 list, as globs
});
// tests/integration/engine-route.test.ts (the shape of tests/integration/worker-route.test.ts)
test("without WORKER_SECRET the route answers 500 and says nothing more", ...)
test("a wrong bearer token answers 401", ...)
test("GET answers 405 with Allow: POST", ...)
test("a right bearer runs one tick and returns its counts", ...)   // a queued contact.created event becomes a completed run
```

```sql
-- supabase/tests/engine_cron.test.sql (guard block)
select is((select count(*) from cron.job where jobname in ('engine-tick', 'engine-maintenance')), 2::bigint, 'both engine jobs are scheduled');
select is((select command from cron.job where jobname = 'engine-tick'), 'select private.call_engine_tick()', 'the tick calls the engine');
select is(private.call_engine_tick(), null, 'without Vault secrets the tick does nothing');
-- (superuser creates private.enrollment_events_<now - 14 months> and <now - 12 months> partitions with a row each, a processed event 8 days old with payload, a cron.job_run_details row 8 days old)
select lives_ok($$select private.engine_maintenance()$$, 'maintenance runs');
select is((select count(*) from pg_class where relname = 'enrollment_events_' || to_char(now() - interval '14 months', 'YYYY_MM')), 0::bigint, 'a partition older than 13 months is dropped');
select is((select count(*) from pg_class where relname = 'enrollment_events_' || to_char(now() - interval '12 months', 'YYYY_MM')), 1::bigint, 'a 12-month-old partition is kept');
select is((select count(*) from private.automation_events where processed_at < now() - interval '7 days'), 0::bigint, 'processed events leave after 7 days');
select is((select count(*) from cron.job_run_details where end_time < now() - interval '7 days'), 0::bigint, 'cron history is trimmed');
select ok(not has_function_privilege('service_role', 'private.engine_maintenance()', 'execute'), 'only the cron owner runs maintenance');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/proxy-matcher.test.ts tests/unit/automation/admin-client-guard.test.ts`, `npm run test:int -- tests/integration/engine-route.test.ts`, `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; add to `docs/go-live.md` §3 the `engine_url` secret (`select vault.create_secret('https://<app>/api/engine', 'engine_url');`) and the check that `engine-tick` runs, and to §6 the Vercel Firewall rate-limit rules for `/api/hooks/*`, `/u/*`, `/r/*` (spec §11 Abuse).
- [ ] **Step 4: Run** the same commands, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/app/api/engine/route.ts src/lib/automation/kick.ts src/lib/automation/providers.ts src/proxy.ts supabase/migrations/*_engine_cron.sql supabase/tests/engine_cron.test.sql tests/integration/engine-route.test.ts tests/unit/proxy-matcher.test.ts tests/unit/automation/admin-client-guard.test.ts docs/go-live.md docs/superpowers/rulings/2026-10-07-core-crm-rulings.md src/lib/database.types.ts`, then `git commit -m "feat(engine): engine route on pg_cron, the kick, maintenance and retention, ruling 53"`.

---

### Task 11: Webhooks in

**Files:**
- Create: `src/lib/automation/webhooks.ts`, `src/lib/connectors/webhooks/spec.ts`, `src/app/api/hooks/in/[publicId]/route.ts`, `supabase/migrations/<stamp>_webhook_endpoints.sql`, `supabase/tests/webhook_endpoints.test.sql`, `tests/unit/automation/webhooks.test.ts`, `tests/integration/hooks.test.ts`
- Modify: `src/lib/automation/catalog.ts` (one spread line), `tests/unit/automation/admin-client-guard.test.ts` (allow-list), `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `src/lib/database.types.ts`

**Used by:** trigger "Webhook received" → the speed-to-lead template (Task 17); the E6 presets (Zapier, Make, n8n, Google Ads lead forms); the Connections page (Task 15).

**Interfaces:**
- Consumes: `connection_secret_read` (Task 5), `engine_event_add` (Task 6), `import_contacts` (fill-only, R42), `normalizePhone` (ruling 21), `kickEngine` (Task 10), `scopedDb`.
- Produces (SQL):
  - `public.webhook_endpoints`: `direction text not null check (direction in ('in','out'))`, `name text not null check (char_length(name) between 1 and 80)`, `public_id text unique` (in: 24 base64url characters), `url text check (url is null or url ~ '^https://')` (out), `preset text`, `auth_mode text not null default 'standard' check (auth_mode in ('standard','header_key','payload_key'))`, `header_name text`, `payload_key_path text`, `id_path text`, `mapping jsonb not null default '{}'`, `field_list text[] not null default '{}'`, `enabled boolean not null default true`, `vault_secret_name text`; `check ((direction = 'in') = (public_id is not null))`, `check ((direction = 'out') = (url is not null))`. Grants: `select, delete`; column `update (name, url, mapping, field_list, enabled, header_name, payload_key_path, id_path)`; policies: select on `accessible_client_ids()`, update and delete on `admin_client_ids()`. A delete trigger removes the Vault secret.
  - `public.webhook_endpoint_create(p_client_id bigint, p_direction text, p_name text, p_url text, p_preset text) returns table (id bigint, public_id text, secret text)`: definer, owner or admin with aal2 first; secret `'whsec_' || encode(extensions.gen_random_bytes(32), 'base64')` stored as `conn_hook_<id>`; the only time the secret leaves the database (shown once). `public.webhook_endpoint_rotate(p_id bigint) returns text`: same checks, new secret.
  - `public.webhook_endpoint_resolve(p_public_id text) returns table (id bigint, client_id bigint, enabled boolean, auth_mode text, header_name text, payload_key_path text, id_path text, mapping jsonb, preset text)`: service_role only.
- Produces (TS, `webhooks.ts`):
  - `signStandardWebhook(secret: string, id: string, timestampSec: number, body: string): string` → `"v1,<base64 HMAC-SHA256(base64-decoded secret after 'whsec_', \`${id}.${timestampSec}.${body}\`)>"` (Standard Webhooks, CN §1).
  - `verifyStandardWebhook(secret: string, headers: Headers, body: string, nowSec: number, toleranceSec = 300): { ok: true; id: string } | { ok: false; code: "MISSING_HEADERS" | "STALE" | "BAD_SIGNATURE" }`: tolerance both ways (5 min [A], Stripe's library default); any of the space-separated `v1,` signatures may match; comparison with `timingSafeEqual` on equal-length digests.
  - `keyMatches(expected: string, actual: string | null): boolean` (constant time, the `bearerMatches` hashing).
  - `readPath(body: unknown, path: string): unknown`: dot segments; a segment `name[key=value]` picks the first array element whose `key` equals `value` (for Google Ads `user_column_data[column_id=EMAIL].string_value`).
  - `mappingSchema` (zod): `{ fields: { first_name?: string; last_name?: string; email?: string; phone?: string; source?: string | { const: string }; tags?: string[]; custom?: Record<string, string> }; consent?: { sms?: "marketing" | "transactional"; email?: "marketing" | "transactional"; evidence_path?: string }; deal?: { name: string } }`.
  - `mapPayload(mapping: Mapping, body: unknown): { row: ImportRow; consent: { channel: "sms" | "email"; purpose: string; evidence: string }[]; warnings: string[] }`. An invalid phone is dropped with the warning "Phone not valid" (no value in it).
  - `PRESETS: Record<string, { label: string; auth_mode: AuthMode; id_path?: string; payload_key_path?: string; mapping: Mapping }>` with `generic` here; Tasks 45 and 47 add theirs.
- Produces (route `POST /api/hooks/in/[publicId]`, typed `RouteContext<"/api/hooks/in/[publicId]">`, `export const maxDuration = 20`, every answer `Cache-Control: no-store`):
  1. `content-length` over 262,144 → 413; read `await request.text()` (raw body, before any parse) and refuse over 262,144 bytes (spec §3 limit).
  2. `publicId` not `^[A-Za-z0-9_-]{24}$`, unknown or disabled → 404.
  3. Verify by `auth_mode` with the secret from `connection_secret_read` (`conn_hook_<id>`): `standard` → `verifyStandardWebhook`; `header_key` → `keyMatches(secret, headers.get(header_name))`; `payload_key` → parse, then `keyMatches(secret, readPath(json, payload_key_path))`. Failure → 401 `{ "error": "Unauthorized" }`, nothing written.
  4. Parse JSON (400 when invalid). External id: `webhook-id`, else `readPath(json, id_path)`, else the SHA-256 of the body.
  5. `mapPayload` → `import_contacts(p_rows: [row], p_fill_only: true)` through `scopedDb`; a contact it created gets `imported_at = null` again (a webhook lead is a lead on the dashboard and HQ); consent rows (`source` `webhook:<endpoint name>`, `evidence` from `evidence_path`, `captured_at now()`).
  6. `engine_event_add` kind `lead.received` when the endpoint's `lead_source` is true, else `webhook.received`; source `hook:<endpoint id>`, the external id, subject contact, payload `{ "match": { "source": "webhook", "endpoint_id": id } }` (no body kept). A duplicate (null) answers 200 `{ "ok": true, "duplicate": true }`.
  7. `kickEngine()`, then 200 `{ "ok": true }`. Errors: 500 `{ "error": "Failed" }`, logged by code only.
- Produces (`src/lib/connectors/webhooks/spec.ts`): `webhookTriggers` = [`lead.received` "New lead" (subjects `contact`, params `{ source?: string; endpoint_id?: number }`), `webhook.received` "Webhook received" (subjects `contact`, params `{ endpoint_id?: number }`)]; spread into `TRIGGERS`. `webhook_endpoints.lead_source boolean not null default true`: an endpoint that is a lead source emits `lead.received` (`match` `{ source: "webhook", endpoint_id }`), any other emits `webhook.received`. Every later lead connector (Google Ads, Meta, CallRail forms, Zapier) emits `lead.received` with its own `source`, so one speed-to-lead template serves them all.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/webhooks.test.ts
test("sign and verify round trip", () => {
  const body = '{"email":"ana@example.com"}', secret = "whsec_" + Buffer.alloc(32, 7).toString("base64");
  const headers = new Headers({ "webhook-id": "msg_1", "webhook-timestamp": "1760000000", "webhook-signature": signStandardWebhook(secret, "msg_1", 1760000000, body) });
  expect(verifyStandardWebhook(secret, headers, body, 1760000000)).toEqual({ ok: true, id: "msg_1" });
});
test("a wrong secret is BAD_SIGNATURE", ...)
test("a timestamp 301 s old or 301 s ahead is STALE", ...)
test("one valid signature among several passes", ...)            // "v1,bad v1,<good>"
test("readPath picks array elements by key", () => expect(readPath({ user_column_data: [{ column_id: "EMAIL", string_value: "a@b.co" }] }, "user_column_data[column_id=EMAIL].string_value")).toBe("a@b.co"));
test("mapPayload builds the import row, normalizes the phone and records consent evidence", ...)
test("an invalid phone is dropped with a warning that holds no value", ...)
// tests/integration/hooks.test.ts (kick mocked with vi.mock("@/lib/automation/kick"))
test("a signed lead creates a contact with source and consent evidence and starts speed-to-lead", ...) // POST → 200; contact source "Website form"; consent row; tick → run of the webhook.received workflow
test("a duplicate delivery makes one run", ...)                    // same webhook-id twice → one event, one run, second answer duplicate: true
test("client A's signature on client B's endpoint is refused", ...) // 401; no contact, no event in B
test("an old timestamp is refused", ...)
test("a body over 256 KB is refused with 413 before verification", ...)
test("a disabled or unknown endpoint answers 404", ...)
test("payload_key mode accepts the right key and refuses another", ...)
test("a contact made by intake counts as a lead", ...)              // imported_at null
```

```sql
-- supabase/tests/webhook_endpoints.test.sql (guard block)
select throws_ok($$select * from webhook_endpoint_create((select a from fx), 'in', 'Site form', null, 'generic')$$, '42501', null, 'staff cannot create an endpoint');      -- S
select ok((select secret like 'whsec_%' from webhook_endpoint_create((select a from fx), 'in', 'Site form', null, 'generic')), 'an admin creates one and sees the secret once'); -- D
select is((select count(*) from vault.secrets where name like 'conn_hook_%'), 1::bigint, 'the secret is in Vault');
select ok(not exists (select 1 from information_schema.columns where table_name = 'webhook_endpoints' and column_name like '%secret' and column_name <> 'vault_secret_name'), 'the table holds no secret');
select throws_ok($$select * from webhook_endpoint_create((select a from fx), 'out', 'Zap', 'http://hooks.example.com', null)$$, '23514', null, 'an outbound URL must be https');
select is((select count(*) from webhook_endpoints), 0::bigint, 'another agency''s admin sees none');   -- M2
select throws_ok($$select webhook_endpoint_rotate((select e from fx))$$, '42501', null, 'and cannot rotate it');
-- (D deletes it)
select is((select count(*) from vault.secrets where name like 'conn_hook_%'), 0::bigint, 'deleting an endpoint deletes its secret');
select ok(not has_function_privilege('authenticated', 'public.webhook_endpoint_resolve(text)', 'execute'), 'only the service role resolves a public id');
```

- [ ] **Step 2: Guards:** fixture row for `webhook_endpoints`; verbs `'DELETE,SELECT,UPDATE'`; grant line `'authenticated:DELETE,authenticated:SELECT,'`.
- [ ] **Step 3: Run** `npm test -- tests/unit/automation/webhooks.test.ts`, `npx supabase db reset && npm run test:db`, `npm run test:int -- tests/integration/hooks.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the Interfaces; add `src/app/api/hooks/**` to the admin-client allow-list.
- [ ] **Step 5: Run** the same commands, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** `git add src/lib/automation/webhooks.ts src/lib/connectors/webhooks/spec.ts "src/app/api/hooks/in/[publicId]/route.ts" src/lib/automation/catalog.ts supabase/migrations/*_webhook_endpoints.sql supabase/tests/webhook_endpoints.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql tests/unit/automation/webhooks.test.ts tests/unit/automation/admin-client-guard.test.ts tests/integration/hooks.test.ts src/lib/database.types.ts`, then `git commit -m "feat(hooks): signed inbound webhooks with dedupe, field mapping, consent evidence and the kick"`.

---

### Task 12: Webhooks out and the SSRF guard

**Files:**
- Create: `src/lib/automation/net.ts`, `src/lib/connectors/webhooks/send.ts`, `tests/unit/automation/net.test.ts`, `tests/integration/hooks-out.test.ts`
- Modify: `src/lib/connectors/webhooks/spec.ts`, `src/lib/automation/catalog.ts`, `src/lib/automation/executors.ts`, `src/lib/automation/run.ts` (default `post = safePost`)

**Used by:** action "Send a webhook" (hand-off to Zapier, Make, n8n or any tool; recipes in Task 45).

**Interfaces:**
- Consumes: `signStandardWebhook` (Task 11), `ProviderError` (Task 8), `connection_secret_read`.
- Produces (`net.ts`):
  - `isBlockedAddress(ip: string): boolean` with Node's `net.BlockList` (stdlib): IPv4 `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, `240.0.0.0/4`; IPv6 `::/96` (unspecified, loopback and IPv4-compatible), `100::/64`, `2001:db8::/32`, `64:ff9b::/96`, `fc00::/7`, `fe80::/10`, `ff00::/8`. An IPv4-mapped address (`::ffff:a.b.c.d` or `::ffff:hhhh:hhhh`) is converted to IPv4 first. Anything `net.isIP` rejects is blocked.
  - `type SafePost = (url: string, body: string, headers: Record<string, string>) => Promise<{ status: number }>`.
  - `createSafePost(opts?: { lookup?: typeof dns.lookup; request?: typeof https.request; timeoutMs?: number /* 10_000 */; maxBytes?: number /* 65_536 */ }): SafePost` and `safePost = createSafePost()`. Rules (spec §11): `https:` and port 443 only, else `ProviderError("WEBHOOK_URL_REFUSED", 400, false, null)`; a literal IP host is checked directly (Node calls no lookup for it); otherwise `https.request` gets `lookup` = a guard that resolves with `dns.lookup(host, { all: true })`, refuses (`WEBHOOK_ADDRESS_REFUSED`, 400) when any address is blocked, and hands back exactly the checked address(es), honouring `options.all` (Node's happy-eyeballs asks for all), so the socket connects to a checked address and a rebinding answer cannot swap it; `servername` = the host for TLS; no redirect is followed (a 3xx is a status like any other); the body is read up to `maxBytes`, then the response is destroyed; only the status is returned; timeout → `WEBHOOK_TIMEOUT` (reached).
- Produces (action): `webhook.send` "Send a webhook", group `Hand-off`, delivery `same_id_resend`, `defaultOnFail: "stop"`, params `{ endpoint_id: number; fields: WebhookField[] }` where `WEBHOOK_FIELDS = ["contact.first_name", "contact.last_name", "contact.email", "contact.phone", "contact.tags", "contact.source", "opportunity.name", "opportunity.value_cents", "opportunity.stage_key", "invoice.number", "invoice.total_cents", "invoice.status"]` (contact data leaves only by an owner's explicit choice). Executor (`send.ts`): body `{ "type": "trifecta.workflow.step", "timestamp": <iso>, "data": { <chosen fields> } }`; headers `webhook-id` = the step key (the same id on a resend, so the receiver dedupes), `webhook-timestamp`, `webhook-signature` with the endpoint's Vault secret; 2xx → done; 3xx and 4xx → permanent (`WEBHOOK_HTTP_<status>`); 5xx → transient.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/net.test.ts
test.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "240.0.0.1",
  "255.255.255.255", "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2001:db8::1", "not-an-ip"])
  ("isBlockedAddress refuses %s", (ip) => expect(isBlockedAddress(ip)).toBe(true));
test.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111"])("isBlockedAddress allows %s", (ip) => expect(isBlockedAddress(ip)).toBe(false));
test("a literal private address is refused without a lookup", async () => {
  const lookup = vi.fn();
  await expect(createSafePost({ lookup })("https://[::ffff:10.0.0.1]/hook", "{}", {})).rejects.toMatchObject({ code: "WEBHOOK_ADDRESS_REFUSED" });
  expect(lookup).not.toHaveBeenCalled();
});
test.each(["http://hooks.example.com/x", "https://hooks.example.com:8443/x"])("%s is refused", ...)
test("a host that resolves to 169.254.169.254 is refused", ...)
test("a host with one private address among public ones is refused", ...)
test("the socket connects to the address that was checked", ...)  // fake request: call options.lookup → gets 93.184.216.34 (from the fake dns, called once)
test("a redirect is not followed", ...)                             // fake response 302 with Location → { status: 302 }, request called once
test("the response is read up to 64 KB", ...)                       // fake streams 10 MB → bytes read <= 65_536, response destroyed
test("a request that hangs times out after 10 s", ...)              // vi.useFakeTimers
// tests/integration/hooks-out.test.ts
test("an outbound webhook step posts only the chosen fields, signed, with the step key as webhook-id", ...) // deps.post fake; verifyStandardWebhook with the endpoint secret passes
test("a resend after a lost outcome uses the same webhook-id", ...)
test("an SSRF target is refused and the run follows on_fail", ...)  // real safePost; endpoint url https://127.0.0.1/hook → run failed WEBHOOK_ADDRESS_REFUSED, no request made
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation/net.test.ts` and `npm run test:int -- tests/integration/hooks-out.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/net.ts src/lib/connectors/webhooks/send.ts src/lib/connectors/webhooks/spec.ts src/lib/automation/catalog.ts src/lib/automation/executors.ts src/lib/automation/run.ts tests/unit/automation/net.test.ts tests/integration/hooks-out.test.ts`, then `git commit -m "feat(hooks): signed outbound webhooks behind an SSRF guard pinned to the checked address"`.

---

### Task 13: Workflow list and builder with auto-save

**Files:**
- Create: `src/lib/automation/needs.ts`, `src/lib/automation/load.ts`, `src/lib/actions/workflows.ts`, `src/components/use-auto-save.ts`, `src/components/workflow-list.tsx`, `src/components/workflow-builder.tsx`, `src/components/step-card.tsx`, `src/app/(app)/clients/[clientId]/workflows/page.tsx`, `src/app/(app)/clients/[clientId]/workflows/[workflowId]/page.tsx`, `supabase/migrations/<stamp>_workflow_list.sql`, `tests/unit/automation/needs.test.ts`, `tests/unit/automation/auto-save.test.ts`, `tests/unit/actions/workflows.test.ts`, `tests/e2e/workflows.spec.ts`
- Modify: `src/components/app-sidebar.tsx` (Workspace gains "Workflows", icon `Workflow`, after Pipelines), `tests/e2e/design.spec.ts:423` (Workspace links 4 → 5), `tests/e2e/users.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4; `begin`, `attempt`, `dbFailure`, `fail`, `recordId`; `getMemberRoles`, `canManageBilling` (owner or admin: reused for "may publish and switch"); `useSubmit`, `EmptyState`, `StatusBadge`.
- Produces:
  - `needs.ts`: `neededConnectors(def): Needs[]`; `placeholderGaps(def, data: PlaceholderContext): string[]` (registry keys used by the workflow that resolve empty for this client); `workflowNeeds(def, status: { email: boolean; sms: boolean; a2p: string; payments: boolean; calendar: boolean; esign: boolean; connected: Set<string>; gaps: string[] }): string[]`, plain sentences: "Connect Google to send email", "Connect Twilio to send texts", "Texts wait for A2P approval", "Connect a payment provider", "Add the business phone in Settings → Locations".
  - SQL `public.workflow_run_counts(p_client_id bigint) returns table (workflow_id bigint, active int, waiting int, failed int, last_run_at timestamptz)` (security invoker, authenticated; non-test runs; `waiting` = active with `next_run_at > now()`).
  - `load.ts` (`server-only`, RLS client): `loadWorkflows(clientId): Promise<WorkflowRow[]>` (with counts and `needs`), `loadWorkflow(clientId, workflowId)` (draft, `updated_at`, versions list, `canManage`).
  - Actions (`"use server"`, `src/lib/actions/workflows.ts`):
    - `createWorkflow(input: { client_id: number; name: string }): Promise<ActionResult<{ id: number }>>` (draft: a `manual` trigger and no steps).
    - `saveWorkflowDraft(input: { id: number; draft: unknown; base_updated_at: string }): Promise<ActionResult<{ updated_at: string }>>`: `parseDefinition(draft, "draft")`; `update … .eq("id", id).eq("updated_at", base_updated_at).select("updated_at")`; no row → `fail("Someone else changed this workflow. Reload to see their version.")`.
    - `publishWorkflow(input: { id: number; base_updated_at: string }): Promise<ActionResult<{ version: number }>>`: strict parse + `publishErrors`; errors → `{ ok: false, error: "Fix N steps before publishing.", fieldErrors: { [nodeId or "workflow"]: message } }`; else `workflow_publish(p_needs = connection providers resolved from neededConnectors and the client's settings)`.
    - `setWorkflowEnabled(input: { id: number; enabled: boolean })`, `restoreWorkflowVersion(input: { id: number; version: number })`, `moveRunsToCurrent(input: { id: number; apply: boolean }): Promise<ActionResult<{ runs: number }>>`.
  - `useAutoSave<T>(value: T, save: (value: T) => Promise<ActionResult<{ updated_at: string }>>, delayMs = 1500): { status: "saved" | "saving" | "error"; message: string }` built on the pure `autoSaveReducer(state, event)` (unit-tested). The status sits in `<p role="status" aria-live="polite">`: "Saved", "Saving…", "Not saved: <reason>".
  - List page `/clients/[clientId]/workflows` (title "Workflows"): h1 "Workflows", form "New workflow" (`method="post"`). `.card overflow-x-auto` with `<table className="data-table">`, caption "Workflows": Name and trigger (link to the builder; the trigger's `describe` under the name), On or Off (a switch with label "<name> is on/off" for owners and admins; words "On"/"Off" for staff), Version ("v2", or "Draft only"), Active, Waiting, Failed (a link to the run log filtered `?status=failed`), Last run, Needs (plain sentences, or "Ready"). Switching on asks once: "Turn on <name>? It will send real messages to customers who match." with "Turn on" / "Cancel". A banner at the top lists workflows with failed runs ("2 workflows have failed runs: Speed to lead, Review request") with links. Each row has "Duplicate" (Task 18).
  - Builder page `/clients/[clientId]/workflows/[workflowId]`: name field; the trigger card ("When: Contact created", the trigger's params from `fields`, and "Only for contacts who…" filter rows of field, operator and value); then the steps as a vertical list of `StepCard`s: branches indent under their condition with their label; an "Add a step here" button between cards opens a native `<select>` grouped by `group` with `<optgroup>` (`listActions(connected)`; an unconnected action shows "(connect Google first)" and stays selectable for drafts); each card has its fields (native inputs from `ActionSpec.fields`), "What if it fails" (`on_fail` select: Stop the run / Go on to the next step / Create a task / Run these steps), "Move up", "Move down", "Delete" buttons (keyboard and screen reader friendly, no drag), and its 30-day counts "Reached N · Held N · Failed N" (from `enrollment_events`). Settings section: who it runs for, runs again (Never / After the last run ends / Queue one), stop when they reply, pause on closed days. Auto-save status top right. "Publish" (owners and admins) shows errors on their cards and a summary; staff see "Only owners and admins publish." Versions: list with "Restore into the draft"; when runs sit on older versions, "Move N running contacts to this version" (preview count, then confirm).
- **Usability acceptance:** an owner switches on an installed template from the list in 2 clicks (its switch, then "Turn on"); a staff member adds "Wait" and "Create a task" after the trigger and sees "Saved" without pressing any Save button; publish errors read as sentences on the card they belong to; nothing on these screens uses a code like `send_sms` or `NO_CONSENT`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/needs.test.ts
test("a workflow with an email step and no email provider needs Google", ...)  // ["Connect Google to send email"]
test("an SMS step before A2P approval says texts wait", ...)
test("a placeholder that resolves empty for this client becomes a plain step to fix", ...) // business.phone → "Add the business phone in Settings → Locations"
test("a workflow with nothing missing is Ready", ...)
// tests/unit/automation/auto-save.test.ts
test("edits within the delay save once", ...); test("a conflict shows the reload message and stops saving", ...); test("a failed save keeps the edit and says Not saved", ...)
// tests/unit/actions/workflows.test.ts (fake-supabase)
test("saving a draft checks structure only and guards on updated_at", ...)
test("a changed draft is refused with the reload message", ...)
test("publish returns publish errors by node and never calls workflow_publish", ...)
test("publish passes the connection providers the workflow needs", ...)       // ["google"]
test("staff publishing gets the access message from 42501", ...)
// tests/e2e/workflows.spec.ts (describe.serial; owner and staff members with TOTP; a client on the hvac pack)
test("an owner creates a workflow, adds two steps, and the draft saves itself", async ({ page }) => {
  // New workflow → "Lead follow-up"; Add a step here → Wait (15 minutes); Add a step here → Create a task ("Call them")
  await expect(page.getByRole("status")).toHaveText("Saved");
  await page.reload();
  await expect(page.getByRole("group", { name: /Create a task/ })).toBeVisible();
});
test("publish shows errors on their card, then publishes", ...)   // empty task title → card shows "Enter a title"; fill → "Published version 1"
test("staff cannot see the switch or publish", ...)               // list shows "Off" as words; no switch; builder shows "Only owners and admins publish."
test("an owner turns a workflow on in 2 clicks", async ({ page }) => {
  await page.goto(`/clients/${clientId}/workflows`);
  await page.getByRole("switch", { name: "Lead follow-up is off" }).click();
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByRole("switch", { name: "Lead follow-up is on" })).toBeChecked();
});
test("the list and builder work at 375 px without sideways scroll, and pass axe", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation tests/unit/actions/workflows.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same plus `npx playwright test tests/e2e/design.spec.ts`, then `npx supabase db reset && npm run seed:packs && npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/needs.ts src/lib/automation/load.ts src/lib/actions/workflows.ts src/components/use-auto-save.ts src/components/workflow-list.tsx src/components/workflow-builder.tsx src/components/step-card.tsx "src/app/(app)/clients/[clientId]/workflows" src/components/app-sidebar.tsx supabase/migrations/*_workflow_list.sql tests/unit/automation/needs.test.ts tests/unit/automation/auto-save.test.ts tests/unit/actions/workflows.test.ts tests/e2e/workflows.spec.ts tests/e2e/design.spec.ts tests/e2e/users.ts src/lib/database.types.ts`, then `git commit -m "feat(workflows): list with plain-words needs and a step-list builder that saves itself"`.

---

### Task 14: Test run, execution log, bulk actions and the contact's Automations

**Files:**
- Create: `src/lib/automation/describe.ts`, `src/lib/automation/test-run.ts`, `src/components/test-run.tsx`, `src/components/run-log.tsx`, `src/components/contact-automations.tsx`, `src/app/(app)/clients/[clientId]/workflows/[workflowId]/runs/page.tsx`, `supabase/migrations/<stamp>_workflow_test_log.sql`, `tests/unit/automation/describe.test.ts`, `tests/unit/automation/test-run.test.ts`
- Modify: `src/lib/actions/workflows.ts` (`runWorkflowTest`, `retryRuns`, `skipRuns`, `removeRuns`, `startManualRun`), `src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx` (an "Automations" section), `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 2, 4, 5 (`send_gate_preview`), 6 (`engine_contact_matches` semantics through `contacts_in_segment`), 13; `search_contacts` (ruling 48).
- Produces:
  - `describe.ts`: `REASON_TEXT: Record<string, string>` for every reason code of Tasks 5–9 (for example `QUIET_HOURS` "quiet hours", `NO_CONSENT` "no consent for this message", `OPTED_OUT` "they opted out", `A2P_NOT_APPROVED` "texts wait for A2P approval", `CLOSED_DAY` "the business is closed that day", `CAP_MARKETING` "the daily limit of marketing texts", `ZONE_NEEDED` "their time zone is unknown", `SELF_TRIGGER` "the workflow started itself again", `LOOP_NODE_VISITS` "the run reached 500 steps", `RUNS_PER_DAY` "10 runs for this contact in 24 hours", `WORKFLOW_OFF` "the workflow is off", `MISSING_VALUE` "a value in the message is empty", `CONNECTION_INVALID` "the connection needs to be renewed", `CONNECTION_MISSING` "nothing is connected to send this"); `describeEvent(e: { kind: string; reason_code: string | null; detail: Record<string, unknown>; node_id: string | null; created_at: string; test: boolean }, ctx: { stepLabel(nodeId: string): string; zone: string | null }): string`. Examples (spec §9): "Held: quiet hours, sends 9:00 AM Tue (contact's zone America/Chicago)", "Blocked: no SMS consent → task created", "Sent: email «Thanks for your request»" (step label, not the body), "Not sure it was sent: the provider did not answer. It will not be sent again.", "Demo: not sent". Names are joined at render time, never stored.
  - `test-run.ts`: `simulateRun(def: WorkflowDefinition, lookups: { matches(filter: SegmentFilter): Promise<boolean>; gate(channel: "sms" | "email", purpose: string, sendAnyway: boolean): Promise<GateDecision>; closedUntil(at: Date): Promise<Date | null>; context: PlaceholderContext; zone: string; now: Date }): Promise<TestStep[]>` with `type TestStep = { nodeId: string; kind: TestStepKind; text: string; rendered?: { subject?: string; body: string } }`. It walks the tree like the executor, evaluates branches and gates, renders every message with real data, fast-forwards waits ("Would wait until Tue 9:00 AM America/Chicago") and goes down the timeout path of an event wait ("No reply in the test: goes on after 15 minutes"). It applies and sends nothing.
  - SQL `public.workflow_test_log(p_workflow_id bigint, p_contact_id bigint, p_steps jsonb) returns bigint`: definer, any member with access and aal2; inserts a `test = true` run (`completed`) and one event per step (`kind`, `reason_code`, `node_id`, `test = true`), the normal log format (spec §9).
  - Actions: `runWorkflowTest(input: { id: number; contact_id: number }): Promise<ActionResult<{ steps: TestStep[] }>>` (members; the draft, strict-parsed; gates through `send_gate_preview`; logs through `workflow_test_log`); `retryRuns`, `skipRuns`, `removeRuns` (`{ ids: number[] }` → `{ count }`, owners and admins); `startManualRun(input: { workflow_id: number; contact_id: number })`.
  - Test run panel on the builder: a contact search box (client-side, calling `search_contacts` through a server action; the term never enters a URL), a result list to pick from, "Run test", then the steps in plain words with each rendered message shown in a quoted block, and the note "Nothing was sent or changed."
  - Run log page `/clients/[clientId]/workflows/[workflowId]/runs`: filters as `searchParams` (`status`, `version`, `from`, `to`: no contact data), table in a scrolling card: a checkbox, Contact (name joined at render), Status (words), Step now, Last update, Started. A row opens its timeline (`describeEvent`). For owners and admins: "Select all on this page", then "Retry", "Skip this step", "Remove", each with one confirmation stating the count. Test runs carry the badge "Test".
  - Contact page "Automations" section: the contact's runs (workflow name, status in words, step now, link to the run) and "Start a workflow" (enabled `manual` workflows; members).
- **Usability acceptance:** pick a contact by typing part of the name and press "Run test": every step shows in plain words on one screen, with "Nothing was sent or changed."; an owner retries every failed run of a workflow in 3 clicks (Failed filter, Select all, Retry) plus the confirmation.

- [ ] **Step 1: Write the failing tests.**

```ts
// describe.test.ts
test("every reason code has a sentence with no codes in it", () => { for (const [code, text] of Object.entries(REASON_TEXT)) expect(text).not.toMatch(/[A-Z_]{3,}/); });
test("a quiet-hours hold names the time and the contact's zone", () =>
  expect(describeEvent({ kind: "held", reason_code: "QUIET_HOURS", detail: { until: "2026-10-13T14:00:00Z", zone: "America/Chicago" }, node_id: "n_sms001", created_at: "…", test: false }, ctx)).toBe("Held: quiet hours, sends 9:00 AM Tue (contact's zone America/Chicago)"));
test("a block with a task fallback says so", ...); test("an unknown send says it will not be sent again", ...); test("a demo send says Demo: not sent", ...)
// test-run.test.ts
test("a branch is chosen from the contact's data and the other is skipped", ...)
test("messages render with real data; a missing value is shown as the step's failure", ...)
test("a closed gate shows the hold and the next open time", ...)
test("an event wait fast-forwards down its timeout path", ...)
test("nothing is applied: lookups are the only calls", ...)
// tests/e2e/workflows.spec.ts (added)
test("edit, publish, then a test run shows the log and sends nothing", ...)   // spec §13
test("bulk retry of failed runs", ...)                                         // seedFailedRuns(clientId, workflowId, 3) → Failed filter → Select all → Retry → "3 runs will try again"
test("the contact page shows its automations", ...)
test("the run log URL carries filters only, no contact data", ...)            // expect(page.url()).toMatch(/\/runs\?status=failed$/)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces (`seedFailedRuns(clientId, workflowId, n)` in `tests/e2e/users.ts`, service role).
- [ ] **Step 4: Run** the same, then `npx supabase db reset && npm run seed:packs && npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/describe.ts src/lib/automation/test-run.ts src/components/test-run.tsx src/components/run-log.tsx src/components/contact-automations.tsx "src/app/(app)/clients/[clientId]/workflows/[workflowId]/runs/page.tsx" "src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx" src/lib/actions/workflows.ts supabase/migrations/*_workflow_test_log.sql tests/unit/automation/describe.test.ts tests/unit/automation/test-run.test.ts tests/e2e/workflows.spec.ts tests/e2e/users.ts src/lib/database.types.ts`, then `git commit -m "feat(workflows): exact test run, plain-words run log, bulk retry, skip and remove"`.

---

### Task 15: Connections, sending rules and closed days in client settings

**Files:**
- Create: `src/lib/actions/connections.ts`, `src/components/connections-panel.tsx`, `src/components/webhook-endpoints.tsx`, `src/components/sending-rules-form.tsx`, `src/components/closed-days-form.tsx`, `src/app/(app)/clients/[clientId]/settings/connections/page.tsx`, `src/app/(app)/clients/[clientId]/settings/closed-days/page.tsx`, `tests/unit/actions/connections.test.ts`, `tests/e2e/connections.spec.ts`
- Modify: `src/components/client-sections.tsx` (tabs "Connections" and "Closed days" before "Billing"), `src/lib/automation/catalog.ts` (`CONNECTOR_CARDS`), `tests/e2e/design.spec.ts:303` (settings tabs +2)

**Interfaces:**
- Consumes: Tasks 5, 11; `mappingSchema`, `PRESETS`; `timeZone`.
- Produces:
  - `CONNECTOR_CARDS: { key: ConnectorKey | "webhooks_in" | "webhooks_out"; label: string; does: string; outsideWait: string | null }[]` in `catalog.ts` (each connector task adds its card here, not in UI code). E1: "Webhooks in" ("Receive leads from forms and other tools."), "Webhooks out" ("Send records to Zapier, Make, n8n or any tool.").
  - Actions (`"use server"`): `createWebhookEndpoint(input: { client_id: number; direction: "in" | "out"; name: string; url?: string; preset?: string }): Promise<ActionResult<{ id: number; address: string | null; secret: string }>>` (through `webhook_endpoint_create`; `address` = `https://<host>/api/hooks/in/<public_id>`), `rotateWebhookSecret({ id })`, `saveWebhookMapping({ id, mapping, id_path?, auth_mode? })`, `deleteWebhookEndpoint({ id })`, `saveSendingRules(input: { client_id; quiet_start; quiet_end; sunday_start; marketing_sms_per_day; sms_per_day; hold_all: boolean; held_workflow_ids: number[] })` (zod refuses a wider window with "You can make the window shorter, not longer." before the database check), `saveClosedDay(input: { client_id: number; label: string; starts_on: string; ends_on: string; repeats_yearly: boolean })`, `deleteClosedDay({ id })`, `saveContactTimezone({ contact_id, timezone })` (contact page field "Time zone" with "Not set: texts go only 12:00–8:00 PM Eastern").
  - Connections page: one card per `CONNECTOR_CARDS` entry with status in words ("Connected", "Needs reconnecting", "Not connected"), what it does, and its outside wait. Webhook endpoints card: lists endpoints (name, direction, address with a Copy button, enabled switch, last delivery time); "Add inbound webhook" (name, preset select, "These are leads" checkbox, on by default) and "Add outbound webhook" (name, https address, the fields to send as checkboxes from `WEBHOOK_FIELDS` with their plain labels). After create, the secret appears once with "Copy it now: it will not be shown again." and a Copy button. A mapping editor for inbound endpoints (field path inputs, consent purpose selects). "Sending rules" card (owners and admins): the quiet window (start, end, Sunday start), daily text limits, "Pause all texts for this client (counsel hold)" and per-workflow holds.
  - Closed days page: a list of ranges with label, dates and "Every year"; a form with Label, From, To (`type="date"`) and "Repeat every year"; owners and admins only; a note "Workflows set to pause on closed days wait; messages wait unless a step says Send anyway."
- **Usability acceptance:** an owner adds an inbound webhook in 2 clicks after typing a name (Add inbound webhook, Create) and copies the address and the secret with one Copy button each; an owner adds Christmas as a yearly closed day with three fields and Save; each connection card says in one sentence what it does and what must happen first; staff see every card but no buttons that change anything.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/actions/connections.test.ts (fake-supabase)
test("an endpoint is created through the RPC and the secret is returned once", ...)
test("a wider quiet window is refused before any write", ...)
test("a closed day ending before it starts is refused", ...)
test("an invalid time zone for a contact is refused", ...)
// tests/e2e/connections.spec.ts (describe.serial)
test("an owner creates an inbound endpoint and a signed POST to it creates a contact", async ({ page, request }) => {
  // Add inbound webhook → Create → read the address and secret from the page
  const body = JSON.stringify({ first_name: "Wendy", email: `wendy.${stamp}@example.com` });
  const res = await request.post(address, { data: body, headers: { "content-type": "application/json", "webhook-id": "msg_e2e", "webhook-timestamp": `${now}`, "webhook-signature": signStandardWebhook(secret, "msg_e2e", now, body) } });
  expect(res.status()).toBe(200);
  await page.goto(`/clients/${clientId}/contacts`);
  await expect(page.getByText("Wendy")).toBeVisible();
});
test("the secret is not shown again after a reload", ...)
test("an owner adds a yearly closed day", ...)
test("staff see the cards and no buttons that change them", ...)
test("settings pages work at 375 px and pass axe", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/connections.test.ts` and `npx playwright test tests/e2e/connections.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same plus `npx playwright test tests/e2e/design.spec.ts tests/e2e/settings.spec.ts`, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/actions/connections.ts src/components/connections-panel.tsx src/components/webhook-endpoints.tsx src/components/sending-rules-form.tsx src/components/closed-days-form.tsx "src/app/(app)/clients/[clientId]/settings/connections/page.tsx" "src/app/(app)/clients/[clientId]/settings/closed-days/page.tsx" src/components/client-sections.tsx src/lib/automation/catalog.ts tests/unit/actions/connections.test.ts tests/e2e/connections.spec.ts tests/e2e/design.spec.ts`, then `git commit -m "feat(settings): connections, webhook endpoints, sending rules and closed days"`.

---

### Task 16: HQ flag "Workflow failing"

**Files:**
- Create: `supabase/migrations/<stamp>_hq_workflow_problems.sql`
- Modify: `supabase/tests/agency_hq_summary.test.sql`, `supabase/tests/hq_scale.test.sql`, `src/lib/hq/flags.ts`, `src/lib/hq/summary.ts`, `src/components/hq-panels.tsx`, `tests/unit/hq/flags.test.ts`, `tests/unit/hq/summary.test.ts`, `tests/e2e/hq.spec.ts`, `tests/e2e/users.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 3–7.
- Produces:
  - `public.agency_hq_summary()` gains a last column `workflow_problems int`. A new return type, so the migration drops and re-creates the function with the body copied exactly from `20261008200353_agency_hq_summary_bounds.sql`, the security settings and grants restated, plus one grouped CTE (no per-client loop): per client, non-test runs `failed`, plus runs `paused` with `SELF_TRIGGER` or `LOOP_NODE_VISITS`, plus `RUNS_PER_DAY` events of the last 24 h, plus connections `invalid` whose provider is in `needs` of an enabled workflow's current version. `WORKFLOW_OFF` pauses and test runs do not count. Index `enrollments_problem_idx on public.enrollments (client_id) where status in ('failed', 'paused')`.
  - `flags.ts`: `FlagInput.workflow_problems: number`; `FlagKey` adds `"workflow_failing"`; `FLAG_LABELS.workflow_failing = "Workflow failing"`, placed after `sync_failed`; it fires when `workflow_problems > 0` (product fact, like "Sync failed"; spec §9). `summary.ts` `HqRow` gains `workflow_problems: number`.
  - `hq-panels.tsx`: the flag's icon `Workflow` (aria-hidden) with the words, and in the HQ table the flag is a link to `/clients/<id>/workflows`.
  - `seedFailedRun(clientId: number): Promise<void>` in `tests/e2e/users.ts`.
- **Usability acceptance:** the flag reads "Workflow failing" with an icon and links straight to the client's workflow list, where the banner names the failing workflows.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/hq/flags.test.ts
test("workflow failing fires at one problem, not at zero, and sits after sync failed", () => {
  expect(clientFlags({ ...base, workflow_problems: 0 }, TODAY)).toEqual([]);
  expect(clientFlags({ ...base, workflow_problems: 1, last_sync_status: "failed" }, TODAY)).toEqual(["sync_failed", "workflow_failing"]);
});
// tests/e2e/hq.spec.ts
test("HQ shows Workflow failing for a client with a failed run and links to its workflows", ...)
```

```sql
-- agency_hq_summary.test.sql (plan grows by 4)
select is((select workflow_problems from agency_hq_summary() where name = 'A'), 3, 'failed runs, guard pauses and invalid needed connections count');
select is((select workflow_problems from agency_hq_summary() where name = 'B'), 0, 'runs paused because the workflow is off and test runs do not count');
select is((select workflow_problems from agency_hq_summary() where name = 'T'), 1, 'a RUNS_PER_DAY refusal in the last 24 hours counts');
select is((select count(*) from agency_hq_summary() where workflow_problems is null), 0::bigint, 'a client with no runs has 0, not null');
-- hq_scale.test.sql (plan grows by 1; each client gets 200 runs, 5 failed)
select doesnt_match(pg_temp.hq_plan(), 'Seq Scan on enrollments', 'the problem count reads the partial run index');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/hq` and `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same plus `npx playwright test tests/e2e/hq.spec.ts`, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS, and `100 clients summarize in under a second` still passes.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_hq_workflow_problems.sql supabase/tests/agency_hq_summary.test.sql supabase/tests/hq_scale.test.sql src/lib/hq/flags.ts src/lib/hq/summary.ts src/components/hq-panels.tsx tests/unit/hq/flags.test.ts tests/unit/hq/summary.test.ts tests/e2e/hq.spec.ts tests/e2e/users.ts src/lib/database.types.ts`, then `git commit -m "feat(hq): Workflow failing flag from failed runs, guard pauses and invalid connections"`.

---

### Task 17: Pack templates installed Off, agency onboarding, the "never" lines

**Files:**
- Create: `packs/shared/workflows.json`, `supabase/migrations/<stamp>_apply_pack_workflows.sql`
- Modify: `src/lib/packs/schema.ts`, `src/lib/packs/merge.ts`, `src/lib/packs/load.ts`, `packs/overlays/ai-agency.json`, `packs/base/{appointment,b2b,job-estimate,membership,visit}.json` (one `never` line each), `tests/unit/packs/{schema,merge,content}.test.ts`, `supabase/tests/apply_pack.test.sql`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `parseDefinition`, `publishErrors` (Tasks 1–2); `apply_pack` as in `20261008181313_stage_checklists.sql`.
- Produces:
  - `schema.ts`: `workflowTemplateSchema = z.strictObject({ name: text, definition: z.unknown() })` whose `.check` runs `parseDefinition(definition, "strict")` and `publishErrors`, reporting at path `["workflows", key, …]`; `lists.workflows = z.record(key, workflowTemplateSchema).optional()`; `overlaySchema.workflows = lists.workflows`.
  - `merge.ts`: `workflows = { ...base.workflows, ...overlay.workflows }` (an overlay replaces by key, R13); absent in both stays absent.
  - `load.ts`: reads `packs/shared/workflows.json` (a `Record<key, WorkflowTemplate>`) once and gives every base `workflows = { ...shared, ...base.workflows }` before `packSchema.parse`. The universal templates live in one file instead of six copies (decision below).
  - `packs/shared/workflows.json`, E1 content: `speed_to_lead` "Speed to lead" (trigger `lead.received`, any source; settings subject contact, reentry `after_end`, `stop_on_reply: true`; nodes: `create_deal` (no keys: the client's first pipeline and its first stage, name "{{contact.first_name}} web lead") → `add_tag` `web_lead` → `send_email` transactional "We got your request" / "Hi {{contact.first_name}}, thanks for contacting {{business.name}}. We will get back to you shortly. If it is urgent, call us at {{business.phone}}." with `on_fail` task → wait event `message.replied`, 15 min [A], `on_timeout`: `send_email` transactional nudge → `create_task` "Call {{contact.first_name}} about their request" due in 1 hour). Later tasks add the other templates to this file.
  - `ai-agency.json`: `agency_sales_checklists` (trigger `opportunity.stage_entered` `{ pipeline_key: "sales" }`, one step `add_stage_checklist`) and `agency_onboarding_checklists` (`{ pipeline_key: "delivery" }`, same step): the manual button's logic, run automatically (spec §7); a stage with no checklist adds nothing.
  - The five `never` lines that read "Take card numbers…; send a … link" become exactly "Never take card numbers; send a payment link instead" (spec §14.10). Packs keep `version: 1` (ruling 17).
  - `apply_pack` (`create or replace`, body copied exactly from `20261008181313_stage_checklists.sql`): the only change is, after the stages, for each key of `v_def -> 'workflows'` that the client has no workflow for: insert the workflow (`key`, `name`, `draft = definition`, `enabled false`), its version 1 (`definition`, `needs '{}'`), and set `current_version_id`, `trigger_kind`, `next_fire_at` (`private.next_fire` for schedules). Published version 1, switched off (Decision 7); a re-apply adds nothing (ruling 19).
- **Usability acceptance:** a new client's Workflows page lists every template of its pack as "Off" with "Needs" telling the owner what to connect first.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/packs/content.test.ts
test("every pack's templates pass the strict schema and publish checks", () => {
  for (const p of loadAllPacks()) for (const [key, t] of Object.entries(p.workflows ?? {})) {
    const parsed = parseDefinition(t.definition, "strict");
    expect(parsed.ok, `${p.key}/${key}`).toBe(true);
    if (parsed.ok) expect(publishErrors(parsed.def), `${p.key}/${key}`).toEqual([]);
  }
});
test("every base pack inherits the shared templates; ai-agency adds its two checklist workflows", ...)
test("no pack's never list asks the AI to take card numbers", () => { for (const p of loadAllPacks()) for (const line of neverLines(p)) expect(line).not.toMatch(/^Take card numbers/i); });
// schema.test.ts / merge.test.ts
test("a template whose definition fails the strict schema is refused with its path", ...)
test("workflows: absent in both stays absent; an overlay replaces by key", ...)
// tests/e2e/workflows.spec.ts
test("installing a pack lists its workflows as Off", ...)   // spec §13 e2e: new hvac client → "Speed to lead" row, "Off", Needs "Connect Google to send email"
```

```sql
-- apply_pack.test.sql (plan grows by 3)
select is((select array_agg(row(w.key, w.enabled, v.version)::text order by w.key) from workflows w join workflow_versions v on v.id = w.current_version_id where w.client_id = (select a from fx)), array['(speed_to_lead,f,1)'], 'apply_pack installs each template as published version 1, switched off');
select is((select v.definition from workflows w join workflow_versions v on v.id = w.current_version_id where w.key = 'speed_to_lead'), (select definition #> '{workflows,speed_to_lead,definition}' from packs where key = 'checkpack'), 'the version is the pack''s definition');
select is((select count(*) from workflows where client_id = (select a from fx)), 1::bigint, 'a re-apply adds no second copy');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/packs` and `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm test -- tests/unit/packs && npx playwright test tests/e2e/workflows.spec.ts tests/e2e/agency-os.spec.ts`, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add packs/shared/workflows.json packs/overlays/ai-agency.json packs/base/*.json src/lib/packs/schema.ts src/lib/packs/merge.ts src/lib/packs/load.ts supabase/migrations/*_apply_pack_workflows.sql supabase/tests/apply_pack.test.sql tests/unit/packs tests/e2e/workflows.spec.ts src/lib/database.types.ts`, then `git commit -m "feat(packs): workflow templates in packs, installed as version 1 switched off; agency checklist workflows"`.

---

### Task 18: The describe-it seam

**Files:**
- Create: `src/lib/automation/describe-it.ts`, `tests/unit/automation/describe-it.test.ts`
- Modify: `src/lib/actions/workflows.ts` (`createDraftWorkflow`), `src/components/workflow-list.tsx` ("Duplicate"), `tests/unit/actions/workflows.test.ts`

**Interfaces:**
- Consumes: `parseDefinition`, `publishErrors`, `listActions`, `listTriggers`, `PLACEHOLDERS`, `GOAL_EVENTS`.
- Produces:
  - `type DraftGenerator = (sentence: string, catalog: DescribeCatalog) => Promise<unknown>`; `type DescribeCatalog = { triggers: { kind: string; label: string }[]; actions: { kind: string; label: string; fields: ParamField[] }[]; placeholders: string[]; goals: string[] }`; `describeCatalog(): DescribeCatalog` (from the registry, so a new connector's actions reach the generator with no change here).
  - `DESCRIBE_IT_MAX_CHARS = 500`; `draftFromSentence(sentence: string, generate: DraftGenerator): Promise<{ ok: true; draft: WorkflowDefinition; warnings: PublishError[] } | { ok: false; errors: PublishError[] }>`: refuses an empty or too long sentence before calling the generator; the generated value must pass `parseDefinition(…, "strict")` (the same zod schema as a hand-built workflow); `publishErrors` come back as warnings for the person to fix.
  - `notConfigured: DraftGenerator` throws `DescribeItUnavailable` ("Describe it arrives with the Claude panel."). The Claude panel (2b) supplies the real generator.
  - `createDraftWorkflow(input: { client_id: number; name: string; draft: unknown }): Promise<ActionResult<{ id: number }>>`: strict-parses the draft and creates the workflow **switched off** and unpublished, for review (GHL "Workflow AI builder", made safer). "Duplicate" on the list uses it now, so the seam has a live caller.

- [ ] **Step 1: Write the failing tests.**

```ts
test("a generated draft that passes the schema comes back with its publish warnings", ...)
test("an invalid generated draft is refused with the same errors parseDefinition gives", async () => {
  const raw = { schema: 1, trigger: { kind: "contact.created", params: {} }, settings: {}, goals: [], nodes: [{ id: "n_x00001", type: "action", kind: "teleport", params: {} }] };
  expect(await draftFromSentence("When a lead comes in, teleport them", async () => raw)).toEqual({ ok: false, errors: (parseDefinition(raw, "strict") as { errors: PublishError[] }).errors });
});
test("the generator receives the registry: every action and trigger kind with its label", ...)
test("a sentence over 500 characters is refused before the generator runs", ...)
test("notConfigured answers in plain words", ...)
// actions/workflows.test.ts
test("createDraftWorkflow creates the workflow switched off and unpublished", ...)
test("createDraftWorkflow refuses a draft that fails the strict schema", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation/describe-it.test.ts tests/unit/actions/workflows.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same and `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/describe-it.ts src/lib/actions/workflows.ts src/components/workflow-list.tsx tests/unit/automation/describe-it.test.ts tests/unit/actions/workflows.test.ts`, then `git commit -m "feat(workflows): describe-it seam validated by the workflow schema; duplicate as its first caller"`.

---

### Task 19: Demo recorder, demo seed, and the E1 gate

**Files:**
- Create: `src/lib/connectors/recorder.ts`, `tests/integration/demo.test.ts`
- Modify: `src/lib/automation/run.ts`, `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `tests/unit/scripts/demo-data.test.ts`, `docs/demo.md`

**Interfaces:**
- Consumes: Tasks 9, 12, 14, 16, 17.
- Produces:
  - `recordingProviders(): Providers` and `recordingPost: SafePost`: every sender returns `{ providerId: "demo" }` without any network call. `runEngine` reads `agencies.is_demo` for each claimed run's client (cached per tick) and, for a demo agency, uses the recorder instead of `deps.providers` and `deps.post`; `engine_finish` with `p_provider_ref = 'demo'` stores message status `demo` (Task 7), shown as "Demo: not sent" (Decision 10). Gates still run, so the demo shows real holds and blocks.
  - `scripts/demo-data.ts`: `demoWorkflows(client: DemoClient, now: Date): DemoWorkflowPlan` — which templates are switched on and sample runs (status, step, events with reason codes, demo messages). Northside: Speed to lead On, three completed runs (two "Demo: not sent" emails, one blocked `NO_CONSENT` with its task). Clearflow: Speed to lead On, one failed run (`CONNECTION_MISSING`), so HQ adds "Workflow failing". Trifecta (Demo): both agency checklist workflows On with completed runs.
  - `scripts/seed-demo.ts` writes them with the service role after the clients exist.
  - `docs/demo.md`: the "not in the demo" paragraph now says sends are recorded as "Demo: not sent"; "What each client shows today" gains the automation lines; the HQ summary line gains "one workflow failing (Clearflow)".

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/integration/demo.test.ts
test("a demo agency's send calls no provider and records Demo: not sent", async () => {
  const email = fakeEmail();                 // must stay untouched
  // agency.is_demo = true; workflow with send_email; consent granted
  await tick({ providers: { email: email.sender } });
  expect(email.sent).toHaveLength(0);
  expect(message.status).toBe("demo");
  expect(activity.type).toBe("email");
});
test("a demo agency's outbound webhook posts nothing", ...)
// tests/unit/scripts/demo-data.test.ts
test("demo runs only use templates of the client's pack, and no demo message is ever 'sent'", ...)
test("Clearflow has one failed run, so HQ lists Workflow failing for it", ...)
```

- [ ] **Step 2: Run** `npm run test:int -- tests/integration/demo.test.ts` and `npm test -- tests/unit/scripts/demo-data.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run the E1 gate:** `npx supabase db reset && npm run seed:packs && npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS; record the pass counts per suite. Then `npm run demo:reset` and check HQ shows Clearflow with "Workflow failing" (record it).
- [ ] **Step 5: Commit** `git add src/lib/connectors/recorder.ts src/lib/automation/run.ts scripts/demo-data.ts scripts/seed-demo.ts tests/integration/demo.test.ts tests/unit/scripts/demo-data.test.ts docs/demo.md`, then `git commit -m "feat(demo): demo agencies run workflows for real with every message recorded as Demo: not sent"`.

---

## Connector tasks: what every one of them carries

Tasks 20–66 each name **Renan first** (the outside account, approval or key Renan creates himself; Claude never creates accounts or enters keys), **Verify first** (the official URL and the exact fact; the finding goes in the report, and a fact that differs from the research wins over the research), **Used by** (the trigger, action, template, screen number or Proposal feature, rule A2), and a test that proves that use end to end against a mock server in `tests/integration/mocks/<provider>.ts` (the style of `tests/e2e/mock-ghl.ts`: real paths and bodies as the provider documents them, 404 for anything else, so a wrong path fails a test). Provider base URLs come from one env var per provider (`<PROVIDER>_BASE_URL`, default the real host), which `vitest.integration.config.ts` and `playwright.config.ts` point at the mocks, as they do for GHL. Every connector:
- adds its key to `CONNECTOR_KEYS`, its specs to `catalog.ts`, its card to `CONNECTOR_CARDS`, its executors to `executors.ts`, its sender to `liveProviders()`, and its server files to the ruling 53 allow-list;
- stores per-client secrets only in Vault (`conn_<provider>_<client id>`) through `connection_secret_store`, reads them for one call, and never logs them;
- maps provider errors to codes in its `mapError` (added to `PERMANENT_CODES` where permanent);
- verifies every inbound webhook on the raw body before parsing, dedupes on the provider's event id through `engine_event_add`, and answers 2xx fast;
- shows its status and outside wait on the Connections page, in words.

## Phase E2: Gmail and Google Calendar

### Task 20: Google connection (one OAuth app), the poll seam

**Renan first:** a Google Cloud project "Trifecta" with the Gmail API and Google Calendar API enabled, an OAuth client (Web) with redirect `https://<app>/api/oauth/google/callback` (and `http://localhost:3000/api/oauth/google/callback` for development), the consent screen with the live domain, privacy policy and terms, scopes `gmail.send` and `calendar.events`, and Renan's own accounts as test users (keep it to a few: the 100-user cap is for life); `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in Vercel and `.env.local`. Then submit verification (see "For Renan").

**Verify first:** https://developers.google.com/workspace/gmail/api/auth/scopes: `gmail.send` is Sensitive, not Restricted; the Cloud Console Data access picker: the class of `calendar.events`; https://developers.google.com/identity/protocols/oauth2/web-server: `access_type=offline`, `prompt=consent`, the refresh token returned on first consent, and incremental authorization (`include_granted_scopes`).

**Used by:** the email provider (Task 21), Calendar (Task 22), Business Profile (Task 31); runs held with `CONNECTION_INVALID` resume on reconnect.

**Files:**
- Create: `src/lib/connectors/google/spec.ts`, `src/lib/connectors/google/oauth.ts`, `src/lib/automation/polls.ts`, `src/app/api/oauth/google/callback/route.ts`, `supabase/migrations/<stamp>_oauth_and_polls.sql`, `supabase/tests/oauth_states.test.sql`, `tests/unit/connectors/google-oauth.test.ts`, `tests/integration/mocks/google.ts`, `tests/integration/connectors-google.test.ts`
- Modify: `src/lib/automation/{registry,catalog,run}.ts`, `src/lib/actions/connections.ts` (`startGoogleConnect`), `src/components/connections-panel.tsx` (no change if the card list drives it), `tests/unit/automation/admin-client-guard.test.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `private.oauth_states (state_sha256 bytea primary key, user_id uuid not null, client_id bigint not null, provider text not null, scopes text[] not null, expires_at timestamptz not null)`; `public.oauth_state_create(p_client_id bigint, p_provider text, p_scopes text[]) returns text` (definer; owner or admin with aal2; 32 random bytes base64url; stores the hash; 10 minutes); `public.oauth_state_consume(p_state text) returns table (client_id bigint, provider text, scopes text[])` (definer, authenticated: matches the hash, `user_id = auth.uid()`, not expired; deletes the row: single use, bound to the session); `public.engine_claim_polls(p_limit int) returns setof public.connections` (service role: connected, `next_poll_at <= now()`, poll lease free → `poll_locked_until = now() + 120 s`); `public.engine_poll_done(p_client_id bigint, p_connection_id bigint, p_lock timestamptz, p_next_poll_at timestamptz, p_cursor text, p_error_code text) returns boolean`.
- Produces (TS): `googleAuthUrl(state: string, scopes: string[]): string`; `exchangeGoogleCode(code: string, redirectUri: string): Promise<{ refreshToken: string; scopes: string[] }>`; `googleAccessToken(db: ScopedDb): Promise<string>` (reads `conn_google_<client>` from Vault, exchanges it, keeps the access token in memory for the tick only; `invalid_grant` → `ProviderError("GOOGLE_AUTH_REVOKED", 401, …)`); `GOOGLE_SCOPES = { gmail: "https://www.googleapis.com/auth/gmail.send", calendar: "https://www.googleapis.com/auth/calendar.events", gbp: "https://www.googleapis.com/auth/business.manage" }`. `polls.ts`: `type PollSpec = { provider: string; everyMs: number; run(ctx: { db: ScopedDb; connection: Tables<"connections">; now: number; providers: Providers }): Promise<{ cursor: string | null }> }`, `POLLS: PollSpec[]` (tasks add theirs); `runEngine` step 3 runs due polls through `engine_claim_polls` and `engine_poll_done`.
- Produces (route `GET /api/oauth/google/callback`, **behind** the proxy so the session is checked): `oauth_state_consume` with the user's RLS client → exchange the code (service role, `scopedDb`) → `connection_secret_store('conn_google_<id>')` → upsert `connections` (`provider 'google'`, `status 'connected'`, `scopes`) → `engine_connection_restored(client, 'google')` → redirect to `/clients/<id>/settings/connections?connected=google`. An unknown, used, expired or foreign state → redirect with `?error=state` and nothing stored.
- `startGoogleConnect(input: { client_id: number; scopes: ("gmail" | "calendar" | "gbp")[] })`: `oauth_state_create`, then `redirect(googleAuthUrl(...))`.
- **Usability acceptance:** an owner connects Google in 2 clicks from the Connections page ("Connect Google", then Google's own Allow), lands back on the page with "Google connected", and the card lists what it will be used for.

- [ ] **Step 1: Write the failing tests.**

```ts
// google-oauth.test.ts
test("the auth URL asks for offline access, consent, the chosen scopes and the state", ...)
test("an invalid_grant answer becomes GOOGLE_AUTH_REVOKED (auth) and the error holds no token", ...)
// connectors-google.test.ts (mock Google token endpoint)
test("the callback stores the refresh token in Vault and marks the connection connected", ...)
test("a state made by another user is refused and nothing is stored", ...)   // Review Focus 4
test("a used state is refused the second time; an expired one too", ...)
test("reconnecting resumes runs held for Google", ...)
test("a poll runs on its interval and saves its cursor under a lease", ...)  // a test PollSpec registered in the test
```

```sql
-- oauth_states.test.sql
select throws_ok($$select oauth_state_create((select a from fx), 'google', '{gmail}')$$, '42501', null, 'staff cannot start a connection');
select is((select count(*) from oauth_state_consume((select st from fx))), 0::bigint, 'another user cannot consume a state');
select is((select count(*) from oauth_state_consume((select st from fx))), 1::bigint, 'its owner can, once');
select is((select count(*) from oauth_state_consume((select st from fx))), 0::bigint, 'a state is single use');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/connectors/google-oauth.test.ts`, `npm run test:int -- tests/integration/connectors-google.test.ts`, `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(google): one OAuth app, session-bound single-use state, refresh token in Vault, poll seam"`.

---

### Task 21: Email through Gmail, unsubscribe and review links, staff notices, the daily failing alert

**Renan first:** `LINK_TOKEN_SECRET` (32+ random bytes) in Vercel and `.env.local`.

**Verify first:** https://developers.google.com/workspace/gmail/api/guides/sending: `users.messages.send` takes a base64url RFC 2822 message in `raw`; https://developers.google.com/workspace/gmail/api/reference/quota: `messages.send` 100 units, 6,000 units per minute per user; https://support.google.com/a/answer/81126 (sender guidelines): one-click unsubscribe with `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058) for marketing mail.

**Used by:** action "Send email" in every email template; "Notify the team"; the daily "Workflow failing" email to owners and admins (spec §9); `/u/` unsubscribe records consent; `/r/` emits `link.clicked` for the review request goal.

**Files:**
- Create: `src/lib/connectors/email.ts`, `src/lib/connectors/google/gmail.ts`, `src/lib/automation/links.ts`, `src/app/(public)/u/[token]/route.ts`, `src/app/(public)/r/[token]/route.ts`, `supabase/migrations/<stamp>_email_and_alerts.sql`, `supabase/tests/email_and_alerts.test.sql`, `tests/unit/connectors/gmail.test.ts`, `tests/unit/automation/links.test.ts`, `tests/integration/connectors-gmail.test.ts`, `tests/e2e/public-links.spec.ts`
- Modify: `src/lib/automation/{catalog,executors,providers,run,placeholders}.ts`, `src/components/connections-panel.tsx` ("Use this client's email for agency alerts"), `tests/integration/engine-fixture.ts` (import `EmailSender` from its new home), `src/lib/database.types.ts`

**Interfaces:**
- Produces:
  - `src/lib/connectors/email.ts`: `type EmailSender = { send(input: { clientId: number; to: string; subject: string; body: string; headers?: Record<string, string> }): Promise<{ providerId: string }> }`; `emailSenderFor(db: ScopedDb, settings: Tables<"messaging_settings">): EmailSender | null` (`gmail` here; Tasks 53 and 58 add `microsoft` and `resend`). The send executor sets `messaging_settings.email_provider = 'gmail'` when Google connects with the Gmail scope and no provider was chosen.
  - `gmail.ts`: `buildMime(input: { from: string; to: string; subject: string; body: string; headers?: Record<string, string> }): string` (UTF-8, RFC 2047 subject, base64url), `gmailSender(db): EmailSender`; errors → `GMAIL_HTTP_<status>`, 401 → auth.
  - `links.ts`: `linkToken(kind: "u" | "r" | "e", payload: { c: number; k: number; m?: number }, secret = process.env.LINK_TOKEN_SECRET): string` (base64url JSON of ids only, then `.` and an HMAC-SHA256 tag); `readLinkToken(token: string, kind): { c: number; k: number; m?: number } | null` (constant-time; a wrong kind or tag is null).
  - Placeholders: `review.link` (the tracked `/r/<token>` link; requires `clients.review_url`) and `unsubscribe.link`.
  - Marketing email gets `List-Unsubscribe: <https://<app>/u/<token>>`, `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, and the footer line "Unsubscribe: <link>" (CH §6).
  - `GET /u/[token]`: a minimal no-store, `X-Robots-Tag: noindex` HTML page "Stop marketing email from <business name>?" with a POST button; `POST /u/[token]` (also the RFC 8058 one-click POST): inserts a `revoked` email marketing consent (`source 'unsubscribe_link'`), answers 200 "You are unsubscribed." Idempotent.
  - `GET /r/[token]`: emits `link.clicked` (source `link`, external id `<token>:<local date>`), then 302 to `clients.review_url` (https only), else 404 text "This link is no longer active."
  - `internal_notice` executor: a task, plus an email (purpose `internal`, no consent gate, no quiet hours) to the chosen members (`to: "owners_and_admins" | { user_id }`) through the client's email provider; with no provider, the task alone.
  - SQL: `agencies.alert_client_id bigint` (FK to clients, set null) and `public.agency_set_alert_client(p_client_id bigint) returns void` (definer, an owner of that client's agency); `public.engine_due_alerts() returns table (client_id bigint, workflow_id bigint, workflow_name text, problems int, alert_client_id bigint)` (service role; workflows with problems and `alerted_on < today`), `public.engine_alert_sent(p_workflow_id bigint) returns void`. `runEngine` runs alerts once per tick when due: one email per failing workflow per day [A] to the agency's owners and admins (emails read with the auth admin API, never logged), sent through the alert client's email provider; no alert client or no provider → skipped (the HQ flag still shows).
- **Usability acceptance:** the unsubscribe page is one sentence and one button, works without JavaScript, and needs no sign-in.

- [ ] **Step 1: Write the failing tests.**

```ts
// gmail.test.ts
test("buildMime encodes a non-ASCII subject and base64url-encodes the message", ...)
test("marketing mail carries List-Unsubscribe and List-Unsubscribe-Post", ...)
// links.test.ts
test("a token round-trips and carries ids only", () => expect(readLinkToken(linkToken("u", { c: 7, k: 42 }, S), "u")).toEqual({ c: 7, k: 42 }));
test("a tampered tag, a wrong kind or a wrong secret is null", ...)
// connectors-gmail.test.ts (mock Gmail)
test("speed-to-lead from a signed webhook: email within the kick", ...)        // spec §13: `after` from next/server mocked to run its callback at once; POST to the hook → the kick's tick → the mock Gmail received one send
test("one-click unsubscribe revokes marketing email consent and the next marketing email is blocked", ...)
test("the review link records a click, redirects, and ends a review request on its goal", ...)
test("a failing workflow sends its owners one alert a day", ...)
test("a revoked Google token marks the connection invalid and holds the step", ...)
// public-links.spec.ts
test("the unsubscribe page names the business, has one button, and the URL holds only the token", ...)
```

- [ ] **Step 2: Run** the unit, integration and e2e files above, and `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; `/u/` and `/r/` are already excluded from the proxy (Task 10).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(email): Gmail sending, one-click unsubscribe, tracked review links, staff notices and daily failing alerts"`.

---

### Task 22: Appointments and Google Calendar

**Renan first:** nothing new (the Task 20 app; `calendar.events` scope).

**Verify first:** https://developers.google.com/workspace/calendar/api/guides/sync: `syncToken` incremental sync, `410 Gone` means a full resync; https://developers.google.com/workspace/calendar/api/v3/reference/events/insert: `extendedProperties.private`; https://developers.google.com/workspace/calendar/api/guides/quota: 600 requests per minute per user.

**Used by:** triggers "Appointment booked", "changed", "no-show", "completed"; action "Create a calendar event"; record-offset waits (a moved appointment moves its reminders); the reminders and no-show template (Task 23).

**Files:**
- Create: `supabase/migrations/<stamp>_appointments.sql`, `supabase/tests/appointments.test.sql`, `src/lib/connectors/calendar.ts`, `src/lib/connectors/google/calendar.ts`, `src/lib/actions/appointments.ts`, `src/components/contact-appointments.tsx`, `tests/unit/connectors/google-calendar.test.ts`, `tests/integration/connectors-calendar.test.ts`
- Modify: `src/lib/automation/{catalog,executors,providers,polls}.ts`, contact page, `supabase/tests/{rls,schema}.test.sql`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `public.appointments` (client conventions; members select, insert, update, delete like tasks): `contact_id` (FK cascade), `opportunity_id` (FK set null), `title text not null`, `starts_at timestamptz not null`, `ends_at timestamptz not null check (ends_at > starts_at)`, `status text not null default 'booked' check (status in ('booked','confirmed','cancelled','no_show','completed'))`, `source text not null default 'manual' check (source in ('manual','google','microsoft','calendly','calcom','jobber','housecallpro','servicetitan'))`, `external_id text`, `unique (client_id, source, external_id)`. Triggers emit `appointment.booked` (insert), `appointment.changed` (update of `starts_at`), `appointment.no_show`, `appointment.completed`, `appointment.cancelled` (status changes), subject `appointment`. `GOAL_EVENTS` adds `appointment.confirmed`, `appointment.cancelled`. Engine wait `record` with `appointment.starts_at` is recomputed when a `changed` event resumes the run (Task 9 re-enters the wait as a new visit).
- Produces (TS): `type CalendarProvider = { createEvent(input: { clientId: number; appointmentId: number; title: string; startsAt: string; endsAt: string; attendeeEmail: string | null }): Promise<{ providerId: string }>; poll(...): Promise<...> }`; `mapCalendarEvent(event: unknown, contactsByEmail: Map<string, number>): AppointmentUpsert | null` (imports an event only when it was made by Trifecta (`extendedProperties.private.trifecta`) or has an attendee who is a contact of the client; a `cancelled` event cancels; personal events are never read into the CRM); `googleCalendar(db): CalendarProvider`; poll every 5 minutes [A] (CN §8) with the sync token in `connections.poll_cursor`.
- Action `calendar.create_event` "Create a calendar event" (needs `calendar_provider`, at most once).
- Actions (`"use server"`): `createAppointment`, `markAppointment(input: { id: number; status: "confirmed" | "no_show" | "completed" | "cancelled" })` (members).
- Contact page "Appointments": upcoming and past appointments with "Mark no-show" and "Mark completed" buttons.
- **Usability acceptance:** staff mark a no-show in one click from the contact page, and the timeline shows it at once.

- [ ] **Step 1: Write the failing tests.** pgTAP: RLS for owner, staff and outsider; each status change emits its event once; `ends_at > starts_at`. Unit: `mapCalendarEvent` skips a personal event, links an attendee contact, cancels a cancelled event, keeps the external id. Integration (mock Calendar): `a moved appointment moves its reminders` (a run waiting for `starts_at − 24 h`; the poll sees the new start; `next_run_at` = new start − 24 h), `a 410 resets to a full sync`, `create event makes one event and is unknown on a lost outcome`. E2E: `staff mark a no-show from the contact page`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the `rls`/`schema` guards for `appointments` (default full grants and verbs, so only the fixture row).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(calendar): appointments with status events, Google Calendar events and incremental sync"`.

---

### Task 23: E2 templates, "Mark replied", and the E2 gate

**Files:**
- Create: `supabase/migrations/<stamp>_digest_and_replied.sql`, `tests/integration/templates-e2.test.ts`
- Modify: `packs/shared/workflows.json`, `src/lib/automation/catalog.ts` (`digest.send`), `src/lib/automation/executors.ts`, contact page and run log ("Mark replied"), `src/lib/actions/workflows.ts` (`markReplied`), `tests/unit/packs/content.test.ts`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `public.contact_mark_replied(p_contact_id bigint) returns void` (definer, any member with access and aal2; emits `message.replied`, source `user`): email replies land in the owner's inbox (Gmail is send-only), so a person presses "Mark replied" (spec §14.9). `public.client_daily_digest(p_client_id bigint, p_day date) returns table (new_leads int, deals_won int, won_cents bigint, tasks_due int, tasks_overdue int, collected_cents bigint)` (service role; the client's local day; `collected_cents` is 0 until Task 24).
- Produces (action): `digest.send` "Send the daily summary" (internal; params `{ to: "owners_and_admins"; skip_if_empty: boolean }`): numbers come from `client_daily_digest` only, in one fixed sentence (mode A): "Yesterday: 3 new leads, 1 deal won ($1,200.00). Today: 4 tasks due, 2 overdue." A day with all zeros sends nothing when `skip_if_empty`.
- Produces (templates in `packs/shared/workflows.json`, all switched off on install):
  - `appointment_reminders` "Appointment reminders": subject appointment; trigger `appointment.booked`; goals `appointment.cancelled` → exit; nodes: confirmation email (transactional, `{{appointment.when}}`) → wait record `appointment.starts_at` −24 h [A] (`if_passed: skip`) → reminder email → wait event `message.replied` 20 h, `on_timeout`: task "Call {{contact.first_name}} to confirm" → wait record −2 h [A] → reminder email.
  - `no_show_rebook` "No-show rebook": trigger `appointment.no_show`; wait 60 min [A] → email with `{{business.booking_link}}` → wait 2 days [A] → email → task "Call to rebook".
  - `review_request` "Review request": subject opportunity; trigger `opportunity.stage_entered` `{ stage_kind: "won" }` (the event's `match` carries `stage_kind`, Task 6); purpose marketing (CW default); goals `link.clicked` → exit, `review.received` → exit (Task 31); wait 1 day [A] → email with `{{review.link}}` (the same ask to every customer: no gating, no incentive) → wait 3 days [A] → reminder email.
  - `daily_digest` "Daily summary": subject client; trigger `schedule` `{ daily_at: "07:00" }` [A]; one `digest.send` step.
- **Usability acceptance:** "Mark replied" sits next to the contact's open automations and stops their follow-ups in one click.

- [ ] **Step 1: Write the failing tests** (`templates-e2.test.ts`, fake email, time moved with `now`): `reminders: confirmation now, 24 h and 2 h before, and a moved appointment moves them`; `no-show rebook sends within an hour, again after 2 days, then a task`; `review request ends when the link is clicked`; `the daily summary skips a day with nothing and sends the sentence otherwise`; `Mark replied stops speed-to-lead's nudge`. Content: the new templates pass the strict schema and publish checks. E2E: `Mark replied from the contact page ends the follow-up`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; re-seed (`npx supabase db reset && npm run seed:packs`).
- [ ] **Step 4: Run the E2 gate:** `npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(templates): reminders, no-show rebook, review request, daily summary; Mark replied"`.

---

## Phase E3: Stripe and the payment seam

### Task 24: The payment seam: invoices, payments, default provider, manual payments, the numbers

**Renan first:** nothing.

**Used by:** triggers "Payment received", "Payment failed", "Payment refunded", "Invoice paid"; action "Record a payment" (manual and offline); effects on the deal (paid, value, timeline); the client dashboard "Collected this month"; HQ tile "Collected for clients this month"; `payment_summary` for the monthly money-recovered report (sub-project 3b reads it).

**Files:**
- Create: `supabase/migrations/<stamp>_payments.sql`, `supabase/tests/payments.test.sql`, `src/lib/payments/provider.ts`, `src/lib/payments/capabilities.ts`, `src/lib/payments/providers/manual.ts`, `src/lib/payments/spec.ts`, `src/lib/actions/payments.ts`, `src/components/invoice-list.tsx`, `src/app/(app)/clients/[clientId]/settings/payments/page.tsx`, `tests/unit/payments/capabilities.test.ts`, `tests/unit/actions/payments.test.ts`, `tests/integration/payments.test.ts`, `tests/e2e/payments.spec.ts`
- Modify: `supabase/migrations` (`agency_hq_summary` gains `collected_month_cents`: drop and re-create, body copied from Task 16's migration), `supabase/tests/{rls,schema,agency_hq_summary}.test.sql`, `src/lib/hq/{summary,load}.ts`, `src/components/hq-panels.tsx`, `src/lib/dashboard/summary.ts`, `src/components/dashboard-panels.tsx`, `src/components/client-sections.tsx` ("Payments" tab), contact and deal pages ("Invoices" section), `src/lib/automation/catalog.ts`, `tests/unit/hq/summary.test.ts`, `tests/e2e/hq.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL; client conventions; members select; writes only through these functions or service-role server code after an access check):
  - `public.payment_settings` (`client_id` primary key, `default_provider text not null default 'manual' check (default_provider in ('manual','stripe','square','paypal','authorizenet','nmi','quickbooks','lawpay'))`, plus the Phase P columns); owners and admins insert and update `default_provider`. One default per client (Renan, 2026-10-09).
  - `public.invoices`: `contact_id` (FK set null), `opportunity_id` (FK set null), `provider text not null`, `provider_invoice_id text`, `number text`, `kind text not null default 'invoice' check (kind in ('invoice','payment_link','estimate'))`, `status text not null check (status in ('draft','open','paid','partially_paid','void','uncollectible','accepted','declined','expired'))`, `currency text not null default 'usd' check (currency = 'usd')`, `total_cents bigint not null check (total_cents >= 0)`, `amount_paid_cents bigint not null default 0`, `due_on date`, `hosted_url text check (hosted_url is null or hosted_url ~ '^https://')`, `sent_at`, `paid_at`, `created_by uuid`; `unique (client_id, provider, provider_invoice_id)`. (Spec §10 names `stripe_invoice_id`; with the provider seam it is `provider` + `provider_invoice_id`.)
  - `public.payments`: `invoice_id` (FK set null), `contact_id`, `opportunity_id`, `provider`, `provider_payment_id text not null`, `amount_cents bigint not null check (amount_cents > 0)`, `refunded_cents bigint not null default 0`, `method text check (method in ('card','ach','wallet','cash','check','financing','other'))`, `status text check (status in ('pending','succeeded','failed','refunded','partially_refunded'))`, `failure_code text`, `paid_at`, `recorded_by uuid`, `recovered_by_enrollment_id bigint`; `unique (client_id, provider, provider_payment_id)`.
  - `public.payment_record(p_client_id bigint, p_event jsonb) returns bigint` (service role): upserts the payment by provider id (a repeat changes nothing twice); updates the invoice (`amount_paid_cents`, `status` paid or partially paid, `paid_at`); on a succeeded payment that fully pays an invoice linked to an open deal, moves the deal to its pipeline's won stage (the `move_opportunity` updates) and sets `value_cents` to the net paid on that deal's paid invoices; writes a timeline activity `system` `{"text": "Payment received: $X (Stripe)", "payment_id": id}`; sets `recovered_by_enrollment_id` when a run with subject this invoice exists (the chaser); emits `payment.received` / `payment.failed` / `payment.refunded` / `invoice.paid` (`match` `{provider, kind}`).
  - `public.payment_record_manual(p_invoice_id bigint, p_amount_cents bigint, p_method text, p_note text) returns bigint` (definer; any member with access and aal2; `method in ('cash','check','other')`; provider `manual`, `recorded_by = auth.uid()`; the same effects). "Paid" by mistake is reversed with `payment_void_manual(p_payment_id)` (owners and admins), which writes the reverse timeline line (GHL cannot revert "Paid", GP A1).
  - `public.payment_summary(p_client_id bigint, p_from date, p_to date) returns table (collected_cents bigint, recovered_cents bigint, refunded_cents bigint, payments int)` (security invoker).
  - `agency_hq_summary` gains `collected_month_cents bigint` (the client's local month).
- Produces (TS):
  - `PAYMENT_PROVIDERS` (the eight keys above); `type Capabilities = { links: boolean; invoices: boolean; refunds: boolean; partialRefunds: boolean; recurring: boolean; offSessionRetry: boolean; cancelSubscription: boolean; tips: boolean; ach: boolean; methodLinks: boolean; estimates: boolean }`; `CAPABILITIES: Record<PaymentProviderKey, Capabilities>` (one machine-readable matrix the UI reads, so unsupported combinations are hidden: GP "match" 2 and "beat" 14; each provider task fills its row from Verify first).
  - `type PaymentEvent = { type: "succeeded" | "failed" | "refunded"; providerPaymentId: string; providerInvoiceId: string | null; amountCents: number; refundedCents?: number; method: string; failureCode?: string; occurredAt: string }`.
  - `type PaymentProvider = { key: PaymentProviderKey; createLink(ctx: PayContext, input: { amountCents: number; description: string; contact: { email: string | null; name: string | null } }, idempotencyKey: string): Promise<{ providerInvoiceId: string; url: string }>; createInvoice?(…): Promise<{ providerInvoiceId: string; url: string; number: string }>; refund?(ctx, providerPaymentId: string, cents: number, key: string): Promise<void>; retryCharge?(ctx, providerInvoiceId: string, key: string): Promise<void>; cancelSubscription?(ctx, providerSubscriptionId: string, atPeriodEnd: boolean): Promise<void>; parseWebhook(raw: string, headers: Headers, secret: string, now: number): Promise<PaymentEvent[] | null> }`; `paymentProvider(key): PaymentProvider`; `type PaymentRegistry = { forClient(db: ScopedDb): Promise<PaymentProvider | null> }` (the client's default).
  - Actions in the registry: `payment.create_link` "Create a payment link" (params `{ amount: "deal_value" | "invoice_total" | { cents: number }; description: string }`; staff-entered amounts only, never AI (CW-1.1); idempotency key = the step key; writes `vars.pay_link` so `{{invoice.pay_link}}` resolves), `payment.refund` "Refund the payment" (owners' workflows; providers with `refunds`). Triggers: `payment.received`, `payment.failed`, `payment.refunded`, `invoice.paid`, `invoice.sent`. `GOAL_EVENTS` adds `payment.received`, `payment.disputed`.
  - Actions (`"use server"`): `createInvoice(input: { client_id; contact_id; opportunity_id?; description; amount: string; due_on })` (default provider; Manual makes a record with no link), `recordPayment(input: { invoice_id; amount: string; method: "cash" | "check" | "other"; note?: string })`, `voidManualPayment({ payment_id })`, `setDefaultProvider({ client_id; provider })`.
  - UI: contact and deal pages "Invoices" (number, status in words, total, due, paid, "Record a payment"); Payments settings tab (default provider: connected providers plus "Manual (cash, check)"); dashboard cell "Collected this month"; HQ tile "Collected for clients this month" (everyone; it is the clients' revenue, like "Won for clients").
- **Usability acceptance:** staff record a cash payment in 2 clicks after typing the amount ("Record a payment", "Save"); the deal shows Paid and the timeline line appears without a reload.

- [ ] **Step 1: Write the failing tests.**

```sql
-- payments.test.sql (guard block)
select is((select count(*) from payments), 0::bigint, 'an outsider reads no payment');
select lives_ok($$select payment_record_manual((select inv from fx), 50000, 'check', null)$$, 'staff record a check');
select is((select status from invoices where id = (select inv from fx)), 'paid', 'a full payment marks the invoice paid');
select is((select row(o.status, o.value_cents)::text from opportunities o where o.id = (select d from fx)), '(won,50000)', 'the deal is won and its value is what was paid');
select is((select body ->> 'text' from activities where opportunity_id = (select d from fx) order by id desc limit 1), 'Payment received: $500.00 (Manual)', 'the timeline shows the payment');
select is((select count(*) from private.automation_events where kind in ('payment.received', 'invoice.paid')), 2::bigint, 'payment.received and invoice.paid are emitted');
select is(payment_record((select a from fx), (select ev from fx)), payment_record((select a from fx), (select ev from fx)), 'the same provider event twice records one payment');
select is((select collected_cents from payment_summary((select a from fx), date_trunc('month', now())::date, now()::date)), 50000::bigint, 'collected this month');
select throws_ok($$select payment_record_manual((select inv_c from fx), 100, 'cash', null)$$, '42501', null, 'another agency''s invoice is refused');
select is((select collected_month_cents from agency_hq_summary() where name = 'A'), 50000::bigint, 'HQ gets the month''s collections');
```

```ts
// tests/integration/payments.test.ts (a fake provider registered in the test)
test("a payment event marks the deal paid, updates its value, writes the timeline and starts payment.received workflows", ...)
test("payment.create_link creates one link per step key, even when retried", ...)
// tests/e2e/payments.spec.ts
test("staff record a cash payment and the deal shows Paid", ...)
test("an owner sets the default provider to Manual", ...)
```

- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the guards (`payment_settings` → verbs `'INSERT,SELECT,UPDATE'`, grant `'authenticated:SELECT,'` plus column grants; `invoices`, `payments` → `'SELECT'` and `'authenticated:SELECT,'`).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(payments): provider seam, invoices and payments, manual payments, deal effects and the money numbers"`.

---

### Task 25: Stripe agency billing, agency dunning, and the Proposal "pay" action

**Renan first:** Trifecta's Stripe account (a sandbox for development, the Stripe default); a **restricted** API key (`rk_…`, the Stripe skill's default) with write access to Customers, Prices, Payment Links, Billing Portal, Invoices and Subscriptions, as `STRIPE_SECRET_KEY`; a webhook destination `https://<app>/api/hooks/stripe/platform` (scope `@self`) for `customer.subscription.created/updated/deleted`, `invoice.paid`, `invoice.payment_failed`, `checkout.session.completed`, with its secret as `STRIPE_WEBHOOK_SECRET`; the Billing customer portal switched on.

**Verify first:** https://docs.stripe.com/webhooks: signature on the raw body, 5-minute default tolerance, retries up to 3 days, no order guarantee; https://docs.stripe.com/api/versioning: the current API version (the Stripe skill lists `2026-08-26.dahlia`) and pin it in the client; https://docs.stripe.com/payment-links/api: Payment Links need a Price; https://docs.stripe.com/api/idempotent_requests: keys kept 24 h.

**Used by:** `client_billing.billing_status` (HQ "Payment problem"); trigger "Agency subscription payment failed" → the agency dunning template (AW 7.3); the Proposal Generator's take-first-payment seam (`next_steps.actions` kind `pay`).

**Files:**
- Create: `src/lib/connectors/stripe/{spec,client,platform}.ts`, `src/app/api/hooks/stripe/platform/route.ts`, `supabase/migrations/<stamp>_stripe_billing.sql`, `tests/integration/mocks/stripe.ts`, `tests/integration/connectors-stripe-platform.test.ts`, `tests/unit/connectors/stripe-status.test.ts`
- Modify: `package.json` (`npm install --save-exact stripe`), `src/lib/proposals/build.ts` (action kind `pay`), `src/lib/actions/proposals.ts` (`take_payment`), the proposal view and editor components, `src/components/billing-form.tsx` ("Billing contact"), `packs/overlays/ai-agency.json` (`agency_dunning`), `tests/unit/proposals/build.test.ts`, `tests/e2e/proposals.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `client_billing.stripe_customer_id text unique`, `client_billing.stripe_subscription_id text unique`, `client_billing.billing_contact_id bigint` (a contact of the agency's alert client, the one paying); `public.billing_from_stripe(p_customer_id text, p_subscription_status text) returns void` (service role): maps Stripe statuses to the four words (`active`, `trialing` → `active`; `past_due`, `unpaid` → `past_due`; `paused` → `paused`; `canceled`, `incomplete_expired` → `canceled`); on `past_due` from a payment failure emits `agency.payment_failed` in the agency's alert client with `contact_id = billing_contact_id`.
- Produces (TS): `stripeClient(): Stripe` (one `StripeClient` instance with the pinned API version and `host`/`port`/`protocol` from `STRIPE_BASE_URL` for the mock); `stripeStatusWord(status: string): BillingStatus | null`; the platform route verifies `Stripe-Signature` on `await request.text()`, dedupes on the event id, and **re-fetches** the subscription or invoice before writing (order is not guaranteed and duplicates happen, spec §6); `checkout.session.completed` with `metadata.proposal_id` → `payment_record` in the agency's client on the proposal's deal.
- Action `stripe.billing_portal_link` "Create a card-update link" (writes `vars.pay_link`; agency client only).
- Template `agency_dunning` (ai-agency): trigger `agency.payment_failed`; nodes: `stripe.billing_portal_link` → email "Your payment did not go through" with `{{invoice.pay_link}}` → wait event `agency.payment_failed` 10 days [A] → (fired) task "Second failed payment: call them"; `on_timeout`: exit.
- Proposal seam: `NextStepAction` gains `{ kind: "pay"; label: string; url: string }`; `sendProposal` takes `take_payment?: boolean`; when true and `STRIPE_SECRET_KEY` is set, it creates a Price and a Payment Link for Option A's setup fee (idempotency keys `proposal:<id>:v<n>:price` and `:link`, `metadata.proposal_id`) before the snapshot freezes, and adds "Pay the setup fee". Card details stay on Stripe's page.
- **Usability acceptance:** the proposal editor shows one checkbox "Add a 'Pay the setup fee' button" with the amount beside it.

- [ ] **Step 1: Write the failing tests.** Unit: `stripeStatusWord` table. Integration (mock Stripe; signatures from `stripe.webhooks.generateTestHeaderString`): `a subscription event re-fetches the object and writes the billing status it finds`, `a duplicate event changes nothing twice`, `a bad signature is refused with 400 and nothing written`, `a failed payment starts agency dunning: card-update email, then a task on the second failure`, `a proposal sent with take payment carries a pay action, and paying moves the deal to won`. Proposal unit: `the pay action appears only when a link was made`. E2E: `the public proposal shows Pay the setup fee`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same plus `npm test -- tests/unit/proposals`, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(stripe): agency billing status from Stripe, agency dunning, proposal pay button"`.

---

### Task 26: Stripe Connect for clients, the overdue sweep, the invoice chaser, and the E3 gate

**Renan first:** Connect enabled on Trifecta's Stripe account with the platform profile (name, icon, colour); the Connect OAuth client id as `STRIPE_CONNECT_CLIENT_ID` with redirect `https://<app>/api/oauth/stripe/callback`; a webhook destination for **connected accounts** (`@accounts`) at `https://<app>/api/hooks/stripe/connect` for `checkout.session.completed`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `invoice.paid`, `invoice.payment_failed`, `charge.refunded`, `charge.dispute.created`, secret as `STRIPE_CONNECT_WEBHOOK_SECRET`.

**Verify first:** https://docs.stripe.com/connect/oauth-reference: OAuth still connects existing **Standard** accounts (the Stripe skill now routes new platforms to Accounts v2: if OAuth is no longer offered for this case, follow the official path and record it); `stripe_user_id`; calls with the platform key plus `Stripe-Account`; the authorization code is single use and lasts 5 minutes; CN §7 rate limits (100 req/s live, 25 per endpoint).

**Used by:** payment provider `stripe` (links, invoices, refunds, disputes); trigger "Invoice overdue" (daily sweep, so a missed Stripe event cannot lose a chase, spec §4.1); templates `invoice_chaser` (CW-1.2) and `payment_link_on_complete` (CW-1.1).

**Files:**
- Create: `src/lib/payments/providers/stripe.ts`, `src/app/api/oauth/stripe/callback/route.ts`, `src/app/api/hooks/stripe/connect/route.ts`, `supabase/migrations/<stamp>_invoice_sweep.sql`, `supabase/tests/invoice_sweep.test.sql`, `tests/integration/connectors-stripe-connect.test.ts`
- Modify: `src/lib/payments/{capabilities,provider}.ts`, `src/lib/automation/catalog.ts`, `packs/shared/workflows.json` (`invoice_chaser`), `packs/base/job-estimate.json` (`payment_link_on_complete`), `tests/unit/packs/content.test.ts`, `tests/e2e/payments.spec.ts`

**Interfaces:**
- Produces: `stripeProvider: PaymentProvider` (links: Price + Payment Link on the connected account; invoices: find-or-create the customer by email, invoice item, finalize, `hosted_invoice_url`; refunds; `parseWebhook` re-fetches the object on the connected account and maps it to `PaymentEvent`s; `charge.dispute.created` → `payment.disputed`). Every create carries `Idempotency-Key` = the step key plus a suffix, so a re-sent create returns the first result for 24 h (spec §4.3). A Connect event whose `account` is not the `account_ref` of a `stripe` connection is ignored (200, nothing written).
- OAuth callback (behind the proxy, Task 20 state): `POST /oauth/token` → keep only `stripe_user_id` in `connections.account_ref`; tokens are not stored (deprecated, CN §7).
- SQL `private.invoice_overdue_sweep()` scheduled `'5 * * * *'`: open invoices whose `due_on` is before the client's local today emit `invoice.overdue` once per invoice per local day (external id `overdue:<id>:<date>`).
- Templates: `invoice_chaser` "Invoice chaser": subject invoice; trigger `invoice.overdue`; reentry `never`; goals `payment.received`, `payment.disputed`, `message.replied` → exit; nodes: email (transactional, `kind: chase`, `{{invoice.pay_link}}`) → wait 6 days → email → wait 7 days → email → wait 16 days → task "Call about invoice {{invoice.number}}" (days 1, 7, 14, 30 [A]). `payment_link_on_complete` "Payment link when a job is done" (job-estimate packs): trigger `opportunity.stage_entered` `{ stage_key: "completed" }`; nodes: `payment.create_link` (`amount: "deal_value"`) → email with the link → `move_stage` to `invoiced` → wait event `payment.received` 7 days, `on_timeout`: task.
- **Usability acceptance:** an owner connects Stripe in 2 clicks and sets it as the default in one select; the invoice chaser's Needs reads "Ready" once a provider is connected.

- [ ] **Step 1: Write the failing tests.** Integration (mock Stripe): `the invoice chaser sends days 1, 7 and 14, one chase per day, a day-30 task, and stops on payment`, `a recorded check stops the chaser too` (manual provider), `a Stripe create retried after a timeout sends the same Idempotency-Key and makes one link`, `a Connect event for an account no client owns is ignored`, `a refund event updates the payment and emits payment.refunded`, `a dispute ends the chaser on its goal`. pgTAP `invoice_sweep`: `the sweep emits invoice.overdue once per invoice per local day`, `a paid or void invoice is never swept`. E2E: `an owner creates an invoice with Stripe as default and sees its pay link`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; re-seed.
- [ ] **Step 4: Run the E3 gate** (the full gate). Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(stripe): Connect payments, overdue sweep, invoice chaser and payment link on job complete"`.

---

## Phase E4: Twilio SMS and A2P

### Task 27: Twilio connection, subaccounts, "Send text", status callbacks

**Renan first:** Twilio account, upgraded; Trifecta's Primary Customer Profile approved in Trust Hub; a parent API key; `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET` (and the parent `TWILIO_AUTH_TOKEN` if Verify first shows callbacks are signed with it) in Vercel; Trifecta's own brand and campaign (week 0).

**Verify first:** https://www.twilio.com/docs/iam/api/subaccounts and https://www.twilio.com/docs/iam/api-keys: whether a parent API key can act for a subaccount (subaccount SID in the URL) or each subaccount needs its own key (CN §12 marks this unverified); https://www.twilio.com/docs/usage/webhooks/webhooks-security: which account's auth token signs callbacks for a subaccount's resources, and the signature algorithm (HMAC-SHA1 over the full URL plus sorted POST parameters, base64) with the page's own example to use as the unit-test vector; https://www.twilio.com/docs/messaging/api/message-resource: whether create accepts an idempotency key (without one, sends stay at most once and a lost outcome is `unknown`), the `StatusCallback` parameter, and the status values.

**Used by:** action "Send text" (every SMS path, Task 30); delivery status on the timeline; the subaccount per client (1,000 by default, CN §12 †).

**Files:**
- Create: `src/lib/connectors/sms.ts`, `src/lib/connectors/twilio/{spec,client,signature,sms}.ts`, `src/app/api/hooks/twilio/status/route.ts`, `tests/unit/connectors/twilio-signature.test.ts`, `tests/integration/mocks/twilio.ts`, `tests/integration/connectors-twilio.test.ts`
- Modify: `src/lib/automation/{catalog,executors,providers}.ts`, `src/lib/actions/connections.ts` (`connectTwilio`), `src/lib/automation/errors.ts` (`PERMANENT_CODES` += `TWILIO_21610`, `TWILIO_21211`, `TWILIO_21614`)

**Interfaces:**
- Produces: `type SmsSender = { send(input: { clientId: number; to: string; body: string; messageId: number }): Promise<{ providerId: string }> }`; `smsSenderFor(db, settings): SmsSender | null` (`twilio` here, `telnyx` in Task 59); `twilioSignature(authToken: string, url: string, params: Record<string, string>): string`, `twilioSignatureMatches(…, header: string | null): boolean` (constant time); `twilioSender(db): SmsSender` (POST Messages with the client's `messaging_service_sid`, `StatusCallback = https://<app>/api/hooks/twilio/status?m=<message id>`: our id only, no contact data); `connectTwilio(input: { client_id })` (owner or admin: creates the subaccount "Trifecta client <id>" and stores its SID in `messaging_settings`).
- Status route: verify the signature; update the message only when `m` and `MessageSid` both match the stored message (a forged id changes nothing); `delivered`, `undelivered`/`failed` (+ `TWILIO_<ErrorCode>`); 30034 (unregistered) is recorded as the reason.

- [ ] **Step 1: Write the failing tests.** Unit: `twilioSignature matches Twilio's documented example`, `a changed parameter or URL fails`. Integration (mock Twilio): `a text goes out through the client's messaging service with only our message id in the callback URL`, `a status callback with a bad signature is refused`, `a callback whose MessageSid does not match the message changes nothing`, `a delivered callback marks the message delivered`, `a lost send outcome is unknown and never re-sent`, `a held quiet-hours send goes at the open slot` (spec §13 integration).
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(twilio): subaccount per client, Send text at most once, signed status callbacks"`.

---

### Task 28: Inbound texts, STOP, plain-language opt-outs, 21610

**Verify first:** https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out: the default opt-out keywords, whether Twilio replies to STOP by itself on a Messaging Service, and whether that reply can be turned off or edited. The finding sets `messaging_settings.stop_confirmation`'s default: when Twilio replies to its own keywords, Trifecta sends a confirmation only for plain-language opt-outs (one confirmation, CH §3).

**Used by:** consent revocation before the next tick; `sms_suppressions`; trigger "Reply received" (`message.replied`, which stops runs set to stop on reply); a text from an unknown number becomes a contact (a lead).

**Files:**
- Create: `src/app/api/hooks/twilio/inbound/route.ts`, `src/lib/connectors/twilio/inbound.ts`, `supabase/migrations/<stamp>_sms_opt_out.sql`, `supabase/tests/sms_opt_out.test.sql`, `tests/unit/connectors/opt-out.test.ts`, `tests/integration/connectors-twilio-inbound.test.ts`
- Modify: `src/lib/connectors/twilio/sms.ts` (21610 → suppression), `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL, service role): `public.sms_opt_out(p_client_id bigint, p_phone text, p_source text) returns boolean` (true when this call created the suppression): revoked `sms` consents for both purposes on every contact of the client with that phone (`source` `sms_stop`, evidence "Inbound opt-out", no message text), the suppression row (`stop`, `opt_out_phrase` or `21610`); `public.sms_opt_in(p_client_id bigint, p_phone text) returns void` (START/UNSTOP: granted rows with source `sms_start`, and `sms_suppressions.lifted_at = now()`; the gate ignores lifted rows); column `sms_suppressions.lifted_at timestamptz`.
- Produces (TS): `OPT_OUT_KEYWORDS` (from Verify first), `OPT_OUT_PHRASES` [A] (`stop texting`, `stop messaging`, `remove me`, `unsubscribe me`, `do not text`, `don't text`, `take me off`, `opt out`, `no more texts`); `classifyInbound(body: string): "opt_out_keyword" | "opt_out_phrase" | "opt_in" | "reply"`.
- Inbound route: verify the signature; find the client by subaccount SID; find the contact by phone, or create one (fill-only import, source "Text message"; it stays a lead); store the `messages` row (`in`, `received`); then by class: opt-out → `sms_opt_out`, and one confirmation within 5 minutes when `stop_confirmation` (or for a phrase) sent straight through the provider (it is the required reply, not a marketing message); opt-in → `sms_opt_in`; reply → `message.replied`. Answers empty TwiML.
- The send executor treats `TWILIO_21610` as permanent and calls `sms_opt_out(…, '21610')` (AE B4 #7).

- [ ] **Step 1: Write the failing tests.** Unit: `classifyInbound` table (keywords any case, phrases inside a sentence, "Stop by at 3" is a reply). Integration: `STOP blocks a queued SMS` (Review Focus 1: a run held by quiet hours; STOP arrives; at the open slot the gate blocks with `OPTED_OUT`), `a plain-language opt-out is honoured and confirmed once`, `a keyword opt-out gets no second confirmation when Twilio replies itself` (per the finding), `21610 on a send suppresses the number`, `a text from an unknown number creates a contact and a reply event`, `a reply ends runs set to stop on reply`, `START lifts the suppression and records a new grant`, `a bad signature is refused`. pgTAP: `sms_opt_out` is idempotent and revokes both purposes; `the suppression survives the contact's deletion`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(twilio): inbound texts, STOP and plain-language opt-outs, suppressions that outlive contacts"`.

---

### Task 29: A2P intake and the daily status poll

**Renan first:** for each client, the client's legal name and EIN exactly as on the IRS record, address, website with a privacy policy and visible SMS opt-in wording (the usual rejection causes, workflows.md 3.3); Twilio fees per brand and campaign (CN §12 †, CH §2).

**Verify first:** https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/onboarding-isv-api: the resources and their order (Secondary Customer Profile, Brand Registration, Messaging Service, Campaign), the required fields, and the status values; whether a number must be bought and attached before the campaign (a purchase costs money: it needs the owner's explicit click).

**Used by:** gate 5 (`a2p_status`); trigger "A2P status changed"; the agency onboarding template writes the onboarding deal's A2P field (spec §7, §14.3).

**Files:**
- Create: `supabase/migrations/<stamp>_a2p.sql`, `supabase/tests/a2p.test.sql`, `src/lib/connectors/twilio/a2p.ts`, `src/components/a2p-form.tsx`, `tests/unit/connectors/a2p-form.test.ts`, `tests/integration/connectors-twilio-a2p.test.ts`
- Modify: `src/lib/actions/connections.ts` (`saveA2pForm`, `submitA2p`, `buyNumber`), `src/lib/automation/{catalog,polls}.ts`, `packs/overlays/ai-agency.json` (`agency_a2p_status`), `src/components/billing-form.tsx` ("Onboarding deal"), `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `public.a2p_registrations` (`client_id` primary key, `form jsonb not null` (the brand and campaign fields), `brand_sid`, `campaign_sid`, `profile_sid`, `last_error_code`, `submitted_at`; owners and admins select and write the form; SIDs written by service role); `client_billing.onboarding_opportunity_id bigint` (the client's deal in the agency's alert client); `public.a2p_status_set(p_client_id bigint, p_status text, p_label text) returns boolean` (service role): updates `messaging_settings.a2p_status`, and on a change emits `a2p.status_changed` in the client (subject client) **and** in the agency's alert client with subject `opportunity` = `onboarding_opportunity_id` and `payload.vars = {"status_label": p_label}` (copied into the run's `vars` at start, Task 6; `{{event.status_label}}`).
- Produces (TS): `a2pFormSchema` (CH §2: description 40–4,096 characters, opt-in flow 40–2,049, 2–5 sample messages, help and stop messages; legal name and EIN required); `submitA2p` (owner or admin) runs the four steps in order, saving each SID as it goes, and stops on the first failure with the reason in words; `buyNumber` (owner, explicit) buys one local number in the client's area code and attaches it; a daily poll (`everyMs` 24 h) reads brand and campaign status and calls `a2p_status_set`.
- Template `agency_a2p_status` (ai-agency): trigger `a2p.status_changed`; nodes: `set_field` (`opportunity`, `a2p_status`, `"{{event.status_label}}"`) → task "A2P is {{event.status_label}}: check the next step".
- Connections page: the Twilio card shows the A2P form on one page with an example beside each field and "Submit to carriers"; then "Submitted: carriers usually take 3–7 business days (vendor-reported, not confirmed by Twilio)".
- **Usability acceptance:** an owner fills the A2P form on one page, with an example beside each field, and submits once; staff see the status in words and no Submit button.

- [ ] **Step 1: Write the failing tests.** Unit: form rules with each limit. Integration (mock Trust Hub): `submitting creates profile, brand, messaging service and campaign in order and stores their SIDs`, `a failed brand step stops and shows the reason in words`, `the daily poll writes a2p_status and emits a2p.status_changed once per change`, `approval unblocks SMS at gate 5`, `the agency template writes the onboarding deal's A2P field and adds a task`. pgTAP: staff cannot write the form; `a2p_status_set` is service-role only.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; re-seed.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(twilio): A2P intake and submission, daily status poll, agency A2P step"`.

---

### Task 30: SMS paths in the templates, and the E4 gate

**Files:**
- Create: `tests/integration/templates-sms.test.ts`
- Modify: `packs/shared/workflows.json`, `packs/base/job-estimate.json`, `src/lib/connectors/twilio/inbound.ts` (reminder keywords), `src/lib/automation/catalog.ts` (`send_sms` param `email_fallback`), `supabase/migrations/<stamp>_digest_sms.sql` (`messaging_settings.digest_sms_to text`, `digest_sms_opt_in_at timestamptz`, owner-written), `tests/unit/packs/content.test.ts`

**Interfaces:**
- `send_sms` params `{ body: string; email_fallback?: { subject: string; body: string } }`: when the gate blocks with fallback `email`, the executor sends the email through its own gate (Task 9).
- Templates: `speed_to_lead` replies by text first (transactional) with an email fallback, nudges the same way; `appointment_reminders` texts "Reply C to confirm or R to reschedule" [A] with email fallbacks; inbound `C` → `appointment.confirmed` (status confirmed), `R` → `appointment.reschedule_requested` → task; `invoice_chaser` and `review_request` text first with email fallback; `daily_digest` texts the owner when `digest_sms_to` is set with an opt-in time (staff opt in themselves, CW rule 2), else emails. Every SMS step fails closed into email or a task until A2P is approved (spec §7).

- [ ] **Step 1: Write the failing tests:** `speed-to-lead texts first when the gates pass and emails before A2P approval`, `a held quiet-hours text goes at the open slot`, `C confirms the appointment and R makes a reschedule task`, `the digest texts an opted-in owner and emails one who is not`, and the content test for every changed template.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement**; re-seed.
- [ ] **Step 4: Run the E4 gate** (the full gate). Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(templates): text-first paths with email fallback, reminder keywords, owner digest by text"`.

---

## Phase E5: Google Business Profile and the AI step

### Task 31: Google Business Profile reviews

**Renan first:** the Business Profile API access request (needs a profile verified and active for 60+ days, with a website); then add `business.manage` to the Google app's consent screen (it joins the verification).

**Verify first:** https://developers.google.com/my-business/content/prereqs (0 QPM before approval, 300 after); https://developers.google.com/my-business/content/review-data: the list-reviews and reply endpoints and fields; https://developers.google.com/my-business/content/limits: 10 edits per minute per profile; the class of `business.manage` in the scope picker.

**Used by:** trigger "Review received"; the review request goal (Task 23); the client dashboard "New reviews this month" with the average rating; the AI review reply (Task 33).

**Files:**
- Create: `supabase/migrations/<stamp>_reviews.sql`, `supabase/tests/reviews.test.sql`, `src/lib/connectors/google/gbp.ts`, `tests/integration/connectors-gbp.test.ts`
- Modify: `src/lib/automation/{catalog,polls}.ts`, `src/lib/actions/connections.ts` (location choice), `src/lib/dashboard/summary.ts`, `src/components/dashboard-panels.tsx`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `public.reviews` (`location_ref text not null`, `review_ref text not null`, `rating int check (rating between 1 and 5)`, `reviewer_name text`, `comment text`, `reviewed_at timestamptz`, `reply_text text`, `replied_at timestamptz`; `unique (client_id, review_ref)`; members select); `public.review_summary(p_client_id bigint, p_from date) returns table (reviews int, average_rating numeric)`; a new review row emits `review.received` (subject client, `payload.vars = {"review_id": id}`), and resumes, as a goal, review-request runs whose contact's full name equals the reviewer name (case-insensitive; the decision below).
- Produces (TS): a poll every 30 minutes per chosen location [A] (Decision 9); 403 or 429 with zero quota → connection note "Waiting for Google's API approval" (not an error); action `gbp.reply` "Post a reply to the review" (at most once; text `{{draft.reply}}`).
- **Usability acceptance:** the dashboard shows "New reviews this month: 4 (average 4.8)" as one cell linking to the reviews list.

- [ ] **Step 1: Write the failing tests** (mock GBP): `a new review is stored once and emits review.received`, `a review request run whose contact matches the reviewer ends on the goal`, `zero quota before approval reads as waiting, not failed`; pgTAP `review_summary` and RLS; e2e `the dashboard shows new reviews this month`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(gbp): reviews polled every 30 minutes, review goal, dashboard numbers"`.

---

### Task 32: The approval step and approvals

**Used by:** AI drafts that reach a customer (spec §8: "AI drafts, a human approves"); any message an owner wants to check first.

**Files:**
- Create: `supabase/migrations/<stamp>_approvals.sql`, `supabase/tests/approvals.test.sql`, `src/lib/actions/approvals.ts`, `src/components/approval-card.tsx`, `src/app/(app)/clients/[clientId]/approvals/page.tsx`, `tests/integration/approvals.test.ts`
- Modify: `src/lib/automation/step.ts` (the `approval` node), `src/components/app-sidebar.tsx` ("Approvals" with a count), `src/components/contact-automations.tsx`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Executor: on reaching an `approval` node, a task for the approver (`engine_key` `approval:<run>:<visit>`, title "Approve a message for {{contact.first_name}}") and `wait = { event: "approval.decided", timeout_at: now + timeout_hours }`. On approve → the next node, with the edited texts in `vars`; on reject → `exited` `REJECTED`; on timeout → a task to owners and admins "Approval timed out: nothing was sent", then `on_timeout` (which can never send, Task 2).
- SQL `public.enrollment_approve(p_enrollment_id bigint, p_node_id text, p_approve boolean, p_edits jsonb) returns void` (definer; approver = owner or admin of the client for `owner_or_admin`, or the named user; aal2; each edit ≤ 1,600 characters, only keys listed in the node's `reviews`): sets `vars`, `wait.fired`, `next_run_at = now()`, event `approved` or `rejected` with the actor.
- Approvals page: pending approvals with contact, workflow, the draft texts in editable textareas, "Approve and send" and "Reject".
- **Usability acceptance:** an owner reads an AI-drafted reply, edits a word, and approves it in one click; the sidebar count tells them something is waiting.

- [ ] **Step 1: Write the failing tests.** pgTAP: `staff cannot approve an owner-or-admin approval`, `a named approver can`, `another agency cannot`, `an edit outside the reviewed keys is refused`. Integration: `an approved draft is sent with the approver's edit`, `a rejected draft exits without sending`, `a timed-out approval never sends and makes an escalation task`. E2E: `an owner approves a waiting message from the Approvals page`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(workflows): approval step with edits, timeout that never sends, approvals page"`.

---

### Task 33: The AI step, the monthly cap, the review reply, and the E5 gate

**Renan first:** `ANTHROPIC_API_KEY` in Vercel (and `.env.local` if he wants local AI runs).

**Verify first:** https://platform.claude.com/docs/en/about-claude/pricing: per 1M input/output tokens, `claude-haiku-4-5-20251001` $1 / $5, `claude-sonnet-5-5` $2 / $10, `claude-opus-5-5` $4 / $20 (the spec's figures, cached in the Claude API reference on 2026-09-25); https://platform.claude.com/docs/en/about-claude/models/overview: the three ids are current; https://platform.claude.com/docs/en/build-with-claude/structured-outputs: structured outputs (`output_config.format`) on all three models, and whether `client.messages.parse` with `zodOutputFormat` (`@anthropic-ai/sdk/helpers/zod`) also accepts the server-side `fallbacks` parameter (with its beta header) for the Sonnet and Opus calls; if it does not, call `client.beta.messages.create` with `output_config.format` and parse with the same zod schema.

**Used by:** actions "AI classify", "AI draft", "AI summarize"; the `review_reply` template; the classify label as a tag that branches can test.

**Files:**
- Create: `src/lib/ai/step.ts`, `src/lib/ai/prices.ts`, `supabase/migrations/<stamp>_ai_usage.sql`, `supabase/tests/ai_usage.test.sql`, `tests/unit/ai/step.test.ts`, `tests/integration/ai-review-reply.test.ts`
- Modify: `package.json` (`npm install --save-exact @anthropic-ai/sdk`), `src/lib/automation/{catalog,executors,placeholders}.ts`, `packs/shared/workflows.json` (`review_reply`), `src/components/sending-rules-form.tsx` ("AI spending cap"), `src/lib/database.types.ts`

**Interfaces:**
- `src/lib/ai/step.ts` (spec §8 seam; the Claude panel 2b reuses it): `runAiStep(input: { kind: "classify" | "draft" | "summarize"; input: Record<string, string>; guardrails: string[]; labels?: string[]; model?: "default" | "opus"; client?: Anthropic }): Promise<{ output: string; model: string; tokens: { input: number; output: number } }>`. Models: classify `claude-haiku-4-5-20251001`; draft and summarize `claude-sonnet-5-5`; `opus` → `claude-opus-5-5`. Output schemas: classify `{ label }` where a label outside the list counts as `none`; draft `{ text }` (≤ 1,600 characters); summarize `{ note }` (≤ 2,000). The system prompt carries the guardrails (the pack's `ai_scripts.never` lines plus fixed rules: never write an amount, never ask for card numbers, no promises of revenue or results). Inputs are whitelisted keys only (`contact.first_name`, `review.comment`, `review.rating`, `business.name`, `stage.name`, approved facts from the pack's `ai_scripts.jobs`). A draft containing an amount (`/\$\s?\d/`) fails with `AI_AMOUNT` (amounts come from fields, CW §4.5). `stop_reason === "refusal"` → `AI_REFUSED`; no key → `AI_NOT_CONFIGURED` ("AI not configured"); a client whose pack has the `hipaa` compliance flag → `AI_HEALTHCARE_EXCLUDED` (CH §1). Prompts and outputs are never logged; the log keeps model, token counts and the label.
- `prices.ts`: `AI_PRICES_MICROCENTS_PER_TOKEN` from Verify first; `aiCostMicrocents(model, tokens)`.
- SQL: `public.ai_usage` (`client_id`, `month date`, `cost_microcents bigint`, `calls int`; primary key `(client_id, month)`; members select) and `public.ai_usage_add(p_client_id bigint, p_model text, p_cost bigint) returns bigint` (service role); this migration adds `messaging_settings.ai_monthly_cap_cents int not null default 2000 check (ai_monthly_cap_cents >= 0)` [A] and adds it to the owners' and admins' column grants. Over the cap → `AI_CAP_REACHED` into `on_fail`.
- Actions: `ai_classify` (params `{ labels: string[] /* 2–10 */; source: "review.comment" | "message.last_inbound"; tag: boolean }`: with `tag`, adds `ai_<label>` so an if/else can branch on it), `ai_draft` (params `{ name: string; instructions: string /* ≤ 500 */; inputs: string[] }` → `vars.draft_<name>` → `{{draft.<name>}}`), `ai_summarize` (→ a note). Placeholder family `draft.<name>` (Task 2).
- Template `review_reply` "Reply to new reviews": trigger `review.received`; nodes `ai_draft` (`reply`) → `approval` (`reviews: ["reply"]`, owner or admin, 72 h) → `gbp.reply`.

- [ ] **Step 1: Write the failing tests.** Unit (fake Anthropic client injected): `classify uses claude-haiku-4-5-20251001 and a label outside the list is none`, `draft uses claude-sonnet-5-5; opus uses claude-opus-5-5`, `a draft with a dollar amount fails with AI_AMOUNT`, `a refusal fails with AI_REFUSED`, `no key fails closed with AI not configured`, `the log holds model, tokens and label only` (spy), `cost comes from the verified price table`. pgTAP: `ai_usage_add` adds per month; members read, cannot write. Integration (mock GBP, fake AI): `a review gets a draft, an owner approves it with an edit, and the reply is posted`, `the monthly cap stops AI steps into on_fail`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement**; re-seed.
- [ ] **Step 4: Run the E5 gate** (the full gate). Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(ai): classify, draft and summarize behind approval and a monthly cap; review reply template"`.

---

## Phase P: payments depth and more processors

GHL's payment features, matched in the order the seam supports them, and its documented gaps beaten (A4; `ghl-payments-and-integrations.md`, "Match" and "Beat"). Every fee, limit or capability below keeps the basis tag of that file (GP) or of `connectors.md` (CN); anything either file marks unverified is checked in the task's Verify first before code. Card numbers never touch Trifecta: only provider-hosted pages and links.

### Task 34: Invoice money: lines, discounts, coupons, taxes, late fees, tips (surcharging reserved, not built)

**Renan first:** nothing to build on. The surcharging question goes to counsel (see "For Renan"); `docs/product/GHL-PARITY.md` row M23 marks card-fee surcharges **SKIP** for legal risk until counsel confirms.

**Verify first:** each connected provider's support for tips on its hosted page (`tips`), from its own docs (Tasks 26, 39–42 fill the matrix). Surcharge rules are **not** researched or coded here.

**Used by:** invoices and estimates (GP match 3, 5); coupons on invoices and estimates (GP beat 12); late fees as their own invoice (any provider). GP beat 5 (fees by payment method) is **not** built: M23 SKIP.

**Files:**
- Create: `src/lib/payments/invoice-math.ts`, `src/components/invoice-editor.tsx`, `supabase/migrations/<stamp>_invoice_money.sql`, `supabase/tests/invoice_money.test.sql`, `tests/unit/payments/invoice-math.test.ts`
- Modify: `src/lib/actions/payments.ts` (`saveInvoiceDraft`, `sendInvoice`, `saveCoupon`, `saveTaxRates`, `saveLateFeePolicy`), `src/app/(app)/clients/[clientId]/settings/payments/page.tsx`, the `invoice_overdue_sweep` migration function (late fees), `tests/e2e/payments.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- `invoice-math.ts` (pure, integer cents):
  - `type Line = { description: string; quantity: number /* int 1–9999 */; unit_cents: number; taxable: boolean }`; `type Discount = { kind: "percent"; bp: number } | { kind: "fixed"; cents: number }`; `type TaxRate = { label: string; rate_ppm: number }` (8.875% = 88,750 ppm); `type LateFee = { kind: "flat"; cents: number } | { kind: "percent"; bp: number }` with `grace_days` and `cap_cents`.
  - `invoiceTotals(input: { lines: Line[]; discount?: Discount; coupon?: Discount; taxes: TaxRate[] }): { subtotal: number; discount: number; tax: number; total: number }`. Discounts apply to the subtotal (the coupon after the invoice discount); each tax rate applies to the taxable lines after discount, rounded half up once per rate. There is no processing-charge input: nothing adds a surcharge.
  - `lateFeeDue(input: { total: number; dueOn: string; today: string; policy: LateFee & { grace_days: number; cap_cents: number }; alreadyCharged: number }): number`.
  - `couponApplies(coupon: Coupon, ctx: { today: string; redemptions: number; contactRedeemed: boolean }): boolean`.
- SQL: `invoices` gains `lines jsonb not null default '[]'`, `subtotal_cents`, `discount_cents`, `tax_cents`, `tip_cents`, `coupon_id bigint`, `parent_invoice_id bigint` (a late fee is its own small invoice linked to its parent, so it works on every provider), and the **reserved** `processing_fee_cents bigint not null default 0 check (processing_fee_cents = 0)` with a comment "Reserved for surcharging; SKIP until counsel confirms (GHL-PARITY M23). Lifting the check needs a new migration, a counsel answer and a ruling."; `public.coupons` (`code text`, `kind`, `value`, `max_redemptions int`, `once_per_contact boolean`, `starts_on`, `ends_on`, `duration text check (duration in ('once','forever','months'))`, `duration_months int`; `unique (client_id, lower(code))`; owners and admins write) and `public.coupon_redemptions` (`coupon_id`, `contact_id`, `invoice_id`; `unique (coupon_id, invoice_id)`); `public.coupon_redeem(p_coupon_id bigint, p_contact_id bigint, p_invoice_id bigint) returns boolean` (definer, member, `for update` on the coupon so two redemptions at the limit make one); `payment_settings` gains `tax_rates jsonb`, `late_fee jsonb`.
- Tips: offered only where the provider's hosted page supports them; a payment above the total records the difference as `tip_cents`.
- Invoice editor: lines (description, quantity, price), invoice discount, coupon code, tax rates (checkboxes from settings), totals updating as you type, due date, "Send" (by the default provider). Settings: tax rates and the late-fee policy (flat or percent, grace days, cap). No surcharge control appears anywhere.
- **Usability acceptance:** an owner builds a two-line invoice with a coupon and tax and sends it in under a minute; totals update while typing.

- [ ] **Step 1: Write the failing tests.** Unit: `two lines, a 10% discount, a $5 coupon and two tax rates (8.875% and 1%) total exactly`, `tax rounds half up once per rate`, `a late fee waits for the grace days and stops at the cap`, `a coupon past its end date, over its redemptions, or reused by the same contact does not apply`. pgTAP: `two redemptions at the limit make one`, `staff cannot create a coupon`, `processing_fee_cents cannot be anything but 0` (23514). E2E: `an owner sends a two-line invoice with tax and a coupon`.
- [ ] **Step 2: Run** them. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(payments): invoice lines, discounts, coupons, taxes and late fees; surcharging reserved, off"`.

---

### Task 35: Deposits, installments, recurring invoices and invoice reminders

**Used by:** deposits and milestone invoices (CW-1.4); payment plans the customer cannot cancel, distinct from subscriptions (GP beat 3); recurring invoices for every provider, run by Trifecta's own scheduler (GP beat 8); reminders before and after the due date on every open invoice (GP match 3; GHL's apply only to invoices made after enabling).

**Files:**
- Create: `src/lib/payments/schedule.ts`, `supabase/migrations/<stamp>_payment_schedules.sql`, `supabase/tests/payment_schedules.test.sql`, `tests/unit/payments/schedule.test.ts`, `tests/integration/payments-schedules.test.ts`
- Modify: `src/components/invoice-editor.tsx` ("Split into payments", "Repeat"), `src/lib/actions/payments.ts`, `packs/shared/workflows.json` (`invoice_reminders`, `deposit_on_won`), `tests/e2e/payments.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- `schedule.ts`: `splitInstallments(totalCents: number, plan: { deposit?: { percent_bp: number }; count: number; firstDue: string; everyDays: number }): { seq: number; due_on: string; amount_cents: number }[]` (amounts add up exactly; the remainder goes to the last); `nextIssueDate(rule: { frequency: "weekly" | "monthly" | "yearly" | "every_n_days"; interval: number; anchor: string }, after: string): string` (a monthly rule on the 31st falls on the month's last day).
- SQL: `public.payment_schedules` (`invoice_id`, `seq`, `due_on`, `amount_cents`, `status text check (status in ('open','paid','void'))`, `provider_invoice_id`, `hosted_url`; each installment is its own provider link or invoice, so it works on every provider); `public.recurring_invoices` (contact, lines, provider, `frequency`, `interval`, `anchor_on`, `ends_on`, `max_count`, `issued_count`, `send_days_before int`, `next_issue_on`, `active`); `private.recurring_invoice_sweep()` (hourly; issues the next invoice on the client's local date, emits `invoice.created`, advances `next_issue_on`, stops at the end); the parent invoice is `paid` when every installment is paid.
- Templates: `invoice_reminders` (trigger `invoice.sent`; wait record `invoice.due_on` −3 days [A] → reminder; the chaser takes over after the due date) and `deposit_on_won` (CW-1.4: trigger `opportunity.stage_entered` `{ stage_kind: "won" }` in consult and job-estimate packs; `payment.create_link` for the deposit percent of the deal value → email → wait event `payment.received` → `move_stage` to the next stage).
- **Usability acceptance:** an owner splits an invoice into a 30% deposit and two payments with one form and sees the three amounts and dates before sending.

- [ ] **Step 1: Write the failing tests.** Unit: `installments add up exactly`, `a 30% deposit rounds and the rest splits evenly`, `monthly on the 31st falls on Feb 28 and Apr 30`. pgTAP: `the sweep issues once per period on the local date and stops after max_count`, `the parent invoice is paid only when every installment is`. Integration: `a paid deposit moves the deal to its next stage`, `a recurring invoice issues on its day and its reminder goes 3 days before due`. E2E: `an owner splits an invoice into a deposit and two payments`.
- [ ] **Step 2: Run** them. Expected: FAIL. **Step 3: Implement**; re-seed. **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(payments): deposits and installments, recurring invoices on Trifecta's scheduler, reminders"`.

---

### Task 36: Estimates with accept and decline

**Used by:** triggers "Estimate sent", "accepted", "declined"; action "Send an estimate"; the `estimate_follow_up` template (CW-1.3, the biggest money item in CW §2); an accepted estimate becomes an invoice or a deposit schedule (GP match 5).

**Files:**
- Create: `src/app/(public)/e/[token]/route.ts`, `src/lib/payments/estimates.ts`, `supabase/migrations/<stamp>_estimates.sql`, `tests/integration/payments-estimates.test.ts`, `tests/e2e/estimates.spec.ts`
- Modify: `src/proxy.ts` and `tests/unit/proxy-matcher.test.ts` (exclude `e/`), `tests/unit/automation/admin-client-guard.test.ts` (allow `src/app/(public)/e/**`), `src/lib/automation/catalog.ts`, `packs/shared/workflows.json`, `src/components/invoice-editor.tsx` ("Send as estimate")

**Interfaces:**
- An estimate is an `invoices` row with `kind 'estimate'` (statuses `open`, `accepted`, `declined`, `expired`), its lines and totals from Task 34 (coupons allowed: GP beat 12).
- `GET /e/[token]` (`linkToken("e", { c, k, m: estimateId })`): a minimal no-store page with the business name, the lines and total, "Accept" and "Decline" (with an optional reason) as POST forms; `POST` records the choice once: accept → `estimate.accepted`, and an invoice (or the deposit schedule the estimate names) through the default provider; decline → `estimate.declined` and a note on the deal with the reason. No new anon function: the route checks the token, then uses the service role (spec §11).
- Action `estimate.send` "Send an estimate" (email or text with the `/e/` link through the gate). `GOAL_EVENTS` adds `estimate.accepted`, `estimate.declined`.
- Template `estimate_follow_up` (job-estimate, consult and b2b packs): trigger `estimate.sent`; goals `estimate.accepted`, `estimate.declined`, `message.replied` → exit; follow-ups at 24 h, 3 d, 7 d, 30 d, 60 d, 90 d (CW-1.3; roofing overlay replaces with 48 h, 5 d, 14 d, then monthly).
- **Usability acceptance:** the customer accepts with one button, on a phone at 375 px, without signing in; the link holds only the token.

- [ ] **Step 1: Write the failing tests.** Integration: `accepting makes one invoice through the default provider and moves the deal`, `a second accept changes nothing`, `declining records the reason on the deal and ends the follow-up`, `the follow-up cadence stops on a reply`. E2E: `a customer accepts an estimate from its link; the URL holds only the token; axe passes at 375 px`. Proxy matcher: `/e/tok` skips the proxy, `/estimates` does not.
- [ ] **Step 2: Run** them. Expected: FAIL. **Step 3: Implement**; re-seed. **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(payments): estimates customers accept by link, estimate follow-up template"`.

---

### Task 37: Subscriptions: reminders, a Cancel Subscription action, failed-payment retry for every provider

**Used by:** "Subscription payment reminders" (GP beat 1, 385 votes); action "Cancel the subscription" with end-of-cycle cancel (GP beat 2, 199 votes); failed-payment retry for every provider including Stripe (GP beat 1, 101 votes); templates `subscription_reminder`, `failed_payment` (CW-1.5), `payment_recovered`.

**Files:**
- Create: `supabase/migrations/<stamp>_subscriptions.sql`, `supabase/tests/subscriptions.test.sql`, `tests/integration/payments-subscriptions.test.ts`
- Modify: `src/lib/payments/{provider,capabilities}.ts`, `src/lib/payments/providers/stripe.ts` (subscription events, `retryCharge` = pay the open invoice with the step's idempotency key, `cancelSubscription`), `src/lib/automation/catalog.ts`, `packs/shared/workflows.json`, `packs/base/membership.json`

**Interfaces:**
- SQL: `public.subscriptions` (mirror from provider events: `provider`, `provider_subscription_id`, `contact_id`, `status`, `amount_cents`, `interval`, `next_charge_on`, `cancel_at_period_end`; members select); `private.subscription_sweep()` (daily on local dates) emits `subscription.charge_upcoming` `days_before` [A: 3] before `next_charge_on`.
- Actions: `payment.cancel_subscription` "Cancel the subscription" (params `{ at_period_end: boolean }`, default true; providers with `cancelSubscription`; idempotent key); `payment.retry` "Try the payment again" (providers with `offSessionRetry` call `retryCharge`; the others send the pay link again: every provider gets a retry). Triggers: `subscription.created`, `subscription.cancelled`, `subscription.charge_upcoming`.
- Templates: `subscription_reminder` (trigger `subscription.charge_upcoming` → email or text "Your plan renews on …"); `failed_payment` (trigger `payment.failed`; nodes `add_tag` `past_due` → wait 1 day → `payment.retry` → wait 3 days → `payment.retry` → task "Second failed payment: call them" → wait 5 days → `payment.retry`; goal `payment.received` → exit; retries 1, 3, 5 days [A], GHL's default is 3 × 1 day, GP A2); `payment_recovered` (trigger `payment.received` → `remove_tag` `past_due`).

- [ ] **Step 1: Write the failing tests.** Integration (mock Stripe and a fake provider without off-session retry): `the reminder goes 3 days before the renewal`, `cancel at period end calls the provider once even when retried`, `Stripe's retry pays the open invoice with the step's idempotency key`, `a provider without off-session retry gets the pay link again`, `failed payment: tag, retries on days 1, 4 and 9, a task after the second failure, and recovery removes the tag`. pgTAP: the sweep emits once per subscription per renewal.
- [ ] **Step 2: Run** them. Expected: FAIL. **Step 3: Implement**; re-seed. **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(payments): subscription reminders, Cancel Subscription action, failed-payment retry for every provider"`.

---

### Task 38: Text-to-pay (and every one-off customer message)

**Used by:** "Request a payment" on the contact page, by text (A2P-gated) or email (GP match 6); it is also the first customer message sent outside a workflow, so it brings the send gate to one-off sends.

**Files:**
- Create: `supabase/migrations/<stamp>_one_off_messages.sql`, `supabase/tests/one_off_messages.test.sql`, `src/components/request-payment.tsx`, `tests/integration/payments-text-to-pay.test.ts`
- Modify: `src/lib/actions/payments.ts` (`requestPayment`), the contact page, `tests/e2e/payments.spec.ts`

**Interfaces:**
- SQL (service role): `public.message_begin(p_client_id bigint, p_contact_id bigint, p_send jsonb) returns jsonb` and `public.message_finish(p_client_id bigint, p_message_id bigint, p_status text, p_provider_ref text, p_error_code text) returns boolean`: the same advisory lock, the same `private.send_gate`, the same `messages` and `activities` rows as `engine_begin`/`engine_finish`, with no run. Every customer message, in or out of a workflow, passes the gate (spec §5).
- `requestPayment(input: { contact_id: number; amount: string; description: string; channel: "sms" | "email"; request_id: string })` (members; `request_id` is a UUID made when the form opens, used as the idempotency key, so a double click makes one link and one message): default provider `createLink` → `message_begin` → send → `message_finish`. A gate block answers in words ("Texts wait for A2P approval. Send it by email instead?").
- **Usability acceptance:** "Request a payment" is three fields and Send; a refused text explains why and offers email in one click.

- [ ] **Step 1: Write the failing tests.** pgTAP: `message_begin runs the gate and refuses a contact who opted out`. Integration: `a text-to-pay before A2P approval is refused with the reason and offers email`, `after approval the text goes with the link`, `a double click makes one link and one message`. E2E: `staff request a payment by email from the contact page`.
- [ ] **Step 2: Run** them. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(payments): text-to-pay through the send gate; one-off messages share the gate"`.

---

### Processor tasks 39–42: common shape

Each processor implements `PaymentProvider` (Task 24), fills its `CAPABILITIES` row from Verify first, connects per client (OAuth where the provider offers it, else the client's own API credentials pasted by an owner into the Connections card and stored in Vault `conn_<provider>_<client id>`), receives its webhook at `src/app/api/hooks/<provider>/route.ts` (verified on the raw body with the provider's own scheme, deduped on its event id, objects re-fetched before writing), and is selectable as the client's default provider. **Used by** (all four): the invoice chaser, deposits and installments, failed payment, text-to-pay and estimates, through the seam. Tests for each, against its mock:
- `a link is created with the provider's idempotency mechanism and a retry makes one link`;
- `a signed payment webhook marks the invoice paid and the deal won, with a timeline line`;
- `a bad signature is refused and nothing is written`;
- `a refund updates the payment and emits payment.refunded` (where `refunds`);
- `the invoice chaser runs end to end with this provider as the default`;
- `no card field is ever sent or received: the provider gets amounts and returns a hosted URL`.
Fees are recorded in the capability notes with their basis and date, for display only; nothing is computed from an unverified fee.

### Task 39: Square

**Renan first:** a Square Developer account and application (sandbox first), its OAuth redirect `https://<app>/api/oauth/square/callback`, `SQUARE_APPLICATION_ID`, `SQUARE_APPLICATION_SECRET`; a webhook subscription to `https://<app>/api/hooks/square` with its signature key as `SQUARE_WEBHOOK_SIGNATURE_KEY` and the exact URL as `SQUARE_WEBHOOK_URL`.

**Verify first:** https://developer.squareup.com/docs/checkout-api (payment links, `idempotency_key`); https://developer.squareup.com/docs/invoices-api/overview; https://developer.squareup.com/docs/refunds-api/overview; https://developer.squareup.com/docs/webhooks/step3validate (the `x-square-hmacsha256-signature` scheme over URL and body); https://developer.squareup.com/docs/oauth-api/overview (token lifetime and refresh); https://squareup.com/us/en/payments/pricing (fees, display only).

**Files:** Create `src/lib/payments/providers/square.ts`, `src/app/api/oauth/square/callback/route.ts`, `src/app/api/hooks/square/route.ts`, `tests/integration/mocks/square.ts`, `tests/integration/payments-square.test.ts`; Modify `src/lib/payments/capabilities.ts`, `src/lib/automation/catalog.ts` (card), the allow-list.

- [ ] Steps: failing tests (the common list) → run (FAIL) → implement → run (PASS) plus `npm run typecheck && npm run lint` → commit `feat(payments): Square provider with hosted links, invoices, refunds and signed webhooks`.

### Task 40: PayPal

**Renan first:** a PayPal Developer account; per client, the client creates a REST app in their own PayPal business account and pastes Client ID and Secret (GP A1: GHL's model); Trifecta registers the webhook on that app through the API.

**Verify first:** https://developer.paypal.com/docs/api/invoicing/v2/ (create and send, the payer link, `PayPal-Request-Id` idempotency); https://developer.paypal.com/docs/api/payments/v2/ (refunds); https://developer.paypal.com/api/rest/webhooks/rest/ (verification through `verify-webhook-signature` or self-verification); whether a partner (Commerce Platform) onboarding is required instead of client-owned credentials; Venmo and Pay Later availability (display only); https://www.paypal.com/us/business/paypal-business-fees (display only).

**Files:** Create `src/lib/payments/providers/paypal.ts`, `src/app/api/hooks/paypal/[connectionId]/route.ts`, `tests/integration/mocks/paypal.ts`, `tests/integration/payments-paypal.test.ts`; Modify capabilities, catalog card, allow-list.

- [ ] Steps: as Task 39; commit `feat(payments): PayPal provider through invoicing with verified webhooks`.

### Task 41: Authorize.net

**Renan first:** an Authorize.net sandbox account (developer.authorize.net, free) for tests; per client, the merchant's API Login ID, Transaction Key and Signature Key pasted by an owner (GP A1). Renan's own production account can be the first real client.

**Verify first:** https://developer.authorize.net/api/reference/features/accept-hosted.html (the hosted payment page, its token lifetime, the return and cancel URLs); whether a reusable payment-link product exists in the API (if it does, prefer it); https://developer.authorize.net/api/reference/features/webhooks.html (`X-ANET-Signature`, HMAC-SHA512 with the Signature Key; event names); refunds versus voids before settlement (GP: "Refund needs 24 h wait").

**Files:** Create `src/lib/payments/providers/authorizenet.ts`, `src/app/(public)/pay/[token]/route.ts` (when no link product exists: a no-store page that asks Authorize.net for a fresh hosted-page token at click time and posts the customer straight to Authorize.net's page; the page holds no card field), `src/app/api/hooks/authorizenet/[connectionId]/route.ts`, `tests/integration/mocks/authorizenet.ts`, `tests/integration/payments-authorizenet.test.ts`; Modify capabilities, catalog card, allow-list, `src/proxy.ts` and its test (exclude `pay/`).

- [ ] Steps: as Task 39, plus `the pay page makes a fresh hosted token at click time and contains no card input`; commit `feat(payments): Authorize.net provider through its hosted payment page`.

### Task 42: NMI

**Renan first:** an NMI sandbox or a client's gateway credentials (Security Key; GP A1 lists Gateway ID, Security Key, Public Key).

**Verify first:** https://docs.nmi.com/ : whether NMI offers a **provider-hosted** payment page or payment link that keeps card entry entirely on NMI's pages, its webhook signing scheme, refunds, and ACH. **If NMI offers only fields rendered on Trifecta's own page (Collect.js, Three Step Redirect or similar), NMI is cut**: card numbers would pass through a page Trifecta serves. Record the finding and the cut in the report, and skip Steps 1–5.

**Files (if kept):** Create `src/lib/payments/providers/nmi.ts`, `src/app/api/hooks/nmi/[connectionId]/route.ts`, `tests/integration/mocks/nmi.ts`, `tests/integration/payments-nmi.test.ts`; Modify capabilities, catalog card, allow-list.

- [ ] Steps (if kept): as Task 39; commit `feat(payments): NMI provider through its hosted page`.

---

### Task 43: Consumer financing (one provider, chosen in Verify first)

**Renan first:** the merchant or partner agreement with the chosen provider (each client signs its own merchant agreement where the provider requires it); the counsel answer on financing-message wording (Reg Z, CH §9).

**Verify first:** for each of Wisetack, Hearth, Service Finance Company, GreenSky, Synchrony, Sunbit and Acorn Finance, from their own developer or partner pages: is there a **public API** that creates a financing application (or pre-qualification) link for a given amount and contact, and sends status webhooks (approved, declined, funded)? What does the merchant agreement require of Trifecta (an ISV or partner contract)? Do not assume any API exists. Pick the one that has both a public API and webhooks and fits HVAC, roofing and remodelling (ROADMAP G2); if none does, **cut** this task, record why, and keep financing as a manual "paste the provider's application link" field on the estimate.

**Used by (if kept):** action "Send a financing application" (`financing.send_link`: the amount comes from the deal or estimate, never from AI; the link goes into `vars.financing_link`); triggers `financing.approved`, `financing.declined`, `financing.funded`; the `estimate_follow_up` template gains a financing message for jobs above a threshold [A] whose text counsel approved (no rates, payments or terms: Reg Z trigger terms are blocked by the content gate in marketing anyway).

**Files (if kept):** Create `src/lib/payments/financing.ts`, `src/app/api/hooks/financing/route.ts`, `tests/integration/mocks/financing.ts`, `tests/integration/payments-financing.test.ts`; Modify catalog, `packs/shared/workflows.json`, capabilities notes, allow-list.

- [ ] Steps (if kept): failing tests (`a financing link is created once for the deal's amount`, `an approved webhook moves the deal and records the event`, `a bad signature is refused`, `the financing message carries no Reg Z trigger term`) → run (FAIL) → implement → run (PASS) → commit `feat(payments): consumer financing application links with status webhooks`.

---

### Task 44: LawPay (held for counsel), and the P gate

**Renan first:** counsel's written answer on trust-account (IOLTA) handling for law-firm clients (ROADMAP G3: "Law trust accounts need counsel first"); then LawPay partner or API access.

**Hold rule:** this task does nothing but the P gate until counsel's answer is recorded in `docs/legal/counsel-answers.md` (Renan adds it). When it is: **Verify first** at LawPay's developer or partner pages (https://www.lawpay.com/ and its API documentation): the hosted payment page or link, the operating versus trust account choice per payment, webhook signing, refunds from trust (counsel decides whether Trifecta may ever trigger one), fees (display only). **Used by:** payment provider `lawpay` for law clients (invoice chaser, deposits), with `invoices.account in ('operating','trust')` fixed per invoice and never mixed; a refund from trust is refused unless counsel's answer allows it.

**Files (when unblocked):** Create `src/lib/payments/providers/lawpay.ts`, `src/app/api/hooks/lawpay/[connectionId]/route.ts`, `supabase/migrations/<stamp>_invoice_account.sql`, `tests/integration/mocks/lawpay.ts`, `tests/integration/payments-lawpay.test.ts`.

- [ ] **Step 1:** If no counsel answer is recorded, write "LawPay held: no counsel answer" in the task report and go to Step 4.
- [ ] **Step 2 (unblocked):** failing tests (the common processor list, plus `a trust invoice is paid into trust and an operating invoice into operating`, `a trust refund is refused unless counsel allowed it`) → run (FAIL) → implement → run (PASS).
- [ ] **Step 3 (unblocked):** commit `feat(payments): LawPay provider with trust and operating accounts kept apart`.
- [ ] **Step 4: Run the P gate** (the full gate). Expected: all PASS; record the counts and which of NMI, financing and LawPay were cut or held, and why.

---

## Phase E6: the cheap pack on webhooks (no approvals)

Ordered by CN score, S effort first (ranks 3, 4, 2, 5, 6). Steps for each task: write the failing tests listed → run them (FAIL) → implement the Interfaces → run them plus `npm run typecheck && npm run lint` (PASS) → commit the task's files with the message given.

### Task 45: Zapier, Make and n8n recipes

**Renan first:** nothing for Trifecta. A client using Zapier's webhooks needs a paid Zapier plan (CN §3, [Z2]); Make's HTTP module needs a paid plan for API access (CN §3, [MK1]); n8n's licence matters only if Trifecta embeds n8n, which it does not.

**Verify first:** https://help.zapier.com/hc/en-us/articles/8496326446989 (Webhooks by Zapier: POST with custom headers, Catch Hook); Make's HTTP module docs (custom headers); n8n's HTTP Request node docs (headers); whether each can compute an HMAC (if not, they use the `header_key` mode, never a key in the URL, spec §6).

**Used by:** inbound presets `zapier`, `make`, `n8n` → `lead.received` → speed-to-lead; outbound "Send a webhook" to a Zapier Catch Hook, a Make webhook or an n8n Webhook node.

**Files:** Create `docs/connectors/recipes.md` (one section per tool: inbound with the endpoint address and the `x-trifecta-key` header; outbound with the fields to choose; a sample payload as a fenced JSON block for each), `tests/unit/connectors/recipes.test.ts`, `tests/integration/hooks-recipes.test.ts`. Modify `src/lib/automation/webhooks.ts` (`PRESETS.zapier`, `.make`, `.n8n`: `auth_mode 'header_key'`, `header_name 'x-trifecta-key'`, `id_path 'id'`, mapping of `first_name`, `last_name`, `email`, `phone`, `source`, `message`), `src/lib/automation/catalog.ts` (cards).

**Tests:** `each preset maps the sample payload in recipes.md` (the test reads the doc's JSON blocks, so the docs and the presets cannot drift); `a Zapier-style POST with the right header key creates a contact and starts speed-to-lead`; `a wrong or missing header key is refused`.

Commit: `feat(hooks): Zapier, Make and n8n presets with recipes tested against the docs`.

---

### Task 46: Slack alerts

**Renan first:** none. Each client (or the agency) makes a Slack incoming webhook in its own workspace and pastes the URL into the Slack card (CN §4: v1 uses the incoming-webhook URL; OAuth is a later step).

**Verify first:** https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks (POST `{ "text": … }`, the answer `ok`, the error answers such as `no_service`); https://docs.slack.dev/apis/web-api/rate-limits (about one message per second per channel).

**Used by:** action "Post to Slack" (internal, no gate); template `new_lead_alert` (`lead.received` → "New lead: {{contact.first_name}} {{contact.link}}"); the daily "Workflow failing" alert also goes to Slack when the alert client has Slack.

**Files:** Create `src/lib/connectors/slack/{spec,post}.ts`, `tests/unit/connectors/slack.test.ts`, `tests/integration/connectors-slack.test.ts`. Modify catalog, executors, `CONNECTOR_KEYS`, `src/lib/automation/placeholders.ts` (`contact.link`: the app URL of the contact page, ids only), `packs/shared/workflows.json`, the Task 21 alert sender.

**Interfaces:** the URL is a secret (Vault `conn_slack_<client>`); it must be `https://hooks.slack.com/…` and still goes through `safePost`; action `slack.post` "Post to Slack" (params `{ text }`; allowed placeholders: `contact.first_name`, `contact.link`, `business.*`, `event.*`: names and links, never bodies, emails or phones, CN §4); 404 or `no_service` → connection invalid.

**Tests:** `a new lead posts one Slack message with a name and a link, and no email or phone`; `a URL that is not hooks.slack.com is refused`; `a revoked Slack URL marks the connection invalid`; `a step that names {{contact.email}} is refused at publish`.

Commit: `feat(slack): Post to Slack action and new-lead alerts with names and links only`.

---

### Task 47: Google Ads lead-form webhook

**Renan first:** none. The client's Google Ads admin pastes the endpoint address and key into each lead form's webhook settings and presses "Send test data" (CN §2).

**Verify first:** https://developers.google.com/google-ads/webhook/docs/implementation: the body fields (`lead_id`, `google_key`, `form_id`, `user_column_data` with `column_id` and `string_value`, `is_test`), the column ids for name, email and phone, 200 on success, 4xx not retried, 5xx retried, unknown fields ignored.

**Used by:** `lead.received` (`source: "google_ads"`) → speed-to-lead within the kick.

**Files:** Modify `src/lib/automation/webhooks.ts` (`PRESETS.google_ads`: `auth_mode 'payload_key'`, `payload_key_path 'google_key'`, `id_path 'lead_id'`, mapping from `user_column_data[column_id=…]`, `source` "Google Ads"); Create `tests/integration/hooks-google-ads.test.ts`.

**Tests:** `a Google Ads lead creates a contact with source Google Ads and starts speed-to-lead`; `a repeated lead_id makes one run`; `a wrong google_key is refused with a 4xx (not retried by Google)`; `test data is accepted and tagged test_lead`; `an unknown extra field is ignored`.

Commit: `feat(hooks): Google Ads lead-form preset with lead_id dedupe`.

---

### Task 48: Calendly bookings

**Renan first:** none for Trifecta's code. Each client needs a paid Calendly plan for webhooks (CN §5, [CA2]) and makes a personal access token, pasted by an owner (S effort with a token, CN §5).

**Verify first:** https://developer.calendly.com/receive-data-from-scheduled-events-in-real-time-with-webhook-subscriptions (creating a subscription with a `signing_key`, scopes `user`/`organization`, events `invitee.created`, `invitee.canceled`); https://developer.calendly.com/api-docs/overview/webhooks/webhook-signatures (`Calendly-Webhook-Signature: t=…,v1=…`, HMAC-SHA256 of `t.body`, 3-minute tolerance); how a reschedule arrives (a cancel plus a create, or one event); the rate limits (CN: unverified).

**Used by:** appointments (`source 'calendly'`) → the reminders and no-show templates (Task 23); contacts find-or-fill by email; Trifecta's own discovery calls land in the agency's client.

**Files:** Create `src/lib/connectors/booking.ts` (`type BookingEvent = { kind: "booked" | "cancelled" | "rescheduled"; externalId: string; startsAt: string; endsAt: string; title: string; invitee: { name: string | null; email: string | null; phone: string | null } }`; `applyBooking(db, event): Promise<{ appointmentId: number; contactId: number }>`, shared with Cal.com in Task 66), `src/lib/connectors/calendly/{spec,client,webhook}.ts`, `src/app/api/hooks/calendly/[connectionId]/route.ts`, `tests/integration/mocks/calendly.ts`, `tests/integration/connectors-calendly.test.ts`. Modify catalog, allow-list.

**Tests:** `connecting creates one webhook subscription with our signing key`; `a signed invitee.created makes a contact and an appointment and starts the reminders`; `a cancel cancels the appointment and ends its reminders`; `a bad signature or a stale timestamp is refused`; `the same invitee event twice makes one appointment`.

Commit: `feat(calendly): bookings into appointments with signed webhooks`.

---

### Task 49: Clio Grow lead push, and the E6 gate

**Renan first:** none. A law-firm client pastes its Clio Grow inbox lead token (CN §24).

**Verify first:** https://docs.developers.clio.com/guides/clio-grow/lead-inbox-api/: the host per region, the required fields (first name, last name, message, referring URL, lead source), and the answers (201, 401, 422).

**Used by:** action "Send the lead to Clio Grow" in the law-firm overlay's `speed_to_lead` (which replaces the shared one by key and keeps messages free of case facts: the `confidential_intake` flag, CW rule 8).

**Files:** Create `src/lib/connectors/clio/{spec,grow}.ts`, `tests/integration/mocks/clio-grow.ts`, `tests/integration/connectors-clio-grow.test.ts`. Modify catalog, executors, `packs/overlays/law-firm.json`.

**Interfaces:** `clio_grow.push_lead` (at most once: a create with no idempotency key, R35; the token from Vault); 401 → connection invalid; 422 → permanent `CLIO_GROW_422` → task "Lead not sent to Clio Grow: a required field is missing".

**Tests:** `a law lead is pushed once with the required fields`; `a 422 becomes a task`; `a lost outcome is unknown and never re-sent`; the content test for the law overlay's template.

- [ ] After the commit, **run the E6 gate** (the full gate) and record the counts.

Commit: `feat(clio): Clio Grow lead push in law speed-to-lead`.

---

## Phase E7: leads and calls

### Task 50: Meta Lead Ads (native)

**Renan first:** a Meta developer app (Business type) owned by Trifecta's Business Manager; Business Verification; App Review for `leads_retrieval` with use-case text and a screencast, plus `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`, `ads_management` and the dependencies Meta lists (CN §26); `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN` in Vercel; the app's webhook callback `https://<app>/api/hooks/meta`. Until approval, leads arrive through Zapier (Task 45).

**Verify first:** https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-leadgen/ (the `leadgen` field, the payload, subscribing the app to the Page); https://developers.facebook.com/docs/graph-api/webhooks/getting-started (the `hub.challenge` handshake and the `X-Hub-Signature-256` header, which CN marks unverified); https://developers.facebook.com/documentation/ads-commerce/marketing-api/guides/lead-ads/retrieving (fetching a lead by `leadgen_id`, `field_data`); the long-lived Page token's lifetime; App Review and Business Verification times (CN: †).

**Used by:** trigger `lead.received` (`source: "meta"`) → speed-to-lead; the consent evidence from the form's own consent question when the form has one.

**Files:** Create `src/lib/connectors/meta/{spec,oauth,leads}.ts`, `src/app/api/oauth/meta/callback/route.ts`, `src/app/api/hooks/meta/route.ts`, `tests/integration/mocks/meta.ts`, `tests/integration/connectors-meta.test.ts`. Modify catalog, allow-list.

**Interfaces:** Facebook Login for Business (state as Task 20) → choose Pages → Page tokens in Vault → `POST /{page-id}/subscribed_apps` for `leadgen`; `GET /api/hooks/meta` answers `hub.challenge` only when `hub.verify_token` matches (constant time); `POST` verifies `X-Hub-Signature-256` (HMAC-SHA256 with the app secret) on the raw body, finds the client by `page_id`, fetches the lead with the Page token, maps `field_data` (full name, email, phone) and emits `lead.received` deduped on `leadgen_id`.

**Tests:** `the verify-token handshake echoes the challenge and refuses a wrong token`; `a signed leadgen ping fetches the lead and starts speed-to-lead`; `a bad signature is refused`; `the same leadgen_id twice makes one run`; `an expired Page token marks the connection invalid`.

Commit: `feat(meta): native Lead Ads into speed-to-lead`.

---

### Task 51: CallRail, and the E7 gate

**Renan first:** none for Trifecta; each client (or the agency's CallRail agency account) creates an API key (user-scoped, CN §28).

**Verify first:** https://apidocs.callrail.com/ (auth header, account and company ids, the calls and form-submissions endpoints, the `Request-From` header, limits 1,000 per hour and 10,000 per day); CallRail's webhook docs: the events and whether webhooks are **signed or carry a custom header** (CN §28 †). If they are neither, Trifecta **polls** the API every 5 minutes instead (a key in the URL is not allowed, spec §6).

**Used by:** the timeline shows each tracked call with its marketing source (`activities` type `call`); the contact's `source` comes from CallRail's attribution, so the dashboard's lead sources and the monthly "leads by source" count it; trigger `call.ended` (a call trigger: gate 1 blocks texts) → template `missed_call_task` ("Call back {{contact.first_name}}: missed call from {{event.source}}"; no text, text-back stays blocked); form submissions → `lead.received` (`source: "callrail_form"`) → speed-to-lead.

**Files:** Create `supabase/migrations/<stamp>_calls.sql` (`public.calls`: `contact_id`, `provider`, `provider_call_id`, `direction`, `started_at`, `duration_seconds`, `answered boolean`, `source text`, `outcome text`; `unique (client_id, provider, provider_call_id)`; members select), `src/lib/connectors/callrail/{spec,client,poll}.ts`, `tests/integration/mocks/callrail.ts`, `tests/integration/connectors-callrail.test.ts`. Modify catalog, `src/lib/automation/polls.ts` (or the webhook route, per the finding), `packs/shared/workflows.json`, `TriggerSpec` `call.ended` with `call: true`, the `rls`/`schema` guards.

**Tests:** `a tracked call shows on the timeline with its source`; `a missed call makes a call-back task and never a text`; `a form submission starts speed-to-lead`; `a 429 waits for Retry-After`; `the same call twice is stored once`.

- [ ] After the commit, **run the E7 gate** and record the counts.

Commit: `feat(callrail): tracked calls and forms with their source; missed-call task`.

---

## Phase E8: documents and office

### Task 52: BoldSign e-signature (fills the Proposal Generator's e-sign seam)

**Renan first:** a BoldSign account on the API plan (Enterprise API from $30 a month including 40 envelopes, then $0.75 each [BS1]; webhooks and live production need it) for Trifecta; each client that wants its own contracts signed connects its own BoldSign; a template for Trifecta's service agreement made in BoldSign by Renan.

**Verify first:** https://developers.boldsign.com/ : sending from a template, the signer email, an embedded signing link (for the proposal button), webhook events and their signature header (CN §17 †), the 2,000 requests per hour production limit with 429 and `Retry-After` [BS2 †], and whether creates accept an idempotency key (without one, at most once).

**Used by:** action "Send for e-signature"; triggers "Document signed", "Document declined"; the Proposal's next-step action `{ kind: "sign"; label: "Sign the agreement"; url }` (spec 2026-10-08 §10 names BoldSign first); template `deposit_on_signature` (CW-1.4: `esign.signed` → deposit link → email → move stage); the agency's Contract out stage: `esign.signed` → `move_stage` `sales/won`.

**Files:** Create `src/lib/connectors/esign.ts` (`type EsignProvider = { send(input: { clientId: number; templateRef: string; title: string; signer: { name: string; email: string }; metadata: Record<string, string> }): Promise<{ requestId: string; signUrl: string | null }>; parseWebhook(raw: string, headers: Headers, secret: string, now: number): Promise<EsignEvent[] | null>; download?(requestId: string): Promise<Uint8Array> }`), `src/lib/connectors/boldsign/{spec,client,webhook}.ts`, `src/app/api/hooks/boldsign/route.ts`, `supabase/migrations/<stamp>_esign.sql` (`public.esign_requests`: `contact_id`, `opportunity_id`, `provider`, `provider_request_id`, `title`, `status text check (status in ('sent','viewed','signed','declined','expired'))`, `signed_at`; members select), `tests/integration/mocks/boldsign.ts`, `tests/integration/connectors-boldsign.test.ts`. Modify catalog, `src/lib/proposals/build.ts` (`sign` action), `src/lib/actions/proposals.ts` (`request_signature`), `packs/shared/workflows.json`, `packs/overlays/ai-agency.json`, `tests/e2e/proposals.spec.ts`, guards.

**Tests:** `a send creates one request and BoldSign emails the signer (Trifecta sends no document itself)`; `a signed webhook moves the deal and starts the deposit link`; `a declined webhook ends the run with a task`; `a bad signature is refused`; `a proposal sent with a signature request carries a Sign button`.

Commit: `feat(esign): BoldSign requests, signed and declined triggers, proposal Sign button`.

---

### Task 53: Microsoft 365 (Outlook mail and calendar through Graph), and the E8 gate

**Renan first:** a multitenant app registration in Microsoft Entra; a verified Microsoft AI Cloud Partner Program account tied to it and **publisher verification** (free; "minutes" when the prerequisites are met, CN §11); delegated permissions `Mail.Send`, `Calendars.ReadWrite`, `offline_access`, `User.Read`; redirect `https://<app>/api/oauth/microsoft/callback`; `MS_CLIENT_ID`, `MS_CLIENT_SECRET` in Vercel.

**Verify first:** https://learn.microsoft.com/en-us/graph/permissions-reference (whether `Mail.Send` delegated needs admin consent; CN §11: not seen); https://learn.microsoft.com/en-us/graph/api/user-sendmail (202 with no message id); https://learn.microsoft.com/en-us/graph/delta-query-events (calendar delta); https://learn.microsoft.com/en-us/graph/throttling-limits and the Exchange Online limits (30 messages a minute per mailbox, [M6]).

**Used by:** email provider option `microsoft` for every email template; calendar provider option for reminders and "Create a calendar event".

**Files:** Create `src/lib/connectors/microsoft/{spec,oauth,mail,calendar}.ts`, `src/app/api/oauth/microsoft/callback/route.ts`, `tests/integration/mocks/graph.ts`, `tests/integration/connectors-microsoft.test.ts`. Modify `src/lib/connectors/email.ts` and `calendar.ts` (the `microsoft` options), catalog, polls, allow-list, the Connections card (choose Gmail or Outlook as the client's email provider).

**Tests:** `an Outlook-connected client's email step sends through Graph`; `a calendar delta poll moves an appointment and its reminders`; `a 429 waits for Retry-After`; `a revoked consent marks the connection invalid and holds the step`.

- [ ] After the commit, **run the E8 gate** and record the counts.

Commit: `feat(microsoft): Outlook mail and calendar as provider options`.

---

# Part 2: business systems and other connectors (E9, E10)

Full tasks, same rules as Part 1 ("Connector tasks: what every one of them carries"). Each task: write the failing tests listed → run them (FAIL) → implement → run them plus `npm run typecheck && npm run lint` (PASS) → commit. A phase's last task also runs its gate.

## Phase E9: business systems

### Task 54: QuickBooks Online and QuickBooks Payments

**Renan first:** an Intuit Developer account and app with scopes `com.intuit.quickbooks.accounting` and `com.intuit.quickbooks.payment`, redirect `https://<app>/api/oauth/quickbooks/callback`; production keys after the self-attested questionnaire ([Q1]; review time unverified); `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, and the webhook verifier token `QBO_WEBHOOK_VERIFIER` with the endpoint `https://<app>/api/hooks/quickbooks`. The Builder tier is free with 500,000 metered (CorePlus) calls a month; writes (Core) are unmetered [Q1].

**Verify first:** https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/oauth-2.0 (access token 60 minutes; the refresh token can change every 24–26 hours, so the newest is always stored: CN †); the CloudEvents webhook format and the `intuit-signature` HMAC-SHA256 with the verifier token [Q3]; the `requestid` query parameter for idempotent creates; how an invoice gets an online payment link with QuickBooks Payments (`InvoiceLink`, CN: unverified); rate limits 500 requests per minute per realm, 10 per second per realm and app [Q2].

**Used by:** CW-1.6 "Paid invoices to QuickBooks": `invoice.paid` (any provider) → find-or-create the QuickBooks customer by email → a sales receipt (or invoice plus payment) once, with a nightly reconcile poll for missed events (CN: users reported missed events in 2026 †); a QuickBooks invoice that Trifecta created and that gets paid → `payment_record` → the deal is paid; payment provider `quickbooks` (QuickBooks Payments) for clients who take payments in QuickBooks. "Connect, not replace": Trifecta only creates records and never edits ones it did not create.

**Files:** Create `supabase/migrations/<stamp>_connector_map.sql` (`public.connector_map`: `provider`, `record_type`, `local_id`, `external_id`; `unique (client_id, provider, record_type, local_id)`, `unique (client_id, provider, record_type, external_id)`; members select), `src/lib/connectors/quickbooks/{spec,oauth,books,webhook}.ts`, `src/lib/payments/providers/quickbooks.ts`, `src/app/api/oauth/quickbooks/callback/route.ts`, `src/app/api/hooks/quickbooks/route.ts`, `tests/integration/mocks/quickbooks.ts`, `tests/integration/connectors-quickbooks.test.ts`. Modify catalog, polls, capabilities, `packs/shared/workflows.json` (`paid_invoice_to_books`: trigger `invoice.paid` → `quickbooks.record_sale`), allow-list, guards.

**Tests:** `a paid invoice creates one QuickBooks customer and one sales receipt, even when retried`; `the refresh token is replaced by the newest one each time`; `a signed QuickBooks payment event marks the Trifecta invoice paid and the deal won`; `a bad intuit-signature is refused`; `the nightly reconcile creates what a missed event left out`; `QuickBooks as default provider sends an invoice with its online payment link`.

Commit: `feat(quickbooks): paid invoices into QuickBooks, QuickBooks Payments as a provider`.

---

### Task 55: Jobber

**Renan first:** a Jobber Developer Center app (GraphQL, OAuth); review is needed only above 5 paying Jobber accounts (CN §21 †).

**Verify first:** https://developer.getjobber.com/docs/ : OAuth, the webhook topics (client created, job or visit completed), the webhook HMAC header, the 1-second answer requirement, the query-cost and request limits (10,000 points; 2,500 requests per 5 minutes: CN †).

**Used by:** a Jobber client becomes a contact (fill-only, `connector_map`); a completed Jobber job moves the customer's open deal to the `completed` stage, so the existing stage templates run (payment link on job complete, review request).

**Files:** Create `src/lib/connectors/jobber/{spec,oauth,graphql,webhook}.ts`, `src/lib/connectors/field-service.ts` (`type FieldServiceEvent = { kind: "customer" | "job_completed" | "job_status"; externalCustomerId: string; customer?: { name: string | null; email: string | null; phone: string | null }; externalJobId?: string; status?: string }`; `applyFieldServiceEvent(db, provider, event)`: shared with Housecall Pro and ServiceTitan), `src/app/api/oauth/jobber/callback/route.ts`, `src/app/api/hooks/jobber/route.ts`, `tests/integration/mocks/jobber.ts`, `tests/integration/connectors-jobber.test.ts`. Modify catalog, allow-list.

**Tests:** `a new Jobber client becomes one contact`; `a completed job moves the open deal to Completed and the payment-link template runs`; `the webhook answers within 1 second and the work happens in the tick`; `a bad signature is refused`.

Commit: `feat(jobber): Jobber clients and completed jobs drive the CRM`.

---

### Task 56: Housecall Pro, and the E9 gate

**Renan first:** none for API keys: each client on Housecall Pro's MAX plan makes an API key (My Apps → API Key Management, [HCP1]); OAuth is for verified integration partners only (†), so v1 uses the client's key.

**Verify first:** https://docs.housecallpro.com/ : the authentication header for API keys; the webhook events and how a key-based (non-partner) integration receives them (MAX plan only †); whether webhooks are signed; rate limits (CN: unverified). If webhooks cannot be signed or given a custom header, Trifecta polls jobs and customers every 15 minutes [A].

**Used by:** the same field-service uses as Jobber, through `applyFieldServiceEvent`.

**Files:** Create `src/lib/connectors/housecallpro/{spec,client,poll}.ts` (or a webhook route, per the finding), `tests/integration/mocks/housecallpro.ts`, `tests/integration/connectors-housecallpro.test.ts`. Modify catalog, polls, allow-list.

**Tests:** `a new Housecall Pro customer becomes one contact`; `a completed job moves the open deal to Completed`; `a key that is not on a MAX plan shows "Needs Housecall Pro MAX" on the card`.

- [ ] After the commit, **run the E9 gate** and record the counts.

Commit: `feat(housecallpro): customers and completed jobs from Housecall Pro`.

---

## Phase E10: other connectors businesses need

### Task 57: Retell AI voice (call events)

**Renan first:** a Retell account and API key (`RETELL_API_KEY`); phone numbers come later with the AI receptionist (#3).

**Verify first:** https://docs.retellai.com/features/webhook-overview: events `call_started`, `call_ended`, `call_analyzed`, the `x-retell-signature` scheme with the API key, the 10-second timeout and 3 retries [R2]; the BAA conflict (CN: Enterprise "Custom BAA" vs self-serve) only matters for health clients, which stay excluded.

**Used by:** `calls` rows (`provider 'retell'`) and timeline entries ("AI call, 3 min, booked"); trigger `call.ended` (a call trigger: no texts) with `match {ai: true, outcome}` → template `after_hours_handoff` (CW-2.9, tasks only: an emergency → "Notify the team"; a booking → nothing; anything else → a call-back task).

**Files:** Create `src/lib/connectors/retell/{spec,webhook}.ts`, `src/app/api/hooks/retell/route.ts`, `tests/integration/mocks/retell.ts`, `tests/integration/connectors-retell.test.ts`. Modify catalog, `packs/shared/workflows.json`, allow-list.

**Tests:** `a signed call_analyzed makes one call row, a timeline entry and a call-back task`; `an emergency outcome notifies the team`; `the same call event twice is stored once`; `a bad signature is refused`; `the after-hours template has no text step` (publish check `CALL_TRIGGER_SMS`).

Commit: `feat(retell): AI call events on the timeline and the after-hours hand-off`.

---

### Task 58: Resend as an email provider option

**Renan first:** a Resend account (Pro $20 a month for 50,000 emails and 10 domains [E1]) and `RESEND_API_KEY`; each client adds the DNS records Trifecta shows (SPF, DKIM) at its domain host.

**Verify first:** https://resend.com/docs/api-reference/domains/create-domain and verify-domain (the records and statuses); https://resend.com/docs/api-reference/emails/send-email (an `Idempotency-Key` header, if any: with one, delivery is `idempotent_key`, else at most once); the webhook signing scheme (Resend's webhooks are documented as Svix-signed, which is the Standard Webhooks format: confirm) and the bounce and complaint events; the 10 requests per second limit [E2].

**Used by:** email provider option `resend` ("Send from your own domain") for every email template; a complaint revokes marketing email consent; a bounce marks the message failed.

**Files:** Create `src/lib/connectors/resend/{spec,client,domains,webhook}.ts`, `src/app/api/hooks/resend/route.ts`, `tests/integration/mocks/resend.ts`, `tests/integration/connectors-resend.test.ts`. Modify `src/lib/connectors/email.ts`, catalog, the Connections card (domain setup steps with Copy buttons), allow-list.

**Tests:** `a client's domain moves from pending to verified and then sends from it`; `a complaint revokes marketing email consent and the next marketing email is blocked`; `a bounce marks the message failed`; `a bad webhook signature is refused`.

Commit: `feat(resend): send from the client's own domain; bounces and complaints`.

---

### Task 59: Telnyx as an SMS provider option (not a separate connector)

**Renan first:** a Telnyx account, `TELNYX_API_KEY`; 10DLC brand and campaign through Telnyx for clients that use it (carrier review about 72 business hours, CN †).

**Verify first:** https://developers.telnyx.com/docs/api/v2/overview (Bearer auth; webhooks signed with ed25519: `telnyx-signature-ed25519` and `telnyx-timestamp`); the messaging profile per client; the 10DLC status API (to feed `a2p_status`); the default 50 messages per second (CN †).

**Used by:** `send_sms` when `messaging_settings.sms_provider = 'telnyx'`; inbound texts, STOP and replies exactly as Twilio's (Task 28's `classifyInbound` and `sms_opt_out`); `a2p_status` from Telnyx's campaign status.

**Files:** Create `src/lib/connectors/telnyx/{spec,sms,inbound,a2p}.ts`, `src/app/api/hooks/telnyx/route.ts`, `tests/integration/mocks/telnyx.ts`, `tests/integration/connectors-telnyx.test.ts`. Modify `src/lib/connectors/sms.ts`, polls, the sending-rules form ("Text through: Twilio / Telnyx"), allow-list.

**Tests:** `a client set to Telnyx sends through Telnyx and nothing through Twilio`; `an inbound STOP through Telnyx suppresses the number`; `a bad ed25519 signature is refused`; `the campaign status poll writes a2p_status`.

Commit: `feat(telnyx): Telnyx as the SMS provider option`.

---

### Task 60: Google Ads API reporting

**Renan first:** a Google Ads manager (MCC) account with client accounts linked; a developer token from its API Center (Explorer is automatic; Basic needs brand verification; Standard needs a manual review of about 10 business days, [GA1]); the `adwords` scope added to the Google app.

**Verify first:** https://developers.google.com/google-ads/api/docs/api-policy/access-levels (operations per day per level: Explorer 2,880 is enough for one daily pull per client); https://developers.google.com/google-ads/api/docs/query/overview (GAQL for `metrics.cost_micros`, `metrics.clicks`, `metrics.conversions` by day); the `login-customer-id` header; the class of the `adwords` scope.

**Used by:** the client dashboard cells "Ad spend this month" and "Cost per Google Ads lead" (spend ÷ leads whose source is Google Ads); the HQ tile "Ad spend for clients this month"; the numbers the monthly report (3b) reads from `ad_spend_summary`.

**Files:** Create `supabase/migrations/<stamp>_ad_spend.sql` (`public.ad_spend_daily`: `provider`, `account_ref`, `day date`, `cost_cents`, `clicks`, `conversions`; `unique (client_id, provider, account_ref, day)`; members select; `public.ad_spend_summary(p_client_id, p_from, p_to)`), `src/lib/connectors/googleads/{spec,report}.ts`, `tests/integration/mocks/googleads.ts`, `tests/integration/connectors-googleads.test.ts`. Modify polls (daily), dashboard summary and panels, HQ summary (drop and re-create `agency_hq_summary` with `ad_spend_month_cents`, body from Task 24's migration), guards.

**Tests:** `yesterday's spend lands once per day per account`; `cost per lead divides by leads from Google Ads only`; `an unlinked account marks the connection invalid with "Link this account to your manager account"`; pgTAP for `ad_spend_summary` and the HQ column; e2e `the dashboard shows ad spend this month`.

Commit: `feat(googleads): daily ad spend, cost per lead, HQ ad spend`.

---

### Task 61: Clio Manage

**Renan first:** a Clio developer application (a 7-day trial, then Clio reviews the application; no separate sandbox: CN §24, [CL3]); redirect `https://<app>/api/oauth/clio/callback`; `CLIO_CLIENT_ID`, `CLIO_CLIENT_SECRET`; the data region (US first).

**Verify first:** https://docs.developers.clio.com/api-docs/clio-manage/rate-limits/ (50 per minute per token at peak, `Retry-After`); the webhook models and events, the expiry (3 days default, 31 at most †) and the signing scheme; creating a matter (required fields).

**Used by:** action "Create a matter in Clio" (the law intake hand-off when a consult is retained); trigger "Matter status changed" → the deal moves to the stage an owner mapped for that status; webhook subscriptions renewed by a poll every 2 days [A].

**Files:** Create `src/lib/connectors/clio/{oauth,manage,webhook}.ts`, `src/app/api/oauth/clio/callback/route.ts`, `src/app/api/hooks/clio/route.ts`, `tests/integration/mocks/clio-manage.ts`, `tests/integration/connectors-clio-manage.test.ts`. Modify catalog, polls, the Clio card (status → stage mapping), `packs/overlays/law-firm.json`, allow-list.

**Tests:** `a retained deal creates one Clio matter and stores its id`; `a matter closed in Clio moves the deal to its mapped stage`; `subscriptions are renewed before they expire`; `a 429 waits for Retry-After`.

Commit: `feat(clio): Clio Manage matters from retained deals and back`.

---

### Task 62: ServiceTitan

**Renan first:** ServiceTitan's Marketplace partner program (five stages; connection or revenue-share fees; Silver tier for full docs: CN §19, [SV3]); for the Leads Integration Platform, each client's ServiceTitan admin configures access with ServiceTitan support [SV4]; each tenant admin allows Trifecta's app under API Application Access [SV2].

**Verify first:** https://help.servicetitan.com/docs/leads-integration-platform (`POST /api/integrations/bookings`, client-credentials auth with the app key, the status webhooks: accepted, declined, scheduled, invoiced); https://help.servicetitan.com/docs/default-api-rate-limitsfor-regular-apis-and-reporting-apis (60 per second per app per tenant); the webhook signing scheme.

**Used by:** action "Send the lead to ServiceTitan as a booking" (in a ServiceTitan client's speed-to-lead, after the first reply); trigger "Job status changed" → the deal moves (scheduled → its booked stage; invoiced → `completed`, so the review request runs; payment stays in ServiceTitan).

**Files:** Create `src/lib/connectors/servicetitan/{spec,auth,bookings,webhook}.ts`, `src/app/api/hooks/servicetitan/route.ts`, `tests/integration/mocks/servicetitan.ts`, `tests/integration/connectors-servicetitan.test.ts`. Modify catalog, `applyFieldServiceEvent`, allow-list.

**Tests:** `a lead becomes one ServiceTitan booking, and a lost outcome is unknown, not re-sent`; `an invoiced status moves the deal to Completed and the review request runs`; `a bad signature is refused`.

Commit: `feat(servicetitan): leads booked into ServiceTitan; job status back to the deal`.

---

### Task 63: Xero

**Renan first:** a Xero developer app; the pricing tier by connections (Starter free for 5 connections; prices in AUD from 2026-03-02, [X1]); certification where Xero requires it (Plus and above per [X2]; Starter and Core unverified).

**Verify first:** https://developer.xero.com/documentation/guides/oauth2/overview (scopes `accounting.transactions`, `offline_access`); https://developer.xero.com/documentation/guides/webhooks/overview (intent-to-receive and `x-xero-signature`); rate limits (60 per minute per tenant, 5,000 per day, †); an idempotency header for creates.

**Used by:** CW-1.6 for Xero users: `invoice.paid` → a Xero invoice **and its payment** (GHL syncs no payments to Xero, GP beat 10); a nightly reconcile.

**Files:** Create `src/lib/connectors/xero/{spec,oauth,books,webhook}.ts`, `src/app/api/oauth/xero/callback/route.ts`, `src/app/api/hooks/xero/route.ts`, `tests/integration/mocks/xero.ts`, `tests/integration/connectors-xero.test.ts`. Modify catalog, polls, `packs/shared/workflows.json` (`paid_invoice_to_books` picks the client's accounting connection), allow-list.

**Tests:** `a paid invoice creates one Xero invoice and payment, even when retried`; `the intent-to-receive handshake passes and a bad signature fails`; `the nightly reconcile creates what a missed event left out`.

Commit: `feat(xero): paid invoices and payments into Xero`.

---

### Task 64: DocuSign and Dropbox Sign as e-sign provider options

**Renan first:** DocuSign: a developer account, an integration key, a paid production account and the Go-Live review (the last 20 calls on the key must succeed; "a few minutes, up to three business days" †, [D2]). Dropbox Sign: an API app; non-embedded signature requests with an API key (embedded signing and OAuth need app approval, [DS2] †).

**Verify first:** DocuSign https://developers.docusign.com/docs/esign-rest-api/ (auth: JWT grant or authorization code; envelopes from templates; Connect webhooks with HMAC `X-DocuSign-Signature-1`; 3,000 calls an hour per account †); Dropbox Sign https://developers.hellosign.com/ (signature request from a template with an API key; callbacks with `event_hash`; 100 requests a minute †); whether either accepts an idempotency key.

**Used by:** the same "Send for e-signature" action and "Document signed/declined" triggers as BoldSign (Task 52), for clients who already pay for DocuSign or Dropbox Sign: `EsignProvider` options `docusign` and `dropbox_sign`.

**Files:** Create `src/lib/connectors/docusign/{spec,client,webhook}.ts`, `src/lib/connectors/dropboxsign/{spec,client,webhook}.ts`, `src/app/api/hooks/docusign/route.ts`, `src/app/api/hooks/dropboxsign/route.ts`, `tests/integration/mocks/{docusign,dropboxsign}.ts`, `tests/integration/connectors-esign-options.test.ts`. Modify `src/lib/connectors/esign.ts`, catalog, allow-list.

**Tests (each provider):** `a send creates one request from the template`; `a signed callback moves the deal like BoldSign's`; `a bad signature is refused`.

Commit: `feat(esign): DocuSign and Dropbox Sign as provider options`.

---

### Task 65: Google Drive (`drive.file`)

**Renan first:** add the `drive.file` scope to the Google app (non-sensitive, basic verification only, [G12]).

**Verify first:** https://developers.google.com/workspace/drive/api/guides/api-specific-auth (`drive.file` covers files the app creates); https://developers.google.com/workspace/drive/api/guides/manage-uploads (multipart upload); the quotas [G13].

**Used by:** action "Save the signed document to Google Drive" → template `file_signed_contract` (`esign.signed` → download the PDF from the e-sign provider → save it into the client's "Trifecta contracts" folder, made once and reused through `connector_map`).

**Files:** Create `src/lib/connectors/google/drive.ts`, `tests/integration/connectors-drive.test.ts`. Modify catalog, executors, `packs/shared/workflows.json`, the Google card (Drive checkbox).

**Tests:** `a signed contract PDF is saved once into the client's folder`; `the folder is made once and reused`; `a lost outcome is unknown and not re-uploaded`.

Commit: `feat(drive): signed contracts filed in the client's Google Drive`.

---

### Task 66: Cal.com bookings, and the E10 gate

**Renan first:** none (webhooks need no OAuth; the client adds Trifecta's endpoint and secret in Cal.com).

**Verify first:** https://cal.com/docs/developing/guides/automation/webhooks: `BOOKING_CREATED`, `BOOKING_CANCELLED`, `BOOKING_RESCHEDULED`, the `x-cal-signature-256` HMAC-SHA256 header (hex or base64), the payload fields for the attendee and times.

**Used by:** the booking source option `calcom` → `applyBooking` (Task 48) → appointments → the reminders and no-show templates.

**Files:** Modify `src/lib/automation/webhooks.ts` (a new `auth_mode 'hmac_sha256'` with a configurable header and encoding, and `PRESETS.calcom`), `webhook_endpoints.auth_mode` check (a migration adding the value), `src/app/api/hooks/in/[publicId]/route.ts` (the mode, and booking presets call `applyBooking` instead of the lead mapping); Create `tests/integration/hooks-calcom.test.ts`.

**Tests:** `a signed BOOKING_CREATED makes a contact and an appointment and starts the reminders`; `a reschedule moves the appointment and its reminders`; `a cancel cancels it`; `a bad signature is refused`.

- [ ] After the commit, **run the E10 gate** (the full gate), record the counts, and list in the report every connector that Verify first cut or held (NMI, financing, LawPay, CallRail or Housecall Pro webhooks replaced by polling) with the reason.

Commit: `feat(calcom): Cal.com bookings through a signed webhook preset`.

---

# For Renan: accounts, approvals and keys, in start-now order

Claude never creates these accounts, enters credentials or accepts terms (spec §6; AW). Each item says what to make, where the build needs it, and the documented wait with its basis (CN = `docs/research/agency-ops/connectors.md`; † = search excerpt only; unverified = not on an official page). Longest waits first; everything marked **week 0** starts now.

| # | What Renan does | Needed by | Wait (basis) |
|---|---|---|---|
| 1 | **Google Business Profile API access** (week 0): make sure the profile used for the request is verified and active for 60+ days with a website (if it is newer, that is the first clock), then submit the access request form with the Google Cloud project number. | Task 31 | Profile age 60+ days [B1]; review "within 14 days" † [B2]. Quota is 0 before approval, 300 QPM after [B1]. |
| 2 | **Meta** (week 0, if native Lead Ads matter now): Business Verification, then App Review for `leads_retrieval` and its dependencies, with a screencast. Zapier bridges leads until then. | Task 50 | Verification up to 14 business days †; App Review about 24 h † (CN §26). |
| 3 | **ServiceTitan partner program** (only when a ServiceTitan client is in sight): apply; five onboarding stages with certification; fees by connection or revenue share. | Task 62 | Unverified [SV3]. |
| 4 | **Xero** (only for a Xero client): developer app; certification for Plus and above. | Task 63 | Security assessment about 5 working days, review 5–10 working days † [X4]. |
| 5 | **Google Cloud project and OAuth verification** (week 0, after the hosted go-live): live domain verified in Search Console, privacy and terms pages, a demo video; consent screen with `gmail.send`, `calendar.events`, later `business.manage`, `drive.file` and `adwords`; Renan's own accounts as test users (a few only: an unverified app is capped at 100 users for life). `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. | Tasks 20–23, 31, 60, 65 | Brand 2–3 business days [G7]; sensitive scopes 3–5 [G8] or 10 [G9] business days: plan for 10. |
| 6 | **Google Ads API developer token** from the manager account's API Center (Basic needs brand verification; Standard needs a review). | Task 60 | Standard about 10 business days [GA1]. |
| 7 | **Twilio** (week 0): sign up and upgrade; Trifecta's Primary Customer Profile in Trust Hub; Trifecta's own brand and campaign; a parent API key. `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET` (plus `TWILIO_AUTH_TOKEN` if Task 27's check needs it). Each client's brand and campaign follow through Task 29. | Tasks 27–30 | 3–7 business days, vendor-reported, unverified at Twilio (CN §12; AW): plan 7+. Fees: brand $4.50 or $46, campaign vetting $15, $1.50–$10 a month (CN §12 †). |
| 8 | **Intuit Developer** app with Accounting and Payments scopes; the self-attested questionnaire for production keys. `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_WEBHOOK_VERIFIER`. | Task 54 | Unverified [Q1]. |
| 9 | **Clio** developer account (7-day trial, then Clio reviews the application). `CLIO_CLIENT_ID`, `CLIO_CLIENT_SECRET`. | Task 61 | App Directory review aimed at 2 business days † [CL6]; application review time unverified [CL3]. |
| 10 | **DocuSign** (only for clients who use it): integration key, paid production account, Go-Live review. | Task 64 | "A few minutes, up to three business days" † [D2]. |
| 11 | **Microsoft Entra** multitenant app, Microsoft AI Cloud Partner Program account, publisher verification. `MS_CLIENT_ID`, `MS_CLIENT_SECRET`. | Task 53 | "Minutes" when the prerequisites are met [M4]. |
| 12 | **Stripe**: Trifecta's account (sandbox for development), a restricted key, the `@self` webhook, Connect with the platform profile, the Connect OAuth client id and the `@accounts` webhook. `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_CONNECT_WEBHOOK_SECRET`. | Tasks 25–26 | None documented; platform profile time unverified (CN §7). |
| 13 | **Square** developer application (sandbox first): `SQUARE_APPLICATION_ID`, `SQUARE_APPLICATION_SECRET`, `SQUARE_WEBHOOK_SIGNATURE_KEY`, `SQUARE_WEBHOOK_URL`. **PayPal** developer account. **Authorize.net** sandbox (free). **NMI** sandbox. | Tasks 39–42 | Verified in each task. |
| 14 | **Financing provider** agreement, once Task 43 picks one (or none). | Task 43 | Unknown until Task 43. |
| 15 | **LawPay**: only after counsel answers question 7 below. | Task 44 | Unknown. |
| 16 | **Jobber** Developer Center app (review only above 5 paying accounts †). Housecall Pro needs nothing from Renan (clients on MAX make keys). | Tasks 55–56 | † |
| 17 | No-wait accounts and keys: `ANTHROPIC_API_KEY` (Task 33); Resend account and `RESEND_API_KEY` (Task 58); Retell and `RETELL_API_KEY` (Task 57); Telnyx and `TELNYX_API_KEY` (Task 59); BoldSign API plan ($30 a month minimum including 40 envelopes [BS1]) (Task 52); `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN` (Task 50). Clients bring their own Slack webhook URLs, Calendly tokens, CallRail keys, Clio Grow tokens and Cal.com settings. | as listed | None. |
| 18 | Platform secrets: `LINK_TOKEN_SECRET` (Task 21); Vault `engine_url` = `https://<app>/api/engine` (Task 10; `worker_secret` exists); at go-live, read the pg_cron and Postgres versions for the 30-second tick (Task 10), and add Vercel Firewall rate limits on `/api/hooks/*`, `/u/*`, `/r/*`, `/e/*`, `/pay/*`. | Tasks 10, 21, 36, 41 | None. |

## Questions for Renan's lawyer

The five from the spec (§15.12), then the ones this plan adds. Each blocks only what it names; until answered, the engine applies the strict default shown.
1. **Missed-call text-back:** what consent basis allows a text to someone who called and was not answered? (Default: blocked everywhere; gate 1 and the publish check.)
2. **Review requests and estimate follow-ups:** marketing or informational? (Default: marketing, so a grant is required.)
3. **The quiet window:** Mon–Sat 9:00–20:00 and Sun 12:00–20:00 in the contact's zone, and 12:00–20:00 ET (Sun 15:00–20:00 ET) when the zone is unknown: enough for every state? (Default: as stated.)
4. **Oklahoma holidays:** which holidays bar solicitation texts, and should they become closed days for Oklahoma contacts? (Default: none added; owners can add closed days.)
5. **Night texts to web-form leads** in FL, OK, MD, NJ and TX: may an immediate reply go out at night? (Default: held to the open slot; email goes at once.)
6. **Surcharging (passing card fees to customers):** may a client add a processing charge, by state and card network, and what about debit cards and disclosures? (Default: nothing ships; `GHL-PARITY.md` M23 is SKIP; Task 34 only reserves a column fixed at 0.)
7. **Law trust accounts with LawPay (ROADMAP G3):** may Trifecta create invoices paid into trust, show trust balances, or trigger refunds from trust, and how must trust and operating stay apart? (Default: LawPay held; Task 44 does nothing until answered.)
8. **Consumer financing messages:** the approved wording for "apply for financing" texts and emails under Reg Z and fair-lending rules, and Trifecta's role as the software in the lender's chain. (Default: no financing message ships without approved wording.)
9. **AI voice (Retell):** the disclosure line and all-party recording consent by state for AI-answered calls (CH §4, §5). (Default: calls produce tasks only; no texts follow a call.)
10. **Lead-form consent:** does a Meta or Google lead form's consent cover a text reply, or only email until the lead opts in to texts? (Default: email only unless the form carries a separate SMS consent question that the mapping records.)
11. **Opt-out handling:** is the plain-language opt-out phrase list (Task 28) and one confirmation within 5 minutes enough, and must STOP on texts also stop email? (Default: SMS only; the "revoke all channels" switch stays built and off until the FCC date, CH §3.)

---

## Decisions this plan makes where the spec is open

- **Where each gate runs.** Gates 1–7 run in SQL inside `engine_begin`, in the same transaction as the message insert and under the per-contact advisory lock (a separate gate call would let two workflows pass a cap together). Gate 8 (content) runs in TypeScript on the rendered text just before `engine_begin`. The quiet-window and closed-day arithmetic exists once, in SQL, so its DST, unknown-zone, Sunday and 907/808 cases are pgTAP tests (spec §13 lists them as unit tests).
- **The pack "never" lists** are AI guardrails (Task 33), not a text filter: they are instructions ("Write or gate reviews"), not phrases. The content gate checks what can be checked: card numbers, Reg Z terms in marketing, revenue promises. The five card-number lines become exactly "Never take card numbers; send a payment link instead" (spec §14.10).
- **Engine functions beyond the spec's list:** `engine_hold`, `engine_stop`, `engine_event_add`, `engine_fire_schedules`, `engine_contact_matches`, `engine_connection_restored`, `engine_closed_until`, `engine_claim_polls`, `engine_poll_done`, `message_begin`, `message_finish`; `engine_match_events` is the spec's `engine_claim_events`.
- **Private tables.** `automation_events`, `sms_suppressions` and `oauth_states` live in schema `private` (spec: "None" for users; the guards require every public table to have a select policy). `enrollment_events` partitions also live in `private`, with a default partition; the catalog guards now include partitioned tables; the engine role cannot update or delete history either.
- **Runs.** A failed run counts as live, so no second run starts while a dead letter waits. Turning a workflow off pauses its active runs (`WORKFLOW_OFF`); turning it on resumes them. A rejected approval exits the run (`REJECTED`).
- **Imports start no runs** (`engine.bulk`, set by `import_contacts`); a contact made by webhook intake has `imported_at` cleared, so it counts as a lead.
- **Opted-out contacts** get no task for a blocked text (they asked not to be texted); an SMS step's email fallback still runs through its own gate. An unknown zone with a 907 or 808 number holds 24 h with one "Set this contact's time zone" task.
- **Matching.** Trigger params match an event's `payload.match` by jsonb containment; stage events carry `stage_kind`, so a shared template can say "any won stage". Definitions name pipelines, stages and fields by key; `create_deal` without keys uses the first pipeline and stage. Events can carry `payload.vars`, copied into the run at start for `{{event.<name>}}`.
- **Leads.** Endpoints marked as a lead source emit `lead.received`; every lead connector (webhook, Google Ads, Meta, CallRail forms, Zapier) feeds the one speed-to-lead template.
- **Universal templates** live once in `packs/shared/workflows.json`, inherited by every base (the spec's "Base packs carry the universal templates"); overlays still replace by key. Installed templates carry `needs '{}'`; the list computes Needs live, and the next publish stores them for HQ.
- **`owner.name`** resolves from the member's display name (display only, never authorization); empty means `MISSING_VALUE`.
- **The Business Profile review goal** matches a review to a review-request run by the contact's full name (reviews carry no email); otherwise the tracked link click ends the run.
- **Payments.** `invoices` uses `provider` + `provider_invoice_id` instead of `stripe_invoice_id`; a `payments` table and `payment_settings.default_provider` (default Manual) are added; a payment that fully pays an invoice wins its open deal and sets the deal value to the net paid; a late fee is its own small invoice. Surcharging is reserved (a column fixed at 0) and never built (M23 SKIP). NMI is cut if it has no provider-hosted page; the financing task is cut if no provider has a public API; LawPay waits for counsel.
- **Agency links.** `agencies.alert_client_id` names the agency's own client in Trifecta (alerts, dunning, A2P step); `client_billing.billing_contact_id` and `onboarding_opportunity_id` tie a billed client to its contact and onboarding deal there.
- **AI.** A classify label becomes the tag `ai_<label>`, so branches use the existing segment grammar. The monthly AI cap defaults to $20 a client [A]. Whether `fallbacks` can ride on `messages.parse` is a Verify first item.
- **Polling instead of webhooks** for CallRail and Housecall Pro if their webhooks cannot be authenticated without a key in the URL (spec §6 forbids that).
- **Retention.** `messages` older than 13 months are deleted; the timeline keeps the message id only and shows "Message older than 13 months".
- **Tick cadence** follows the pg_cron version (1.5+ → 30 seconds), checked at go-live.

## Notes for the GHL parity pack (1a)

- Ruling 53 is used here; the parity ledger's next ruling takes 54.
- When trash lands (parity Task 21), add `deleted_at is null` to `engine_match_events`, `engine_claim`, `payment_record` and `agency_hq_summary`'s new CTEs, and end a trashed contact's runs (spec §11).
- The new client tables join `access.test.sql` with fixture rows: `workflows`, `workflow_versions`, `enrollments`, `step_runs`, `enrollment_events`, `client_closed_days`, `messages`, `connections`, `messaging_settings`, `webhook_endpoints`, `appointments`, `payment_settings`, `invoices`, `payments`, `coupons`, `coupon_redemptions`, `payment_schedules`, `recurring_invoices`, `subscriptions`, `reviews`, `ai_usage`, `a2p_registrations`, `calls`, `esign_requests`, `connector_map`, `ad_spend_daily`.
- `agency_hq_summary` is re-created by Tasks 16, 24 and 60; each copies the previous body exactly.

## Self-review

- **Spec coverage:**
  - §2 scope → engine Tasks 1–10; gates Task 5 (+8, 28); connectors Tasks 11–12, 20–33; templates Tasks 17, 23, 26, 30, 33; AI seam Task 33; UI Tasks 13–16.
  - §3 model: definition, triggers, steps, waits, goals, re-entry → Tasks 1, 6, 9; versions and drafts → Tasks 4, 13; publish checks and placeholders → Task 2; limits → Task 1.
  - §4 execution: events → 6; tick and lease → 6, 9, 10; kick → 10, 11; idempotent steps → 7, 9; concurrency → 6, 7; errors and dead letters → 8, 9, 4; loop guards → 6, 7, 9; audit and retention → 3, 10.
  - §5 gates → 5, 8, 9, 28, 38; revocation → 28.
  - §6 connectors → 11, 12, 20–22, 25–29, 31; one error helper → 8.
  - §7 templates → 17 (speed to lead, agency), 23 (reminders, review, digest), 26 (invoice chaser, payment link), 25 (agency dunning), 30 (SMS paths), 29 (agency A2P).
  - §8 AI → 32, 33. §9 UI → 13–16, 21, 24, 32. §10 data → 3–7, 11, 22, 24. §11 security → Global Constraints, 10, 11, 12, 20, 21. §12 costs → Verify first in 27, 33, processor tasks. §13 tests → each task; demo → 19. §14 → "Decisions" and Tasks 6, 17, 23, 29. §15 decisions 1–12 → Tasks 4/13 (1), 33 (2), 5 (3, 11), 3/15 (4), 10 (5), 13 (6), 17 (7), 21 (8), 31 (9), 19 (10), "For Renan" (12).
  - Scope additions: E6–E10 → 45–66; the usefulness rule → "Connector value", each task's Used by and its test, the cut list; payment processors → 24, 26, 34–44, 54; GHL items → closed days 3/5/9/15, auto-save 13, describe-it 18, registry 1 (+ every connector), usability lines on every screen task; GHL payments match/beat → 24, 34–38 (surcharging reserved only).
- **Step scan:** every test step names its tests and key assertions; every code step names files, signatures and values; no TBD. Connector tasks in Parts 1 and 2 share one stated step pattern instead of repeating it.
- **Names checked across tasks:** `parseDefinition(raw, mode)`, `publishErrors`, `PublishError`, `ActionSpec.fields`, `TriggerSpec.call`/`vars`, `actionSpec`, `triggerSpec`, `listActions`, `CONNECTOR_KEYS`, `CONNECTOR_CARDS`, `GOAL_EVENTS`, `renderText`, `PlaceholderContext`, `neededConnectors`, `workflowNeeds`, `ProviderError`, `classify`, `retryDelayMs`, `providerFetch`, `contentCheck`, `runEngine`, `EngineDeps`, `Providers`, `runStep`, `executorFor`, `kickEngine`, `liveProviders`, `verifyStandardWebhook`, `signStandardWebhook`, `mapPayload`, `PRESETS`, `safePost`, `isBlockedAddress`, `linkToken`, `readLinkToken`, `EmailSender`, `SmsSender`, `CalendarProvider`, `PaymentProvider`, `PaymentEvent`, `CAPABILITIES`, `EsignProvider`, `BookingEvent`, `applyBooking`, `FieldServiceEvent`, `applyFieldServiceEvent`, `runAiStep`; SQL `engine_*`, `send_gate`, `send_gate_preview`, `workflow_*`, `enrollment_*`, `webhook_endpoint_*`, `connection_secret_*`, `oauth_state_*`, `payment_record`, `payment_record_manual`, `payment_summary`, `message_begin`/`message_finish`, `sms_opt_out`/`sms_opt_in`, `a2p_status_set`, `enrollment_approve`, `ai_usage_add`.
- **Existing tests this plan changes on purpose:** `rls.test.sql` and `schema.test.sql` guards (Tasks 3, 5, 11, 22, 24 and every new table); `proxy-matcher.test.ts` (Tasks 10, 36, 41); `design.spec.ts:303` and `:423` (Tasks 13, 15); `agency_hq_summary.test.sql`, `hq_scale.test.sql`, `tests/unit/hq/*` (Tasks 16, 24, 60); `apply_pack.test.sql` and `tests/unit/packs/*` (Task 17 on); `demo-data.test.ts` (Task 19); `proposals` tests (Tasks 25, 52).
- **Proportion:** the plan gives signatures, rules, values and tests; bodies are left to the implementers except the SQL step lists and gate order, whose order is the behaviour.
