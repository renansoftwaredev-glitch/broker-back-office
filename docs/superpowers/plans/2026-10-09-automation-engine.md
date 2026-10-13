# Automation Engine and Connectors (sub-project 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Trifecta's workflow engine (versioned workflows, a lease-based tick inside Postgres, idempotent steps, retries, dead letters, loop guards, an audit log, compliance gates at send time) and the connectors that give it real work to do: signed webhooks, Gmail and Google Calendar, Stripe and a payment-provider seam with more processors, Twilio SMS with A2P, texting through the client's connected GoHighLevel account (the only SMS route for funding and credit clients, status messages only), Google Business Profile, a basic AI step, and the E6–E10 connector groups, each wired to a trigger, an action, a template or a number on a screen.

**Architecture:** Postgres is the record and the executor, on the sync worker's pattern: pg_cron calls `POST /api/engine` every minute; the route claims due runs with a 120 s lease and walks one node per claim. Internal steps commit in one service-role RPC (`engine_apply`), so they happen exactly once; external steps are `engine_begin` → provider call → `engine_finish`, and a lost outcome is handled by delivery class (messages are never re-sent automatically). Every customer message passes `private.send_gate` inside `engine_begin`, under a per-contact advisory lock. Connectors plug into one registry (`src/lib/automation/catalog.ts`): each one declares its triggers and actions, and the builder, the publish checks and the executor read the registry, never a hard-coded list. All service-role access goes through `scopedDb`.

**Tech Stack:** Next.js 16.4 App Router, React 19.3, TypeScript strict, Tailwind 4.3 (shadcn/base-ui), Supabase Postgres with RLS, pg_cron, pg_net, Vault, zod 4.6, Vitest 5 (`npm test`, `npm run test:int`), Playwright 1.64, pgTAP. New dependencies, each added by the task that first needs it, with `--save-exact`: `stripe` (Task 25) and `@anthropic-ai/sdk` (Task 33). Every other provider is called with `fetch`.

**Spec:** `docs/superpowers/specs/2026-10-09-automation-engine-design.md` is the authority, including its final sections ("Renan's answers (2026-10-09)", which approves every recommended default, and the four 2026-10-09 scope additions: more connectors, "every connector must be useful", payment processors, texting through the connected GHL account). Two earlier plans are consumed, not repeated: Team & roles (`docs/superpowers/plans/2026-10-08-ghl-parity-pack.md` Tasks 19, 20, 24) and the Funding and Credit Pack (`docs/superpowers/plans/2026-10-09-funding-credit-pack.md`, "F"). Later instructions from Renan on 2026-10-09 (GHL screens in `docs/research/agency-ops/ghl-seen-in-app.md`; payments match and beat lists in `docs/research/agency-ops/ghl-payments-and-integrations.md`) are folded in below and listed under "Amendments". The rulings in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` are binding. `AGENTS.md` applies: this Next.js differs from training data. The plan relies on these docs in `node_modules/next/dist/docs/01-app/`, read for it:
- `03-api-reference/03-file-conventions/route.md`: Route Handlers; `request.text()` gives the raw body (needed before any signature check); a `POST` handler is never cached; dynamic segments arrive as a Promise in `params`.
- `03-api-reference/04-functions/after.md`: `after(callback)` runs after the response, inside the route's `maxDuration`, even when the handler threw. It is the kick (§4.2).
- `03-api-reference/03-file-conventions/02-route-segment-config/maxDuration.md`: `export const maxDuration = 60` on the engine route; for Server Actions it is set on the page.
- `03-api-reference/03-file-conventions/proxy.md` § Matcher: excluded paths skip the session gate; Server Functions are POSTs to their page route.
- `02-guides/server-actions.md` and `02-guides/caching-without-cache-components.md`: actions run one at a time per client; ruling 4 keeps Cache Components off, so every page renders per request.

**Execution:** subagent-driven. Tasks run strictly in this order, one at a time, in one worktree: **1–18, 67, 68, 73–80, 19–22, 81, 23–26, 69, 27–29, 70, 82, 58, 30, 83, 31–33, 71, 34–38, 72, 39–57, 59–66** (Tasks 67–72 were added on 2026-10-09, Tasks 73–82 on 2026-10-10, and Task 83 with the provider amendments of 2026-10-10, which also moved Task 58 into E4; they keep the older numbers stable, and each sits in the document where it runs). The engine runs beside the funding checkout (EN6): this worktree has its own local Supabase stack (`project_id` and ports from the temporary commit `dca4a38` "chore(local): engine worktree ports", reverted before the engine merges) and its own app, mock and Mailpit addresses from `.env.local` (`APP_URL`, `PORT`, `GHL_MOCK_PORT`, `MAILPIT_URL`; `tests/e2e/app-url.ts` exports `APP_URL` and `GHL_MOCK_PORT`, commit `7312fea`). A task may reset **this worktree's** stack only; it never touches the funding checkout, its stack, its ports (3000, 4599, 543xx) or its `.env.local`, and no test or doc in this plan names a literal port. A manual `npm run dev` here is `npm run dev -- -p 3100` (Next does not read `PORT` from `.env` files; EN9). Each phase ends with its own full gate, run in this worktree; a timing failure under shared CPU is shown to be timing (trace) before it is called a flake.

**Amendments (2026-10-09), folded into the task text so each brief carries them:**
- A1 Scope: connector phases E6–E10 after E5 (spec "Scope addition: more connectors"), plus a payments phase P after E5 (spec "Scope addition: payment processors"; Renan's order Stripe, Square, PayPal, Authorize.net, NMI, QuickBooks Payments, LawPay held, one financing provider; manual and offline payments; one default provider per client; no Razorpay, Adyen or Mercado Pago).
- A2 Rule: every connector is useful (spec "Rule"): each connector task has a **Used by** block and a test proving that use end to end; the cut list is below.
- A3 GHL-informed items: a per-client closed-days calendar read by the gate (Task 5) with optional per-workflow pause (Task 9); builder auto-save (Task 13); the describe-it seam (Task 18); the connector registry (Task 1); a usability acceptance line on every new screen.
- A4 GHL payments "match" list (invoices with late fees, tips, installments, deposits and reminders; recurring invoices; estimates; payment links; text-to-pay; coupons; refunds; taxes; triggers and actions for each) and "beat" list (subscription reminders, a Cancel Subscription action, failed-payment retry for every provider), in Phase P. Processing charges and fees by payment method (surcharging) are **not built**: `docs/product/GHL-PARITY.md` row M23 is SKIP for legal risk until counsel confirms; Task 34 only reserves a column fixed at 0, and the question is on the lawyer list. Every fee or limit keeps its basis tag from that file; nothing it marks unverified is built on before its Verify first step.
- A5 GHL texting (spec "Scope addition: texting through the connected GHL account"; Renan 2026-10-09): Trifecta is A2P-approved on GoHighLevel, and Twilio rejects credit-repair and loan content, so texts can go through the client's existing GHL connection and Vault token (`ghl_connections`, `ghl_token_<client id>`) as SMS provider `ghl` behind the send gate (Task 70). For clients on the `funding` and `credit-repair` packs, texts are status-only: GHL only, transactional, one of F's four content classes, to a contact who has a deal (gate 2a, Task 5; F rule 14).
- A6 GHL parity "#4" rows: every `docs/product/GHL-PARITY.md` row owned by #4 and marked TAKE is mapped in "GHL parity rows owned by #4" below, with GHL's documented behaviour, its source, the owning task and the same-or-better tests. New tasks: 67 (custom objects spec), 68 (round-robin assignment), 69 (connect invite links), 71 (lead scoring); the rest are folded into existing tasks. Closed days (H7) and Authorize.net/NMI (M2) were already in and are confirmed.
- A7 Stripe hidden for credit repair **and funding** (EN3): Stripe prohibits credit repair (F spec §10) and its stance on loan brokers is not researched, so a `credit-repair` or `funding` client is offered only `manual` and `CREDIT_REPAIR_PROVIDERS` (`authorize_net`, `nmi`; made by Task 24 in `src/lib/funding/thresholds.ts`, EF3), never Stripe. Credit repair is on hold (EN7, F ruling FR55): a credit-repair client gets **no invoice at all** until credit repair resumes (`PY002` refuses every one; Tasks 24, 26, 38, 41).
- A8 Cross-plan carries: Team & roles and F Tasks 1–29 are already in the base commit (EN5: `feat/automation-engine` starts from `0c332b0` plus `1bebacf`); F's Task 35 and final-review fixes arrive by merging `main` after F merges. The engine consumes Team & roles' roles, assignments, `require_client_*` helpers, `audit_log`, `CODE_MESSAGES` and test helpers, and F's `queueClientMessage` seam, content classes, `claimProblems`/`TOOL_WORDS` and `CREDIT_REPAIR_PROVIDERS`; it creates none of them (Global Constraints; Tasks 5, 8, 33, 72).

## Amendments 2026-10-10

Renan (2026-10-10): the owner and his clients must be able to build their own automations, working as well as GoHighLevel's or better; copy how it works, never GHL's branding or wording. Sources: `docs/research/ghl/builder-observed.md` (GHL's builder seen live, read only, 2026-10-10; no URLs, cited as "seen live") and `docs/research/ghl/builder-gaps.md` (help center and ideas board; HC = `https://help.gohighlevel.com/support/solutions/articles/`, IDEAS = `https://ideas.gohighlevel.com/`). For B1–B14, this instruction and those files are the authority where they go past the engine spec; spec §2's out-line "A/B split and drip batches" is overridden by B4 and B12. Database changes are folded into the task that creates the table or function (Tasks 3, 4, 6, 7), so no later migration rewrites a function body; each new task (73–82) carries the logic, the screens and the end-to-end tests. Every new screen carries a usability line, and nothing a client sees names a tool or AI.

- B1 Ruling: **in scope now:** several triggers per workflow, any one of them starts it (1–10 [A], at most one schedule); each trigger has an id, and a run records which one started it (Tasks 1, 2, 3, 4, 5, 6, 13, 14, 17, 18) — GHL lets any number of triggers start one workflow, joined by OR, and copies a trigger with its filters (https://help.gohighlevel.com/support/solutions/articles/155000002292-what-are-workflow-triggers-complete-list- ; https://help.gohighlevel.com/support/solutions/articles/155000005370-copy-or-delete-triggers-in-workflows ; seen live, "Builder screen"); with one trigger an owner copies a workflow once per lead source (builder-gaps.md (b) 4) — cost if wrong: none worth counting, since the definition changes before any code exists; changing it after templates ship would mean migrating every stored definition.
- B2 Ruling: **in scope now:** branch conditions on contact, deal, appointment and invoice fields and on the trigger that started the run, in sets of AND-joined conditions where any set may match (OR), up to 10 sets of 20 conditions, the limits of parity filter v2 (Task 73; appointment fields Task 22, invoice fields Task 24, score Task 71) — GHL's If/Else has field, operator and value rows grouped with AND/OR, several named branches and a fixed "none" branch, and "workflow trigger is / is not" is a condition (https://help.gohighlevel.com/support/solutions/articles/155000002471-workflow-action-if-else ; seen live, "If/else"); the plan had contact fields and AND only, the first-ranked miss in builder-gaps.md (b) 1 — cost if wrong: a second condition evaluator (TypeScript) beside `contacts_in_segment` could drift; Task 73 pins the two together with an agreement test.
- B3 Ruling: **in scope now:** all eight wait types: until a reply (event `message.replied`), a set time (duration), a date (until), a recurring day and time (new, Task 74), a time around an appointment or invoice (record), a team reply (new event `team.replied`, Task 38), a contact action (events `link.clicked`, `payment.received`, `appointment.booked`; email opens are not tracked, Task 71), until conditions are met (new, Task 74); GHL's per-wait "advance window" is covered by the workflow send window (B7) — GHL's wait step offers these eight (seen live, "Wait types"; https://help.gohighlevel.com/support/solutions/articles/155000002470-workflow-action-wait ; the recurring wait shipped after 273 votes, https://ideas.gohighlevel.com/automations/p/set-wait-step-to-a-specific-day) — cost if wrong: hourly re-checks of condition waits add claim load; they write no history rows and wake early on any event for the contact (Tasks 6, 7).
- B4 Ruling: **in scope now, contacts only:** add many contacts to a workflow now, at a set time, or in batches at an interval, from a saved list, a filter or chosen ids, up to 10,000 [A] per add, after a preview of who is already in it and who has not agreed to marketing messages; owners and admins only (Task 77; queue columns in Tasks 3 and 6); adding deals in bulk is **later** (ROADMAP row 4c, with the parity deal bulk bar, 1a Task 34) — GHL adds filtered contacts to a published workflow now, at a set time or in drip batches (https://help.gohighlevel.com/support/solutions/articles/155000007595-how-to-add-contacts-in-bulk-to-a-workflow); GHL-PARITY row H9 asks for the preview — cost if wrong: one add can reach 10,000 people, so it is limited to owners and admins and every message still passes the send gate.
- B5 Ruling: **in scope now:** a template gallery any time after a client exists: search, category, preview in sentences, and "Add to this client", which makes an Off draft for review (Task 80) — GHL's library browses by category with search and preview and copies the flow into the editor (https://help.gohighlevel.com/support/solutions/articles/155000005613-template-library-for-workflows ; https://help.gohighlevel.com/support/solutions/articles/155000004871-workflows-landing-page); ours installed templates only when a client was created (Task 17; builder-gaps.md (b) 3) — cost if wrong: small; it reuses the pack templates and Task 18's `createDraftWorkflow`.
- B6 Ruling: **in scope now:** team alerts in the app, by text to members who added their own number and switched texts on, and to the deal's or contact's assigned person, beside Task 21's task and email (Task 82); roles beyond owner and admin, and teams, wait for teams (#1e, GHL-PARITY row O8); WhatsApp is not offered (no WhatsApp connector) — GHL alerts staff by email, in-app, SMS or WhatsApp, to all users, named users, the assigned user, roles or teams, de-duplicated and rate-limited (https://help.gohighlevel.com/support/solutions/articles/155000003202-workflow-action-internal-notification); builder-gaps.md (b) 5 ranks it fifth — cost if wrong: a staff alert text sent under a client's A2P campaign; Task 82 verifies the campaign use case first, ships the text channel hidden if it does not fit, and lawyer question 14 asks about consent and hours.
- B7 Ruling: **in scope now, except "mark as read" (later):** re-entry (already Task 1: never, after the last run ends, queue one), one run per deal (already: subject `opportunity` with one live run per subject, Tasks 1, 3), stop on response (already `stop_on_reply`), time zone (contact's or business's, Task 74), a send window by weekday and hours (Task 81), a default from-name and reply-to address for email (Task 81; each client texts from one number, Tasks 27, 70, so there is no per-workflow number); "mark as read" waits for the inbox (#3; ROADMAP row 4c) — GHL's per-workflow settings hold these (https://help.gohighlevel.com/support/solutions/articles/48001239875-workflow-settings-overview ; seen live, "Settings tab") — cost if wrong: none for "mark as read", which has nothing to mark until #3 builds the inbox.
- B8 Ruling: **in scope now:** run history and step logs are kept 13 months (Task 10, Decision 5), with "Why it started", "Next step at", a contact search that keeps names out of the URL, and a per-step log with step and result filters (Task 14; "Added in bulk", Task 77) — GHL keeps enrollment history and execution logs 60 days (seen live, "Enrollment history tab", "Execution logs tab") and filters logs over at most 30 days (https://help.gohighlevel.com/support/solutions/articles/155000003992-workflows-improved-execution-logs-enrollment-history) — cost if wrong: 13 months of events, already planned as monthly partitions.
- B9 Ruling: **folders, Needs attention and Deleted in scope now; smart lists not needed:** one level of folders, a "Needs attention" filter (failed runs, or something to connect while on), and delete with restore for 90 days, then a purge that keeps run history (Tasks 3, 4, 78); smart lists are not built because the list's filters (search, status, folder, trigger) live in the URL, which holds no contact data, so a bookmark is a saved view — GHL has nested folders, filters with smart lists, a "Needs review" tab with a count (its rule was not documented in the research) and a Deleted tab whose workflows admins restore for 90 days (https://help.gohighlevel.com/support/solutions/articles/155000001684-workflows-nested-folders ; https://help.gohighlevel.com/support/solutions/articles/155000003974-workflows-advanced-filters-smart-list ; https://ideas.gohighlevel.com/changelog/restore-deleted-workflows ; seen live, "Workflows list page") — cost if wrong: an agency with many workflows per client may want nested folders and shared saved views; both fit on the same columns later.
- B10 Ruling: **in scope now:** trigger "Deal has not moved" for N days (1–365) in a pipeline or stage, from an hourly sweep over a stage clock members cannot change (Task 79) — GHL's opportunity triggers include stale opportunities, no movement for X days (seen live, "Trigger picker") — cost if wrong: one hourly indexed query over open deals.
- B11 Ruling: **math in scope now; formatters not needed:** "Calculate a value" adds, subtracts, multiplies or divides a number or money field, or adds or subtracts days, months or years on a date field, and saves the result into a field (Task 76); text, number, date and array formatters are not built, because placeholders already print dates in the client's zone (`appointment.when`, Task 2) and no template needs another format — GHL has a math step, one operation at a time (https://help.gohighlevel.com/support/solutions/articles/155000003356-workflow-action-math-operation), and formatter steps (seen live, "Internal (logic)") — cost if wrong: an owner who wants a value reformatted in a message waits for a formatter step; small.
- B12 Ruling: **in scope now:** A/B split into 2–5 paths whose shares add up to 100; a contact always takes the same path; counts per path on the card (Task 75) — GHL's split works this way (https://help.gohighlevel.com/support/solutions/articles/155000003304-workflow-action-split) — cost if wrong: one more node type in the schema, the executor and the test run.
- B13 Ruling: **in scope now:** "Add to another workflow" and "Remove from a workflow" (one named workflow, or all others) for the run's contact; adding goes through the target's re-entry rule and the loop guards (Tasks 7, 76) — GHL has add-to-workflow and remove-from-workflow actions (https://help.gohighlevel.com/support/solutions/articles/155000002553-workflow-action-remove-from-workflow ; seen live, "Internal (logic)") — cost if wrong: two workflows feeding each other; the self-trigger guard and the 10-runs-a-day guard (Task 6) stop them.
- B14 Ruling: **in scope as planned; custom requests later:** inbound and outbound webhooks are Tasks 11 and 12 (signed both ways, deduplicated, SSRF-guarded); other methods (GET, PUT, DELETE), custom auth headers and a saved response for later steps are **later** (ROADMAP row 4c) because the spec's outbound rule stores the status only (§11, Global Constraints) — GHL's custom webhook has those options and is billed per run (https://help.gohighlevel.com/support/solutions/articles/155000003305-workflow-action-custom-webhook ; https://help.gohighlevel.com/support/solutions/articles/155000005678-how-to-enable-and-rebill-premium-features-for-workflows) — cost if wrong: an owner whose target needs a bearer header puts Zapier, Make or n8n in between (Task 45) until the custom request step lands.

Found while amending, fixed in Task 6: a `manual` event now names its workflow (`payload.match.workflow_id`). Manual triggers have empty params, so containment alone would have started every enabled manual workflow of the client for one "Start a workflow" click.

Not in this amendment (in builder-gaps.md, not asked for on 2026-10-10): undo and redo, switching one step off, copying steps between workflows, find and replace, trigger match statistics, moving a run to a chosen step, copying a workflow to another client, delivery statistics on message steps, CSV export of the run log.

## Amendments 2026-10-10 (preflight)

Source: `.superpowers/sdd/2026-10-09-automation-engine/preflight.md` (EF1–EF47) and the rulings EN5–EN16 in that folder's `progress.md`. Each item is folded into the task text it affects; this list is the index.

- EF1 Staff refused by `require_client_admin` get `CR007` (ADMIN_ONLY), not `CR006` (the lost-reason code): Global Constraints, Tasks 4, 11, 13, 20, 24, 69, 70, 77, 78, Decisions.
- EF2 Credit repair on hold (EN7): no `credit_repair_charges`, no `invoices.charge_id`; `PY002` refuses every credit-repair invoice: A7, Tasks 24, 38, 41, Decisions.
- EF3 `CREDIT_REPAIR_PROVIDERS` is created by Task 24 in `src/lib/funding/thresholds.ts`; F's Task 31 consumes it when credit repair resumes.
- EF4 Stripe blocked and hidden for `funding` too (EN3): `PY001`, `paymentProvidersFor`, `hiddenForPacks`, the connections trigger: Tasks 24, 26.
- EF5 `payment_record` never moves a funding-pipeline deal to won nor changes its value (`CR024` would roll the payment back): Task 24.
- EF6 Database refusals inside effects (`23503`, `23514`, `EN001`, `CR020`, `CR021`, `CR024`, `CR033`) become permanent step failures with their code: Global Constraints, Tasks 7, 9; `owner_assign` and Task 68 use `private.client_ids_of`.
- EF7 F's copy rules check authored text: `clientCopyProblem` before `renderText` (Tasks 8, 9, 38); F's templates use `messageProblems`; `queueClientMessage` keeps subject-only `fill` (Task 72).
- EF8 Task 72 has a live use (EN11).
- EF9 Stored message bodies are redacted by one trigger on `messages` (EN4, EN14): Task 5.
- EF10 pgTAP fixture clients are back-dated before a `settings.*` audit row is asserted: Global Constraints, Tasks 3, 5.
- EF11 Guard edits follow today's test files (full-string grant branches, `relkind in ('r','p')`, six fixture users, `admin_only()` appended): Global Constraints, Tasks 3, 5, 11, 24, 69, 71, 72, 77, 82.
- EF12 Service-role functions that touch `private` or member-only functions are security definers: Global Constraints, Tasks 6, 7.
- EF13 Ruling 53 lists the action files that use the service role and the cross-client lookups: Global Constraints, Task 10, connector rules, Tasks 24, 27, 29, 31, 38, 54.
- EF14 One app base URL, `appUrl(path)` reading `APP_URL`: Global Constraints, file map, Tasks 10, 15, 20, 21, 27, 41, 46, 69, connector rules, For Renan.
- EF15 Parallel-run wording (EN6): Execution, Global Constraints, Task 10 cron test, Tasks 20 and 69 redirects, connector mocks, Task 70.
- EF16 `stage_entered_at` and `apply_pack` overlap with the pipelines upgrade (EN12): Tasks 17, 79.
- EF17 Every re-created function copies its newest body; the final review diffs them: Before Task 1, Tasks 6, 16, 17, 24, 60, 71, 72.
- EF18 Record waits stop with `NOT_BUILT` until Tasks 22 and 24 add their readers: Tasks 9, 22, 24.
- EF19 Every contact intake goes through `prepareImportRows` (phones normalized, sensitive numbers stripped): Global Constraints, Tasks 11, 28, connector rules.
- EF20 The timeline shows engine messages: Task 21.
- EF21 Settings tabs: Connections, Closed days and Scoring for every member, Payments for owners and admins; `design.spec.ts:303` counts 8 → 10 → 11 → 12: Tasks 15, 24, 71.
- EF22 Members may set a workflow's `key` on insert: Task 3 (for Task 80).
- EF23 Notification fixtures per signed-in user, read-only grant branch, `(user_id)` index: Task 82.
- EF24 The digest texts reuse Task 82's member alert phone and opt-in: Task 30.
- EF25 Review Focus test names for `PY001` (funding) and `PY002` (credit repair on hold).
- EF26 Task 4 test roles: the restore `lives_ok` runs as S.
- EF27 Task 5 fixture helpers declared.
- EF28 Foreign keys get covering indexes, named in their tasks: Global Constraints, Tasks 3, 5, 21, 24, 25, 29, 69, 77, 82.
- EF29 Audit action rule stated; service-role audits pass the acting member: Global Constraints, Tasks 31, 54, 70.
- EF30 Task 13 reads "may publish" from `getClientPowers(clientId).admin`.
- EF31 Task 8's card check reuses F's `findSensitive`.
- EF32 Task 17: four base packs carry the card line.
- EF33 Task 1's test uses core triggers only.
- EF34 `PlaceholderContext` gains `event` and `vars`: Tasks 2, 24.
- EF35 Task 38: credit-repair and Manual-provider refusals in words.
- EF36 `sms_suppressions.lifted_at` is created by Task 5: Tasks 5, 28.
- EF37 File map and Task 15 files corrected.
- EF38 `Fixture.owner()` moves the aal2 member helper of `vault.test.ts` into `db.ts`: Task 9.
- EF39 Task 73 limits defined locally; the agreement test runs as a member.
- EF40 Task 16 flag order after `funding_stuck`; `RawHqRow`.
- EF41 `design.spec.ts:424` Workspace count: Tasks 13, 32.
- EF42 Task 19 merges `main` first when F has merged; demo writes through definers use the owner's aal2 session.
- EF43 Shared templates' send steps carry a content class where one fits: Tasks 23, 30.
- EF44 `connection_secret_store/read` are plpgsql: Task 5.
- EF45 One `seedFailedRuns` helper (Tasks 14, 16); Task 80 uses `createClientAsAdmin`.
- EF46 Task 25 extends the `Action` type of `build.ts`.
- EF47 `ai_usage` follows client conventions (Task 33); `client_messages` rows trimmed after 5 years (Task 72).
- EN5 Branch base `0c332b0` + `1bebacf`, not `main` after F merges: A8, Before Task 1.
- EN6 Own stack, app port and mock ports beside the funding checkout: Execution, Global Constraints, Tasks 10, 20, 69, 70, connector rules.
- EN7 Credit repair on hold: see EF2 (Tasks 24, 38, 41 mark the deferred parts in place).
- EN8 The pipelines upgrade reroutes automated stage moves and skips archived pipelines; the engine builds against today's stage update: Task 7.
- EN9 Task 0 setup (ports from env; manual dev on `-p 3100`): Execution.
- EN10 Status-only clients' invoices and payments are readable through `private.payment_reader_ids()` only: Global Constraints, Task 24.
- EN11 Task 72's live use: "Send a status update" on funding deals; appointment reminders through the shared template with `content_class: "appointment"` (Task 23).
- EN12 The engine owns `opportunities.stage_entered_at` (Task 79); carry in `.superpowers/sdd/pipelines-carries.md`.
- EN13 Before the engine merges, re-stamp every engine migration older than `main`'s newest, then reset and run the full gate: Before Task 1.
- EN14 Message bodies redact `/d/` and `/p/` link tokens and mask SSNs and card numbers: Task 5.
- EN15 `review_request` stays installed Off for every pack, funding included: Task 23.
- EN16 Payments tab for owners and admins only; Scoring tab for every member: Tasks 24, 71.

## Amendments 2026-10-10 (providers)

Sources: `.superpowers/sdd/2026-10-09-automation-engine/ghl-providers-research.md` (GHL's provider model from public pages, read 2026-10-10; "research §n" below), Renan's rulings FR66, FR67 and FR68 (`.superpowers/sdd/2026-10-09-funding-credit-pack/progress.md`) and EN28 (this plan's ledger, which settles the research's 16 open questions; its item 15 is overridden by FR68). The rules: clients bring their own provider accounts and pay those providers directly; Trifecta never resells usage; Trifecta helps with A2P; what GHL includes is included, and what GHL charges for or Trifecta adds is paid. Each item is folded into the task text; this list is the index. They replace A5's "Trifecta is A2P-approved on GoHighLevel" and every Trifecta parent account for client traffic. F rule 14 and gate 2a are unchanged.

- PR1 Client-owned providers: no Trifecta parent account, wallet, metering or fee for client texting, calling, email or payments; each client secret in Vault per client; every card says who bills the client: Global Constraints, connector rules, Connector value, For Renan 7, 12, 17 (FR66, FR67; research "Global rule to add").
- PR2 Twilio is the client's own upgraded account: Account SID and Auth Token in Vault (`conn_twilio_<client id>`); trial and inactive accounts refused; one Messaging Service per Trifecta client (two clients may share an account); numbers attached by tick or bought in the app after a price confirm; no subaccounts; a daily account check; `twilio_subaccount_sid` renamed `twilio_account_sid`: Task 27 (research §1, "Task 27"; EN28 1, 4–7).
- PR3 Inbound texts find their client by Messaging Service SID and that client's token: Task 28, one line and two tests (research "Task 28").
- PR4 A2P help: Verify first decides API or guided filing per step; a form prefilled from what Trifecta holds; pre-submit checks mapped to carrier codes; the content-class gate (30950, 30942 and the other classes carriers never accept); fees shown before submit and paid from the client's Twilio balance; sole-proprietor brands with the limit line; each rejection's code, meaning and fix; `buyNumber` moves to Task 27: Task 29 (research §2, "Task 29"; EN28 2, 3, 10).
- PR5 Stripe: Standard accounts by OAuth (if only Accounts v2 is offered, the account pays its own fees and has the full dashboard); direct charges on the client's account; never an application fee; a deauthorization marks the connection invalid: Task 26 (research §5, "Task 26"; EN28 11).
- PR6 Trifecta's own billing stays flat package prices, never metered; the AI add-on is two flat prices read from the client's subscription: Task 25 (research "Task 25", §7; FR68).
- PR7 Disconnecting deletes the client's secret from Vault at once, audits it, and tells the owner what to change at the provider (`connection_disconnect`, `disconnectProvider`): Task 26, which runs first; Tasks 27 and 58 use it (EN28 16).
- PR8 No shared Trifecta email sender: email waits for the client's Gmail or Microsoft 365 (one-to-one) or its own Resend account and key (bulk); Task 58 moves into E4 before the E4 gate, with a DMARC check: Task 58, Execution, Task map (research §3, "Others"; EN28 8).
- PR9 Each client's own GHL location needs its own approved campaign; carriers refuse credit repair (30950) and loan marketing (30942) on every provider, GHL included: Task 70, For Renan 19 (research §2, "Task 70"; EN28 12, 13).
- PR10 AI steps need the client's AI add-on (GHL's $50 and $97 AI plans mirrored [A]); Trifecta's key and the monthly cap stay: Tasks 25, 33 (FR68; EN28 15 overridden).
- PR11 New Task 83 after the E4 gate: calls on the client's Twilio numbers (voice webhook, forwarding, voicemail, the missed-call event, the missed-call template); recording waits for counsel; the text step waits for Renan's answer to lawyer question 1, because gate 1 blocks texts after calls: Task 83, Task map, Execution, Task 51 (writes into Task 83's `calls` table), lawyer question 1 (research §4; EN28 14).
- PR12 Toll-free verification waits until 10DLC ships: not built (EN28 9).
- Not changed here (carried): Task 59 still names Trifecta's `TELNYX_API_KEY`, while FR66 points to the client's own Telnyx account; Tasks 21 and 53 (the mailbox daily limit on their own cards); Tasks 39–42 (the no-fee test of Task 26); Task 82 (alert texts already go through the agency alert client's own Twilio, connected like any client's); the CP-575 upload that fills the A2P form (GHL has it; it needs a scanned letter read).

## Before Task 1

- Work on branch `feat/automation-engine` (EN5): it starts from `feat/funding-credit` `0c332b0` (F Tasks 1–29 complete; credit repair Tasks 30–34 on hold, F ruling FR55) plus the plan merge `1bebacf`, so the Proposal Generator, Team & roles and the F code the engine consumes are already present. F's Task 35 (demo) and its final-review fixes arrive by merging `main` after F merges: merge `main` before any task that re-creates a function F may also have changed (EF17) and before Task 19 (EF42). The Proposal Generator adds ruling 52, the anon allow-list in `rls.test.sql`, `src/lib/proposals/build.ts` (`ProposalContent.next_steps.actions`) and the `/p/` proxy exclusion; Tasks 25 and 52 extend them.
- **Consumed from Team & roles, never re-created:** `client_assignments`; the changed `private.accessible_client_ids()` (staff reach only assigned clients); `private.admin_client_ids()`, `private.admin_agency_ids()`, `private.is_agency_admin(bigint)`; `private.require_client_access(bigint)` (`42501` "client not found") and `private.require_client_admin(bigint)` (`42501`, or `CR007` "Only owners and admins can do this." for a member who is not owner or admin; `CR006` is the lost-reason code of the parity and pipelines plans, EF1); `audit_log`, `private.audit(p_agency_id, p_client_id, p_action, p_object_type, p_object_id, p_before, p_after, p_actor)` and the trigger function `private.audit_settings()`; `CODE_MESSAGES`, `requireClientAdmin`, `requireAgencyAdmin`, `getAgencyRole`, `getClientPowers` (`src/lib/data/load.ts`), `getClientTeam`; `private.client_ids_of(uuid)` (who reaches a client; definers only); `createMember(email, { role, clientIds })` in `tests/e2e/users.ts`; `supabase/tests/access.test.sql` with its fixture guard and `pg_temp.admin_only()`.
- **Consumed from F, never re-created:** `queueClientMessage`, `CLIENT_TEMPLATES`, `renderTemplate`, `messageProblems` (the claims check for F's templates: raw template plus staff-typed values), `TemplateKey`, `ContentClass` (`src/lib/funding/templates.ts`); `claimProblems`, `TOOL_WORDS` (`src/lib/funding/claims.ts`); `findSensitive`, `stripSensitive`, `SENSITIVE_REMOVED` (`src/lib/funding/sensitive.ts`) and `prepareImportRows` (`src/lib/contacts/prepare-import.ts`); F's deal guards, which fire inside engine writes (`CR020` sensitive numbers, `CR021` attested figures, `CR024` funding deals close with Mark funded, `CR033` funded figures locked); `private.money_client_ids()`; the `funding` and `credit-repair` overlays (`clients.pack_key`); the service-role guard test `tests/unit/admin-client-guard.test.ts` and ruling 54. **Not available (credit repair on hold, EN7):** `credit_repair_charges` and `CREDIT_REPAIR_PROVIDERS` do not exist; Task 24 creates `CREDIT_REPAIR_PROVIDERS = ["authorize_net", "nmi"] as const` in `src/lib/funding/thresholds.ts` (F's Task 31 consumes it when credit repair resumes) and links nothing to a charge (EF2, EF3).
- The rest of the GHL parity pack (trash, bulk runs, merge, filters v2) is **not** built. When it lands, engine queries add `deleted_at is null` and trashing a contact ends its runs (spec §11).
- Rulings: this plan adds **ruling 53** (Task 10), the number reserved for it; F has already appended ruling 54 (or the next free number, if Team & roles appended one first), so Task 10 inserts 53 in number order. The parity ledger's next ruling takes the number after F's.
- Local Supabase must be running. After every migration run `npm run gen:types`. Pack content changes keep `version: 1` (ruling 17); a task that changes packs re-seeds with `npx supabase db reset && npm run seed:packs`.
- Migrations are created only with `npx supabase migration new <name>`; the plan writes `<stamp>_<name>.sql`.
- A pgTAP count that a guard file holds today (`select plan(n)`) is not repeated here: each task says by how much it grows.
- **Copy the newest body (EF17).** A task that re-creates an existing function (`import_contacts` Task 6, `agency_hq_summary` Tasks 16, 24 and 60, `apply_pack` Task 17, `contacts_in_segment` Task 71, `queueClientMessage` Task 72) first runs `git grep -l "function public.<name>" supabase/migrations` (or reads the TypeScript file's log) and copies the newest definition, after merging `main` if F or the pipelines upgrade has merged. The final review diffs each engine copy against the newest other definition.
- **Before the engine merges to `main` (EN13, EN6):** every engine migration whose stamp is older than `main`'s newest migration is renamed (`git mv`) to a fresh stamp after it (none has reached a shared database), then `npx supabase db reset` and the full gate run again; and `dca4a38` ("chore(local): engine worktree ports") is reverted.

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
- Functions use `set search_path = ''` and schema-qualified names. Definer helpers live in `private`, are `stable security definer`, check `aal2`, revoke execute from `public, anon, authenticated` and grant only what they need (rulings 8, 11, 12). Service-role functions revoke from `public, anon, authenticated` and grant to `service_role`. A service-role function that reads or writes a `private` table or calls a member-only function (`contacts_in_segment`) is `security definer` (owner postgres, `search_path = ''`), like `ghl_token_read`: the service role has no usage on schema `private` (`supabase/tests/vault.test.sql:360`) and no execute on `contacts_in_segment` (EF12).
- Tables start closed; every grant is explicit (rulings 6, 7, 11). Policies use `client_id = any (array(select private.<helper>()))` (ruling 8). Children reference parents with composite `(client_id, id)` foreign keys, so the database refuses cross-tenant links (core schema). Every foreign key gets an index whose leading columns are the key's columns (the `schema.test.sql` guard "every foreign key is covered by an index"); each task names them (EF28).
- Every new pgTAP file opens with `begin;`, then `select plan(n);`, then the exact guard block that `tests/unit/scripts/pgtap-guard.test.ts` checks (copy `supabase/tests/rls.test.sql` lines 9–14). Fixture ids go in temp table `fx` with `grant select on fx to authenticated`; roles switch with `set local request.jwt.claims` and `set local role`, with the six UUIDs of `rls.test.sql` (M owner `1111…`, M2 `2222…`, O outsider `3333…`, S staff `4444…`, D admin `5555…`, G staff with the money grant `6666…`). A fixture client whose settings change is asserted in `audit_log` is inserted with `created_at = now() - interval '1 day'`: `private.audit_settings()` writes nothing for a client created in the same transaction (`20261009085602_team_audit_gaps.sql:47`), and a pgTAP file is one transaction (EF10).
- Every new public table gets, in its own task: a fixture row in `rls.test.sql` (the "member sees every table" check), its policy verbs in the `rls.test.sql` verb `case`, its grant line in the `schema.test.sql` grant-matrix `case` (both only when different from the default full set), fixture rows for clients A, B and C in `access.test.sql` (Team & roles' fixture guard fails otherwise), and, when assigned staff cannot read it, its name in `pg_temp.admin_only()` there. Each DB task's file list below includes `access.test.sql` through this rule. How those guards read today (EF11): every branch of the `schema.test.sql` grant-matrix `case` returns the **full** string including `service_role` (`schema.test.sql:150-170`), and column-level grants never appear in `relacl`, so a table whose members write only through column grants or functions joins the read-only branch (`'authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'`); "the read-only branch" below means that one. `pg_temp.admin_only()` already lists eleven tables (`access.test.sql:167-172`): a task appends its name, never replaces the list.
- Server actions validate with zod (`begin`), take the actor from the session (ruling 20), map database errors with `dbFailure` (code and message only).
- Service-role code reaches the database only through `scopedDb(admin, clientId)` (ruling 9; ruling 53 lists the files allowed to create the admin client). The exceptions are cross-client calls that return a client id (or a client's due rows) and touch nothing else, listed in ruling 53 (Task 10): the claim functions (`engine_match_events`, `engine_fire_schedules`, `engine_claim`, `engine_claim_polls`, `engine_due_alerts`, `engine_claim_client_messages`), `webhook_endpoint_resolve`, `connect_invite_resolve`, `connect_invite_state`, `connect_invite_finish`, and a route's lookup of its client by subaccount, page, account or connection id; everything after the lookup goes through `scopedDb` (EF13).
- Search terms and contact data never go in a URL (rulings 30, 48); the test-run contact picker uses `search_contacts` (POST).
- E2E: each spec has its own members with their own TOTP factors (rulings 29, 32), made with `createMember(email, { role, clientIds })` (staff always get `clientIds: [clientId]`); `hydrated(page)` before the first fill or click; `workers: 1`; a `test.describe.serial` file runs whole.
- Addresses come from the environment, never a literal port (EN6): specs use `APP_URL` from `tests/e2e/app-url.ts`; an integration mock listens on port 0 and sets its `<PROVIDER>_BASE_URL` at run time (provider code reads the env at call time, not at module load); an e2e mock reads `<PROVIDER>_MOCK_PORT` with a default, as `GHL_MOCK_PORT` does.
- Absolute links (EF14): `appUrl(path: string): string` in `src/lib/app-url.ts` (`server-only`, created by Task 15, the first screen that shows an address) reads `APP_URL` (trimmed, no trailing slash); missing → the step or action fails closed with `APP_URL_MISSING`. Every link the engine sends, shows or registers (webhook addresses, OAuth `redirect_uri`, `/u/`, `/r/`, `/c/`, `/e/`, `/pay/`, Twilio `StatusCallback`, `contact.link`) is built with it; production sets `APP_URL=https://<app>` in Vercel (For Renan), and dev uses the checkout's own `APP_URL` (http).
- Contact intake (EF19): every path that creates or fills contacts from outside (webhooks, inbound texts, bookings, lead connectors) passes its rows through `prepareImportRows` (`src/lib/contacts/prepare-import.ts`) before `import_contacts`, so phones are normalized and SSNs or card numbers are removed (warning `SENSITIVE_REMOVED`, no value) exactly as CSV import does; otherwise `reject_sensitive` raises `CR020` and the sender retries forever.
- Money rule for status-only clients (EN10): rows of `invoices` and `payments`, and every total built from them (`payment_summary`, the dashboard and HQ collections), of a `funding` or `credit-repair` client are readable only through `private.payment_reader_ids()` = accessible clients minus status-only clients outside `private.money_client_ids()` (Task 24); staff without the money grant see "—" (F rulings FR3, FR49, FR54).
- Client-owned providers (FR66–FR68, EN28; PR1): every texting, calling, email and payment provider a client uses is the client's own account, billed to the client by that provider. Trifecta holds no parent account for client traffic, keeps no wallet, meters no usage and takes no fee (no application fee, no metered price). Each client secret lives in Vault as `conn_<provider>_<client id>`, is read for one call, is never logged, and is deleted the moment the client disconnects (Task 26's `connection_disconnect`, through Task 5's delete trigger), with an audit row and one sentence telling the owner what to change at the provider. Every connection card says who bills the client. Trifecta's own paid add-ons (AI, Tasks 25 and 33) are flat prices Trifecta bills (FR68).

From Team & roles and F (binding, consumed):
- Every user-called definer starts with `private.require_client_access(<client>)` (any member who reaches the client) or `private.require_client_admin(<client>)` (owners and admins), then checks aal2. A staff member refused by a definer therefore gets `CR007` (`ADMIN_ONLY`; EF1); a member who cannot reach the client gets `42501`; column-grant and RLS refusals stay `42501`. Server actions map them with `dbFailure` and `CODE_MESSAGES`; engine codes a person can meet (`WF001`, `WF003`, `WF004`: Task 13; `PY001`, `PY002`: Task 24) are added to `CODE_MESSAGES` there. An error an engine effect meets in the database (`23503`, `23514`, `EN001`, or F's `CR020`, `CR021`, `CR024`, `CR033`) is a permanent step failure with that code (Tasks 7, 9; EF6).
- pgTAP fixtures give staff S a `client_assignments` row for client A; where a task tests it, S0 is staff with no assignment.
- Owner and admin changes are audited in `audit_log` with ids, codes and counts only (never contact data, message bodies, URLs or secrets): settings tables attach `private.audit_settings()` (`settings.<table>.<insert|update|delete>`); definers call `private.audit(...)` with the action names their task gives. Action names match `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$`, at most 100 characters (`20261009085602_team_audit_gaps.sql:16-17`); service-role code that audits a member's action passes that member as `p_actor` (a null actor reads as "System") (EF29).
- Copy a funding or credit-repair client's customer receives passes F's claims check (no claims, no "AI", tool or CRM names; F rules 11–12) on the **authored** text, before any placeholder is filled: `claimProblems` on a step's own text (`clientCopyProblem`, Task 8) and `messageProblems(template, values)` for F's templates; never on rendered output, which would read a record's name (a contact called "Claude") as copy (EF7); and their texts follow F rule 14 (gate 2a). A client is "status-only" when `clients.pack_key in ('funding', 'credit-repair')` (`private.status_only_sms(bigint)` in SQL, Task 5, and `STATUS_ONLY_PACKS` in TypeScript, Task 8; a test in each pins exactly these two keys).
- Stage only the task's own files (`git add <paths>`), never `git add -A`.
- Money is integer cents; dates are `"YYYY-MM-DD"`; times are `timestamptz`; time zones are IANA names.
- Logs carry codes and ids only: `console.error("<where>", { code, ids })`.

## Review Focus

1. **A text sent without consent, after STOP, on a closed day, outside the quiet window, or before A2P approval.** Inputs: the latest consent row revoked after an older grant; a suppression row whose contact was deleted and re-imported with the same phone; a2p_status `submitted`; 08:59 and 20:00 local in Chicago, both DST change days, Sunday 11:59; an unknown zone at 11:59 ET; an unknown zone with a 907 number; a closed day that repeats yearly across New Year; a queued SMS whose contact texts STOP while it waits. Expected: no provider call; the step holds to the next open slot or blocks into email or a task, with the reason in plain words. Also: a funding or credit-repair client's text through Twilio, a marketing or unclassified text to their customer, or one to a contact with no deal (F rule 14); A2P approved on GHL while the client texts through Twilio; a contact on SMS DND in GHL. Tests: Task 5 pgTAP `latest consent wins: a revoke after a grant blocks`, `suppression survives a contact delete`, `A2P not approved blocks SMS and offers email`, `a credit-repair client's text through Twilio is blocked and offers email`, `a funding marketing text is blocked`, `a funding text with no message type is blocked`, `a funding text to a contact with no deal is blocked`, `A2P approved for GHL does not open texts through Twilio`, Task 70 integration `a contact on SMS DND in GHL is not texted, is suppressed, and the step falls back to email`, `20:00 Chicago is closed and holds to 09:00 next day`, `the spring-forward Monday opens at 09:00 local`, `Sunday after fall-back opens at 12:00 CST`, `unknown zone opens only at 12:00 ET`, `an unknown 907 number holds with ZONE_NEEDED`, `a yearly closed range across New Year holds every message to Jan 2 local midnight`, `send_anyway passes a closed day but not the quiet window`. Task 28 integration `STOP blocks a queued SMS`.
2. **A duplicate send after a retry, a doubled tick, or a duplicate webhook delivery.** Expected: each step key runs once; a lost send outcome becomes `unknown` and is never re-sent; a webhook delivered twice makes one run. Tests: Task 7 pgTAP `a second engine_apply of the same visit changes nothing`, `engine_begin of a started visit reports it, never a second message`. Task 9 integration `two ticks at once run each step once`, `a crash between send and record leaves unknown and no resend`. Task 11 integration `a duplicate delivery makes one run`.
3. **A runaway loop** (a tag workflow that adds its own trigger tag; a go_to without end; two workflows feeding each other). Expected: that run pauses with a reason, an audit event and the HQ flag; the workflow stays on; no 11th run in 24 h. Tests: Task 6 pgTAP `an event caused by a run of W never starts W again`, `the 11th run for one contact in 24 h is refused with RUNS_PER_DAY`. Task 7 pgTAP `the 501st node visit pauses the run`, `go_to counts are kept per node`. Task 9 integration `go_to past its max takes the next node`, `a tag workflow that feeds itself pauses with a notice and stays on`.
4. **A webhook, run or step reaching another client.** Inputs: client A's secret on client B's endpoint; a mapping that names another client's contact id; an engine effect naming a stage of another client; an OAuth callback state from another user. Expected: 401 or a refused write, nothing created. Tests: Task 11 integration `client A's signature on client B's endpoint is refused`. Task 7 pgTAP `an effect naming another client's record is refused (23503)`. Task 3 pgTAP RLS matrix. Task 20 integration `a state made by another user is refused`.
5. **SSRF through an outbound webhook.** Inputs: `https://127.0.0.1`, `https://[::ffff:10.0.0.1]`, a host that resolves to 169.254.169.254, a host whose second lookup would change, `http://`, port 8443, a 302 to an internal address, a 10 MB response. Expected: refused before connecting, or status only stored after 64 KB. Tests: Task 12 unit `isBlockedAddress refuses %s`, `a literal private address is refused without a lookup`, `the socket connects to the address that was checked`, `a redirect is not followed`, `the response is read up to 64 KB`; Task 12 integration `an SSRF target is refused and the run follows on_fail`.

Also pinned (outside the five): secrets and contact data in logs (Task 9 integration `no log line carries the token, the phone or a body`); a demo message actually sent (Task 19 integration `a demo agency's send calls no provider and records Demo: not sent`); Stripe reaching a credit-repair or funding client (Task 24 pgTAP `a credit-repair client cannot make Stripe its default (PY001)`, `a funding client cannot make Stripe its default (PY001)`, Task 26 integration `a Stripe connection for a credit-repair client is refused, even from the callback`); a credit repair invoice while credit repair is on hold (Task 24 pgTAP `a credit-repair client's invoice is refused (PY002)`); a payment that would close a funding deal (Task 24 pgTAP `a payment on a funding deal records the payment and leaves the deal's stage and value alone`); a funding client's message that names AI or the CRM (Task 72 integration `a message naming AI or the CRM becomes a staff task and nothing is sent`); one "Start a workflow" click starting every manual workflow (Task 6 pgTAP `a manual start starts only the workflow it names`); a bulk add texting people without consent (Task 77 integration `the send gate still applies: a contact without consent gets no text and the run goes on`); a branch that disagrees with the contact list's filter (Task 73 integration `contact conditions agree with contacts_in_segment`); an alert text to a member who never asked for it (Task 82 pgTAP `nobody switches texts on directly`, `a member who does not reach the client is not texted`); a Trifecta fee or metered usage on a client (Task 26 integration `no Stripe create call carries an application fee`, Task 25 integration `no price Trifecta creates is metered`); a client's secret kept after a disconnect (Task 26 pgTAP `the Vault secret is deleted in the same transaction`, Task 27 pgTAP `disconnecting deletes the Auth Token`); a Twilio callback signed with another client's token (Task 27 integration `a callback signed with another client's token is refused`).

---

## Connector value

Every connector below is wired to at least one use in the same task (rule A2). "Gate" is what Renan starts himself, or what the client brings for its own provider account (PR1); lead times are in "For Renan". Basis tags are those of `docs/research/agency-ops/connectors.md` (CN) and `ghl-payments-and-integrations.md` (GP).

| Connector (task) | What the business gets | Trigger, action or screen it powers | Template it unlocks | Gate |
|---|---|---|---|---|
| Webhooks in (11) | Leads from any form or tool become contacts in seconds | Trigger "Webhook received"; contact find-or-fill with consent | Speed-to-lead | None |
| Webhooks out (12) | Hand records to Zapier, Make, n8n or any tool | Action "Send webhook" | Any (hand-off step) | None |
| Gmail send-only (21) | Email from the owner's own address | Action "Send email"; staff notices; daily failing alert | Speed-to-lead, reminders, review request, digest, invoice chaser | Google OAuth verification |
| Google Calendar (22) | Bookings show and reminders move with them | Triggers "Appointment booked/changed/no-show/completed"; action "Create calendar event"; record-offset waits | Reminders and no-show rebook | Google OAuth verification |
| Stripe, agency billing (25) | Trifecta's own clients' billing status stays current; first payment from a proposal | `client_billing.billing_status`; HQ "Payment problem"; trigger "Agency subscription payment failed"; Proposal "pay" action; `client_billing.ai_addon` (AI steps, 33) | Agency dunning | None documented |
| Stripe Connect (26) | Clients take card payments by link or invoice | Actions "Create payment link", "Send invoice", "Refund"; triggers "Payment received/failed", "Invoice overdue/paid"; HQ and dashboard "Collected this month" | Invoice chaser; payment link on job complete | Platform profile (time unverified); the client's own Stripe account, which pays Stripe's fees (Trifecta takes no fee) |
| Manual and offline (24) | Cash and checks count like card payments | Action "Record payment"; same payment triggers and effects | Invoice chaser stops on a recorded check | None |
| Twilio SMS + A2P (27–30) | Texts from the client's own Twilio account and numbers that respect consent, STOP, A2P and quiet hours | Action "Send SMS"; triggers "Reply received", "A2P status changed"; STOP handling; numbers chosen or bought in the app | SMS paths of every template; agency onboarding A2P step | The client's own upgraded Twilio account, which Twilio bills; its own brand and campaign, filed or guided by Task 29 |
| Twilio calls (83) | Calls to the business number ring the right phones; a missed call leaves a voicemail and a call-back task (a text back once lawyer question 1 allows it) | Trigger "Missed call"; calls and voicemail on the timeline; forwarding per number | Answer a missed call | The client's Twilio connection (27); lawyer question 1 for the text |
| GoHighLevel texting (70) | Texts from the client's own GHL account, once its location's own campaign is approved; the only route for funding and credit clients | SMS provider option `ghl` for "Send text"; replies and STOP from GHL; funding and credit status texts (72) | SMS paths of every template | The client's GHL key with the Conversations permission; the reply webhook in its GHL account; the location's own approved campaign (EN28 13) |
| Google Business Profile (31, 33) | New reviews seen and answered | Trigger "Review received"; review goal; dashboard "New reviews this month"; reply posted on approval | Review request (goal); AI review reply | GBP API access form; profile verified 60+ days |
| Claude AI step (33) | Drafts and labels a person approves | Actions "AI classify", "AI draft", "AI summarize" | AI review reply; digest summary | `ANTHROPIC_API_KEY` set by Renan; the client's AI add-on (25) |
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
| Resend (58) | Workflow and bulk email from the client's own domain, through its own Resend account | Email provider option | All email templates; bulk adds | The client's own Resend account and key; per-client DNS (SPF, DKIM) |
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

## GHL parity rows owned by #4

Every `docs/product/GHL-PARITY.md` row with owner #4 and decision TAKE (39 inside the approved spec, 20 new and approved on 2026-10-09), plus H9 (owner #5), whose engine side Amendments B4 places here. GHL's behaviour is summarized from that file, with its source and basis tag (HC = `https://help.gohighlevel.com/support/solutions/articles/<id>`). Each row's tests prove "does what GHL does" (Same) and the part where Trifecta is better (Better); they live in the task named. Nothing here copies GHL's text, branding or templates. A new screen carries a usability line in its task.

| Row | GHL behaviour (source; basis) | Task | Same / Better tests |
|---|---|---|---|
| A9 | Named reusable values in messages and links (HC 155000004705; V) | 2 | Same `renders every registry key`. Better `an empty value fails the step with MISSING_VALUE and its key` |
| A18 | Request: bulk tag or field changes without firing workflows, 5 votes (ideas: bulk-actions; V) | 6 (seam); the checkbox is parity 1a Task 33 | Better `a tag change made with engine.bulk on emits nothing`; the "Do not start automations" checkbox and its log line ship with the parity bulk bar (Notes for the GHL parity pack) |
| A28 | STOP sets SMS DND; transactional email passes email DND (HC 48001214849; V) | 5, 28, 70 | Same `STOP blocks a queued SMS`, `transactional email needs only "not revoked"`. Better `a plain-language opt-out is honoured and confirmed once` |
| A29 | START lifts a temporary DND; permanent DND needs support (HC 48001214849; ideas: conversations; V) | 28 | Same `START lifts the suppression and records a new grant`. Better (no ticket) the same test; `a new form opt-in does not lift a STOP until counsel confirms` (lawyer question 12) |
| A41 | Lead scoring: rules add or remove points for opens, clicks, payments, bookings; one score; rules edited one at a time (HC 155000006706; V; seen in app) | 71 | Same `a booked appointment adds the rule's points once`, `contacts_in_segment filters score >= 20`, `a workflow filtered on score >= 30 starts when a payment lifts the score past 30`. Better `an owner starts with the suggested rules, a contact pays, and the contact page shows the score with its reason` |
| B21 | Documents, invoices and tasks hang on the contact, not the deal, 348 votes (ideas post; V) | 22, 24 | `a deal page lists only that deal's appointments`, `a deal page lists only that deal's invoices` |
| C1 | Custom objects with fields, 10 per location, not usable in calendars, payments or messages (HC 155000003897, 155000006631, 155000006668; V) | 67 (spec) | Same and Better tests are written into the spec; building waits for Renan's approval |
| C2 | Associations with labels, 1,000 links per side (HC 155000004033, 155000005346; V) | 67 (spec) | as C1 |
| C3 | Object triggers and actions in workflows (HC 155000004389; V) | 67 (spec) | as C1 |
| C4 | One-click object templates (HC 155000007819; V) | 67 (spec) | as C1 |
| C5 | Requests: formula fields, per-object permissions, auto-number (ideas: custom-objects; V) | 67 (spec) | as C1 |
| D17 | Booking confirmations and reminders at set times (HC 155000003441; V) | 23, 30 | Same `reminders: confirmation now, 24 h and 2 h before, and a moved appointment moves them`. Better the same test's move, `C confirms the appointment and R makes a reschedule task` |
| D21 | Calendly one-way pull drops cancellations and reschedules (HC 155000005050; V) | 48 | Same `a signed invitee.created makes a contact and an appointment and starts the reminders`. Better `a cancel cancels the appointment and ends its reminders`, `a reschedule moves the appointment and its reminders` |
| D26 | Jobber: contact fields only, no sync logs (HC 155000005429; V) | 55 | Same `a new Jobber client becomes one contact`. Better `a completed job moves the open deal to Completed and the payment-link template runs`, `the Jobber card shows the last event received, in words` |
| E15 | "Assign to User": one user, round robin, equal or weighted (5:2), only unassigned (HC 155000003300; V) | 68 | Same `weights 5:2 give 5 and 2 over 7 picks`, `an equal split alternates`, `only unassigned skips a contact that already has an owner`. Better `a member who cannot reach the client is never picked`; assigning to a team waits for teams (#1e, row O8) |
| E18 | Non-native SMS or email providers from the marketplace (seen in app; CCS 6.9; S) | 58, 59, 70 | Same `a client set to GHL sends the text through GHL and nothing through Twilio`, `a client set to Telnyx sends through Telnyx and nothing through Twilio`. Better `an inbound STOP through the GHL hook suppresses the number and blocks the queued text`, `an inbound STOP through Telnyx suppresses the number` |
| E20 | Trigger links log the click and move a workflow (HC 48000981404; V) | 21 | Same `the review link records a click, redirects, and ends a review request on its goal`. Better `a tampered tag, a wrong kind or a wrong secret is null` |
| F3 | A2P brand and campaign; texting blocked until approved (HC 155000008140, 155000004539, 155000005200, 155000007572; V) | 29, 70 | Same `the daily poll writes a2p_status and emits a2p.status_changed once per change`, `approval unblocks SMS at gate 5`. Better `A2P not approved blocks SMS and offers email`, `the content-class gate refuses a credit-repair use case before any API call`, `a rejection shows each code, its meaning and its fix, and Fix and resubmit reopens only those fields` |
| F12 | Number pools record source, keyword and landing page (HC 48000981393, 155000005490; V) | 51 | Same `a tracked call stores its source, keyword and landing page`. Better (revenue per call) is #6 |
| G4 | Agents from a description; guardrails as instructions; no approval node (HC 155000007609, 155000007931; V) | 32, 33 | Same `classify uses claude-haiku-4-5-20251001 and a label outside the list is none`. Better `an approved draft is sent with the approver's edit`, `a timed-out approval never sends and makes an escalation task` |
| G12 | AI on meters, Workflow AI $0.01 a run (HC 155000006652; V) | 33 | Same `ai_usage_add adds per month`. Better `the monthly cap stops AI steps into on_fail` |
| H1 | Builder with If/Else, Wait, Goal, Split, Go To, Drip, formatters and math, a test button, step statistics (HC 155000002294, 155000002445, 155000003972; V) | 13, 2; 73–77 (Amendments B2, B3, B4, B11, B12, B13) | Same `an owner creates a workflow, adds two steps, and the draft saves itself`, `a branch on deal value sends big deals one way and small deals the other`, `a recurring wait resumes at the next Tuesday 9:00 in the contact's zone`, `a split sends each contact down one path, records it, and a returning contact keeps its path`, `adding 6 months to a service date and $50.00 to a balance`, `a drip of 3 batches starts one batch per interval`. Better `publish shows errors on their card, then publishes`, Task 2's publish cases, `contact conditions agree with contacts_in_segment`, `a condition wait re-checks without writing history and takes its timeout path at max_days`; formatters are not built (B11) |
| H2 | 89 triggers in 14 categories (HC 155000002292; V) | 6 | Same `matching enabled workflows start one run each`. Better `trigger params match by containment: the vip workflow ignores other tags` |
| H3 | 71 actions in 14 categories (HC 155000002294; V) | 9, 5 | Same `a contact-created workflow tags the contact and completes`. Better Task 5's gate tests |
| H4 | 10 versions or 30 days; edits change running contacts; 30-day logs; loops moved to Draft; no retry (HC 155000006656, 155000003992; V) | 4, 7, 9, 14 | Same `the first publish makes version 1`. Better `version pinning: a run on v1 finishes on v1 after v2 is published`, `a tag workflow that feeds itself pauses with a notice and stays on`, `bulk retry of failed runs`, `edit, publish, then a test run shows the log and sends nothing` |
| H5 | No loop step; no queued re-entry (ideas post; V) | 6, 9 | Same `reentry never: a later event after the run ended starts nothing`. Better `go_to past its max takes the next node`, `reentry queue keeps one pending start` |
| H7 | Auto-save; pause chosen workflows over up to 15 ranges of up to 15 days, optionally yearly (seen in app) | 3, 5, 9, 13, 15 (confirmed) | Same `a closed-day hold, then the send`, `an owner adds a yearly closed day`, `an owner creates a workflow, adds two steps, and the draft saves itself`. Better (no range cap; the gate reads the same calendar) `a yearly closed range across New Year holds every message to Jan 2 local midnight`, `closed days hold email too` |
| H8 | Ready-made workflows through snapshots (HC 48000982511; V) | 17, 80 | Same `apply_pack installs each template as published version 1, switched off`. Better `installing a pack lists its workflows as Off`, `a client with no workflows adds Speed to lead from the gallery and sees it Off in the list` |
| H9 | Add many contacts to a workflow at once (HC 155000007595; S, title); owner #5 in GHL-PARITY, its engine side placed here by Amendments B4 | 77 | Same `a scheduled bulk add starts nothing before its time and every contact after it`, `a drip of 3 batches starts one batch per interval`. Better `the preview counts who is already in and who has no marketing text consent` |
| H10 | Custom code step in JavaScript, Python since June 2026, 60-second limit (HC 155000002294; V; 3P for Python) | not placed | see below |
| H11 | Inbound webhook trigger, outbound webhook action (HC 155000003305; V) | 11, 12 | Same `a signed lead creates a contact with source and consent evidence and starts speed-to-lead`, `an outbound webhook step posts only the chosen fields, signed, with the step key as webhook-id`. Better `a duplicate delivery makes one run`, `an SSRF target is refused and the run follows on_fail` |
| H12 | Slack action, charged per run (HC 155000003273; V) | 46 | Same and Better `a new lead posts one Slack message with a name and a link, and no email or phone` (no per-run charge) |
| I1 | Review requests by hand or workflow; the improvement request has 546 votes (HC 48001222668; ideas post; V) | 23 | `review request ends when the link is clicked` |
| I4 | Reviews list with replies (HC 48001180761; V) | 31, 33 | Same `an owner replies to a review from the reviews list and the reply is posted once`. Better `a review gets a draft, an owner approves it with an edit, and the reply is posted` |
| I5 | "New Review Received" trigger, not linked to a contact (HC 155000003873; ideas post; V) | 31 | Same `a new review is stored once and emits review.received`. Better `a review request run whose contact matches the reviewer ends on the goal`, `a reviewer name that fits two contacts makes a "Who left this review?" task and ends no run` |
| I6 | Reviews AI in Suggest or Auto-Pilot, $0.01 a reply (S, 3P; HC 155000006652 V; seen in app) | 33 | Same `a review gets a draft, an owner approves it with an edit, and the reply is posted`. Better: no auto-pilot (the approval step is always there), `the monthly cap stops AI steps into on_fail` |
| J3 | LC Email; one-click unsubscribe (HC 48001220605, 155000001021; V) | 21 | Same `one-click unsubscribe revokes marketing email consent and the next marketing email is blocked`. Better `a token round-trips and carries ids only` |
| J5 | Email sequences in Labs (HC 155000006670 V; HC 155000007772 S) | 17, 23 | `Mark replied stops speed-to-lead's nudge` |
| J12 | Lead-form ads into the CRM (HC 155000005064, 155000006989, 48001157632; V) | 47, 50 | Same `a Google Ads lead creates a contact with source Google Ads and starts speed-to-lead`, `a signed leadgen ping fetches the lead and starts speed-to-lead`. Better `speed-to-lead from a signed webhook: email within the kick` |
| M1 | The business connects its own processor; one default; a feature matrix (HC 155000006075, 155000005073; V; seen in app) | 24, 26, 39–44 | Same `an owner sets the default provider to Manual`, `staff record a cash payment and the deal shows Paid`. Better `a provider without refunds shows no Refund action`, `no card field is ever sent or received: the provider gets amounts and returns a hosted URL` |
| M2 | Authorize.net and NMI connections (HC 48001231144, 48001235741; V; seen in app) | 41, 42 (confirmed) | Same: the common processor tests for each. Better `the invoice chaser runs end to end with this provider as the default`; credit repair is offered these and never Stripe (`credit repair is offered Authorize.net and NMI and never Stripe`, Task 24) |
| M5 | Invoice reminders before or after due, only for invoices made after switching on (HC 155000002942; V) | 26, 35 | Same `a recurring invoice issues on its day and its reminder goes 3 days before due`. Better `the invoice chaser sends days 1, 7 and 14, one chase per day, a day-30 task, and stops on payment` |
| M11 | Payment links, Stripe and PayPal only (HC 155000002177; V) | 24, 33 | Same `payment.create_link creates one link per step key, even when retried`. Better `a draft with a dollar amount fails with AI_AMOUNT` |
| M16 | No Cancel Subscription action; upgrades leave the old plan active, 199 votes (ideas post; V) | 37 | Same `cancel at period end calls the provider once even when retried`. Better `a new subscription for a contact with an active one cancels the old one once` |
| M20 | Documents and contracts with signing and triggers (HC 155000000594, 155000008358, 155000002963; V) | 52, 65 | Same `a send creates one request and BoldSign emails the signer`, `a signed webhook moves the deal and starts the deposit link`. Better: the signed PDF is filed by `a signed contract PDF is saved once into the client's folder` (clients with Google); keeping it on the deal is not placed (see below) |
| M26 | Payment triggers: paid, sent, refund, subscription, estimate (HC 155000002835, 155000003534, 155000003536, 155000003704; V) | 24, 26 | Same `payment.received and invoice.paid are emitted`. Better `the sweep emits invoice.overdue once per invoice per local day` |
| M27 | No payment data through the API, 324 votes (ideas post; V) | not placed | see below |
| M28 | QuickBooks two-way with no back-fill; Xero invoices with no payments (HC 48001153903, 155000006078; V) | 54, 63 | Same `a paid invoice creates one QuickBooks customer and one sales receipt, even when retried`. Better `a paid invoice creates one Xero invoice and payment, even when retried`, `an owner back-fills paid invoices from a chosen date, each once` |
| O11 | Integrations page with Connect, Manage and error indicators (HC 155000007810; V) | 15 | Same `staff see the cards and no buttons that change them`. Better: each card states its outside wait in words (Task 15 usability) |
| O12 | Private integration tokens with scopes and rotation (HC 155000003054; V) | not placed | see below |
| O16 | Pausing a sub-account moves its workflows to Draft (HC 48001230403; V) | 5, 6, 9, 15 | Same `a paused client's due runs are not claimed`, `an owner pauses a client's workflows with a reason and resumes them`. Better `a client paused mid-run resumes at the same node` |
| P11 | The agency bills sub-accounts through its own Stripe (HC 48001177740; V) | 25 | Same `a subscription event re-fetches the object and writes the billing status it finds`. Better `a failed payment starts agency dunning: card-update email, then a task on the second failure` |
| Q1 | Public API, 100 requests per 10 s and 200,000 a day (EXP §1, §4; marketplace docs V) | not placed | see below |
| Q2 | Webhooks for 50+ events, signed, 12 retries (EXP §4; marketplace docs V) | 11, 12, 15 | Same `an outbound webhook step posts only the chosen fields, signed, with the step key as webhook-id`. Better `a delivery records its time and status on the endpoint`, `the retry ladder ends in a dead letter, and a retry resumes it` |
| Q3 | Zapier app (HC 155000005109; V) | 45 | Same `a Zapier-style POST with the right header key creates a contact and starts speed-to-lead`. Better `each preset maps the sample payload in recipes.md` (Make and n8n too) |
| Q5 | Marketplace apps add actions and triggers (seen in app) | 1, 12 (confirmed) | `listActions(connected) marks actions whose connector is not connected`, `webhook.send appears in the step list with the fields from its spec` |
| Q6 | Google Business Profile reviews, several locations (HC 48001222899; V) | 31 | Same `a new review is stored once and emits review.received`. Better I5's match tests |
| Q7 | Gmail and Outlook two-way sync (HC 48001229663; V) | 21, 23, 53 | Same `speed-to-lead from a signed webhook: email within the kick`, `an Outlook-connected client's email step sends through Graph`. Better `Mark replied from the contact page ends the follow-up` |
| Q8 | Client invite link to connect accounts without sharing passwords (seen in app; ideas: social-planner; V) | 69 | Same `the invite flow stores the refresh token for the invite's client and marks the connection connected`. Better `a used invite cannot connect again`, `an owner creates an invite, a signed-out browser opens it, sees the business name and one button, and the URL holds only the token` |
| Q9 | Official MCP server; MCP connectors (3P; HC 155000008709; S) | not placed | see below |

**Not placed, with the reason:**
- **H10 custom code step** (Later): the engine spec §2 puts custom code steps out of v1, and safe running needs an isolated runtime the spec has not chosen. It needs a spec section and a ruling first.
- **M27, O12, Q1, Q9** (public API with scoped keys, payment data in it, MCP server; all Later): the engine spec §2 leaves the public API out of v1; they need their own spec (auth, scopes, versioning, limits).
- **C1–C5 build:** Task 67 writes the spec; no custom-objects code is planned until Renan approves it.
- **E15 "assign to a team"** and **A18's checkbox:** they need teams (#1e, row O8) and the parity bulk bar (1a Task 33), which are built after the engine.
- **M20 "the signed PDF and certificate kept on the deal":** no file store exists for clients outside F's vault; Task 65 files it in the client's Google Drive instead.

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
| 67 | E1 | Custom objects spec for Renan's approval (GHL C1–C5; A6) | docs |
| 68 | E1 | Round-robin and weighted assignment (GHL E15; A6) | DB + logic + UI |
| 73 | E1 | Branch conditions on deals, appointments and invoices; AND/OR sets; the starting trigger (B2) | logic + integration + UI |
| 74 | E1 | Recurring and condition waits; the workflow's time zone (B3, B7) | logic + integration + UI |
| 75 | E1 | A/B split (B12) | logic + UI |
| 76 | E1 | Add to or remove from another workflow; Calculate a value (B11, B13) | logic + integration + UI |
| 77 | E1 | Add contacts in bulk: now, at a set time, in batches (B4) | DB + UI |
| 78 | E1 | List folders, filters, Needs attention, delete and restore (B9) | DB + UI |
| 79 | E1 | Trigger "Deal has not moved" (B10) | DB |
| 80 | E1 | Template gallery for existing clients (B5) | logic + UI |
| 19 | E1 | Demo recorder and seed; **E1 gate** (§13 Demo) | integration + gate |
| 20 | E2 | Google OAuth, Vault refresh token, the poll seam (§6) | connector |
| 21 | E2 | Email through Gmail, unsubscribe and review links, staff notices, daily failing alert (§6, §9, §11) | connector |
| 22 | E2 | Appointments and Google Calendar (§3 waits, §6) | connector |
| 81 | E2 | Workflow send window and default sender (B7) | DB + logic + UI |
| 23 | E2 | E2 templates, "Mark replied"; **E2 gate** (§7, §14.9) | packs + gate |
| 24 | E3 | Payment seam, invoices, payments, default provider, manual payments, HQ and dashboard numbers (A1) | DB + logic |
| 25 | E3 | Stripe agency billing, the AI add-on flag, agency dunning, Proposal "pay" (§6, §7, PR6) | connector |
| 26 | E3 | Stripe Connect with no platform fee, disconnect, overdue sweep, invoice chaser; **E3 gate** (§6, §7, PR5, PR7) | connector + gate |
| 69 | E3 | Connect invite links (GHL Q8; A6) | DB + route + UI |
| 27 | E4 | The client's own Twilio account and numbers, Send SMS, status callbacks (§6, PR2) | connector |
| 28 | E4 | Inbound texts, STOP, opt-out phrases, 21610 (§5 revocation) | connector |
| 29 | E4 | A2P help: prefilled form, checks, fees first, API or guided filing, status poll (§6, PR4) | connector + UI |
| 70 | E4 | GoHighLevel texting: the client's GHL account as SMS provider (spec GHL scope addition; A5, PR9) | connector |
| 82 | E4 | Team alerts: in the app, by text, to the assigned person (B6) | DB + connector + UI |
| 58 | E4 | The client's own bulk email sender, Resend (PR8; moved from E10) | connector |
| 30 | E4 | SMS paths in templates; **E4 gate** (§7) | packs + gate |
| 83 | E5 | Calls on the client's Twilio numbers: forwarding, voicemail, missed calls, text-back (PR11) | DB + connector + UI |
| 31 | E5 | Google Business Profile reviews (§6) | connector |
| 32 | E5 | Approval step and approvals (§8) | logic + UI |
| 33 | E5 | AI step for clients with the AI add-on, monthly cap, review reply; **E5 gate** (§8, PR10) | logic + gate |
| 71 | P | Lead scoring (GHL A41; A6) | DB + UI |
| 34–38 | P | Payments depth (A4) | mixed |
| 72 | P | Funding and credit client messages: F's reminder seam goes live (A8) | DB + logic |
| 39–44 | P | Processors (A1); **P gate** in 44 | mixed |
| 45–49 | E6 | Zapier/Make/n8n, Slack, Google Ads leads, Calendly, Clio Grow; **E6 gate** in 49 | connectors |
| 50–51 | E7 | Meta Lead Ads, CallRail; **E7 gate** in 51 | connectors |
| 52–53 | E8 | BoldSign, Microsoft 365; **E8 gate** in 53 | connectors |
| 54–56 | E9 (Part 2) | QuickBooks Online + Payments, Jobber, Housecall Pro; **E9 gate** in 56 | connectors |
| 57, 59–66 | E10 (Part 2) | Retell, Telnyx, Google Ads API, Clio Manage, ServiceTitan, Xero, DocuSign/Dropbox Sign, Google Drive, Cal.com; **E10 gate** in 66 | connectors |

Order: strictly 1–18, 67, 68, 73–80, 19–22, 81, 23–26, 69, 27–29, 70, 82, 58, 30, 83, 31–33, 71, 34–38, 72, 39–57, 59–66 (83 tasks). A phase gate is `npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`, all PASS, with the pass counts per suite recorded in the task report.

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
  conditions.ts      T73  CONDITION_FIELDS, branchWhenSchema, matchesWhen, loadFacts, describeWhen
  split.ts           T75  splitPath
  calc.ts            T76  calculate
  list-filter.ts     T78  parseListParams, filterWorkflows, needsAttention
  gallery.ts         T80  galleryFrom, describeDefinition
  links.ts           T21  linkToken, readLinkToken (/u/, /r/)
  scoring.ts         T71  SUGGESTED_SCORING_RULES, ruleSentence
src/lib/connectors/
  http.ts            T8   providerFetch
  recorder.ts        T19  demo recorder
  sms-inbound.ts     T28  handleInboundSms (Twilio, Telnyx and GHL share it)
  ghl-sms/           T70  spec, sms (ghlSmsSender), inbound
  invites.ts         T69  INVITE_STARTERS
  client-messages.ts T72  sendClientMessage (F's seam)
  google/ (T20–22, T31, T65)  stripe/ (T25–26)  twilio/ (T27–30, T83)  resend/ (T58)  ai/ -> src/lib/ai/step.ts (T33)
  slack/ calendly/ clio/ meta/ callrail/ esign/ microsoft/ quickbooks/ jobber/ housecallpro/ retell/ telnyx/ googleads/ servicetitan/ xero/ calcom/   (E6–E10)
src/lib/payments/    T24+ provider.ts, capabilities.ts, invoice-math.ts (T34), providers/{manual,stripe,square,paypal,authorizenet,nmi,quickbooks,lawpay}.ts, financing.ts (T43)
src/lib/actions/{workflows,connections,payments,approvals,scoring,alerts,reviews,client-messages}.ts
src/lib/app-url.ts   T15  appUrl(path) from APP_URL (EF14)
src/app/api/engine/route.ts, src/app/api/hooks/** , src/app/api/oauth/**/callback/route.ts
src/app/(public)/u/[token]/route.ts, src/app/(public)/r/[token]/route.ts, src/app/(public)/c/[token]/route.ts, src/app/(public)/c/callback/[provider]/route.ts (T69)
docs/superpowers/specs/<date>-custom-objects-design.md   T67
src/app/(app)/clients/[clientId]/workflows/{page.tsx,templates/page.tsx,[workflowId]/page.tsx,[workflowId]/runs/page.tsx}   src/app/(app)/alerts/page.tsx (T82)
src/app/(app)/clients/[clientId]/settings/{connections,closed-days,scoring}/page.tsx, .../payments/page.tsx
src/components/{workflow-list,workflow-builder,step-card,test-run,run-log,connections-panel,closed-days-form,contact-automations,approval-card,invoice-editor,bulk-add,template-gallery,notification-bell,alert-phone-form}.tsx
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
| Stripe API version, Connect OAuth for Standard | 25, 26 | https://docs.stripe.com/connect/oauth-reference ; https://docs.stripe.com/upgrades | OAuth still offered for connecting existing Standard accounts (the Stripe skill now routes new platforms to Accounts v2; then the account pays its own fees and has the full dashboard); `Stripe-Account` header (direct charges, no application fee); deauthorization; current API version (skill: `2026-08-26.dahlia`); the AI add-on prices' metadata on a subscription |
| Twilio client-owned account | 27 | https://www.twilio.com/docs/usage/webhooks/webhooks-security ; https://www.twilio.com/docs/iam/api/account ; https://www.twilio.com/docs/messaging/services/api | callbacks signed with the owning account's Auth Token; Account `type` and `status`; Messaging Service create and numbers; number search, buy and monthly price; the empty-balance error code |
| Twilio Messages idempotency | 27 | https://www.twilio.com/docs/messaging/api/message-resource | whether create accepts an idempotency key; without one, sends stay at-most-once (`unknown`) |
| Twilio STOP auto-reply | 28 | https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out | default STOP reply on Messaging Services, and whether it can be turned off or edited; decides if Trifecta sends its own confirmation |
| GHL Conversations API | 70 | https://marketplace.gohighlevel.com/docs/ (Conversations: send a new message; Contacts; private integrations; rate limits; webhooks) | send endpoint, body and response; the scope a private integration token needs; rate limits (GHL-PARITY Q1 gives 100 per 10 s and 200,000 a day, partly 3P); whether the location's A2P status is readable; how replies and STOP reach Trifecta without a key in a URL; whether GHL adds its own opt-out line |
| Twilio A2P inside a client-owned account | 29 | https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-standard-onboarding ; https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/onboarding-isv-api | which steps (profile, brand, service link, campaign) the API can do with the client's own credentials (API mode) and which are Console only (guided mode); status values; fees with the date read; rejection codes |
| GBP reviews API | 31 | https://developers.google.com/my-business/content/review-data ; prereqs page [B1] | list-reviews endpoint, reply endpoint, 300 QPM after approval |
| AI prices and model ids | 33 | https://platform.claude.com/docs/en/about-claude/pricing ; https://platform.claude.com/docs/en/about-claude/models/overview | `claude-haiku-4-5-20251001` $1/$5, `claude-sonnet-5-5` $2/$10, `claude-opus-5-5` $4/$20 per 1M input/output tokens; structured outputs on all three |
| Tips on each provider's hosted page | 34, 39–42 | each provider's docs | whether the hosted page offers tips (surcharging is not researched: M23 SKIP) |
| Each processor (Square, PayPal, Authorize.net, NMI, QuickBooks Payments, LawPay) | 39–42, 54, 44 | listed in each task | API, auth, hosted checkout or link, webhook signing, refunds, fees, approval gate |
| Financing providers with a public API | 43 | listed in the task | which provider sends an application link by API; pick one or cut |
| Each E6–E10 connector | 45–66 | listed in each task | every † or unverified CN fact the task uses |
| A2P use case for staff alert texts | 82 | https://www.twilio.com/docs/messaging/compliance/a2p-10dlc (campaign use cases) | whether a client's registered campaign may carry alerts to the business's own staff; if not, the text channel ships hidden |
| Resend with the client's own key | 58 | https://resend.com/docs/api-reference | key permissions; domain create and verify; webhooks by API; `Idempotency-Key`; the mailbox daily limits shown in the select |
| Twilio voice | 83 | https://www.twilio.com/docs/voice/twiml | `<Dial>` with several numbers, `timeout`, `action`; `<Record>`; a number's `VoiceUrl`; recording media read with the account's credentials |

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
  - `LIMITS = { steps: 100, branches: 10, depth: 5, goals: 5, triggers: 10, waitDefaultDays: 90, waitMaxDays: 365, gotoDefault: 3, gotoMax: 20 } as const` (spec §3, [A]; `triggers` [A], Amendments B1).
  - `GOAL_EVENTS` (event kinds a goal or an event wait may name; tasks append): `message.replied`, `payment.received`, `appointment.booked`, `link.clicked`, `review.received`, `opportunity.stage_entered`.
  - `type OnFail = { mode: "stop" } | { mode: "continue" } | { mode: "task"; title?: string } | { mode: "path"; nodes: WorkflowNode[] }`.
  - Nodes (`id` matches `^n_[a-z0-9]{6,16}$`, unique in the whole tree):
    - `{ id; type: "action"; kind: string; params: unknown; on_fail?: OnFail; purpose?: "marketing" | "transactional"; content_class?: ContentClass; send_anyway?: boolean }` (`ContentClass` is F's `"status" | "document" | "stip" | "appointment"`, imported as a type from `src/lib/funding/templates.ts`; gate 2a reads it for status-only clients, Task 5)
    - `{ id; type: "wait"; wait: { kind: "duration"; minutes: number } | { kind: "until"; at: string } | { kind: "record"; field: "appointment.starts_at" | "invoice.due_on"; offset_minutes: number } | { kind: "event"; event: string; on_timeout: WorkflowNode[] }; max_days: number /* default 90, 1–365 */; if_passed?: "continue" | "skip" | "exit" }`
    - `{ id; type: "if_else"; branches: { label: string; when: SegmentFilter; nodes: WorkflowNode[] }[] /* 1–10 */; else: WorkflowNode[] /* required key */ }`
    - `{ id; type: "go_to"; target: string; max: number /* default 3, 1–20 */ }`, `{ id; type: "exit" }`
    - `{ id; type: "approval"; approver: { role: "owner_or_admin" } | { user_id: string }; reviews: string[]; timeout_hours: number /* 1–168 */; on_timeout: WorkflowNode[] }` (executor in Task 32).
  - `type WorkflowTrigger = { id: string; kind: string; params: unknown; filter?: SegmentFilter }` (`id` matches `^t_[a-z0-9]{6,16}$`, unique among the workflow's triggers; a run records it, Task 3, and a branch can test it, Task 73).
  - `type WorkflowDefinition = { schema: 1; triggers: WorkflowTrigger[] /* 1–10; any one starts the workflow (OR); at most one schedule */; settings: { subject: SubjectType; reentry: "never" | "after_end" | "queue"; stop_on_reply: boolean; pause_on_closed_days: boolean }; goals: { on: string; then: { exit: true } | { go_to: string } }[]; nodes: WorkflowNode[] }`. Settings defaults: `contact`, `after_end`, `false`, `false`.
  - `type PublishError = { nodeId: string | null; code: string; message: string }`.
  - `parseDefinition(raw: unknown, mode: "draft" | "strict"): { ok: true; def: WorkflowDefinition } | { ok: false; errors: PublishError[] }`. `draft` checks structure only (node types, ids, nesting, `else` present, 1–10 triggers with unique ids), so an auto-saved half-filled step is storable. `strict` also checks limits, that every kind is registered, that at most one trigger is `schedule` (code `ONE_SCHEDULE`, "A workflow can have one schedule."), and each action's and trigger's params against its registered schema (code `INVALID_PARAMS`, message from the zod issue).
  - Tree helpers: `walkNodes(def): { node: WorkflowNode; depth: number; listPath: string }[]` (document order), `findNode(def, id)`, `firstNodeId(def): string | null`, `nextNodeId(def, id): string | null` (next sibling; at the end of a branch, an `on_fail` path, an event wait's `on_timeout` or an approval's `on_timeout`, the node after the parent; null at the end of the workflow), `newNodeId(random?: () => number): string`, `newTriggerId(random?: () => number): string`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/definition.test.ts — wf(nodes, extra) builds a workflow with one contact.created trigger (id t_new001); a(kind, params) builds an action node with a fresh id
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
test("content_class takes only F's four classes", ...)   // "status" ok; "promo" → draft ok false
test("nextNodeId: a branch rejoins after its if_else, an on_fail path rejoins after its action, the last node ends", ...)
test("newNodeId makes ids the schema accepts", () => expect(newNodeId(() => 0.5)).toMatch(/^n_[a-z0-9]{6,16}$/));
test("two triggers parse; an 11th is refused; a second schedule trigger is ONE_SCHEDULE", ...)   // contact.created + contact.tag_added ok (core kinds only: lead.received arrives in Task 11, EF33); 11 → ok false; two schedule → errors[0].code "ONE_SCHEDULE"
test("trigger ids are unique and newTriggerId makes ids the schema accepts", ...)              // a duplicate t_ id → DUPLICATE_ID; newTriggerId(() => 0.5) matches /^t_[a-z0-9]{6,16}$/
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
  - `type PlaceholderContext = { client: { name: string; timezone: string; booking_url: string | null; review_url: string | null }; location: { phone: string | null; address: string | null } | null; contact: { first_name: string | null } | null; appointment: { starts_at: string } | null; invoice: { hosted_url: string | null } | null; owner: { name: string | null } | null; drafts: Record<string, string>; event: Record<string, string>; vars: Record<string, string> }` (EF34: `event` holds the trigger's `{{event.<name>}}` values; `vars` holds values earlier steps wrote, so `invoice.pay_link` resolves `vars.pay_link ?? invoice.hosted_url`, Task 24).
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
  | `CALL_TRIGGER_SMS` | no `send_sms` when any of the workflow's trigger specs has `call: true` | "Texts cannot follow a call trigger until counsel confirms it." |

  Tasks 73 and 75 add `UNKNOWN_FIELD`, `UNKNOWN_TRIGGER` and `SPLIT_TOTAL` to this table.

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
test("a clean template has no publish errors", ...)       // a local copy of the Task 17 speed-to-lead definition (publishErrors does not check trigger kinds; lead.received is registered in Task 11)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same command and `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/placeholders.ts src/lib/automation/publish-check.ts tests/unit/automation/placeholders.test.ts tests/unit/automation/publish-check.test.ts`, then `git commit -m "feat(engine): placeholder registry and publish checks"`.

---

### Task 3: Engine tables, closed days and the guards

**Files:**
- Create: `supabase/migrations/<stamp>_engine_tables.sql` (`npx supabase migration new engine_tables`), `supabase/tests/engine_tables.test.sql`
- Modify: `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `supabase/tests/access.test.sql`, `src/lib/database.types.ts` (generated)

**Interfaces:**
- Produces (SQL), every client table with `client_id bigint not null references public.clients (id) on delete cascade`, `unique (client_id, id)`, `created_at`, `updated_at` and the `set_updated_at` trigger; children use composite `(client_id, <parent>_id)` foreign keys:
  - `public.workflows`: `id`, `key text` (pack template key; `unique (client_id, key)`), `name text not null check (char_length(name) between 1 and 120)`, `draft jsonb not null`, `enabled boolean not null default false`, `current_version_id bigint` (no FK; set only by `workflow_publish`, comment says so), `trigger_kinds text[] not null default '{}'` (the kinds of the current version's triggers; index `workflows_trigger_kinds on public.workflows using gin (trigger_kinds) where enabled`), `next_fire_at timestamptz`, `alerted_on date` (Task 21), `folder text check (folder is null or char_length(folder) between 1 and 60)` (Task 78), `deleted_at timestamptz` (set only by `workflow_delete`, Task 78), `created_by uuid default auth.uid() references auth.users on delete set null`. Grants: `select` to authenticated; **column** grants `insert (client_id, key, name, draft, folder)` (`key` lets Task 80 add a pack template under RLS; `check (key is null or key ~ '^[a-z][a-z0-9_]{0,39}$')`; EF22) and `update (name, draft, folder)`. Policies: select, insert (with check), update (using and with check) on `accessible_client_ids()`. No delete grant or policy: a workflow is deleted only through `workflow_delete` (Task 78), restorable for 90 days, then purged.
  - `public.workflow_versions`: `workflow_id`, `version int not null check (version >= 1)`, `definition jsonb not null`, `needs text[] not null default '{}'`, `published_by uuid`, `published_at timestamptz not null default now()`; `unique (workflow_id, version)`; FK `(client_id, workflow_id) → workflows on delete cascade`. Authenticated: select only.
  - `public.enrollments`: `workflow_id`, `version_id` (FK `(client_id, version_id) → workflow_versions`), `contact_id` (FK `(client_id, contact_id) → contacts on delete cascade`, nullable), `subject_type text not null check (subject_type in ('contact','opportunity','invoice','appointment','client'))`, `subject_id bigint not null`, `status text not null default 'active' check (status in ('active','paused','failed','completed','exited'))`, `node_id text`, `visit_no int not null default 1`, `next_run_at timestamptz`, `locked_until timestamptz`, `attempt int not null default 0`, `first_failed_at timestamptz`, `wait jsonb not null default '{}'`, `vars jsonb not null default '{}'`, `goto_counts jsonb not null default '{}'`, `error_code text`, `reentry_pending boolean not null default false`, `test boolean not null default false`, `caused_by_event_id bigint`, `trigger_id text` (the trigger that started the run; null for a test run), `started_by uuid references auth.users on delete set null` (the member who started it by hand or in bulk), `job_id bigint` (the bulk add that started it, Task 77; no FK, like `caused_by_event_id`), `started_at timestamptz not null default now()`, `ended_at timestamptz`. Indexes: `enrollments_one_live on (workflow_id, subject_type, subject_id) where status in ('active','paused','failed') and not test` (unique: one live run per subject; a failed run blocks a new one until a person retries, skips or removes it), `enrollments_due on (next_run_at) where status = 'active'`, `(client_id, contact_id)`, `(client_id, workflow_id, status)`. Authenticated: select.
  - `public.step_runs`: `enrollment_id` (FK `(client_id, enrollment_id) → enrollments on delete cascade`), `node_id text not null`, `visit_no int not null`, `status text not null check (status in ('started','done','failed','unknown','skipped'))`, `attempt int not null default 0`, `provider text`, `provider_ref text`, `message_id bigint`, `error_code text`; `unique (enrollment_id, node_id, visit_no)` (the step key). Authenticated: select.
  - `public.enrollment_events`, **partitioned by range (created_at)**: `id bigint generated always as identity`, `client_id`, `enrollment_id bigint` (nullable, **no FK**: history survives a run's or contact's deletion), `workflow_id bigint` (no FK), `version int`, `node_id text`, `kind text not null check (kind in ('started','step_done','step_failed','step_unknown','held','blocked','branch','waiting','resumed','goal','paused','failed','completed','exited','retried','skipped','removed','moved','approved','rejected'))`, `reason_code text`, `detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 2000)`, `actor_user_id uuid references auth.users on delete set null`, `test boolean not null default false`, `created_at`, `updated_at` (+ trigger), primary key `(id, created_at)`, index `(client_id, enrollment_id, created_at)`. Partitions live in schema `private` (closed to API roles): `private.ensure_event_partitions(p_months_ahead int default 2) returns void` creates `private.enrollment_events_YYYY_MM` for this month through `p_months_ahead`, plus `private.enrollment_events_default`; the migration calls it. Grants: authenticated `select`; service_role `select, insert` only (append-only for the engine as well).
  - `public.client_closed_days`: `label text not null check (char_length(label) between 1 and 80)`, `starts_on date not null`, `ends_on date not null check (ends_on >= starts_on)`, `repeats_yearly boolean not null default false`, `check (not repeats_yearly or ends_on - starts_on < 366)`. No count or length cap (GHL caps 15 ranges of 15 days, `ghl-seen-in-app.md`). Policies: select on `accessible_client_ids()`; insert, update, delete on `admin_client_ids()`. Trigger `audit_settings` (Team & roles' `private.audit_settings()`), so every change is a `settings.client_closed_days.*` audit row.
  - `private.automation_events` (schema `private`; reached only through service-role functions): `id identity`, `client_id` (FK cascade), `kind text not null`, `source text not null`, `external_id text not null`, `subject_type text`, `subject_id bigint`, `contact_id bigint`, `payload jsonb not null default '{}'`, `caused_by_enrollment_id bigint`, `not_before timestamptz` (a bulk add's batch time, Task 77: the event is not matched before it), `processed_at timestamptz`, `created_at`; `unique (client_id, source, external_id)`; index `(id) where processed_at is null`.
  - New columns: `contacts.timezone text check (timezone is null or char_length(timezone) between 1 and 64)` (IANA, validated by the contact actions with `timeZone` from `src/lib/actions/common.ts`; Decision 4); `clients.booking_url text`, `clients.review_url text`, each `check (… is null or … ~ '^https://')`; `tasks.engine_key text` with `unique (client_id, engine_key)` (engine-made tasks are made once).
- Guards: extend the catalog guards to partitioned tables: in `schema.test.sql` the RLS, created/updated and grant-matrix guards, and in `rls.test.sql` the select-policy and policy-verb guards, read `c.relkind in ('r', 'p')`. In the grant matrix (full-string branches, EF11), `enrollment_events` joins the `authorizations` branch (`'authenticated:SELECT,service_role:INSERT,service_role:SELECT'`) and `workflows`, `workflow_versions`, `enrollments`, `step_runs` join the read-only branch (the column grants on `workflows` do not appear in `relacl`). The partition guards to change are `schema.test.sql:135,139,151` and `rls.test.sql:398,404`. Policy verbs: `workflows` → `'INSERT,SELECT,UPDATE'`; `workflow_versions`, `enrollments`, `step_runs`, `enrollment_events` → `'SELECT'`. `rls.test.sql` fixtures: one row per client in each new public table (a workflow with a version, a run, a step run, an event, a closed day); `access.test.sql` fixtures: the same rows for clients A, B and C. Plan counts do not change. Foreign-key indexes (EF28): `workflows (created_by)`, `workflow_versions (client_id, workflow_id)`, `enrollments (client_id, version_id)`, `enrollments (started_by)`, `step_runs (client_id, enrollment_id)`, `enrollment_events (actor_user_id)` on the parent.

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/engine_tables.test.sql` (guard block; agency 1 with M owner, D admin, S staff assigned to A; agency 2 with M2; outsider O; clients A (agency 1) and C (agency 2), each with a contact, a workflow with version 1 and a run; client A is inserted with `created_at = now() - interval '1 day'`, so its closed-day insert is audited, EF10).

```sql
-- S, aal2
select is((select count(*) from workflows), 1::bigint, 'staff reads their client''s workflows');
select lives_ok($$insert into workflows (client_id, name, draft) select a, 'Draft', '{}' from fx$$, 'staff creates a draft');
select throws_ok($$update workflows set enabled = true$$, '42501', null, 'staff cannot switch a workflow on');
select throws_ok($$update workflows set current_version_id = 1$$, '42501', null, 'staff cannot set the current version');
select throws_ok($$delete from workflows$$, '42501', null, 'staff cannot delete a workflow row');
select throws_ok($$insert into workflow_versions (client_id, workflow_id, version, definition) select a, w, 9, '{}' from fx$$, '42501', null, 'nobody adds a version through the API');
select throws_ok($$insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Xmas', '2026-12-25', '2026-12-25' from fx$$, '42501', null, 'staff cannot add a closed day');
-- D, aal2
select lives_ok($$insert into client_closed_days (client_id, label, starts_on, ends_on, repeats_yearly) select a, 'Christmas', '2026-12-25', '2026-12-26', true from fx$$, 'an admin adds a yearly closed day');
select is((select action || ':' || actor_user_id from audit_log order by id desc limit 1), 'settings.client_closed_days.insert:55555555-5555-5555-5555-555555555555', 'adding a closed day is audited');   -- superuser read (client A back-dated, EF10)
select throws_ok($$delete from workflows where name = 'Draft'$$, '42501', null, 'nobody deletes a workflow row directly: deleting goes through workflow_delete (Task 78)');
select throws_ok($$update workflows set deleted_at = now() where name = 'Draft'$$, '42501', null, 'members cannot set deleted_at');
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
- [ ] **Step 6: Commit** `git add supabase/migrations/*_engine_tables.sql supabase/tests/engine_tables.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): workflows, versions, runs, step runs, partitioned run history, closed days"`.

---

### Task 4: Workflow and run functions for people

**Files:**
- Create: `supabase/migrations/<stamp>_workflow_functions.sql`, `supabase/tests/workflow_functions.test.sql`
- Modify: `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 3 tables.
- Produces (SQL, each `security definer set search_path = ''`, revoke from `public, anon`, grant to `authenticated`; the first statement is Team & roles' `private.require_client_admin(client)` for owner-or-admin functions and `private.require_client_access(client)` for the others, then aal2 (the bulk `enrollment_retry`, `enrollment_skip` and `enrollment_remove` take ids of many runs and filter by `admin_client_ids()` instead, as below); so staff get `CR007` (`ADMIN_ONLY`; EF1) and a member without access `42501`; error codes `WF001`–`WF004`; audit rows through `private.audit(...)`, ids and counts only: `workflow.published` (after `{"version": n}`), `workflow.enabled`, `workflow.disabled`, `workflow.runs_moved` (`{"runs": n}`), `runs.retried`, `runs.skipped`, `runs.removed` (`{"runs": n}`, one row per call)):
  - `private.next_fire(p_params jsonb, p_tz text, p_after timestamptz) returns timestamptz` (stable): the next local `daily_at`, the next local `monthly_day` at `at`, the next of `weekdays` (0 = Sunday … 6) at `at`, or the next of `month_days` (1–28) at `at` (the last two are Task 74's recurring wait), strictly after `p_after`, built as `(local_date + time) at time zone p_tz` so DST is right. `public.engine_next_fire(p_params jsonb, p_tz text, p_after timestamptz) returns timestamptz` wraps it for the service role (revoke from `public, anon, authenticated`).
  - `public.workflow_publish(p_workflow_id bigint, p_expected_updated_at timestamptz, p_needs text[]) returns int`: owner or admin of the workflow's client. Locks the workflow `for update`; `updated_at <> p_expected_updated_at` → `WF001` ("the draft changed after it was checked"). Inserts version n+1 with `definition = draft` and `needs`, then sets `current_version_id`, `trigger_kinds = array(select t ->> 'kind' from jsonb_array_elements(draft -> 'triggers') t)`, `next_fire_at = private.next_fire(<the schedule trigger's params>, ...)` when one trigger is `schedule`, else null. Returns n+1. The server action validates the draft first (Task 13); the executor re-validates every version and fails closed (Task 9), so an owner who calls the RPC directly with a bad draft only fails their own runs.
  - `public.workflow_set_enabled(p_workflow_id bigint, p_enabled boolean) returns void`: owner or admin. No current version → `WF003`; switching on a workflow with `deleted_at` set → `WF007` (restore it first, Task 78). Off: every `active` run of the workflow becomes `paused` with `error_code 'WORKFLOW_OFF'` and an event. On: those runs return to `active` with `next_run_at = now()`.
  - `public.workflow_restore_version(p_workflow_id bigint, p_version int) returns void`: any member with access; copies that version's definition into `draft`.
  - `public.workflow_move_runs(p_workflow_id bigint, p_apply boolean) returns int`: owner or admin. Counts runs (`active`, `paused`, `failed`) on older versions whose `node_id` exists in the current version (`jsonb_path_exists(definition, '$.**.id ? (@ == $n)', jsonb_build_object('n', node_id))`); with `p_apply` moves them and writes a `moved` event each.
  - `public.enrollment_retry(p_ids bigint[]) returns int`, `public.enrollment_skip(p_ids bigint[]) returns int`, `public.enrollment_remove(p_ids bigint[]) returns int`: each acts only on runs of clients in `admin_client_ids()` (others are ignored, so staff get 0). Retry: `failed` or `paused` (not `WORKFLOW_OFF`) → `active`, `attempt 0`, `first_failed_at null`, `error_code null`, `visit_no + 1` (a new step key: "Send again" is a deliberate new visit, spec §4.5), `next_run_at now()`, event `retried`. Skip: same, plus `wait = '{"skip": true}'`; the executor then advances past the node with event `skipped`. Remove: `exited`, `error_code 'REMOVED'`, `ended_at now()`, event `removed`; history stays. All events carry `actor_user_id = auth.uid()`.
  - `public.enrollment_start_manual(p_workflow_id bigint, p_contact_id bigint) returns bigint`: any member with access (an owner already switched the workflow on); the workflow must be on with `'manual' = any(trigger_kinds)`, else `WF004`. Inserts a `manual` automation event (source `user`, external id `gen_random_uuid()`, payload `{"match": {"workflow_id": <id>}, "actor": auth.uid()}`) for the contact and returns its id; the tick starts the run in that workflow only and records the actor as `started_by` (Task 6).

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/workflow_functions.test.sql` (guard block; agency 1 with M, D, S assigned to A, S0 with no assignment; client A in Chicago; workflow `w` with a valid draft; runs `r1` active at node `n_keep01` and `r2` active at `n_gone01`, both on version 1).

```sql
-- S, aal2
select throws_ok($$select workflow_publish((select w from fx), (select updated_at from workflows where id = (select w from fx)), '{}')$$, 'CR007', null, 'staff cannot publish');
select throws_ok($$select workflow_set_enabled((select w from fx), true)$$, 'CR007', null, 'staff cannot switch a workflow on');
-- S0, aal2
select throws_ok($$select workflow_restore_version((select w from fx), 1)$$, '42501', null, 'staff not assigned to the client reach nothing');
select is(enrollment_retry(array[(select r1 from fx)]), 0, 'staff retry changes nothing');
-- S, aal2 (assigned to A; EF26)
select lives_ok($$select workflow_restore_version((select w from fx), 1)$$, 'staff can restore a version into the draft');
-- D, aal2
select throws_ok($$select workflow_set_enabled((select w from fx), true)$$, 'WF003', null, 'a workflow with no version cannot be switched on');
select is(workflow_publish((select w from fx), (select updated_at from workflows where id = (select w from fx)), array['email_provider']), 1, 'the first publish makes version 1');
select throws_ok($$select workflow_publish((select w from fx), '2000-01-01', '{}')$$, 'WF001', null, 'a draft changed since it was checked is not published');
select is((select definition from workflow_versions where workflow_id = (select w from fx) and version = 1), (select draft from workflows where id = (select w from fx)), 'the version is the draft as it was');
select throws_ok($$update workflow_versions set definition = '{}'$$, '42501', null, 'versions are immutable');
select lives_ok($$select workflow_set_enabled((select w from fx), true)$$, 'an admin switches it on');
select is((select action || ':' || object_id from audit_log order by id desc limit 1), 'workflow.enabled:' || (select w from fx), 'switching on is audited');   -- superuser read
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
-- (superuser sets deleted_at on workflow wdel, which has a version) D:
select throws_ok($$select workflow_set_enabled((select wdel from fx), true)$$, 'WF007', null, 'a deleted workflow cannot be switched on');
-- recurring times (Task 74)
select is(private.next_fire('{"weekdays": [2], "at": "09:00"}', 'America/Chicago', '2026-10-14 15:00Z'), '2026-10-20 14:00:00+00', 'weekdays: from a Wednesday, the next Tuesday 09:00 local');
select is(private.next_fire('{"month_days": [15], "at": "09:00"}', 'America/Chicago', '2026-10-15 15:00Z'), '2026-11-15 15:00:00+00', 'month days: after 09:00 on the 15th, the 15th of next month (CST)');
select is(private.next_fire('{"weekdays": [1], "at": "09:00"}', 'America/Chicago', '2026-03-07 15:00Z'), '2026-03-09 14:00:00+00', 'weekdays across spring-forward keep 09:00 local');
select ok(not has_function_privilege('authenticated', 'public.engine_next_fire(jsonb,text,timestamptz)', 'execute'), 'engine_next_fire is for the service role only');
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
- Modify: `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `supabase/tests/access.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 3 (`client_closed_days`, `contacts.timezone`), `consents` (latest row per contact, channel and purpose: the `consentsInForce` rule, newest `captured_at` then highest `id`); `clients.pack_key` and F's four content classes (F rule 14); Team & roles' `private.require_client_access`, `private.audit_settings()`.
- Produces (tables; client-table conventions of Task 3):
  - `public.messages`: `contact_id` (FK cascade), `enrollment_id bigint`, `step_run_id bigint`, `channel text check (channel in ('sms','email'))`, `direction text check (direction in ('out','in'))`, `purpose text check (purpose in ('marketing','transactional','internal'))`, `kind text` (`'chase'` for invoice and estimate chases), `status text check (status in ('sending','sent','delivered','failed','unknown','blocked','demo','received'))`, `provider text`, `provider_id text`, `error_code text`, `subject text`, `body text`, `sent_at timestamptz`; `unique (client_id, provider, provider_id)`; index `(client_id, contact_id, created_at desc)`. Authenticated: select. A `before insert or update of subject, body` trigger `private.redact_message()` (EN4, EN14; EF9) replaces every `/d/<43-character token>` link with `[document link]` and every `/p/<43-character token>` link with `[proposal link]` (pattern `https?://\S*/d/[A-Za-z0-9_-]{43}` and its `/p/` twin), and masks every SSN or card number matched by F's patterns (`20261009102656_sensitive_guard.sql`, the same as `src/lib/funding/sensitive.ts`) with `[number removed]`; it covers outbound sends (`engine_begin`, Task 38's `message_begin`) and inbound texts (Task 28) in one place. Only the stored row changes, never the text sent.
  - `public.connections`: `provider text not null`, `status text not null default 'pending' check (status in ('pending','connected','invalid'))`, `account_ref text`, `scopes text[] not null default '{}'`, `vault_secret_name text`, `last_error_code text`, `next_poll_at timestamptz`, `poll_locked_until timestamptz`, `poll_cursor text`, `connected_by uuid references auth.users on delete set null` (index `(connected_by)`, EF28); `unique (client_id, provider)` (the default payment provider lives in `payment_settings`, Task 24). Authenticated: select. A trigger deletes the row's Vault secret on delete (the `delete_ghl_secret` pattern).
  - `public.messaging_settings`: `client_id` primary key, `a2p_status text not null default 'not_started' check (a2p_status in ('not_started','submitted','approved','rejected','suspended'))`, `twilio_subaccount_sid text`, `messaging_service_sid text`, `sms_provider text not null default 'twilio' check (sms_provider in ('twilio','telnyx','ghl'))`, `a2p_provider text check (a2p_provider in ('twilio','telnyx','ghl'))` (the provider whose registration `a2p_status` describes; written with it by Tasks 29, 59 and 70), `email_provider text check (email_provider in ('gmail','microsoft','resend'))`, `holds jsonb not null default '{"all": false, "workflows": []}'`, `paused_reason text check (paused_reason is null or char_length(paused_reason) between 1 and 200)` (set: the client's workflows are paused, GHL row O16; Task 6 stops claiming its runs), `marketing_sms_per_day int not null default 3 check (marketing_sms_per_day between 0 and 3)`, `sms_per_day int not null default 5 check (sms_per_day between 0 and 5)`, `quiet_start time not null default '09:00' check (quiet_start >= '09:00')`, `quiet_end time not null default '20:00' check (quiet_end <= '20:00' and quiet_end > quiet_start)`, `sunday_start time not null default '12:00' check (sunday_start >= '12:00' and sunday_start < quiet_end)` (owners may narrow the window, never widen it: Decision 3), `stop_confirmation boolean not null default true`. Authenticated: select; column grants `insert (client_id, sms_provider, email_provider, holds, paused_reason, marketing_sms_per_day, sms_per_day, quiet_start, quiet_end, sunday_start)`, `update` of the same minus `client_id`; insert and update policies on `admin_client_ids()`; trigger `audit_settings` (`private.audit_settings()`).
  - `private.sms_suppressions`: `client_id` (FK cascade), `phone_sha256 bytea not null`, `source text not null check (source in ('stop','opt_out_phrase','21610','ghl_dnd','manual'))`, `created_at`, `lifted_at timestamptz` (set by Task 28's `sms_opt_in` for a later START; EF36); primary key `(client_id, phone_sha256)`; never trimmed (CH §3, §7: 5+ years). `private.phone_hash(p_phone text) returns bytea` = `sha256(convert_to(p_phone, 'UTF8'))` of the E.164 number.
  - `public.connection_secret_store(p_client_id bigint, p_name text, p_secret text) returns uuid` and `public.connection_secret_read(p_client_id bigint, p_name text) returns text` (service_role only; the `ghl_token_store` pattern with its advisory lock). The name must be `conn_<provider>_<p_client_id>` or `conn_hook_<endpoint id>` of an endpoint of `p_client_id` (Task 11), else `22023`. Both functions are `plpgsql` (late binding), so the `conn_hook_` branch may name `public.webhook_endpoints` before Task 11 creates it (EF44).
- Produces (the gate):
  - `private.sms_open_at(p_zone text, p_at timestamptz, p_start time, p_end time, p_sunday_start time) returns timestamptz`: null when `p_at` is inside the window in `p_zone` (Mon–Sat `p_start`–`p_end`, Sun `p_sunday_start`–`p_end`), else the next opening instant, computed as `(local_date + start) at time zone p_zone`.
  - `private.quiet_until(p_zone text, p_phone text, p_at timestamptz, s public.messaging_settings) returns timestamptz`: known zone → `sms_open_at` in it. Unknown zone → open only when open in both `America/New_York` and `America/Los_Angeles` (the overlap of the continental zones: Mon–Sat 12:00–20:00 ET, Sun 15:00–20:00 ET with the defaults; spec §5 gate 6), iterating `sms_open_at` between the two until both agree (at most 10 rounds). Unknown zone with a `+1907` or `+1808` number raises `ZN001`.
  - `private.closed_until(p_client_id bigint, p_at timestamptz) returns timestamptz`: null unless the client's local date (`clients.timezone`) falls in a closed range (a yearly range is compared by month and day, also across New Year); then the local midnight after the range ends, repeated for adjacent ranges.
  - `private.status_only_sms(p_client_id bigint) returns boolean` (stable): `clients.pack_key in ('funding', 'credit-repair')`, with the comment "F rule 14; Twilio rejects credit-repair and loan content (Renan 2026-10-09); `STATUS_ONLY_PACKS` in `src/lib/automation/content.ts` holds the same two keys".
  - `private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint, p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz) returns jsonb` `{ decision: 'send'|'hold'|'block', reason, until?, fallback?: 'email'|'task'|'none', first_sms }`. The caller holds `pg_advisory_xact_lock(hashtextextended('send:' || p_contact_id, 0))` (Task 7). In order, the first failure decides:
    1. `TEXT_BACK_BLOCKED` (block, `task`): channel `sms` and any of the workflow's `trigger_kinds` is `like 'call.%'` (a platform constant; mirrors `TriggerSpec.call`).
    2. `COUNSEL_HOLD` (block, `task`): `holds->>'all'` true, or the workflow id in `holds->'workflows'`.
    2a. Status-only texts (block, `email`), channel `sms` and `private.status_only_sms(p_client_id)`: `sms_provider <> 'ghl'` → `SMS_PROVIDER_NOT_ALLOWED`; `p_purpose <> 'transactional'` or `p_content_class` not in (`status`, `document`, `stip`, `appointment`) → `SMS_CONTENT_CLASS`; the contact has no deal (`opportunities` row) in the client → `SMS_NOT_A_CLIENT` ("existing clients", F rule 14; a deal is the test [A]). Email is not affected.
    3. Consent (latest row): SMS needs `granted`; transactional email needs "not revoked"; marketing email needs `granted`. Missing → `NO_CONSENT`; latest `revoked` → `OPTED_OUT`. Fallback: SMS `NO_CONSENT` → `email`; email `NO_CONSENT` → `task`; `OPTED_OUT` → `email` for an SMS step that has an email fallback (the email runs its own gate), otherwise the run goes on with no task (a person who asked not to be texted is not chased by staff; see Decisions).
    4. `OPTED_OUT` (block, fallback as in 3): SMS and `phone_hash(phone)` in `sms_suppressions` (rows with `lifted_at` set are skipped; Task 28 only writes the column, so this gate is never re-created for it, EF36).
    5. `A2P_NOT_APPROVED` (block, `email`): SMS and not (`a2p_status = 'approved'` and `a2p_provider = sms_provider`): an approval on GHL never opens Twilio, and the reverse.
    6. `CLOSED_DAY` (hold until `closed_until`): any customer message unless `p_send_anyway`. Then for SMS `QUIET_HOURS` (hold until `quiet_until`); `ZN001` → hold `ZONE_NEEDED` 24 h [A] with fallback `task` ("Set this contact's time zone").
    7. Caps over `messages` of the last 24 h with status in (`sending`,`sent`,`delivered`,`unknown`,`demo`): marketing SMS ≥ `marketing_sms_per_day` → `CAP_MARKETING`; any SMS ≥ `sms_per_day` → `CAP_SMS`; `p_kind = 'chase'` and a chase message already today → `CAP_CHASE`; hold until the oldest counted message turns 24 h old.
    - `first_sms` = no earlier outbound SMS to the contact.
    - Any exception inside the gate → hold `GATE_ERROR` 15 min [A]; the executor turns a second `GATE_ERROR` on the same visit into a block with a task (fail closed, Task 9).
  - `public.send_gate_preview(p_client_id, p_contact_id, p_channel, p_purpose, p_workflow_id, p_content_class text) returns jsonb`: definer, authenticated, first statement `private.require_client_access(p_client_id)`, then aal2 (else `42501`); returns `private.send_gate(..., now())` without a lock. Used by the test run (Task 14).
  - `public.engine_closed_until(p_client_id bigint, p_at timestamptz) returns timestamptz`: service_role wrapper for the workflow-level closed-day pause (Task 9).
- Guards: fixtures for `messages`, `connections`, `messaging_settings` (in `rls.test.sql`, and for A, B and C in `access.test.sql`); verbs `messages`, `connections` → `'SELECT'`, `messaging_settings` → `'INSERT,SELECT,UPDATE'`; grant lines: `messages`, `connections`, `messaging_settings` join the read-only branch (the `messaging_settings` column grants do not appear in `relacl`; EF11).

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/send_gate.test.sql` (guard block; client A `America/Chicago`, inserted with `created_at = now() - interval '1 day'` (its quiet-window change is audited, EF10), messaging row `approved` with `a2p_provider 'twilio'`; contacts `k` (Chicago, +12125550123, SMS and email granted), `u` (no zone, +12125550124), `ak` (no zone, +19075550125); client F on pack `funding`, messaging `sms_provider 'ghl'`, `a2p_status 'approved'`, `a2p_provider 'ghl'`, contacts `fk` (Chicago, SMS granted, one deal) and `fn` (Chicago, SMS granted, no deal); client R on pack `credit-repair` like F but `sms_provider 'twilio'` and its contact `rk` with a deal; `g(at, …)` is a pg_temp wrapper calling `private.send_gate` for `k` with defaults (purpose `transactional`, content class null), `gf(contact, at, purpose, content_class)` the same for client F, `gfmail(contact, at, purpose)` its email form, `gr(at)` for `rk` with class `status`, and `status_only_for_pack(key)` sets a scratch client's `pack_key` and returns `private.status_only_sms` for it; `gu(at)` and `ga(at)` are `g` for contacts `u` and `ak`, `g2(at)` for the re-created contact `k2`, `gmail(at, purpose)` the email form for `k`, `gcall(at)` `g` for a workflow whose `trigger_kinds` holds `call.ended`; every helper takes the named overrides `purpose`, `kind` and `send_anyway`, EF27; messages `md` (a body with `https://x.test/d/<43 characters>`) and `mc` (an inbound text holding `4111 1111 1111 1111`) are inserted as superuser).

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
-- messaging a2p_status 'approved', a2p_provider 'ghl', sms_provider 'twilio'
select is(g('2026-10-14 15:00Z') ->> 'reason', 'A2P_NOT_APPROVED', 'A2P approved for GHL does not open texts through Twilio');
-- status-only clients (gate 2a)
select is(gf((select fk from fx), '2026-10-14 15:00Z', 'transactional', 'status') ->> 'decision', 'send', 'a funding status text through GHL to a contact with a deal sends');
select is(gf((select fk from fx), '2026-10-14 15:00Z', 'marketing', 'status') ->> 'reason', 'SMS_CONTENT_CLASS', 'a funding marketing text is blocked');
select is(gf((select fk from fx), '2026-10-14 15:00Z', 'transactional', null) ->> 'reason', 'SMS_CONTENT_CLASS', 'a funding text with no message type is blocked');
select is(gf((select fn from fx), '2026-10-14 15:00Z', 'transactional', 'status') ->> 'reason', 'SMS_NOT_A_CLIENT', 'a funding text to a contact with no deal is blocked');
select is(gr('2026-10-14 15:00Z') - 'first_sms', '{"decision": "block", "reason": "SMS_PROVIDER_NOT_ALLOWED", "fallback": "email"}', 'a credit-repair client''s text through Twilio is blocked and offers email');
select is(gfmail((select fn from fx), '2026-10-14 15:00Z', 'transactional') ->> 'decision', 'send', 'email to a funding contact is not touched by the text rule');
select is((select array_agg(k order by k) from unnest(array['funding','credit-repair','hvac','law-firm']) k where pg_temp.status_only_for_pack(k)), array['credit-repair','funding'], 'exactly the funding and credit-repair packs are status-only');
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
select is((select action from audit_log order by id desc limit 1), 'settings.messaging_settings.update', 'an admin''s change to the quiet window is audited');   -- superuser read (client A back-dated, EF10)
-- S, aal2 / O, aal2
select is((send_gate_preview((select a from fx), (select k from fx), 'sms', 'transactional', null, null)) ? 'decision', true, 'staff can preview the gate for their client');
select throws_ok($$select send_gate_preview((select a from fx), (select k from fx), 'sms', 'transactional', null, null)$$, '42501', null, 'an outsider cannot');
-- redaction (EN4, EN14)
select is((select body from messages where id = (select md from fx)), 'Upload here: [document link]', 'a stored body never keeps a /d/ token');
select is((select body from messages where id = (select mc from fx)), 'my card is [number removed]', 'an inbound text with a card number is stored masked');
select ok(not has_function_privilege('authenticated', 'public.connection_secret_read(bigint, text)', 'execute'), 'secrets are read by the service role only');
```

- [ ] **Step 2: Extend the guards** as listed. **Step 3: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 4: Implement** the migration.
- [ ] **Step 5: Run** `npx supabase db reset && npm run seed:packs && npm run test:db && npm run gen:types && npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_send_gate.sql supabase/tests/send_gate.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/database.types.ts`, then `git commit -m "feat(db): messages, connections, messaging settings, suppressions and the send gate with closed days and status-only texts"`.

---

### Task 6: Event capture, matching, schedules and the claim

**Files:**
- Create: `supabase/migrations/<stamp>_engine_events.sql`, `supabase/tests/engine_events.test.sql`
- Modify: `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 3–5 (`messaging_settings.paused_reason`); `public.contacts_in_segment(bigint, jsonb)`; `public.import_contacts` as in `20261008143421_contacts_imported_at.sql`.
- Produces (SQL; service-role functions revoke from `public, anon, authenticated` and grant to `service_role`; each is `security definer` with `search_path = ''`, because it reads `private.automation_events` or calls `contacts_in_segment`, which the service role cannot, EF12):
  - `private.engine_emit(p_client_id, p_kind, p_subject_type, p_subject_id, p_contact_id, p_payload jsonb) returns void`: inserts into `private.automation_events` (source `db`, external id `gen_random_uuid()::text`, `caused_by_enrollment_id = nullif(current_setting('engine.enrollment_id', true), '')::bigint`). It does nothing when `current_setting('engine.bulk', true) = 'on'`.
  - Row triggers (after): contacts insert with `imported_at is null` → `contact.created`; contacts update of `tags` → one `contact.tag_added` / `contact.tag_removed` per tag; opportunities insert and update of `stage_id` → `opportunity.stage_entered` with `payload.match = {pipeline_key, stage_key, stage_kind}` (keys and the stage's kind, never names: a shared template can say "any won stage"); tasks update of `done_at` from null → `task.completed`. Every event carries `payload.match` (the keys a trigger's params are compared with).
  - `public.import_contacts(...)` replaced with `create or replace`: the body copied exactly from the newest definition (`20261008143421_contacts_imported_at.sql` at `1bebacf`; check again when the task runs, EF17), the only change a first statement `perform set_config('engine.bulk', 'on', true);`. A CSV or GHL import of 5,000 rows starts no runs.
  - `public.engine_event_add(p_client_id bigint, p_kind text, p_source text, p_external_id text, p_subject_type text, p_subject_id bigint, p_contact_id bigint, p_payload jsonb) returns bigint`: insert … `on conflict (client_id, source, external_id) do nothing`; returns the id, or null for a duplicate.
  - `public.engine_contact_matches(p_client_id bigint, p_contact_id bigint, p_filter jsonb) returns boolean`: `exists (select 1 from public.contacts_in_segment(p_client_id, p_filter) c where c.id = p_contact_id)`; ponytail: scans the segment; add a single-contact predicate when a client passes 10,000 contacts.
  - `public.engine_match_events(p_limit int) returns setof bigint` (new run ids). Claims unprocessed events `order by id for update skip locked limit p_limit`, and for each:
    0. Only events whose `not_before` is null or past are claimed (a bulk add's later batches wait, Task 77). ponytail: waiting batch events are skipped by the scan; give them their own index if one client queues more than 100,000.
    1. Resume: active runs of the same client and contact (or subject) whose `wait->>'event' = kind`, or whose version's `definition->'goals'` names the kind → `wait = wait || {"fired": kind, "event_id": id}`, `next_run_at = now()`. A `message.replied` event and `settings.stop_on_reply` → `wait.stop = 'REPLIED'`. Any event for a contact also sets `next_run_at = now()` on that contact's active runs whose `wait ? 'conditions'` (Task 74's condition wait re-checks at once).
    2. Start: enabled workflows of the client with `kind = any(trigger_kinds)`. Their current version's triggers of that kind are tried in order; the first whose `params <@ payload.match` (jsonb containment; empty params match any) and whose `filter` (if any) passes `engine_contact_matches` starts one run, so one event starts at most one run per workflow. A `manual` event starts only the workflow its `payload.match.workflow_id` names (manual triggers have empty params, so containment alone would start every manual workflow of the client). Then the guards, each writing an event with `reason_code` when it refuses:
       - self-trigger: the event's `caused_by_enrollment_id` is a run of this workflow → no start, and that run becomes `paused` with `SELF_TRIGGER` (spec §4.6).
       - runs per (workflow, contact): ≥ 10 started in 24 h [A] → no start, workflow-level event `blocked` / `RUNS_PER_DAY` (enrollment id null).
       - re-entry: `never` → any earlier run of (workflow, subject) refuses; `after_end` → a live run refuses (the unique index); `queue` → a live run gets `reentry_pending = true` (one pending start).
       - Insert the run at `firstNodeId` (`definition #>> '{nodes,0,id}'`), `visit_no 1`, `next_run_at now()`, `caused_by_event_id`, `trigger_id` (the trigger that matched), `started_by = (payload ->> 'actor')::uuid`, `job_id = (payload ->> 'job_id')::bigint`, `vars = coalesce(payload->'vars', '{}')` (ids and short values an event carries for `{{event.<name>}}`), event `started`.
    3. `processed_at = now()`, `payload = jsonb_build_object('match', payload->'match')` (spec §4.7: payloads cleared once processed).
  - `public.engine_fire_schedules(p_limit int) returns setof bigint`: enabled workflows with `'schedule' = any(trigger_kinds)` and `next_fire_at <= now()` (`for update skip locked`); start a `client`-subject run (with the schedule trigger's `trigger_id`) unless one is live; set `next_fire_at = private.next_fire(...)`.
  - `public.engine_claim(p_limit int) returns setof public.enrollments`: candidates `status = 'active' and next_run_at <= now() and (locked_until is null or locked_until < now())` whose client is not paused (no `messaging_settings` row, or `paused_reason is null`; GHL row O16: events still start runs and schedules still fire while paused, and nothing runs until the pause is lifted, so every run resumes at the node it reached, with its gates checked again) ordered by `next_run_at`, `for update skip locked limit p_limit * 4`; then, in a loop, at most one per `coalesce(contact_id, -id)` up to `p_limit`, each set `locked_until = now() + interval '120 seconds'` [A]; returns the claimed rows (`DISTINCT ON` cannot be combined with `FOR UPDATE`).

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/engine_events.test.sql` (guard block; client A Chicago; pipeline `sales` with stages `new`, `won`; enabled published workflows: `wc` on `contact.created`, `wt` on `contact.tag_added` `{tag: "vip"}` with reentry `after_end`, `wn` on tag `new` with reentry `never`, `wd` (daily 07:00), `w2` with triggers `t_lead01` `lead.received`, `t_hot001` tag `{tag: "hot"}` and `t_tag001` tag `{}` (in that order), `m1` and `m2` each with a `manual` trigger; `fx` holds ids; `pg_temp.match()` runs `engine_match_events(100)` and returns the count; `pg_temp.events_from(sql)` runs the statement and returns how many `automation_events` rows it added).

```sql
select is((select count(*) from private.automation_events where kind = 'contact.created'), 1::bigint, 'an inserted contact emits contact.created');
select is((select count(*) from private.automation_events where kind = 'contact.created' and contact_id = (select imported from fx)), 0::bigint, 'an imported contact does not');
select is(pg_temp.events_from($$select set_config('engine.bulk', 'on', true); update contacts set tags = tags || '{bulk}' where id = (select k from fx)$$), 0, 'a tag change made with engine.bulk on emits nothing');   -- GHL row A18: the parity bulk runs set it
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
-- several triggers (B1), after the checks above: a lead.received event for contact c1, contact c2 tagged hot, then pg_temp.match()
select is((select array_agg(trigger_id order by contact_id) from enrollments where workflow_id = (select w2 from fx)), array['t_lead01', 't_hot001'], 'a workflow with two triggers starts on either and records which one');
select is((select count(*) from enrollments where workflow_id = (select w2 from fx) and contact_id = (select c2 from fx)), 1::bigint, 'when two triggers of one workflow match one event, the first in order starts one run');
-- enrollment_start_manual(m1, k) as S
select is((select array_agg(workflow_id) from enrollments where workflow_id in ((select m1 from fx), (select m2 from fx))), array[(select m1 from fx)], 'a manual start starts only the workflow it names');
select is((select started_by from enrollments where workflow_id = (select m1 from fx)), '44444444-4444-4444-4444-444444444444'::uuid, 'and records who started it');
-- a manual event for m2 with not_before = now() + 1 hour
select is((select count(*) from enrollments where workflow_id = (select m2 from fx)), 0::bigint, 'an event whose not_before is in the future is not matched yet');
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
select is((select next_run_at <= now() from enrollments where id = (select cond_run from fx)), true, 'any event for the contact wakes a run waiting on conditions');   -- cond_run: wait {"conditions": true}, next_run_at in an hour
select is((select payload from private.automation_events where id = (select hook_event from fx)), '{"match": {"endpoint_id": 7}}', 'a processed event keeps only its match keys');
-- schedules
select is((select next_fire_at from workflows where id = (select wd from fx)), ('2026-10-15'::date + time '07:00') at time zone 'America/Chicago', 'a daily schedule fires once and sets next_fire_at to tomorrow 07:00 local');
select is(private.next_fire('{"daily_at": "07:00"}', 'America/Chicago', '2026-10-31 13:00Z'), '2026-11-01 13:00:00+00', 'across fall-back, 07:00 local is still 07:00');
-- claim
select is((select count(*) from engine_claim(25)), 2::bigint, 'engine_claim takes one run per contact');
select is((select count(*) from engine_claim(25)), 0::bigint, 'a leased run is not claimed again');
select ok((select locked_until between now() + interval '119 seconds' and now() + interval '121 seconds' from enrollments where locked_until is not null limit 1), 'the lease is 120 seconds');
-- client P: messaging_settings.paused_reason = 'Owner on holiday'; one due run, one new contact.created event
select is((select count(*) from engine_claim(25) where client_id = (select p from fx)), 0::bigint, 'a paused client''s due runs are not claimed');
select is((select count(*) from enrollments where client_id = (select p from fx) and status = 'active'), 2::bigint, 'events still start runs while paused, and nothing runs until resume');
-- paused_reason = null
select is((select count(*) from engine_claim(25) where client_id = (select p from fx)), 2::bigint, 'after resume both runs are claimed');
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
- Produces (SQL, service_role only; every function takes `p_client_id` first so `scopedDb.rpc` can call it, and refuses a run of another client; each is `security definer`, EF12):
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
    | `stage_move` | `pipeline_key`, `stage_key` | resolve the stage in the deal's pipeline by keys; the `move_opportunity` updates (stage, status, `closed_at`, `stage_change` activity); F's `funding_won_guard` refuses a move to a won stage of a `business_funding` or `personal_funding` pipeline with `CR024` (Mark funded closes those deals); the pipelines upgrade later reroutes automated moves through its move function and skips archived pipelines (EN8), and this task builds against today's stage update |
    | `deal_create` | `pipeline_key?`, `stage_key?`, `name`, `value_cents` | insert opportunity on the run's contact; without keys, the client's first pipeline (lowest position) and its first open stage |
    | `owner_assign` | `user_id` | the run's contact (or deal, for a deal subject); only a member who reaches the client: an owner or admin of its agency, or staff with a `client_assignments` row for it (else `EN001`); the check is `p_client_id in (select private.client_ids_of(<user_id>))`, the function Team & roles already uses (EF6) |
    | `run_start` | `workflow_id` | a `manual` automation event for the run's contact naming that workflow of the client (`payload.match.workflow_id`), source `engine`, external id = the step key, `caused_by_enrollment_id` = this run; matching then applies the target's re-entry rule and the loop guards (Tasks 6, 76) |
    | `runs_exit` | `workflow_ids` (bigint[]) or `all_others: true` | the contact's live runs (`active`, `paused`, `failed`; not test) in those workflows of the client, or in every other workflow, become `exited` with `REMOVED_BY_WORKFLOW`, `ended_at`, and a `removed` event with detail `{"by_workflow": <this run's workflow id>}` (Task 76) |

    An effect the database refuses (`23503`, `23514`, `EN001`, or F's `CR020` sensitive number, `CR021` attested figures, `CR024` funding deal to won, `CR033` funded figures) raises out of `engine_apply`, so nothing of the step is written, and the executor fails the step with that code (Task 9; EF6). Otherwise it writes event `step_done` (`detail` = effect kind and ids only), and advances by `p_next`: `{ "node_id": string | null, "next_run_at"?: ts, "wait"?: jsonb, "goto"?: { "node": id, "count": int }, "vars"?: jsonb }`. `node_id null` → `completed`, `ended_at`, event `completed`, and when `reentry_pending` a new run for the same subject starts now. Otherwise `node_id`, `visit_no + 1`, `attempt 0`, `first_failed_at null`, `locked_until null`, `next_run_at` (default now), `wait` (default `{}`), `goto_counts` and `vars` merged.
  - `public.engine_hold(p_client_id, p_enrollment_id, p_lock, p_until timestamptz, p_reason text, p_detail jsonb, p_attempt int, p_quiet boolean default false) returns boolean`: same node and visit; `next_run_at = p_until`, `attempt = p_attempt`, `first_failed_at = coalesce(first_failed_at, now())` for failure reasons (`TRANSIENT`, `CONNECTION_INVALID`, `GATE_ERROR`), `locked_until null`, event `held` with the reason, except when `p_quiet` (Task 74's hourly condition re-checks write no history row).
  - `public.engine_stop(p_client_id, p_enrollment_id, p_lock, p_status text, p_reason text, p_detail jsonb) returns boolean`: `p_status in ('failed','paused','exited','completed')`; `ended_at` for `exited` and `completed` (and the queued re-entry start); event of the same kind.
  - `public.engine_begin(p_client_id, p_enrollment_id, p_lock, p_node_id, p_visit_no, p_provider text, p_send jsonb) returns jsonb`. Lease and visit checks. If a step run exists for the key: return `{"existing": status, "step_run_id", "message_id"}` (the executor applies the lost-outcome table; it never makes a second message). For a customer message (`p_send = { channel, purpose, kind?, content_class?, send_anyway?, subject?, body }`): take `pg_advisory_xact_lock(hashtextextended('send:' || contact_id, 0))`, call `private.send_gate` (with `content_class`, null when absent); not `send` → return `{"go": false, …decision}` with no step run and no message. Otherwise insert the step run `started` (and for a send the `messages` row `sending` with the rendered body) and return `{"go": true, "step_run_id", "message_id", "first_sms"}`.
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
select throws_ok($$select engine_apply(... '{"kind":"owner_assign","user_id":"<S0>"}' ...)$$, 'EN001', null, 'staff not assigned to the client cannot become the owner');
select throws_ok($$select engine_apply(... '{"kind":"stage_move","pipeline_key":"business_funding","stage_key":"funded"}' ...)$$, 'CR024', null, 'a stage move to won on a funding pipeline is refused with CR024 and changes nothing');   -- client FD on pack funding, its deal in business_funding (EF6)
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
select is((select count(*) from enrollment_events where enrollment_id = (select s3 from fx) and kind = 'held'), 0::bigint, 'a quiet hold writes no history row');   -- engine_hold(... 'CONDITION_WAIT', '{}', 0, true)
-- run_start and runs_exit (Task 76): run r3 of workflow w for contact k; k also has a live run ro in workflow wo
select is((select count(*) from private.automation_events where kind = 'manual' and source = 'engine' and (payload #>> '{match,workflow_id}')::bigint = (select wo from fx)), 1::bigint, 'run_start queues one manual start for the named workflow, once per step key');   -- applied twice with the same key
select is((select status || ':' || error_code from enrollments where id = (select ro from fx)), 'exited:REMOVED_BY_WORKFLOW', 'runs_exit ends the contact''s run in the other workflow');
select is((select detail ->> 'by_workflow' from enrollment_events where enrollment_id = (select ro from fx) and kind = 'removed'), (select w from fx)::text, 'and its history says which workflow removed it');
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
- Consumes: `Delivery` (Task 1); F's `claimProblems(text: string, ctx?: ClaimContext): string[]` (`src/lib/funding/claims.ts`).
- Produces (`errors.ts`):
  - `class ProviderError extends Error { constructor(readonly code: string, readonly status: number | null, readonly reached: boolean, readonly retryAfterMs: number | null) }`; `message === code`.
  - `type FailureClass = "permanent" | "auth" | "rate_limit" | "transient" | "unknown"`; `PERMANENT_CODES = new Set(["TWILIO_21610"])` (tasks add codes).
  - `classify(error: unknown, delivery: Delivery): FailureClass`: 401/403 → `auth`; 429 → `rate_limit`; other 4xx or a code in `PERMANENT_CODES` → `permanent`; `reached === false` → `transient`; 5xx, timeout or any non-`ProviderError` → `unknown` when `delivery === "at_most_once"`, else `transient` (spec §4.5 table).
  - `RETRY_LADDER_MS = [60_000, 300_000, 1_800_000, 7_200_000, 28_800_000, 86_400_000]`, `RETRY_TOTAL_MS = 72 * 3_600_000`, `AUTH_WAIT_MS = 72 * 3_600_000`, `GATE_ERROR_HOLD_MS = 15 * 60_000` (all [A], spec §4.5, §5).
  - `retryDelayMs(attempt: number, firstFailedAt: number | null, now: number, random: () => number = Math.random): number | null`: full jitter `max(1_000, floor(random() * RETRY_LADDER_MS[attempt]))`; null when `attempt >= 6` or the delay would pass 72 h since the first failure.
- Produces (`http.ts`): `providerFetch(provider: string, url: string, init: RequestInit, opts?: { timeoutMs?: number /* 10_000 */; deadline?: number; mapError?: (status: number, body: unknown) => string | null; fetchImpl?: typeof fetch }): Promise<Response>`. Non-2xx: read at most 16 KB of the body, `code = mapError?.(…) ?? \`${PROVIDER}_HTTP_${status}\``, throw `ProviderError(code, status, true, retryAfter)` (`Retry-After` seconds or HTTP date). Timeout → `${PROVIDER}_TIMEOUT` (reached). A connection error before any response (`ECONNREFUSED`, `ENOTFOUND`) → `${PROVIDER}_UNREACHABLE`, `reached: false`. Nothing from the URL query, headers or body goes into the error.
- Produces (`content.ts`): `STATUS_ONLY_PACKS = ["funding", "credit-repair"] as const` (the TypeScript twin of `private.status_only_sms`, Task 5) and `isStatusOnly(packKey: string | null): boolean`; `contentCheck(text: string, opts: { channel: "sms" | "email"; purpose: "marketing" | "transactional" | "internal"; firstSms: boolean; businessName: string }): { ok: true; text: string } | { ok: false; code: "CARD_NUMBER" | "REG_Z_TERM" | "REVENUE_PROMISE" }`, on the **rendered** text; and `clientCopyProblem(authored: string): "CLIENT_COPY_CLAIM" | null`, on the step's **own** text with its placeholders unfilled (EF7) (spec §5 gate 8):
  - `clientCopyProblem` (run for a status-only client's customer messages): any `claimProblems(authored)` → `CLIENT_COPY_CLAIM` (F rules 11–12: no claims, no "AI", tool or CRM names). It never sees rendered output, so a contact or business whose name is a tool word ("Claude") never blocks a message (F Task 3 review ruling); F's own templates are checked with F's `messageProblems(template, values)` instead (Task 72).
  - A first SMS gets `"<business name>: "` in front when the name is missing, and `" Reply STOP to opt out."` at the end when no `reply stop` is present (Twilio policy, CH §2).
  - `hasCardNumber(text)` = F's `findSensitive(text) !== null` (`src/lib/funding/sensitive.ts`: a card number that passes Luhn, or an SSN) → `CARD_NUMBER`; no second Luhn or pattern is written here (EF31).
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
test.each(["4111 1111 1111 1111", "4111-1111-1111-1111", "123-45-6789"])("card number or SSN %s blocks", ...)
test.each(["4111 1111 1111 1112", "+1 (212) 555-0123", "Invoice 1234567890123"])("%s is not a card number", ...)  // Luhn fails / too short
test("Reg Z terms block marketing and pass transactional", ...)   // "Only $99/mo with 0 down payment"
test("revenue promises block every purpose", ...)                 // "We guarantee 20 more jobs"
test("a step whose own text names AI or the CRM is CLIENT_COPY_CLAIM; placeholders alone are not", () => {
  expect(clientCopyProblem("Our AI will call you about your file.")).toBe("CLIENT_COPY_CLAIM");
  expect(clientCopyProblem("Hi {{contact.first_name}}, {{business.name}} has an update on your file.")).toBeNull();
});
test("STATUS_ONLY_PACKS is exactly funding and credit-repair", () => expect([...STATUS_ONLY_PACKS].sort()).toEqual(["credit-repair", "funding"]));
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation tests/unit/connectors`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same and `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/errors.ts src/lib/connectors/http.ts src/lib/automation/content.ts tests/unit/automation/errors.test.ts tests/unit/connectors/http.test.ts tests/unit/automation/content.test.ts`, then `git commit -m "feat(engine): error classes, retry ladder with jitter, provider fetch that logs codes only, content gate"`.

---

### Task 9: The executor: `runEngine`, internal and control steps, waits and goals

**Files:**
- Create: `src/lib/automation/run.ts`, `src/lib/automation/step.ts`, `src/lib/automation/executors.ts`, `src/lib/automation/effects.ts`, `tests/integration/engine.test.ts`, `tests/integration/engine-fixture.ts`
- Modify: `tests/integration/db.ts` (add `Fixture.owner()` and `Fixture.member(role)`: a member with a TOTP factor and an aal2 session, made the way `member()` in `tests/integration/vault.test.ts` makes one, moved into `db.ts` so vitest never imports the e2e `users.ts`; EF38)

**Interfaces:**
- Consumes: Tasks 1, 2, 5–8; `scopedDb`; `checklistTasks`, `checklistOf`; `failureCode` pattern of `src/lib/sync/worker.ts`.
- Produces:
  - `run.ts` (`import "server-only"` is not used: the route and the integration tests import it):
    - `ENGINE_BUDGET_MS = 35_000`, `KICK_BUDGET_MS = 8_000`, `CLAIM_BATCH = 25`, `EVENT_BATCH = 100` (R46 budget; spec §4.2).
    - `type Providers = { email?: EmailSender; sms?: SmsSender; payments?: PaymentRegistry; calendar?: CalendarProvider; esign?: EsignProvider }` (each interface is defined by the task that first needs it; absent → `CONNECTION_MISSING`).
    - `type EngineDeps = { admin: SupabaseClient<Database>; now?: () => number; random?: () => number; budgetMs?: number; providers?: Providers; post?: SafePost; log?: Pick<Console, "error"> }`.
    - `runEngine(deps: EngineDeps): Promise<{ events: number; started: number; steps: number }>`: until the budget is used: (1) `engine_match_events(EVENT_BATCH)`, (2) `engine_fire_schedules(10)`, (3) due polls (`engine_claim_polls`, Task 20; skipped until then), (4) `engine_claim(CLAIM_BATCH)`, then `runStep` for each claimed run, one `scopedDb(admin, run.client_id)` per run. Stops when a round claims nothing.
  - `step.ts`: `runStep(ctx: StepContext): Promise<void>` with `type StepContext = { db: ScopedDb; run: Tables<"enrollments">; def: WorkflowDefinition; now: number; random: () => number; demo: boolean; statusOnly: boolean; providers: Providers; post: SafePost; log: Pick<Console, "error"> }` (`statusOnly` = `isStatusOnly(clients.pack_key)`, read once per client per tick; text steps pass it to `contentCheck` as `clientCopy`, and every send passes `node.content_class` to `engine_begin`). Order:
    1. `parseDefinition(version.definition, "strict")` fails → `engine_stop failed INVALID_DEFINITION` (fail closed; versions are cached per tick).
    2. `wait.stop` (`REPLIED`) → `engine_stop exited`. `wait.skip` → `engine_apply none` to `nextNodeId`, event `skipped`. `wait.fired` that is a goal → the goal's `then` (exit, or go to its node: `engine_apply none` with `p_next.node_id`).
    3. `settings.pause_on_closed_days` and `engine_closed_until` returns a time → `engine_hold` `CLOSED_DAY`.
    4. By node type: **wait** (duration → `next_run_at = now + minutes`; until → `at`; record → `engine_stop failed NOT_BUILT` until Task 22 (`appointment.starts_at`) and Task 24 (`invoice.due_on`) add their readers here (the tables do not exist yet; EF18), then the record's date plus offset, read from the run's appointment or invoice; past → `if_passed`; beyond `max_days` → `exited` `WAIT_MAX`; event → `wait = { event, timeout_at }`, resumed by the event, else at `timeout_at` the `on_timeout` path), **if_else** (first branch whose `when` passes `engine_contact_matches`, else the else list; event `branch` with the branch index; Task 73 replaces this with `matchesWhen` over the run's record facts, Task 74 adds recurring and condition waits, Task 75 the split node), **go_to** (`goto_counts[id] < max` → target, else next; count passed in `p_next.goto`), **exit** (`engine_stop exited`), **approval** (Task 32; until then `engine_stop failed NOT_BUILT`), **action**: `internal` delivery → `engine_apply` with the spec's effect (built by `effects.ts`: `buildEffect(kind, params, record, now): Effect`, e.g. `create_task` `due_in_hours` → `due_at`, `add_stage_checklist` → `checklistTasks` rows); external → `executorFor(kind)`, wrapped by the lost-outcome table and the classes:
       - `engine_begin` → `existing: started` → `at_most_once`: `engine_finish unknown` (never re-sent); `same_id_resend` and `idempotent_key`: call again with the same key; `existing` done/failed/unknown → advance.
       - not `go` → gate decision: `hold` → `engine_hold` (a second `GATE_ERROR` 15 min later → block); `block` → fallback: `email` when the node has `email_fallback` params and the email passes its own gate, else the node's `on_fail` (default `task` "Text not sent: no SMS consent. Contact them another way." with the reason in words; `OPTED_OUT` → `continue`).
       - Text steps: for a status-only client, `clientCopyProblem(<the step's own text>)` first, before any placeholder is filled (`CLIENT_COPY_CLAIM` → task; EF7); then `renderText` (`MISSING_VALUE` → permanent failure `MISSING_VALUE <key>`), then `contentCheck` on the rendered text (block → task).
       - Provider errors by `classify`: permanent → `on_fail`; auth → connection `invalid` (+ `last_error_code`), `engine_hold CONNECTION_INVALID` for up to 72 h, then `failed`; rate_limit → `engine_hold` until `retryAfterMs`, attempt unchanged; transient → `retryDelayMs` → hold with attempt + 1, or `failed` (dead letter) when null; unknown → `engine_finish unknown` and advance.
       - A database refusal from `engine_apply` (`23503`, `23514`, `EN001`, `CR020`, `CR021`, `CR024`, `CR033`; Task 7) → permanent failure with that code, logged as `{ code, ids }`, and `on_fail` applies; `REASON_TEXT` (Task 14) gains `CR024` "funding deals are closed with Mark funded", `CR020` "the text held a sensitive number", `CR021` and `CR033` "these funding figures are locked", `EN001` "that person does not work on this client" (EF6).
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
test("a client paused mid-run resumes at the same node", ...)   // paused_reason set while the run waits at n_wait01; ticks run nothing; cleared → the run goes on from n_wait01's next node, visit_no unchanged by the pause
test("a step with a missing placeholder fails permanently into its on_fail task", ...) // MISSING_VALUE business.booking_link → task, no send
test("a refused effect fails into on_fail with its code", ...)   // a stage move to won on a funding pipeline → CR024 → the on_fail task (EF6)
test("a contact named Claude still gets a funding status message", ...)   // status-only client; the step's own text is clean, the rendered text holds "Claude" → sent (EF7)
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
- Create: `src/app/api/engine/route.ts`, `src/lib/automation/kick.ts`, `src/lib/automation/providers.ts`, `supabase/migrations/<stamp>_engine_cron.sql`, `supabase/tests/engine_cron.test.sql`, `tests/integration/engine-route.test.ts`
- Modify: `tests/unit/admin-client-guard.test.ts` (F's guard test, ruling 54: extend its allow-list), `src/proxy.ts` (matcher), `tests/unit/proxy-matcher.test.ts`, `docs/go-live.md` (§3 Vault secrets, §6 Vercel), `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` (ruling 53), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `runEngine`, `ENGINE_BUDGET_MS`, `KICK_BUDGET_MS` (Task 9); `bearerMatches`, `failureCode` (`src/lib/sync/worker.ts`); `createAdminSupabase`.
- Produces:
  - `src/lib/automation/providers.ts` (`import "server-only"`): `liveProviders(): Providers` (returns `{}` here; each connector task adds its sender).
  - `POST /api/engine` (`src/app/api/engine/route.ts`): `export const maxDuration = 60`; `WORKER_SECRET` trimmed, missing → 500 "Engine not configured"; `bearerMatches` fails → 401; `runEngine({ admin: createAdminSupabase(), providers: liveProviders() })` → `Response.json({ events, started, steps })`; an error → 500 "Engine failed" and `console.error("engine failed", { code: failureCode(error) })`. `GET` → 405 with `Allow: POST`.
  - `kickEngine(): void` (`kick.ts`): `after(() => runEngine({ admin: createAdminSupabase(), providers: liveProviders(), budgetMs: KICK_BUDGET_MS }).catch((error) => console.error("engine kick failed", { code: failureCode(error) })))`. Intake routes call it after their commit so speed-to-lead answers within the minute (CW-2.2); the lease makes a race with the cron tick harmless (spec §4.2).
  - Migration `engine_cron`:
    - `private.call_engine_tick() returns bigint`: a copy of `private.call_sync_worker` in `20261008053927_worker_cron_trim.sql`, reading Vault `engine_url` and the existing `worker_secret`, trimmed the same way, doing nothing when either is unset (locally `engine_url` stays unset; a manual check uses `http://host.docker.internal:<this worktree's PORT>/api/engine`, never the funding app's 3000; EN6); revoke from `public, anon, authenticated, service_role`.
    - Schedule `engine-tick`: `'30 seconds'` when `(select string_to_array(extversion, '.')::int[] from pg_extension where extname = 'pg_cron') >= '{1,5}'`, else `'* * * * *'` (Verify first, below).
    - `private.engine_maintenance() returns void`, scheduled `engine-maintenance` at `'17 3 * * *'`: `ensure_event_partitions(2)`; drop `private.enrollment_events_YYYY_MM` partitions older than 13 months and delete default-partition rows older than 13 months (Decision 5); delete `messages` older than 13 months, except those of a status-only client (`private.status_only_sms`, Task 5), which are kept 5 years (F spec retention table: "call and text records, 5 years", TSR 310.5); set `payload = jsonb_build_object('match', payload->'match')` on events older than 7 days and delete processed events older than 7 days (spec §4.7); delete `cron.job_run_details` older than 7 days [A] (AE B5: Supabase does not clean it). Consent rows and `sms_suppressions` are never touched (5+ years).
  - `src/proxy.ts` matcher: add `api/engine(?:/|$)`, `api/hooks/`, `u/` and `r/` to the exclusions, beside `api/worker` and `p/`.
  - Ruling 53, inserted after ruling 52 and before F's ruling 54 (number order): "Ruling 53 (extends rulings 9 and 54): service-role code may live only in the files listed in `tests/unit/admin-client-guard.test.ts` (the test F's ruling 54 created) — besides ruling 54's files, the worker and engine routes, `src/lib/automation/kick.ts`, `src/app/api/hooks/**`, `src/app/api/oauth/**`, the public link routes `src/app/(public)/u/**` and `src/app/(public)/r/**`, `src/lib/actions/ghl.ts`, and the server-action files that must use the service role after their access check: `src/lib/actions/connections.ts` (Tasks 27, 29, 54, 70), `src/lib/actions/payments.ts` (Tasks 24, 38), `src/lib/actions/reviews.ts` (Task 31) and any later one, each added to the test's `ALLOWED` by the task that first imports the admin client; each reaches the database through `scopedDb`, except cross-client calls that return a client id or a client's due rows and touch nothing else (the engine's claim functions, `webhook_endpoint_resolve`, the `connect_invite_*` service functions, and a route's lookup of its client by subaccount, page, account or connection id); the test fails when any other file imports `@/lib/supabase/admin` — the engine runs without a user (spec 2026-10-09 §14.6) — cost if wrong: a new service-role file needs its own reviewed line in the allow-list."
- **Verify first:** in the pg_cron README (https://github.com/citusdata/pg_cron#readme) confirm that `'[1-59] seconds'` schedules exist from pg_cron 1.5; and in the hosted Supabase project (Database → Extensions) read the pg_cron version and the Postgres version (≥ 15.1.1.61, AE B2). Record both in the report.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/proxy-matcher.test.ts: add to "goes through the proxy": "/api/engines", "/api/hooksx", "/users", "/reports", "/rx"
// and to "skips the proxy": "/api/engine", "/api/hooks/in/abcdefghijklmnopqrstuvwx", "/api/hooks/twilio/status", "/u/tok", "/r/tok"
// tests/unit/admin-client-guard.test.ts (F's file): append the ruling 53 globs to its allow-list (called ALLOWED here; keep F's name); add
test("the engine's service-role files are on the allow-list", () => expect(ALLOWED).toEqual(expect.arrayContaining(["src/app/api/engine/route.ts", "src/lib/automation/kick.ts"])));
// F's existing test (no file outside the allow-list imports @/lib/supabase/admin) must keep passing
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
delete from vault.secrets where name in ('engine_url', 'worker_secret');   -- superuser, inside the file's transaction: a local secret cannot break the test (EN6)
select is(private.call_engine_tick(), null, 'without Vault secrets the tick does nothing');
-- (superuser creates private.enrollment_events_<now - 14 months> and <now - 12 months> partitions with a row each, a processed event 8 days old with payload, a cron.job_run_details row 8 days old)
select lives_ok($$select private.engine_maintenance()$$, 'maintenance runs');
select is((select count(*) from pg_class where relname = 'enrollment_events_' || to_char(now() - interval '14 months', 'YYYY_MM')), 0::bigint, 'a partition older than 13 months is dropped');
select is((select count(*) from pg_class where relname = 'enrollment_events_' || to_char(now() - interval '12 months', 'YYYY_MM')), 1::bigint, 'a 12-month-old partition is kept');
select is((select count(*) from private.automation_events where processed_at < now() - interval '7 days'), 0::bigint, 'processed events leave after 7 days');
select is((select count(*) from messages where id in ((select old_msg_hvac from fx), (select old_msg_funding from fx))), 1::bigint, 'a 14-month-old message is deleted, except a funding client''s, kept 5 years');
select is((select count(*) from cron.job_run_details where end_time < now() - interval '7 days'), 0::bigint, 'cron history is trimmed');
select ok(not has_function_privilege('service_role', 'private.engine_maintenance()', 'execute'), 'only the cron owner runs maintenance');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/proxy-matcher.test.ts tests/unit/admin-client-guard.test.ts`, `npm run test:int -- tests/integration/engine-route.test.ts`, `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; add to `docs/go-live.md` §3 the `engine_url` secret (`select vault.create_secret('https://<app>/api/engine', 'engine_url');`) and the check that `engine-tick` runs, and to §6 the Vercel Firewall rate-limit rules for `/api/hooks/*`, `/u/*`, `/r/*` (spec §11 Abuse), and to §6 `APP_URL=https://<app>` (EF14).
- [ ] **Step 4: Run** the same commands, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/app/api/engine/route.ts src/lib/automation/kick.ts src/lib/automation/providers.ts src/proxy.ts supabase/migrations/*_engine_cron.sql supabase/tests/engine_cron.test.sql tests/integration/engine-route.test.ts tests/unit/proxy-matcher.test.ts tests/unit/admin-client-guard.test.ts docs/go-live.md docs/superpowers/rulings/2026-10-07-core-crm-rulings.md src/lib/database.types.ts`, then `git commit -m "feat(engine): engine route on pg_cron, the kick, maintenance and retention, ruling 53"`.

---

### Task 11: Webhooks in

**Files:**
- Create: `src/lib/automation/webhooks.ts`, `src/lib/connectors/webhooks/spec.ts`, `src/app/api/hooks/in/[publicId]/route.ts`, `supabase/migrations/<stamp>_webhook_endpoints.sql`, `supabase/tests/webhook_endpoints.test.sql`, `tests/unit/automation/webhooks.test.ts`, `tests/integration/hooks.test.ts`
- Modify: `src/lib/automation/catalog.ts` (one spread line), `tests/unit/admin-client-guard.test.ts` (allow-list), `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `supabase/tests/access.test.sql`, `src/lib/database.types.ts`

**Used by:** trigger "Webhook received" → the speed-to-lead template (Task 17); the E6 presets (Zapier, Make, n8n, Google Ads lead forms); the Connections page (Task 15).

**Interfaces:**
- Consumes: `connection_secret_read` (Task 5), `engine_event_add` (Task 6), `import_contacts` (fill-only, R42), `prepareImportRows` (`src/lib/contacts/prepare-import.ts`: phones normalized, sensitive numbers removed; EF19), `normalizePhone` (ruling 21), `kickEngine` (Task 10), `scopedDb`.
- Produces (SQL):
  - `public.webhook_endpoints`: `direction text not null check (direction in ('in','out'))`, `name text not null check (char_length(name) between 1 and 80)`, `public_id text unique` (in: 24 base64url characters), `url text check (url is null or url ~ '^https://')` (out), `preset text`, `auth_mode text not null default 'standard' check (auth_mode in ('standard','header_key','payload_key'))`, `header_name text`, `payload_key_path text`, `id_path text`, `mapping jsonb not null default '{}'`, `field_list text[] not null default '{}'`, `enabled boolean not null default true`, `lead_source boolean not null default true`, `vault_secret_name text`, `last_delivery_at timestamptz`, `last_status int` (the last delivery's time and HTTP status, inbound or outbound, written by the service role only; GHL row Q2); `check ((direction = 'in') = (public_id is not null))`, `check ((direction = 'out') = (url is not null))`. Grants: `select, delete`; column `update (name, url, mapping, field_list, enabled, header_name, payload_key_path, id_path)`; policies: select on `accessible_client_ids()`, update and delete on `admin_client_ids()`. A delete trigger removes the Vault secret and writes the audit row `webhook.deleted` (id only: an outbound URL can carry a secret path, so no URL is ever audited).
  - `public.webhook_endpoint_create(p_client_id bigint, p_direction text, p_name text, p_url text, p_preset text) returns table (id bigint, public_id text, secret text)`: definer, `private.require_client_admin(p_client_id)` then aal2 first; secret `'whsec_' || encode(extensions.gen_random_bytes(32), 'base64')` stored as `conn_hook_<id>`; the only time the secret leaves the database (shown once); audit `webhook.created` (id, direction). `public.webhook_endpoint_rotate(p_id bigint) returns text`: same checks, new secret, audit `webhook.rotated`.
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
  5. `mapPayload` → `prepareImportRows` (an SSN or card number in any mapped value is removed with the warning `SENSITIVE_REMOVED` and no value, as CSV import does; EF19) → `import_contacts(p_rows: [row], p_fill_only: true)` through `scopedDb`; a contact it created gets `imported_at = null` again (a webhook lead is a lead on the dashboard and HQ); consent rows (`source` `webhook:<endpoint name>`, `evidence` from `evidence_path`, `captured_at now()`).
  6. `engine_event_add` kind `lead.received` when the endpoint's `lead_source` is true, else `webhook.received`; source `hook:<endpoint id>`, the external id, subject contact, payload `{ "match": { "source": "webhook", "endpoint_id": id } }` (no body kept). A duplicate (null) answers 200 `{ "ok": true, "duplicate": true }`.
  7. `kickEngine()`, then 200 `{ "ok": true }`. Errors: 500 `{ "error": "Failed" }`, logged by code only. Every answer for a known endpoint (steps 3–7) writes its `last_delivery_at` and `last_status`.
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
test("a contact made by intake counts as a lead", ...)
test("a lead whose custom field holds an SSN is created without it and answers 200", ...)   // EF19              // imported_at null
```

```sql
-- supabase/tests/webhook_endpoints.test.sql (guard block)
select throws_ok($$select * from webhook_endpoint_create((select a from fx), 'in', 'Site form', null, 'generic')$$, 'CR007', null, 'staff cannot create an endpoint');      -- S, assigned to A
select ok((select secret like 'whsec_%' from webhook_endpoint_create((select a from fx), 'in', 'Site form', null, 'generic')), 'an admin creates one and sees the secret once'); -- D
select is((select count(*) from vault.secrets where name like 'conn_hook_%'), 1::bigint, 'the secret is in Vault');
select is((select action from audit_log order by id desc limit 1), 'webhook.created', 'creating an endpoint is audited without its URL or secret');   -- superuser read
select ok(not exists (select 1 from information_schema.columns where table_name = 'webhook_endpoints' and column_name like '%secret' and column_name <> 'vault_secret_name'), 'the table holds no secret');
select throws_ok($$select * from webhook_endpoint_create((select a from fx), 'out', 'Zap', 'http://hooks.example.com', null)$$, '23514', null, 'an outbound URL must be https');
select is((select count(*) from webhook_endpoints), 0::bigint, 'another agency''s admin sees none');   -- M2
select throws_ok($$select webhook_endpoint_rotate((select e from fx))$$, '42501', null, 'and cannot rotate it');
-- (D deletes it)
select is((select count(*) from vault.secrets where name like 'conn_hook_%'), 0::bigint, 'deleting an endpoint deletes its secret');
select ok(not has_function_privilege('authenticated', 'public.webhook_endpoint_resolve(text)', 'execute'), 'only the service role resolves a public id');
```

- [ ] **Step 2: Guards:** fixture row for `webhook_endpoints` (and A, B, C rows in `access.test.sql`); verbs `'DELETE,SELECT,UPDATE'`; grant line: a new full-string branch `'authenticated:DELETE,authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'` (the column update grant does not appear in `relacl`; EF11).
- [ ] **Step 3: Run** `npm test -- tests/unit/automation/webhooks.test.ts`, `npx supabase db reset && npm run test:db`, `npm run test:int -- tests/integration/hooks.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the Interfaces; add `src/app/api/hooks/**` to the admin-client allow-list.
- [ ] **Step 5: Run** the same commands, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** `git add src/lib/automation/webhooks.ts src/lib/connectors/webhooks/spec.ts "src/app/api/hooks/in/[publicId]/route.ts" src/lib/automation/catalog.ts supabase/migrations/*_webhook_endpoints.sql supabase/tests/webhook_endpoints.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql tests/unit/automation/webhooks.test.ts tests/unit/admin-client-guard.test.ts tests/integration/hooks.test.ts src/lib/database.types.ts`, then `git commit -m "feat(hooks): signed inbound webhooks with dedupe, field mapping, consent evidence and the kick"`.

---

### Task 12: Webhooks out and the SSRF guard

**Files:**
- Create: `src/lib/automation/net.ts`, `src/lib/connectors/webhooks/send.ts`, `tests/unit/automation/net.test.ts`, `tests/integration/hooks-out.test.ts`
- Modify: `src/lib/connectors/webhooks/spec.ts`, `src/lib/automation/catalog.ts`, `src/lib/automation/executors.ts`, `src/lib/automation/run.ts` (default `post = safePost`), `tests/unit/automation/registry.test.ts`

**Used by:** action "Send a webhook" (hand-off to Zapier, Make, n8n or any tool; recipes in Task 45).

**Interfaces:**
- Consumes: `signStandardWebhook` (Task 11), `ProviderError` (Task 8), `connection_secret_read`.
- Produces (`net.ts`):
  - `isBlockedAddress(ip: string): boolean` with Node's `net.BlockList` (stdlib): IPv4 `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, `240.0.0.0/4`; IPv6 `::/96` (unspecified, loopback and IPv4-compatible), `100::/64`, `2001:db8::/32`, `64:ff9b::/96`, `fc00::/7`, `fe80::/10`, `ff00::/8`. An IPv4-mapped address (`::ffff:a.b.c.d` or `::ffff:hhhh:hhhh`) is converted to IPv4 first. Anything `net.isIP` rejects is blocked.
  - `type SafePost = (url: string, body: string, headers: Record<string, string>) => Promise<{ status: number }>`.
  - `createSafePost(opts?: { lookup?: typeof dns.lookup; request?: typeof https.request; timeoutMs?: number /* 10_000 */; maxBytes?: number /* 65_536 */ }): SafePost` and `safePost = createSafePost()`. Rules (spec §11): `https:` and port 443 only, else `ProviderError("WEBHOOK_URL_REFUSED", 400, false, null)`; a literal IP host is checked directly (Node calls no lookup for it); otherwise `https.request` gets `lookup` = a guard that resolves with `dns.lookup(host, { all: true })`, refuses (`WEBHOOK_ADDRESS_REFUSED`, 400) when any address is blocked, and hands back exactly the checked address(es), honouring `options.all` (Node's happy-eyeballs asks for all), so the socket connects to a checked address and a rebinding answer cannot swap it; `servername` = the host for TLS; no redirect is followed (a 3xx is a status like any other); the body is read up to `maxBytes`, then the response is destroyed; only the status is returned; timeout → `WEBHOOK_TIMEOUT` (reached).
- Produces (action): `webhook.send` "Send a webhook", group `Hand-off`, delivery `same_id_resend`, `defaultOnFail: "stop"`, params `{ endpoint_id: number; fields: WebhookField[] }` where `WEBHOOK_FIELDS = ["contact.first_name", "contact.last_name", "contact.email", "contact.phone", "contact.tags", "contact.source", "opportunity.name", "opportunity.value_cents", "opportunity.stage_key", "invoice.number", "invoice.total_cents", "invoice.status"]` (contact data leaves only by an owner's explicit choice). Executor (`send.ts`): body `{ "type": "trifecta.workflow.step", "timestamp": <iso>, "data": { <chosen fields> } }`; headers `webhook-id` = the step key (the same id on a resend, so the receiver dedupes), `webhook-timestamp`, `webhook-signature` with the endpoint's Vault secret; 2xx → done; 3xx and 4xx → permanent (`WEBHOOK_HTTP_<status>`); 5xx → transient. Each attempt writes the endpoint's `last_delivery_at` and `last_status` (0 when no answer came), through `scopedDb`.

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
test("a delivery records its time and status on the endpoint", ...)          // post answers 503 → last_status 503; then 200 → 200
// tests/unit/automation/registry.test.ts (added; GHL row Q5: a connector brings its own steps)
test("webhook.send appears in the step list with the fields from its spec", () => expect(listActions().find((a) => a.kind === "webhook.send")?.fields.map((f) => f.key)).toEqual(["endpoint_id", "fields"]));
test("an SSRF target is refused and the run follows on_fail", ...)  // real safePost; endpoint url https://127.0.0.1/hook → run failed WEBHOOK_ADDRESS_REFUSED, no request made
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation/net.test.ts tests/unit/automation/registry.test.ts` and `npm run test:int -- tests/integration/hooks-out.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/net.ts src/lib/connectors/webhooks/send.ts src/lib/connectors/webhooks/spec.ts src/lib/automation/catalog.ts src/lib/automation/executors.ts src/lib/automation/run.ts tests/unit/automation/net.test.ts tests/unit/automation/registry.test.ts tests/integration/hooks-out.test.ts`, then `git commit -m "feat(hooks): signed outbound webhooks behind an SSRF guard pinned to the checked address"`.

---

### Task 13: Workflow list and builder with auto-save

**Files:**
- Create: `src/lib/automation/needs.ts`, `src/lib/automation/load.ts`, `src/lib/actions/workflows.ts`, `src/components/use-auto-save.ts`, `src/components/workflow-list.tsx`, `src/components/workflow-builder.tsx`, `src/components/step-card.tsx`, `src/app/(app)/clients/[clientId]/workflows/page.tsx`, `src/app/(app)/clients/[clientId]/workflows/[workflowId]/page.tsx`, `supabase/migrations/<stamp>_workflow_list.sql`, `tests/unit/automation/needs.test.ts`, `tests/unit/automation/auto-save.test.ts`, `tests/unit/actions/workflows.test.ts`, `tests/e2e/workflows.spec.ts`
- Modify: `src/components/app-sidebar.tsx` (Workspace gains "Workflows", icon `Workflow`, after Pipelines), `src/lib/actions/common.ts` (`CODE_MESSAGES`), `tests/e2e/design.spec.ts:424` (Workspace links 4 → 5; EF41), `tests/e2e/users.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4; `begin`, `attempt`, `dbFailure`, `fail`, `recordId`; Team & roles' `getClientPowers(clientId).admin` (`src/lib/data/load.ts`; an owner or admin of this client's agency: "may publish and switch"; never `getAgencyRole()` without the client's `agency_id`, which returns the strongest role in any agency; EF30) and `requireClientAdmin` (first check of the owner-only actions), `CODE_MESSAGES` (this task adds the codes Task 4 raises: `WF001` "Someone else changed this workflow. Reload to see their version.", `WF003` "Publish the workflow before turning it on.", `WF004` "This workflow cannot be started by hand.", `WF007` "Restore this workflow before turning it on." in `src/lib/actions/common.ts`); `useSubmit`, `EmptyState`, `StatusBadge`.
- Produces:
  - `needs.ts`: `neededConnectors(def): Needs[]`; `placeholderGaps(def, data: PlaceholderContext): string[]` (registry keys used by the workflow that resolve empty for this client); `workflowNeeds(def, status: { email: boolean; sms: boolean; a2p: string; payments: boolean; calendar: boolean; esign: boolean; connected: Set<string>; gaps: string[] }): string[]`, plain sentences: "Connect Google to send email", "Connect Twilio to send texts", "Texts wait for A2P approval", "Connect a payment provider", "Add the business phone in Settings → Locations".
  - SQL `public.workflow_run_counts(p_client_id bigint) returns table (workflow_id bigint, active int, waiting int, failed int, last_run_at timestamptz)` (security invoker, authenticated; non-test runs; `waiting` = active with `next_run_at > now()`).
  - `load.ts` (`server-only`, RLS client): `loadWorkflows(clientId): Promise<WorkflowRow[]>` (with counts and `needs`), `loadWorkflow(clientId, workflowId)` (draft, `updated_at`, versions list, `canManage`).
  - Actions (`"use server"`, `src/lib/actions/workflows.ts`):
    - `createWorkflow(input: { client_id: number; name: string }): Promise<ActionResult<{ id: number }>>` (draft: one `manual` trigger with a `newTriggerId()` id, and no steps).
    - `saveWorkflowDraft(input: { id: number; draft: unknown; base_updated_at: string }): Promise<ActionResult<{ updated_at: string }>>`: `parseDefinition(draft, "draft")`; `update … .eq("id", id).eq("updated_at", base_updated_at).select("updated_at")`; no row → `fail("Someone else changed this workflow. Reload to see their version.")`.
    - `publishWorkflow(input: { id: number; base_updated_at: string }): Promise<ActionResult<{ version: number }>>`: strict parse + `publishErrors`; errors → `{ ok: false, error: "Fix N steps before publishing.", fieldErrors: { [nodeId or "workflow"]: message } }`; else `workflow_publish(p_needs = connection providers resolved from neededConnectors and the client's settings)`.
    - `setWorkflowEnabled(input: { id: number; enabled: boolean })`, `restoreWorkflowVersion(input: { id: number; version: number })`, `moveRunsToCurrent(input: { id: number; apply: boolean }): Promise<ActionResult<{ runs: number }>>`.
  - `useAutoSave<T>(value: T, save: (value: T) => Promise<ActionResult<{ updated_at: string }>>, delayMs = 1500): { status: "saved" | "saving" | "error"; message: string }` built on the pure `autoSaveReducer(state, event)` (unit-tested). The status sits in `<p role="status" aria-live="polite">`: "Saved", "Saving…", "Not saved: <reason>".
  - List page `/clients/[clientId]/workflows` (title "Workflows"): h1 "Workflows", form "New workflow" (`method="post"`). `.card overflow-x-auto` with `<table className="data-table">`, caption "Workflows": Name and triggers (link to the builder; each trigger's `describe` under the name, joined by "or"), On or Off (a switch with label "<name> is on/off" for owners and admins; words "On"/"Off" for staff), Version ("v2", or "Draft only"), Active, Waiting, Failed (a link to the run log filtered `?status=failed`), Last run, Needs (plain sentences, or "Ready"). Switching on asks once: "Turn on <name>? It will send real messages to customers who match." with "Turn on" / "Cancel". A banner at the top lists workflows with failed runs ("2 workflows have failed runs: Speed to lead, Review request") with links. Each row has "Duplicate" (Task 18).
  - Builder page `/clients/[clientId]/workflows/[workflowId]`: name field; under "Starts when any of these happens", one trigger card per trigger ("Contact created", the trigger's params from `fields`, and "Only for contacts who…" filter rows of field, operator and value), "Add another trigger" (up to 10) and "Remove this trigger" on each card while there are two or more; then the steps as a vertical list of `StepCard`s: branches indent under their condition with their label; an "Add a step here" button between cards opens a native `<select>` grouped by `group` with `<optgroup>` (`listActions(connected)`; an unconnected action shows "(connect Google first)" and stays selectable for drafts); each card has its fields (native inputs from `ActionSpec.fields`), "What if it fails" (`on_fail` select: Stop the run / Go on to the next step / Create a task / Run these steps), "Move up", "Move down", "Delete" buttons (keyboard and screen reader friendly, no drag), and its 30-day counts "Reached N · Held N · Failed N" (from `enrollment_events`). Settings section: who it runs for, runs again (Never / After the last run ends / Queue one), stop when they reply, pause on closed days. Auto-save status top right. "Publish" (owners and admins) shows errors on their cards and a summary; staff see "Only owners and admins publish." Versions: list with "Restore into the draft"; when runs sit on older versions, "Move N running contacts to this version" (preview count, then confirm).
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
test("staff publishing gets ADMIN_ONLY, the CR007 message from CODE_MESSAGES", ...)
test("WF001, WF003 and WF004 map to their sentences", ...)
// tests/e2e/workflows.spec.ts (describe.serial; owner and staff members with TOTP; a client on the hvac pack)
test("an owner creates a workflow, adds two steps, and the draft saves itself", async ({ page }) => {
  // New workflow → "Lead follow-up"; Add a step here → Wait (15 minutes); Add a step here → Create a task ("Call them")
  await expect(page.getByRole("status")).toHaveText("Saved");
  await page.reload();
  await expect(page.getByRole("group", { name: /Create a task/ })).toBeVisible();
});
test("publish shows errors on their card, then publishes", ...)   // empty task title → card shows "Enter a title"; fill → "Published version 1"
test("an owner adds a second trigger and the list shows both, joined by or", ...)   // triggers Started from a contact + Tag added (vip) → "Started from a contact or Tag added: vip"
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
- [ ] **Step 5: Commit** `git add src/lib/automation/needs.ts src/lib/automation/load.ts src/lib/actions/workflows.ts src/components/use-auto-save.ts src/components/workflow-list.tsx src/components/workflow-builder.tsx src/components/step-card.tsx "src/app/(app)/clients/[clientId]/workflows" src/components/app-sidebar.tsx src/lib/actions/common.ts supabase/migrations/*_workflow_list.sql tests/unit/automation/needs.test.ts tests/unit/automation/auto-save.test.ts tests/unit/actions/workflows.test.ts tests/e2e/workflows.spec.ts tests/e2e/design.spec.ts tests/e2e/users.ts src/lib/database.types.ts`, then `git commit -m "feat(workflows): list with plain-words needs and a step-list builder that saves itself"`.

---

### Task 14: Test run, execution log, bulk actions and the contact's Automations

**Files:**
- Create: `src/lib/automation/describe.ts`, `src/lib/automation/test-run.ts`, `src/components/test-run.tsx`, `src/components/run-log.tsx`, `src/components/contact-automations.tsx`, `src/app/(app)/clients/[clientId]/workflows/[workflowId]/runs/page.tsx`, `supabase/migrations/<stamp>_workflow_test_log.sql`, `tests/unit/automation/describe.test.ts`, `tests/unit/automation/test-run.test.ts`
- Modify: `src/lib/actions/workflows.ts` (`runWorkflowTest`, `retryRuns`, `skipRuns`, `removeRuns`, `startManualRun`), `src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx` (an "Automations" section), `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 2, 4, 5 (`send_gate_preview`), 6 (`engine_contact_matches` semantics through `contacts_in_segment`), 13; `search_contacts` (ruling 48).
- Produces:
  - `describe.ts`: `REASON_TEXT: Record<string, string>` for every reason code of Tasks 5–9 (for example `QUIET_HOURS` "quiet hours", `NO_CONSENT` "no consent for this message", `OPTED_OUT` "they opted out", `A2P_NOT_APPROVED` "texts wait for A2P approval", `CLOSED_DAY` "the business is closed that day", `CAP_MARKETING` "the daily limit of marketing texts", `ZONE_NEEDED` "their time zone is unknown", `SELF_TRIGGER` "the workflow started itself again", `LOOP_NODE_VISITS` "the run reached 500 steps", `RUNS_PER_DAY` "10 runs for this contact in 24 hours", `WORKFLOW_OFF` "the workflow is off", `MISSING_VALUE` "a value in the message is empty", `CONNECTION_INVALID` "the connection needs to be renewed", `CONNECTION_MISSING` "nothing is connected to send this"); `describeEvent(e: { kind: string; reason_code: string | null; detail: Record<string, unknown>; node_id: string | null; created_at: string; test: boolean }, ctx: { stepLabel(nodeId: string): string; zone: string | null }): string`. Examples (spec §9): "Held: quiet hours, sends 9:00 AM Tue (contact's zone America/Chicago)", "Blocked: no SMS consent → task created", "Sent: email «Thanks for your request»" (step label, not the body), "Not sure it was sent: the provider did not answer. It will not be sent again.", "Demo: not sent". Names are joined at render time, never stored. `startReason(run: { trigger_id: string | null; started_by: string | null; test: boolean }, def: WorkflowDefinition, memberName: (userId: string) => string): string`: "Started when: <the trigger's describe>", "Started by hand by <name>", "Test run" (Task 77 adds "Added in bulk by <name> (<list>)").
  - `test-run.ts`: `simulateRun(def: WorkflowDefinition, lookups: { matches(filter: SegmentFilter): Promise<boolean>; gate(channel: "sms" | "email", purpose: string, sendAnyway: boolean, contentClass: ContentClass | null): Promise<GateDecision>; closedUntil(at: Date): Promise<Date | null>; context: PlaceholderContext; zone: string; now: Date }): Promise<TestStep[]>` with `type TestStep = { nodeId: string; kind: TestStepKind; text: string; rendered?: { subject?: string; body: string } }` (Task 73 replaces `matches` with `facts: ConditionFacts`). It walks the tree like the executor, evaluates branches and gates, renders every message with real data, fast-forwards waits ("Would wait until Tue 9:00 AM America/Chicago") and goes down the timeout path of an event wait ("No reply in the test: goes on after 15 minutes"). It applies and sends nothing.
  - SQL `public.workflow_test_log(p_workflow_id bigint, p_contact_id bigint, p_steps jsonb) returns bigint`: definer, any member with access and aal2; inserts a `test = true` run (`completed`) and one event per step (`kind`, `reason_code`, `node_id`, `test = true`), the normal log format (spec §9).
  - Actions: `runWorkflowTest(input: { id: number; contact_id: number }): Promise<ActionResult<{ steps: TestStep[] }>>` (members; the draft, strict-parsed; gates through `send_gate_preview`; logs through `workflow_test_log`); `retryRuns`, `skipRuns`, `removeRuns` (`{ ids: number[] }` → `{ count }`, owners and admins); `startManualRun(input: { workflow_id: number; contact_id: number })`; `findContactRuns(input: { workflow_id: number; q: string }): Promise<ActionResult<{ runs: { id: number; contact_name: string; status: string; node_id: string | null; started_at: string }[] }>>` (members; `search_contacts`, then that workflow's runs for the matches; the term never enters a URL).
  - Test run panel on the builder: a contact search box (client-side, calling `search_contacts` through a server action; the term never enters a URL), a result list to pick from, "Run test", then the steps in plain words with each rendered message shown in a quoted block, and the note "Nothing was sent or changed."
  - Run log page `/clients/[clientId]/workflows/[workflowId]/runs`: filters as `searchParams` (`status`, `version`, `from`, `to`, `size` 25, 50 or 100: no contact data), table in a scrolling card: a checkbox, Contact (name joined at render), Status (words), Why it started (`startReason`), Step now, Next step at (`next_run_at` of an active run in the client's zone, else "—"), Last update, Started. A row opens its timeline (`describeEvent`). For owners and admins: "Select all on this page", then "Retry", "Skip this step", "Remove", each with one confirmation stating the count. Test runs carry the badge "Test". "Find a contact's runs" is a search box posting to `findContactRuns` (results below the box). A "Steps" view (`?view=steps`) lists one row per step result from `enrollment_events` (`step_done`, `step_failed`, `step_unknown`, `held`, `blocked`, `skipped`): Step (label), Result (`describeEvent`), When, Contact; filters `step` (a node id) and `result` (`done`, `failed`, `unknown`, `held`, `blocked`, `skipped`) as `searchParams`. Under the tables: "History is kept for 13 months." (Task 10).
  - Contact page "Automations" section: the contact's runs (workflow name, status in words, step now, link to the run) and "Start a workflow" (enabled `manual` workflows; members).
- **Usability acceptance:** pick a contact by typing part of the name and press "Run test": every step shows in plain words on one screen, with "Nothing was sent or changed."; an owner retries every failed run of a workflow in 3 clicks (Failed filter, Select all, Retry) plus the confirmation.

- [ ] **Step 1: Write the failing tests.**

```ts
// describe.test.ts
test("every reason code has a sentence with no codes in it", () => { for (const [code, text] of Object.entries(REASON_TEXT)) expect(text).not.toMatch(/[A-Z_]{3,}/); });
test("startReason names the trigger, the person who started it by hand, or a test run", ...)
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
test("the run log says why each run started and when its next step runs", ...)   // "Started when: Tag added: vip", "Started by hand by <owner name>"
test("finding a contact's runs keeps the name out of the URL", ...)           // type "Wendy" → her run listed; page.url() has no "Wendy"
test("the steps view filters by step and result with the filters in the URL only", ...)   // ?view=steps&step=n_mail01&result=held
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces (`seedFailedRuns(clientId, workflowId, n)` in `tests/e2e/users.ts`, service role; Task 16 reuses it, EF45).
- [ ] **Step 4: Run** the same, then `npx supabase db reset && npm run seed:packs && npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/describe.ts src/lib/automation/test-run.ts src/components/test-run.tsx src/components/run-log.tsx src/components/contact-automations.tsx "src/app/(app)/clients/[clientId]/workflows/[workflowId]/runs/page.tsx" "src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx" src/lib/actions/workflows.ts supabase/migrations/*_workflow_test_log.sql tests/unit/automation/describe.test.ts tests/unit/automation/test-run.test.ts tests/e2e/workflows.spec.ts tests/e2e/users.ts src/lib/database.types.ts`, then `git commit -m "feat(workflows): exact test run, plain-words run log, bulk retry, skip and remove"`.

---

### Task 15: Connections, sending rules and closed days in client settings

**Files:**
- Create: `src/lib/app-url.ts` (`appUrl`, EF14) and `tests/unit/app-url.test.ts`, `src/lib/actions/connections.ts`, `src/components/connections-panel.tsx`, `src/components/webhook-endpoints.tsx`, `src/components/sending-rules-form.tsx`, `src/components/closed-days-form.tsx`, `src/app/(app)/clients/[clientId]/settings/connections/page.tsx`, `src/app/(app)/clients/[clientId]/settings/closed-days/page.tsx`, `tests/unit/actions/connections.test.ts`, `tests/e2e/connections.spec.ts`
- Modify: `src/components/client-sections.tsx` (tabs "Connections" and "Closed days" right after "Sync" and "Registrations", in the group every member sees, not in the owner/admin bracket of Access, Authorizations and Billing (`client-sections.tsx:42`); EF21), the contact page and `src/components/contact-forms.tsx` (the "Time zone" field, EF37), `src/lib/automation/catalog.ts` (`CONNECTOR_CARDS`), `src/components/workflow-list.tsx` (paused banner), `tests/e2e/design.spec.ts:303` (settings tabs 8 → 10 for the owner; EF21)

**Interfaces:**
- Consumes: Tasks 5, 11; `mappingSchema`, `PRESETS`; `timeZone`; Team & roles' `requireClientAdmin` (first check of every owner-only action here).
- Produces:
  - `CONNECTOR_CARDS: { key: ConnectorKey | "webhooks_in" | "webhooks_out"; label: string; does: string; outsideWait: string | null }[]` in `catalog.ts` (each connector task adds its card here, not in UI code). E1: "Webhooks in" ("Receive leads from forms and other tools."), "Webhooks out" ("Send records to Zapier, Make, n8n or any tool.").
  - Actions (`"use server"`): `createWebhookEndpoint(input: { client_id: number; direction: "in" | "out"; name: string; url?: string; preset?: string }): Promise<ActionResult<{ id: number; address: string | null; secret: string }>>` (through `webhook_endpoint_create`; `address` = `appUrl("/api/hooks/in/<public_id>")`, http in dev; EF14), `rotateWebhookSecret({ id })`, `saveWebhookMapping({ id, mapping, id_path?, auth_mode? })`, `deleteWebhookEndpoint({ id })`, `saveSendingRules(input: { client_id; quiet_start; quiet_end; sunday_start; marketing_sms_per_day; sms_per_day; hold_all: boolean; held_workflow_ids: number[] })` (zod refuses a wider window with "You can make the window shorter, not longer." before the database check), `saveClosedDay(input: { client_id: number; label: string; starts_on: string; ends_on: string; repeats_yearly: boolean })`, `deleteClosedDay({ id })`, `saveContactTimezone({ contact_id, timezone })` (contact page field "Time zone" with "Not set: texts go only 12:00–8:00 PM Eastern"), `setClientPause(input: { client_id: number; paused: boolean; reason?: string })` (owners and admins; pausing needs a reason of 1–200 characters; writes `messaging_settings.paused_reason`, audited by its settings trigger; GHL row O16).
  - Connections page: one card per `CONNECTOR_CARDS` entry with status in words ("Connected", "Needs reconnecting", "Not connected"), what it does, and its outside wait. Webhook endpoints card: lists endpoints (name, direction, address with a Copy button, enabled switch, last delivery in words from `last_delivery_at` and `last_status`: "Delivered Oct 9, 9:02 AM (answer 200)", "Failed Oct 9, 9:02 AM (answer 503)", "No delivery yet"); "Add inbound webhook" (name, preset select, "These are leads" checkbox, on by default) and "Add outbound webhook" (name, https address, the fields to send as checkboxes from `WEBHOOK_FIELDS` with their plain labels). After create, the secret appears once with "Copy it now: it will not be shown again." and a Copy button. A mapping editor for inbound endpoints (field path inputs, consent purpose selects). "Sending rules" card (owners and admins): the quiet window (start, end, Sunday start), daily text limits, "Pause all texts for this client (counsel hold)" and per-workflow holds. "Workflows for this client" card (owners and admins): "Pause all workflows" with a required reason, then "Resume"; while paused, the Workflows list shows the banner "Workflows are paused for this client: <reason>. Nothing runs until they are resumed." Staff see the state in words.
  - Closed days page: a list of ranges with label, dates and "Every year"; a form with Label, From, To (`type="date"`) and "Repeat every year"; owners and admins only; a note "Workflows set to pause on closed days wait; messages wait unless a step says Send anyway."
- **Usability acceptance:** an owner adds an inbound webhook in 2 clicks after typing a name (Add inbound webhook, Create) and copies the address and the secret with one Copy button each; an owner adds Christmas as a yearly closed day with three fields and Save; each connection card says in one sentence what it does and what must happen first; staff see every card but no buttons that change anything; an owner pauses a client's workflows with one switch and a reason, and resumes them with one click.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/actions/connections.test.ts (fake-supabase)
test("an endpoint is created through the RPC and the secret is returned once", ...)
test("pausing needs a reason; resuming clears it", ...)
test("a wider quiet window is refused before any write", ...)
test("a closed day ending before it starts is refused", ...)
test("an invalid time zone for a contact is refused", ...)
// tests/unit/app-url.test.ts
test("appUrl joins APP_URL and a path, and fails closed with APP_URL_MISSING without it", ...)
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
test("staff see the cards and no buttons that change them", ...)       // staff made with createMember(..., { role: "staff", clientIds: [clientId] })
test("an owner pauses a client's workflows with a reason and resumes them", ...)   // the Workflows list shows the banner, then not
test("settings pages work at 375 px and pass axe", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/actions/connections.test.ts` and `npx playwright test tests/e2e/connections.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same plus `npx playwright test tests/e2e/design.spec.ts tests/e2e/settings.spec.ts`, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/app-url.ts tests/unit/app-url.test.ts src/components/contact-forms.tsx "src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx" src/lib/actions/connections.ts src/components/connections-panel.tsx src/components/webhook-endpoints.tsx src/components/sending-rules-form.tsx src/components/closed-days-form.tsx "src/app/(app)/clients/[clientId]/settings/connections/page.tsx" "src/app/(app)/clients/[clientId]/settings/closed-days/page.tsx" src/components/client-sections.tsx src/components/workflow-list.tsx src/lib/automation/catalog.ts tests/unit/actions/connections.test.ts tests/e2e/connections.spec.ts tests/e2e/design.spec.ts`, then `git commit -m "feat(settings): connections, webhook endpoints, sending rules, closed days and pausing a client's workflows"`.

---

### Task 16: HQ flag "Workflow failing"

**Files:**
- Create: `supabase/migrations/<stamp>_hq_workflow_problems.sql`
- Modify: `supabase/tests/agency_hq_summary.test.sql`, `supabase/tests/hq_scale.test.sql`, `src/lib/hq/flags.ts`, `src/lib/hq/summary.ts`, `src/components/hq-panels.tsx`, `tests/unit/hq/flags.test.ts`, `tests/unit/hq/summary.test.ts`, `tests/e2e/hq.spec.ts`, `tests/e2e/users.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 3–7.
- Produces:
  - `public.agency_hq_summary()` gains a last column `workflow_problems int`. A new return type, so the migration drops and re-creates the function with the body copied exactly from the newest definition (`20261008200353_agency_hq_summary_bounds.sql` at `1bebacf`; check again when the task runs, EF17), the security settings and grants restated, plus one grouped CTE (no per-client loop): per client, non-test runs `failed`, plus runs `paused` with `SELF_TRIGGER` or `LOOP_NODE_VISITS`, plus `RUNS_PER_DAY` events of the last 24 h, plus connections `invalid` whose provider is in `needs` of an enabled workflow's current version. `WORKFLOW_OFF` pauses and test runs do not count. Index `enrollments_problem_idx on public.enrollments (client_id) where status in ('failed', 'paused')`.
  - `flags.ts`: `FlagInput.workflow_problems: number`; `FlagKey` adds `"workflow_failing"`; `FLAG_LABELS.workflow_failing = "Workflow failing"`, placed after F's `funding_stuck` (order today: `no_leads, overdue_work, sync_failed, funding_stuck, payment_problem, …`, `flags.ts:24`; EF40); it fires when `workflow_problems > 0` (product fact, like "Sync failed"; spec §9). `summary.ts` `HqRow` and `RawHqRow` gain `workflow_problems: number`.
  - `hq-panels.tsx`: the flag's icon `Workflow` (aria-hidden) with the words, and in the HQ table the flag is a link to `/clients/<id>/workflows`.
  - The e2e reuses Task 14's `seedFailedRuns(clientId, workflowId, 1)`; no second helper (EF45).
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
- Modify: `src/lib/packs/schema.ts`, `src/lib/packs/merge.ts`, `src/lib/packs/load.ts`, `packs/overlays/ai-agency.json`, `packs/base/{appointment,b2b,job-estimate,membership}.json` (one `never` line each; `visit.json` has none, EF32), `tests/unit/packs/{schema,merge,content}.test.ts`, `supabase/tests/apply_pack.test.sql`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `parseDefinition`, `publishErrors` (Tasks 1–2); `apply_pack` as in `20261008181313_stage_checklists.sql`.
- Produces:
  - `schema.ts`: `workflowTemplateSchema = z.strictObject({ name: text, definition: z.unknown() })` whose `.check` runs `parseDefinition(definition, "strict")` and `publishErrors`, reporting at path `["workflows", key, …]`; `lists.workflows = z.record(key, workflowTemplateSchema).optional()`; `overlaySchema.workflows = lists.workflows`.
  - `merge.ts`: `workflows = { ...base.workflows, ...overlay.workflows }` (an overlay replaces by key, R13); absent in both stays absent.
  - `load.ts`: reads `packs/shared/workflows.json` (a `Record<key, WorkflowTemplate>`) once and gives every base `workflows = { ...shared, ...base.workflows }` before `packSchema.parse`. The universal templates live in one file instead of six copies (decision below).
  - Every template writes its triggers as a `triggers` list with ids (Task 1), e.g. `"triggers": [{ "id": "t_lead01", "kind": "lead.received", "params": {} }]`; "trigger X" in later template lines means one such entry.
  - `packs/shared/workflows.json`, E1 content: `speed_to_lead` "Speed to lead" (trigger `t_lead01` `lead.received`, any source; settings subject contact, reentry `after_end`, `stop_on_reply: true`; nodes: `create_deal` (no keys: the client's first pipeline and its first stage, name "{{contact.first_name}} web lead") → `add_tag` `web_lead` → `send_email` transactional "We got your request" / "Hi {{contact.first_name}}, thanks for contacting {{business.name}}. We will get back to you shortly. If it is urgent, call us at {{business.phone}}." with `on_fail` task → wait event `message.replied`, 15 min [A], `on_timeout`: `send_email` transactional nudge → `create_task` "Call {{contact.first_name}} about their request" due in 1 hour). Later tasks add the other templates to this file.
  - `ai-agency.json`: `agency_sales_checklists` (trigger `opportunity.stage_entered` `{ pipeline_key: "sales" }`, one step `add_stage_checklist`) and `agency_onboarding_checklists` (`{ pipeline_key: "delivery" }`, same step): the manual button's logic, run automatically (spec §7); a stage with no checklist adds nothing.
  - The four `never` lines that read "Take card numbers…; send a … link" become exactly "Never take card numbers; send a payment link instead" (spec §14.10). Packs keep `version: 1` (ruling 17).
  - `apply_pack` (`create or replace`, body copied exactly from the newest definition, `20261008181313_stage_checklists.sql` at `1bebacf`; the pipelines upgrade also re-creates it, so whichever branch merges second re-copies the newest body, EN12, EF16, EF17): the only change is, after the stages, for each key of `v_def -> 'workflows'` that the client has no workflow for: insert the workflow (`key`, `name`, `draft = definition`, `enabled false`), its version 1 (`definition`, `needs '{}'`), and set `current_version_id`, `trigger_kinds`, `next_fire_at` (`private.next_fire` for a schedule trigger). Published version 1, switched off (Decision 7); a re-apply adds nothing (ruling 19).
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
  const raw = { schema: 1, triggers: [{ id: "t_x00001", kind: "contact.created", params: {} }], settings: {}, goals: [], nodes: [{ id: "n_x00001", type: "action", kind: "teleport", params: {} }] };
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

### Task 67: Custom objects spec, for Renan's approval (GHL C1–C5)

Runs after Task 18. Documents only: no code, no migration. GHL-PARITY's approval list says custom objects "need their own spec"; this task writes it so building can be planned once Renan approves.

**Files:**
- Create: `docs/superpowers/specs/<YYYY-MM-DD>-custom-objects-design.md` (the date the task runs)

**Interfaces:**
- Consumes: `docs/product/GHL-PARITY.md` rows C1–C5 (behaviour, sources, basis tags, same-or-better tests, ease of use); engine spec §2, §3, §10; `src/lib/packs/schema.ts`; `src/lib/segments/schema.ts`; Tasks 1, 3, 6, 9 (registry, client-table conventions, event capture, record waits).
- Produces: the spec, with sections: Why; GHL's behaviour per row (as GHL-PARITY gives it, with its HC sources: C1 155000003897, 155000006631, 155000006668; C2 155000004033, 155000005346; C3 155000004389; C4 155000007819; C5 ideas: custom-objects); the data model, with the choice between one generic set of tables (object types, records, links) and a table per object stated with its trade-off; RLS, grants and audit under the Global Constraints; engine use (object triggers created and changed through the registry, object actions, a record wait on an object's date field, which is C3's "better"); pack objects (HVAC equipment, roofing property and insurance claim, law matter: C4); associations with labels (C2); formula and auto-number fields (C5, Later); a usability line per screen; an acceptance table with one Same and one Better test per row; open questions for Renan. Every number keeps its source or is labelled [A]. No GHL text, branding or template is copied.

- [ ] **Step 1: Read** the consumed documents and the five rows.
- [ ] **Step 2: Write** the spec with the sections above.
- [ ] **Step 3: Check** `grep -cE "^\| C[1-5] \|" docs/superpowers/specs/*-custom-objects-design.md`. Expected: 5 (one acceptance row per GHL row), and each of those rows has a Same and a Better test.
- [ ] **Step 4: Commit** `git add docs/superpowers/specs/*-custom-objects-design.md`, then `git commit -m "docs(spec): custom objects design for approval (GHL C1–C5)"`. Report `ACTION NEEDED: Renan approves the custom objects spec` with its path; no custom-objects code is planned until he does.

---

### Task 68: Round-robin and weighted assignment (GHL E15)

Runs after Task 67. GHL (E15): an "Assign to User" action gives one user, round robin, an equal or weighted split (for example 5:2), and "only unassigned contacts" (HC 155000003300; V). Trifecta does the same, never picks someone who cannot reach the client, and keeps the split exact under concurrent ticks. Assigning to a team waits for teams (#1e, row O8).

**Used by:** action "Assign an owner" (`assign_owner`) in any workflow, such as a speed-to-lead variant that shares new leads among the team.

**Files:**
- Create: `supabase/migrations/<stamp>_assignment_rotation.sql`, `supabase/tests/assignment_rotation.test.sql`, `tests/integration/engine-assign.test.ts`
- Modify: `src/lib/automation/registry.ts` (`ParamField.input` gains `"users_weighted"`), `src/lib/automation/catalog.ts` (`assign_owner` params), `src/lib/automation/effects.ts`, `src/lib/automation/step.ts`, `src/lib/automation/describe.ts` (`REASON_TEXT.NO_ASSIGNEE`), `src/components/step-card.tsx`, `tests/unit/automation/definition.test.ts`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `engine_apply` effect `owner_assign` (Task 7); `getClientTeam` (Team & roles); `client_assignments`.
- Produces:
  - `assign_owner` params: `{ mode: "user"; user_id: string } | { mode: "rotate"; users: { user_id: string; weight: number /* integer 1–100 */ }[] /* 2–20, unique ids */; only_unassigned: boolean /* default true */ }`. The Task 1 shape `{ user_id }` is read as `mode: "user"` (zod preprocess), so older drafts stay valid.
  - SQL `private.assignment_rotations (client_id bigint not null references public.clients (id) on delete cascade, rotation_key text not null, user_id uuid not null, assigned int not null default 0, created_at, updated_at, primary key (client_id, rotation_key, user_id))`: in `private`, no API grants.
  - `public.engine_pick_owner(p_client_id bigint, p_rotation_key text, p_users uuid[], p_weights int[]) returns uuid` (service role; revoke from `public, anon, authenticated`): keeps only users who still reach the client (owner or admin of its agency, or staff with a `client_assignments` row: `p_client_id in (select private.client_ids_of(u))`, EF6); inserts their missing rows `on conflict do nothing`, locks them `for update`; picks the smallest `(assigned + 1)::numeric / weight`, ties by array order; adds 1 to its `assigned`; null when nobody is left. `rotation_key` = `<workflow id>:<node id>`. ponytail: counters only grow; add a "start the split again" button if teams change often.
  - Executor (`step.ts`, `effects.ts`): `rotate` → when `only_unassigned` and the record already has an owner, `engine_apply none` with event detail `{"skipped": "has_owner"}`; else `engine_pick_owner` → null → permanent failure `NO_ASSIGNEE` (default `on_fail` task "Nobody to assign: check the people in this step"); else `engine_apply owner_assign`. A pick whose apply is lost leaves one counter a step ahead: the split drifts by one and the step key still stops a second assignment. `REASON_TEXT.NO_ASSIGNEE` = "nobody in the step can take this contact".
  - Step card, input `users_weighted`: one row per person from `getClientTeam(clientId)`, a checkbox and a number field "Share" (default 1, so ticking names gives an equal split), and the checkbox "Only people with no owner yet" (ticked).
- **Usability acceptance:** setting a 2:1 split is ticking two names and typing 2 beside one of them, on the step card itself; the safe defaults are an equal split and "only people with no owner yet"; nothing on the card uses a code.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/assignment_rotation.test.sql (guard block; client A; owner M, admin D, staff S assigned to A, staff S0 not assigned; pg_temp.picks(n, users, weights) calls engine_pick_owner n times as service_role with a fresh rotation key and returns the count per user as text, sorted; pg_temp.picks_in_order returns the picked ids in order)
select is(pg_temp.picks(7, array[M, D], array[5, 2]), 'D:2,M:5', 'weights 5:2 give 5 and 2 over 7 picks');
select is(pg_temp.picks_in_order(4, array[M, S], array[1, 1]), array[M, S, M, S], 'an equal split alternates');
select is(engine_pick_owner((select a from fx), 'w:n2', array[S0], array[1]), null, 'a member who cannot reach the client is never picked');
select ok(not has_function_privilege('authenticated', 'public.engine_pick_owner(bigint,text,uuid[],integer[])', 'execute'), 'only the service role picks');
```

```ts
// tests/unit/automation/definition.test.ts
test("an older assign_owner { user_id } still parses as mode user", ...)
test("rotate needs 2–20 people with whole-number shares from 1 to 100", ...)
// tests/integration/engine-assign.test.ts
test("only unassigned skips a contact that already has an owner", ...)
test("two ticks at once give 10 leads 5 and 5 to two people", ...)      // Promise.all([tick(), tick()])
test("nobody left to assign makes the on_fail task", ...)                // the only person in the step is unassigned from the client
// tests/e2e/workflows.spec.ts
test("an owner sets a 2:1 split in the step card and the draft saves itself", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/automation/definition.test.ts`, `npm run test:int -- tests/integration/engine-assign.test.ts`, `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_assignment_rotation.sql supabase/tests/assignment_rotation.test.sql tests/integration/engine-assign.test.ts src/lib/automation/registry.ts src/lib/automation/catalog.ts src/lib/automation/effects.ts src/lib/automation/step.ts src/lib/automation/describe.ts src/components/step-card.tsx tests/unit/automation/definition.test.ts tests/e2e/workflows.spec.ts src/lib/database.types.ts`, then `git commit -m "feat(engine): round-robin and weighted owner assignment, only unassigned by default"`.

---

### Task 73: Branch conditions on deals, appointments and invoices, in AND/OR sets, and the trigger that started the run

Runs after Task 68 (Amendments B2). GHL's If/Else holds named branches of field, operator and value rows joined by AND or OR in groups, plus a fixed "none" branch, and "workflow trigger is / is not" is a condition, so one workflow can branch on what started it (https://help.gohighlevel.com/support/solutions/articles/155000002471-workflow-action-if-else ; seen live 2026-10-10, `docs/research/ghl/builder-observed.md`, "If/else"). Trifecta does the same over contact, deal and run fields here, and over appointment, invoice and score fields from Tasks 22, 24 and 71. Conditions read back as one sentence, and a dropdown field is compared by the words the owner sees (GHL needs option ids there, same HC page).

**Used by:** every if/else step; the condition wait (Task 74); paths such as "deal value is at least $5,000" or "started by the web form".

**Files:**
- Create: `src/lib/automation/conditions.ts`, `tests/unit/automation/conditions.test.ts`, `tests/integration/engine-branches.test.ts`
- Modify: `src/lib/automation/definition.ts` (`if_else.when`), `src/lib/automation/publish-check.ts`, `src/lib/automation/step.ts`, `src/lib/automation/test-run.ts`, `src/lib/actions/workflows.ts` (`runWorkflowTest` builds the facts), `src/components/step-card.tsx` (the condition editor), `tests/unit/automation/definition.test.ts`, `tests/unit/automation/publish-check.test.ts`, `tests/unit/automation/test-run.test.ts`, `tests/e2e/workflows.spec.ts`

**Interfaces:**
- Consumes: Task 1 (`WorkflowDefinition`, `WorkflowTrigger.id`, `SubjectType`), Task 3 (`enrollments.trigger_id`), Task 9 (`StepContext`; `engine_apply none` with event `branch`), Task 14 (`simulateRun`), `segmentFilterSchema`'s operator rules, `contacts_in_segment` (the agreement test only), ruling 26 (an empty string is missing).
- Produces (`conditions.ts`, no server imports except `loadFacts`, which takes the client it is given):
  - `type ConditionOp = "eq" | "neq" | "contains" | "gte" | "lte" | "older_than_days" | "newer_than_days" | "is_empty" | "not_empty"` (the segment operators).
  - `type ConditionField = { key: string; label: string; record: "contact" | "deal" | "appointment" | "invoice" | "run"; type: "text" | "number" | "money" | "date" | "tags" | "choice"; options?: string[] }`; `CONDITION_FIELDS: ConditionField[]`, here: `contact.email`, `contact.phone`, `contact.source` (text), `contact.tags` (tags), `contact.created_at` (date); `deal.pipeline_key`, `deal.stage_key` (choice, from the client's pipelines), `deal.stage_kind` (choice `open`, `won`, `lost`), `deal.status` (choice), `deal.value_cents` (money), `deal.created_at` (date); `run.trigger` (choice: the workflow's trigger ids, shown by their `describe`). Custom fields are `contact.custom.<key>` and `deal.custom.<key>`, typed from `field_definitions`. Tasks 22, 24 and 71 append theirs.
  - `type Condition = { field: string; op: ConditionOp; value?: string | number | boolean }`; `type BranchWhen = { any: { all: Condition[] }[] }`; `BRANCH_LIMITS = { sets: 10, conditions: 20 }` [A] (the values parity filter v2 will use, parity plan Task 25; filters v2 is not built, so they are defined here, EF39).
  - `branchWhenSchema` (zod): 1–10 sets, 0–20 conditions per set (an empty set always matches), the operator and value rules of `segmentFilterSchema` (`contains` only on tags; day operators need a whole number above 0). A v1 `{ all: SegmentCondition[] }` is preprocessed to `{ any: [{ all: <the same rows, each field prefixed "contact."> }] }`, so drafts and pack filters written before this task stay valid.
  - `type ConditionFacts = { now: number; contact: Record<string, unknown> | null; deal: Record<string, unknown> | null; appointment: Record<string, unknown> | null; invoice: Record<string, unknown> | null; run: { trigger: string | null } }`.
  - `matchesWhen(when: BranchWhen, facts: ConditionFacts): boolean`: true when any set has every condition true. Ruling 26: null, an empty or blank string and an empty array are missing, and only `is_empty` matches them; a record the run does not have makes every condition on it false except `is_empty`. Money values are cents; dates compare as instants; `older_than_days` and `newer_than_days` count from `facts.now`.
  - `loadFacts(db: ScopedDb | SupabaseClient<Database>, run: { client_id: number; contact_id: number | null; subject_type: SubjectType; subject_id: number; trigger_id: string | null }, now: number): Promise<ConditionFacts>`: the contact; the deal = the run's subject deal, else the contact's most recently updated open deal [A], with `pipeline_key`, `stage_key` and `stage_kind` joined by key; `run.trigger = trigger_id`. Tasks 22, 24 and 71 add the appointment, the invoice and the score.
  - `describeWhen(when: BranchWhen, label: (field: string) => string): string`: sets joined by ", or ", conditions by " and ", e.g. "Deal value is at least $5,000.00, or tags include vip".
- `definition.ts`: `if_else.branches[].when: BranchWhen`.
- Publish checks (Task 2 table): `UNKNOWN_FIELD` "This condition uses a field that does not exist." (a field neither in `CONDITION_FIELDS` nor `contact.custom.<key>` or `deal.custom.<key>`); `UNKNOWN_TRIGGER` "This condition names a trigger this workflow no longer has." (a `run.trigger` value not among `def.triggers[].id`).
- Executor (`step.ts`): `if_else` loads the facts once per visit and takes the first branch whose `when` passes `matchesWhen`, else the else list; event `branch` with `{ index }` (`-1` for the else list).
- Test run: `simulateRun`'s `lookups.matches` becomes `lookups.facts: ConditionFacts`, built by `runWorkflowTest` with the member's RLS client, so a test reads only what that member may read; a test run has no trigger, so `run.trigger` is null and the step says "No trigger in a test run".
- Step card, under each branch: its label; rows of field (a native `<select>` with an `<optgroup>` per record: Contact, Deal, Appointment, Invoice, This run), operator in words ("is", "is not", "includes", "is at least", "is at most", "more than N days ago", "within the last N days", "is empty", "is not empty"), and a value input by type (money in dollars, dates as `type="date"`, choices as a select of the words the owner sees); "And" between rows; "Add a condition"; "Or match this set instead" adds a set; "Add a path" (to 10); the summary line under the card is `describeWhen`.
- **Usability acceptance:** an owner builds "deal value is at least $5,000, or tags include vip" with selects and one number, and the card reads it back as that sentence; nothing shows a field key or an operator code.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/conditions.test.ts — facts(over?) builds a contact with tags ["vip"], a deal at sales/won worth 500000 cents, run.trigger "t_form01"
test("sets are OR and conditions inside a set are AND", ...)
test("a v1 contact filter parses as one set of contact fields", () =>
  expect(branchWhenSchema.parse({ all: [{ field: "tags", op: "contains", value: "vip" }] })).toEqual({ any: [{ all: [{ field: "contact.tags", op: "contains", value: "vip" }] }] }));
test("deal value at least $5,000 matches 500000 cents and not 499999", () => {
  const when = { any: [{ all: [{ field: "deal.value_cents", op: "gte" as const, value: 500000 }] }] };
  expect(matchesWhen(when, facts())).toBe(true);
  expect(matchesWhen(when, facts({ deal: { value_cents: 499999 } }))).toBe(false);
});
test("an empty or blank string is missing: only is_empty matches it (ruling 26)", ...)
test("a condition on a deal the run does not have is false, and is_empty is true", ...)
test("run.trigger matches the trigger that started the run", ...)
test("11 sets or 21 conditions in a set are refused", ...)
test("describeWhen reads the conditions as one sentence with no codes", () =>
  expect(describeWhen(bigDealOrVip, label)).toBe("Deal value is at least $5,000.00, or tags include vip"));
// tests/unit/automation/publish-check.test.ts: PUBLISH_CASES gain UNKNOWN_FIELD (field "deal.colour") and UNKNOWN_TRIGGER (value "t_gone01")
// tests/unit/automation/test-run.test.ts
test("the test run takes the branch the contact's deal matches", ...)
// tests/integration/engine-branches.test.ts
test("a branch on deal value sends big deals one way and small deals the other", ...)
test("a branch on which trigger started the run", ...)          // triggers t_form01 (lead.received) and t_tag001 (tag added); each run takes its own path
test("contact conditions agree with contacts_in_segment", ...)  // 12 filters × 6 fixture contacts: matchesWhen(prefixed filter, facts) equals membership in contacts_in_segment, called through Fixture.owner() (an aal2 member: the service role has no execute on contacts_in_segment, EF39)
// tests/e2e/workflows.spec.ts
test("an owner builds a two-set condition and the card reads it back as a sentence", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`, `npm run test:int -- tests/integration/engine-branches.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/conditions.ts src/lib/automation/definition.ts src/lib/automation/publish-check.ts src/lib/automation/step.ts src/lib/automation/test-run.ts src/lib/actions/workflows.ts src/components/step-card.tsx tests/unit/automation/conditions.test.ts tests/unit/automation/definition.test.ts tests/unit/automation/publish-check.test.ts tests/unit/automation/test-run.test.ts tests/integration/engine-branches.test.ts tests/e2e/workflows.spec.ts`, then `git commit -m "feat(engine): branch conditions on deals and the starting trigger, in AND and OR sets"`.

---

### Task 74: Recurring and condition waits, and the workflow's time zone

Runs after Task 73 (Amendments B3, B7). GHL's wait step has eight kinds: until a reply, a set time, a date, a recurring day and time, a time around an appointment or invoice, a team reply, a contact action, and until conditions are met (seen live 2026-10-10, `docs/research/ghl/builder-observed.md`, "Wait types"; https://help.gohighlevel.com/support/solutions/articles/155000002470-workflow-action-wait ; the recurring wait shipped after 273 votes, https://ideas.gohighlevel.com/automations/p/set-wait-step-to-a-specific-day). Tasks 1 and 9 cover five; this task adds the recurring wait and the condition wait, and Task 38 adds the team reply event. GHL's workflow time zone setting (the account's or the contact's, https://help.gohighlevel.com/support/solutions/articles/48001239875-workflow-settings-overview) becomes `settings.timezone`.

**Used by:** "every Tuesday at 9:00" follow-ups; "wait until the deal is won, give up after 30 days"; Task 81's send window (the same zone setting).

**Files:**
- Create: `tests/integration/engine-waits.test.ts`
- Modify: `src/lib/automation/definition.ts`, `src/lib/automation/step.ts`, `src/lib/automation/test-run.ts`, `src/lib/automation/describe.ts` (`REASON_TEXT.CONDITION_WAIT`), `src/components/step-card.tsx`, `src/components/workflow-builder.tsx` (the time zone setting), `tests/unit/automation/definition.test.ts`, `tests/unit/automation/test-run.test.ts`, `tests/e2e/workflows.spec.ts`

**Interfaces:**
- Consumes: Task 4 (`private.next_fire` with `weekdays` and `month_days`; `public.engine_next_fire`), Task 6 (any event for the contact wakes a condition wait), Task 7 (`engine_hold` with `p_quiet`), Task 73 (`BranchWhen`, `branchWhenSchema`, `matchesWhen`, `loadFacts`, `describeWhen`).
- Produces (`definition.ts`):
  - Wait kinds gain `{ kind: "recurring"; weekdays?: number[] /* 0 = Sunday … 6, 1–7 unique */; month_days?: number[] /* 1–28, unique */; at: "HH:MM" }` (exactly one of `weekdays` and `month_days`) and `{ kind: "conditions"; when: BranchWhen; recheck_minutes: number /* default 60, 15–1440, both [A] */; on_timeout: WorkflowNode[] }`; `nextNodeId` treats this `on_timeout` as it does an event wait's.
  - `settings.timezone: "contact" | "business"` (default `"contact"`): `"contact"` uses `contacts.timezone`, else `clients.timezone`; `"business"` uses `clients.timezone`.
- Executor (`step.ts`):
  - recurring → `next_run_at = engine_next_fire({ weekdays | month_days, at }, zone, now)` and on to the next node like a duration wait; beyond `max_days` → `exited` `WAIT_MAX`.
  - conditions → on the first visit, `matchesWhen(when, loadFacts(...))` true → the next node at once; false → `wait = { conditions: true, timeout_at: now + max_days }`, `next_run_at = now + recheck_minutes`, event `waiting`. Each later visit re-checks: true → the next node, event `resumed`; false before `timeout_at` → `engine_hold(..., 'CONDITION_WAIT', ..., p_quiet => true)` until `min(now + recheck_minutes, timeout_at)`; at `timeout_at` → the `on_timeout` path. Task 6 wakes the run on any event for its contact, so a payment or a stage move is seen at the next tick, not at the next hourly check.
  - `REASON_TEXT.CONDITION_WAIT` = "waiting until its conditions are met".
- Test run: a recurring wait reads "Would wait until the next Tuesday at 9:00 AM (contact's time zone)" (described, not computed); a condition wait is checked once against the test facts: met → "Conditions met: goes on", else "Conditions not met in the test: after <max_days> days it goes down the 'gave up waiting' steps".
- Step card: the wait kind select gains "Until a day of the week or month" (weekday checkboxes, or month-day numbers, and a time) and "Until conditions are met" (Task 73's condition editor, "Check again every N minutes", "Give up after N days" with its own steps). Settings section: "Days and hours follow: the contact's time zone (the business's when unknown) / the business's time zone".
- **Usability acceptance:** "every Tuesday and Thursday at 9 AM" is two checkboxes and a time; "wait until the deal is won, give up after 30 days" is one condition row and one number; the card reads both back as sentences.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/definition.test.ts (added)
test("a recurring wait needs weekdays or month days, not both, and month days stop at 28", ...)
test("a condition wait re-checks every 60 minutes by default and accepts 15 to 1440", ...)
test("settings.timezone defaults to contact", ...)
// tests/unit/automation/test-run.test.ts (added)
test("a recurring wait is described in the chosen zone, not computed", ...)
test("a condition wait not met in the test goes down its gave-up-waiting steps", ...)
// tests/integration/engine-waits.test.ts (now = Wed 2026-10-14 15:00Z; contact in America/Los_Angeles, client in America/Chicago)
test("a recurring wait resumes at the next Tuesday 9:00 in the contact's zone", ...)   // next_run_at 2026-10-20T16:00:00Z
test("with the business time zone setting it uses the client's zone", ...)             // next_run_at 2026-10-20T14:00:00Z
test("a condition wait goes on at the next tick after the deal moves to won", ...)
test("a condition wait re-checks without writing history and takes its timeout path at max_days", ...)   // three re-checks: one waiting event, no held event; at timeout the on_timeout task
// tests/e2e/workflows.spec.ts
test("an owner sets a Tuesday and Thursday 9 AM wait and the card reads it back", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`, `npm run test:int -- tests/integration/engine-waits.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/definition.ts src/lib/automation/step.ts src/lib/automation/test-run.ts src/lib/automation/describe.ts src/components/step-card.tsx src/components/workflow-builder.tsx tests/unit/automation/definition.test.ts tests/unit/automation/test-run.test.ts tests/integration/engine-waits.test.ts tests/e2e/workflows.spec.ts`, then `git commit -m "feat(engine): recurring and condition waits in the contact's or the business's time zone"`.

---

### Task 75: A/B split

Runs after Task 74 (Amendments B12). GHL's split sends contacts down 2–5 random paths whose percentages total 100; a contact always takes the same path again; statistics show the count per path (https://help.gohighlevel.com/support/solutions/articles/155000003304-workflow-action-split). The engine spec §2 listed A/B split as out; Renan's instruction of 2026-10-10 brings it in.

**Used by:** comparing two review-request wordings or two offers; the counts per path on the card.

**Files:**
- Create: `src/lib/automation/split.ts`, `tests/unit/automation/split.test.ts`
- Modify: `src/lib/automation/definition.ts`, `src/lib/automation/publish-check.ts` (`SPLIT_TOTAL`), `src/lib/automation/step.ts`, `src/lib/automation/test-run.ts`, `src/lib/automation/load.ts` (`splitCounts`), `src/components/step-card.tsx`, `tests/unit/automation/definition.test.ts`, `tests/unit/automation/publish-check.test.ts`, `tests/integration/engine.test.ts`, `tests/e2e/workflows.spec.ts`

**Interfaces:**
- Consumes: Task 1 (`walkNodes`, `nextNodeId`, `LIMITS`), Task 9 (`engine_apply none`), Task 13 (`load.ts`, step counts from `enrollment_events`).
- Produces:
  - Node `{ id; type: "split"; paths: { label: string /* 1–40 */; percent: number /* whole, 1–99 */; nodes: WorkflowNode[] }[] /* 2–5 */ }`; its paths count toward `LIMITS.branches` and `depth`; `nextNodeId` rejoins after the split as it does after an `if_else`.
  - Publish check `SPLIT_TOTAL` "The paths must add up to 100%."
  - `splitPath(percents: number[], seed: string): number` (`split.ts`): FNV-1a 32-bit of `seed`, mod 100, then the first path whose running total exceeds it. The executor's seed is `<workflow id>:<node id>:<subject type>:<subject id>`, so the same contact (or deal) takes the same path on every visit and every version.
  - Executor: `engine_apply none` to the chosen path's first node (or past the split when that path is empty), event `branch` with `{ index, split: true }`.
  - `splitCounts(workflowId: number, nodeId: string): Promise<number[]>` (`load.ts`) from `branch` events of the last 30 days; the card shows "Path A (50%): 52 · Path B (50%): 48 in the last 30 days".
  - Test run: "Would take Path A (50%): this contact always takes this path".
- **Usability acceptance:** a 50/50 split is "Split" from the step list and two labels; shares start equal, and the card says "The paths must add up to 100%." until they do.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/split.test.ts
test("the same seed always gets the same path", () => expect(splitPath([50, 50], "7:n_split1:contact:42")).toBe(splitPath([50, 50], "7:n_split1:contact:42")));
test("10,000 seeds split 50/50 and 70/30 within 2 points of their shares", ...)
test("a 1% path is reachable", ...)
// tests/unit/automation/definition.test.ts (added)
test("a split needs 2 to 5 paths with whole percents from 1 to 99", ...)
test("nextNodeId rejoins after a split", ...)
// tests/unit/automation/publish-check.test.ts: PUBLISH_CASES gain SPLIT_TOTAL (60 + 30)
// tests/integration/engine.test.ts (added)
test("a split sends each contact down one path, records it, and a returning contact keeps its path", ...)
// tests/e2e/workflows.spec.ts
test("an owner splits 50/50 and sees the count per path", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`, `npm run test:int -- tests/integration/engine.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/split.ts src/lib/automation/definition.ts src/lib/automation/publish-check.ts src/lib/automation/step.ts src/lib/automation/test-run.ts src/lib/automation/load.ts src/components/step-card.tsx tests/unit/automation/split.test.ts tests/unit/automation/definition.test.ts tests/unit/automation/publish-check.test.ts tests/integration/engine.test.ts tests/e2e/workflows.spec.ts`, then `git commit -m "feat(engine): A/B split with sticky paths and counts per path"`.

---

### Task 76: Add to or remove from another workflow, and "Calculate a value"

Runs after Task 75 (Amendments B11, B13). GHL has "add to workflow" and "remove from workflow" (this one, another, all others, or all) (https://help.gohighlevel.com/support/solutions/articles/155000002553-workflow-action-remove-from-workflow ; seen live 2026-10-10, `docs/research/ghl/builder-observed.md`, "Internal (logic)"), and a math step: add, subtract, multiply or divide on number or money fields, add or subtract days, months or years on dates, one operation at a time (https://help.gohighlevel.com/support/solutions/articles/155000003356-workflow-action-math-operation). Ending this run is the existing "End the workflow" step (`exit`). Formatter steps are not built (B11).

**Used by:** a speed-to-lead variant that hands a booked lead to the reminders workflow and takes it out of the nurture workflow; "Next service date = Last service date + 6 months"; "Balance + $50.00".

**Files:**
- Create: `src/lib/automation/calc.ts`, `tests/unit/automation/calc.test.ts`, `tests/integration/engine-other-workflows.test.ts`
- Modify: `src/lib/automation/registry.ts` (`ParamField.input` gains `"workflow"`), `src/lib/automation/catalog.ts`, `src/lib/automation/effects.ts`, `src/lib/automation/step.ts`, `src/lib/automation/describe.ts`, `src/components/step-card.tsx`, `tests/unit/automation/registry.test.ts`, `tests/e2e/workflows.spec.ts`

**Interfaces:**
- Consumes: Task 7 effects `run_start`, `runs_exit`, `field_set`; Task 4 (`'manual' = any(trigger_kinds)`); Task 6 (re-entry and loop guards on start); `field_definitions` (custom field types).
- Produces (catalog; group `Records`; delivery `internal`):
  - `workflow.start` "Add to another workflow": params `{ workflow: { key: string } | { id: number } }` (a pack template names a key; a workflow built in the client names an id). The executor resolves it in the run's client; a workflow that is off, deleted, or has no `manual` trigger fails permanently with `TARGET_NOT_STARTABLE` (default `on_fail` task "Could not add them to <name>: turn it on and give it a 'Started from a contact' trigger"); otherwise the effect `run_start`. The start then follows the target's re-entry rule and the loop guards (Task 6: a workflow that adds itself pauses with `SELF_TRIGGER`; two that feed each other stop at 10 runs a day).
  - `workflow.remove` "Remove from a workflow": params `{ from: "all_others" | { key: string } | { id: number } }` → `runs_exit`.
  - `calc` "Calculate a value": params `{ object: "contact" | "deal"; field: string /* a custom field key of type number, money or date */; op: CalcOp; amount: number | { field: string } }` with `type CalcOp = "add" | "subtract" | "multiply" | "divide" | "add_days" | "add_months" | "add_years" | "subtract_days" | "subtract_months" | "subtract_years"` → `field_set` with the result.
  - `calculate(input: { type: "number" | "money" | "date"; value: number | string | null; op: CalcOp; amount: number }): { ok: true; value: number | string } | { ok: false; code: "MISSING_VALUE" | "CALC_DIVIDE_BY_ZERO" | "CALC_TYPE" }` (`calc.ts`): money stays whole cents, rounded half away from zero; a month or year added to the 29th–31st falls on the month's last day when the day does not exist (the rule Task 35's later `nextIssueDate` also follows); a date operation on a number or money field, or the reverse, is `CALC_TYPE`.
  - `REASON_TEXT`: `TARGET_NOT_STARTABLE` "the other workflow is off or cannot be started by hand", `CALC_DIVIDE_BY_ZERO` "a calculation divided by zero", `CALC_TYPE` "the calculation does not fit the field's type".
- Step card, input `workflow`: a select of the client's workflows (for "Add to another workflow", only those that are on with a "Started from a contact" trigger; the others are listed as disabled with that reason).
- **Usability acceptance:** "Add to another workflow" is one select; "add 6 months to Last service date" is three selects and a number; every card reads as a sentence ("Add 6 months to Next service date").

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/calc.test.ts
test.each([
  ["2026-01-31", "add_months", 1, "2026-02-28"],
  ["2028-01-31", "add_months", 1, "2028-02-29"],
  ["2026-03-15", "add_years", 1, "2027-03-15"],
  ["2026-03-01", "subtract_days", 1, "2026-02-28"],
])("%s %s %d is %s", (value, op, amount, expected) => expect(calculate({ type: "date", value, op: op as CalcOp, amount })).toEqual({ ok: true, value: expected }));
test("money stays whole cents: 1000 cents divided by 3 is 333", () => expect(calculate({ type: "money", value: 1000, op: "divide", amount: 3 })).toEqual({ ok: true, value: 333 }));
test("dividing by zero is CALC_DIVIDE_BY_ZERO; an empty source value is MISSING_VALUE", ...)
test("a date operation on a money field is CALC_TYPE", ...)
// tests/unit/automation/registry.test.ts (added)
test("workflow.start, workflow.remove and calc are internal steps in the Records group", ...)
// tests/integration/engine-other-workflows.test.ts
test("Add to another workflow starts the target once, even when the step is retried", ...)
test("a workflow that adds itself is stopped by the self-trigger guard", ...)
test("Remove from a workflow ends the contact's run in the other workflow and says which workflow removed it", ...)
test("a target that is off fails into the on_fail task with the reason in words", ...)
test("adding 6 months to a service date and $50.00 to a balance", ...)
// tests/e2e/workflows.spec.ts
test("an owner adds a step that removes the contact from the nurture workflow", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`, `npm run test:int -- tests/integration/engine-other-workflows.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/calc.ts src/lib/automation/registry.ts src/lib/automation/catalog.ts src/lib/automation/effects.ts src/lib/automation/step.ts src/lib/automation/describe.ts src/components/step-card.tsx tests/unit/automation/calc.test.ts tests/unit/automation/registry.test.ts tests/integration/engine-other-workflows.test.ts tests/e2e/workflows.spec.ts`, then `git commit -m "feat(engine): add to and remove from other workflows, and calculate a value"`.

---

### Task 77: Add contacts to a workflow in bulk: now, at a set time, or in batches

Runs after Task 76 (Amendments B4). GHL adds filtered contacts to a published workflow now, at a set time, or in drip batches, with progress on a bulk-actions page (https://help.gohighlevel.com/support/solutions/articles/155000007595-how-to-add-contacts-in-bulk-to-a-workflow). GHL-PARITY row H9 asks for a preview with the count and how many lack consent before anything starts. The engine spec §2 listed drip batches as out; Renan's instruction of 2026-10-10 brings them in. Adding deals in bulk waits for the deal bulk bar (ROADMAP row 4c).

**Used by:** "send last year's customers the review request now, or 50 a day"; a reactivation workflow started for a saved list; later, the parity bulk bar's "Add to workflow" (Notes for the GHL parity pack).

**Files:**
- Create: `supabase/migrations/<stamp>_enrollment_jobs.sql`, `supabase/tests/enrollment_jobs.test.sql`, `src/components/bulk-add.tsx`, `tests/integration/engine-bulk.test.ts`
- Modify: `src/lib/actions/workflows.ts` (`previewBulkAdd`, `startBulkAdd`, `cancelBulkAdd`), `src/lib/actions/common.ts` (`CODE_MESSAGES` `WF005` "Pick 10,000 contacts or fewer."), `src/lib/automation/describe.ts` (`startReason` reads `job_id`), `src/components/run-log.tsx` ("Bulk adds"), `"src/app/(app)/clients/[clientId]/workflows/[workflowId]/page.tsx"`, `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `supabase/tests/access.test.sql`, `tests/e2e/workflows.spec.ts`, `tests/e2e/users.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 3 (`private.automation_events.not_before`, `enrollments.job_id`, `started_by`), Task 4 (the `WF004` rule: on, with a `manual` trigger), Task 6 (manual events name their workflow; only due events are matched; `actor` and `job_id` copied at start), `contacts_in_segment` (2 arguments until parity Task 25), `segments`, `consents` (the latest row: newest `captured_at`, then highest `id`).
- Produces (SQL):
  - `public.enrollment_jobs`: client conventions; `workflow_id` (composite FK cascade), `selection_label text not null check (char_length(selection_label) between 1 and 100)`, `total int not null check (total between 1 and 10000)`, `start_at timestamptz not null`, `batch_size int check (batch_size between 1 and 1000)` [A], `every_minutes int check (every_minutes between 5 and 10080)` [A] (5 minutes to 7 days), `check ((batch_size is null) = (every_minutes is null))`, `cancelled_at timestamptz`, `created_by uuid default auth.uid() references auth.users on delete set null`. Authenticated `select` (policy on `accessible_client_ids()`); no API writes.
  - `public.enrollment_job_preview(p_workflow_id bigint, p_selection jsonb) returns table (total int, already_in int, no_marketing_sms int, no_marketing_email int)` (definer; `require_client_access`, then aal2): the selection is `{ "segment_id": n }` (a saved list of the client), `{ "filter": <segment filter> }` or `{ "ids": [...] }` (contacts of the client); `already_in` = contacts with a live run in this workflow (re-entry skips them); the consent counts are contacts whose latest marketing SMS, or marketing email, row is not `granted`.
  - `public.enrollment_job_create(p_workflow_id bigint, p_selection jsonb, p_selection_label text, p_start_at timestamptz, p_batch_size int, p_every_minutes int) returns bigint` (definer; `require_client_admin`, then aal2): the workflow must be on with a `manual` trigger and subject `contact` (`WF004`); more than 10,000 [A] contacts → `WF005` with nothing written; `p_start_at` null means now and must be within 365 days [A]; the selection is resolved once (a snapshot); one `manual` automation event per contact with payload `{ "match": { "workflow_id": w }, "actor": auth.uid(), "job_id": id }`, source `job:<id>`, external id `<id>:<contact id>`, and `not_before = start_at + ((n - 1) / batch_size) * every_minutes` minutes for the n-th contact (whole batches; all at `start_at` without batches). Audit `workflow.bulk_started` (`{"contacts": n}`).
  - `public.enrollment_job_cancel(p_job_id bigint) returns int` (definer; `require_client_admin`, then aal2): deletes the job's unprocessed events, sets `cancelled_at`, returns how many it removed; runs already started go on. Audit `workflow.bulk_cancelled`.
  - `public.enrollment_job_status(p_job_id bigint) returns table (pending int, started int, next_at timestamptz)` (definer; `require_client_access`, then aal2): unprocessed events, runs with this `job_id`, and the earliest pending `not_before`.
- Produces (TS): `previewBulkAdd`, `startBulkAdd`, `cancelBulkAdd` (zod; the selection never goes in a URL); `startReason` gains "Added in bulk by <name> (<selection label>)".
- Screens: the builder's "Add contacts" (owners and admins; a workflow that cannot be started by hand shows "Add the 'Started from a contact' trigger and turn the workflow on first"). Its form: Who (a saved list, or "Everyone who matches" with contact condition rows); the preview sentence ("312 contacts. 40 are already in this workflow and will be skipped. 25 have not agreed to marketing texts: their texts will not be sent."); When (Now, or At a set time with `type="datetime-local"` in the client's zone); "Spread out" (N contacts every M minutes, hours or days); "Start". The run log page lists "Bulk adds": list name, total, started, waiting, next batch, and "Cancel the rest" (owners and admins).
- **Usability acceptance:** an owner adds a saved list at 50 a day in one form with the preview in front of them; cancelling the rest is one click and one confirmation; nothing starts for a contact before its batch time.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/enrollment_jobs.test.sql (guard block; client A; workflow wm on, subject contact, reentry after_end, triggers manual and contact.created; workflow wx on without a manual trigger;
-- contacts k1–k5, k1 already in a live run of wm, k2 with a marketing SMS grant; saved list seg holding k1–k5; S staff assigned to A, D admin, M2 other agency;
-- fx.sel = '{"segment_id": <seg>}'; pg_temp.match() runs engine_match_events(100) and returns the new run count)
select throws_ok($$select enrollment_job_create((select wm from fx), (select sel from fx), 'Last year', null, null, null)$$, 'CR007', null, 'staff cannot start a bulk add');   -- S
select is((select row(total, already_in, no_marketing_sms)::text from enrollment_job_preview((select wm from fx), (select sel from fx))), '(5,1,4)', 'the preview counts who is already in and who has no marketing text consent');   -- S may preview
select throws_ok($$select enrollment_job_create((select wx from fx), (select sel from fx), 'Last year', null, null, null)$$, 'WF004', null, 'a bulk add needs a workflow that is on with a manual trigger');   -- D
select throws_ok($$select enrollment_job_create((select wm from fx), (select big from fx), 'Everyone', null, null, null)$$, 'WF005', null, 'more than 10,000 contacts is refused with nothing written');   -- big: a filter matching 10,001 seeded contacts
-- D: job j = enrollment_job_create(wm, sel, 'Last year', now(), 2, 60)
select is((select array_agg((extract(epoch from e.not_before - j.start_at) / 60)::int order by e.id) from private.automation_events e, enrollment_jobs j where j.id = (select j from fx) and e.source = 'job:' || j.id), array[0, 0, 60, 60, 120], 'batches of 2 every 60 minutes are released at 0, 60 and 120 minutes');
select is(pg_temp.match(), 1, 'only the first batch is matched now, and a contact already in the workflow is skipped');
select is(enrollment_job_cancel((select j from fx)), 3, 'cancel removes the waiting events');
select is((select count(*) from enrollments where job_id = (select j from fx)), 1::bigint, 'and keeps the run already started');
select is((select action from audit_log order by id desc limit 1), 'workflow.bulk_cancelled', 'cancelling is audited');   -- superuser read
select is((select count(*) from enrollment_jobs), 0::bigint, 'another agency sees no job');   -- M2
```

```ts
// tests/integration/engine-bulk.test.ts
test("a scheduled bulk add starts nothing before its time and every contact after it", ...)
test("a drip of 3 batches starts one batch per interval", ...)
test("the send gate still applies: a contact without consent gets no text and the run goes on", ...)
test("the run log says Added in bulk by the owner, with the list's name", ...)
// tests/e2e/workflows.spec.ts
test("an owner adds a saved list in batches, sees the preview, and cancels the rest", ...)
```

- [ ] **Step 2: Guards:** `enrollment_jobs` → verbs `'SELECT'`, grant: the read-only branch (EF11), fixture rows (and A, B, C in `access.test.sql`), index `(created_by)` (EF28).
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`, `npm run test:int -- tests/integration/engine-bulk.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the Interfaces.
- [ ] **Step 5: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_enrollment_jobs.sql supabase/tests/enrollment_jobs.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/components/bulk-add.tsx src/components/run-log.tsx src/lib/actions/workflows.ts src/lib/actions/common.ts src/lib/automation/describe.ts "src/app/(app)/clients/[clientId]/workflows/[workflowId]/page.tsx" tests/integration/engine-bulk.test.ts tests/e2e/workflows.spec.ts tests/e2e/users.ts src/lib/database.types.ts`, then `git commit -m "feat(workflows): add contacts in bulk now, at a set time or in batches, with a consent preview"`.

---

### Task 78: The Workflows list: folders, search and filters, Needs attention, delete and restore

Runs after Task 77 (Amendments B9). GHL: nested folders with "Move to folder" (https://help.gohighlevel.com/support/solutions/articles/155000001684-workflows-nested-folders); search and filters by trigger, action, tag, status, last-updated date and editor, with smart lists saved above the list (https://help.gohighlevel.com/support/solutions/articles/155000003974-workflows-advanced-filters-smart-list); tabs All, Needs review with a count, Deleted with restore, and Active (seen live 2026-10-10, `docs/research/ghl/builder-observed.md`, "Workflows list page"; the rule behind "Needs review" was not documented in the research); deleted workflows restorable by admins for 90 days, returning as Draft without their folder permissions (https://ideas.gohighlevel.com/changelog/restore-deleted-workflows). Trifecta: one level of folders; filters in the URL, which holds no contact data, so a bookmark is a saved view (smart lists are not built); "Needs attention" with its rule in words; restore brings the workflow back Off with its versions, folder and history.

**Used by:** clients with many workflows (packs, the gallery in Task 80, bulk-built flows).

**Files:**
- Create: `src/lib/automation/list-filter.ts`, `supabase/migrations/<stamp>_workflow_trash.sql`, `supabase/tests/workflow_trash.test.sql`, `tests/unit/automation/list-filter.test.ts`
- Modify: `src/lib/actions/workflows.ts` (`deleteWorkflow`, `restoreWorkflow`, `moveToFolder`), `src/lib/actions/common.ts` (`CODE_MESSAGES` `WF006` "Turn the workflow off before deleting it."), `src/lib/automation/load.ts` (`loadWorkflows` returns deleted rows only for the Deleted view), `src/components/workflow-list.tsx`, `"src/app/(app)/clients/[clientId]/workflows/page.tsx"`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 3 (`workflows.folder`, `deleted_at`, no delete grant), Task 4 (`WF007`), Task 13 (`WorkflowRow`, Needs, `workflow_run_counts`).
- Produces (SQL):
  - `public.workflow_delete(p_workflow_id bigint) returns void` (definer; `require_client_admin`, then aal2): the workflow must be off (`WF006`); sets `deleted_at = now()`; audit `workflow.deleted`. Its paused runs stay paused.
  - `public.workflow_restore(p_workflow_id bigint) returns void` (same checks): clears `deleted_at`; it stays off; audit `workflow.restored`.
  - `private.purge_deleted_workflows() returns int`, scheduled `workflow-purge` at `'27 3 * * *'`: deletes workflows whose `deleted_at` is more than 90 days old (GHL's restore window); versions, runs and step runs cascade; `enrollment_events` stay (no FK, Task 3) until their partition is dropped.
- Produces (TS, `list-filter.ts`): `type ListParams = { q?: string /* 1–80 */; status?: "on" | "off" | "draft" | "attention" | "deleted"; folder?: string; trigger?: string }`; `parseListParams(searchParams: Record<string, string | string[] | undefined>): ListParams` (unknown keys and values are dropped); `needsAttention(row: WorkflowRow): boolean` (failed runs > 0, or Needs not empty while on); `filterWorkflows(rows: WorkflowRow[], p: ListParams): WorkflowRow[]`.
- List screen: a search box and selects for Status, Folder and Trigger, sent as `searchParams` (workflow names, statuses, folder names and trigger kinds only); links "All · On · Off · Needs attention (N) · Deleted"; rows grouped under folder headings ("No folder" first); each row's menu has "Move to folder" (existing names, or "New folder" with a name field) and, for owners and admins on an Off workflow, "Delete" with one confirmation ("Delete <name>? You can restore it for 90 days."); the Deleted view shows "Deleted Oct 9 · removed for good Jan 7" and "Restore".
- **Usability acceptance:** an owner finds a workflow by typing part of its name; moving it to a folder takes two clicks; a deleted workflow comes back from Deleted with one click, Off, with its versions and history.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/workflow_trash.test.sql (guard block; client A; workflows woff (off, 2 versions) and won (on); D admin, S staff assigned to A;
-- superuser fixtures: wold deleted 91 days ago with a run and its events, wnew deleted 89 days ago)
select throws_ok($$select workflow_delete((select woff from fx))$$, 'CR007', null, 'staff cannot delete a workflow');   -- S
select throws_ok($$select workflow_delete((select won from fx))$$, 'WF006', null, 'a workflow that is on cannot be deleted');   -- D
select lives_ok($$select workflow_delete((select woff from fx))$$, 'an admin deletes a workflow that is off');
select throws_ok($$select workflow_set_enabled((select woff from fx), true)$$, 'WF007', null, 'a deleted workflow cannot be turned on');
select lives_ok($$select workflow_restore((select woff from fx))$$, 'and restores it');
select is((select action from audit_log order by id desc limit 1), 'workflow.restored', 'restoring is audited');   -- superuser read
select is((select row(deleted_at is null, enabled, (select count(*) from workflow_versions v where v.workflow_id = w.id))::text from workflows w where id = (select woff from fx)), '(t,f,2)', 'a restored workflow is off with its versions');
select is(private.purge_deleted_workflows(), 1, 'the purge removes a workflow deleted 91 days ago and keeps one deleted 89 days ago');
select isnt_empty($$select 1 from enrollment_events where workflow_id = (select wold from fx)$$, 'its run history stays');
select is((select count(*) from cron.job where jobname = 'workflow-purge'), 1::bigint, 'the purge is scheduled');
```

```ts
// tests/unit/automation/list-filter.test.ts
test("parseListParams keeps q, status, folder and trigger and drops anything else", ...)
test("Needs attention holds workflows with failed runs, or with needs while on", ...)
test("filters combine: folder Sales and status off", ...)
// tests/e2e/workflows.spec.ts
test("an owner moves a workflow into a folder and filters by it; the URL holds filters only", ...)
test("an owner deletes an off workflow and restores it from Deleted", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/automation/list-filter.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/list-filter.ts supabase/migrations/*_workflow_trash.sql supabase/tests/workflow_trash.test.sql src/lib/actions/workflows.ts src/lib/actions/common.ts src/lib/automation/load.ts src/components/workflow-list.tsx "src/app/(app)/clients/[clientId]/workflows/page.tsx" tests/unit/automation/list-filter.test.ts tests/e2e/workflows.spec.ts src/lib/database.types.ts`, then `git commit -m "feat(workflows): folders, search and status filters, Needs attention, delete with 90-day restore"`.

---

### Task 79: Trigger "Deal has not moved"

Runs after Task 78 (Amendments B10). GHL's opportunity triggers include stale opportunities: no movement for a set number of days (seen live 2026-10-10, `docs/research/ghl/builder-observed.md`, "Trigger picker"). Trifecta counts "movement" as a stage change, on a clock the database keeps, and fires once per stage visit per threshold.

**Used by:** a workflow that nudges the owner and the customer when a quote sits for 14 days, in any pack.

**Files:**
- Create: `supabase/migrations/<stamp>_stale_deals.sql`, `supabase/tests/stale_deals.test.sql`
- Modify: `src/lib/automation/catalog.ts` (the trigger), `tests/unit/automation/registry.test.ts`, `tests/integration/engine.test.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 3 (`workflows.trigger_kinds`, `current_version_id`), Task 6 (`private.automation_events`, containment matching).
- Produces (SQL):
  - (EN12: the engine owns this column, its backfill and its keep-trigger; the pipelines upgrade drops its own add and backfill and consumes them, carry in `.superpowers/sdd/pipelines-carries.md`; EF16) `opportunities.stage_entered_at timestamptz not null default now()`, backfilled from each deal's newest `stage_change` activity, else `created_at`; a `before update` trigger `private.keep_stage_entered_at()` sets it to `now()` when `stage_id` changes and otherwise keeps the old value, so no member can move the clock; index `opportunities_stale_idx on public.opportunities (client_id, stage_entered_at) where status = 'open'`.
  - `private.stale_deal_sweep() returns int`, scheduled `stale-deal-sweep` at `'35 * * * *'`: for each distinct `(client, days, pipeline_key, stage_key)` among the `opportunity.stale` triggers of enabled workflows' current versions, each open deal of that client (in that pipeline and stage when named) with `stage_entered_at <= now() - days` gets one event `opportunity.stale` (source `db`, subject `opportunity`, its contact, external id `stale:<deal id>:<epoch of stage_entered_at>:<days>`, so once per stage visit and threshold), `payload.match = { pipeline_key, stage_key, stage_kind, days }`. Returns the number of events added.
- Produces (catalog): trigger `opportunity.stale` "Deal has not moved" (subjects `opportunity`; params `{ days: number /* whole, 1–365 [A] */; pipeline_key?: string; stage_key?: string }`; `describe`: "No stage change for 14 days in Sales · Quote sent").
- **Usability acceptance:** the trigger card is a number of days and optional pipeline and stage selects, and it reads back as one sentence.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/stale_deals.test.sql (guard block; client A; pipeline sales with stages quote (open) and won; workflow ws on with trigger opportunity.stale {days: 14, pipeline_key: "sales"};
-- open deals d15 (15 days in quote) and d13 (13 days, its stage_entered_at kept in fx.d13_entered), dwon (won, 30 days), dother (another pipeline, 30 days); pg_temp.sweep_after_move() moves d15 to won and back to quote, ages stage_entered_at by 15 days as superuser, and returns the sweep's count; pg_temp.entered_after_member_update(id) runs, as M, update opportunities set stage_entered_at = '2000-01-01' for that deal and returns the stored value)
select is(private.stale_deal_sweep(), 1, 'one stale deal makes one event');
select is((select array_agg(subject_id) from private.automation_events where kind = 'opportunity.stale'), array[(select d15 from fx)], 'only the open sales deal past 14 days is stale: not the 13-day one, the won one or the other pipeline''s');
select is((select payload -> 'match' from private.automation_events where kind = 'opportunity.stale'), '{"pipeline_key": "sales", "stage_key": "quote", "stage_kind": "open", "days": 14}', 'the event carries keys and the threshold, not names');
select is(private.stale_deal_sweep(), 0, 'a second sweep adds nothing');
select is(pg_temp.sweep_after_move(), 1, 'a move starts a new stage visit, which can go stale again');
-- M, aal2
select is(pg_temp.entered_after_member_update((select d13 from fx)), (select d13_entered from fx), 'members cannot move the clock');
select is((select count(*) from cron.job where jobname = 'stale-deal-sweep'), 1::bigint, 'the sweep is scheduled hourly');
```

```ts
// tests/unit/automation/registry.test.ts (added)
test("opportunity.stale describes its days, pipeline and stage in words", ...)
// tests/integration/engine.test.ts (added)
test("a stale deal starts the follow-up workflow with the deal as its subject", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/automation/registry.test.ts` and `npm run test:int -- tests/integration/engine.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_stale_deals.sql supabase/tests/stale_deals.test.sql src/lib/automation/catalog.ts tests/unit/automation/registry.test.ts tests/integration/engine.test.ts src/lib/database.types.ts`, then `git commit -m "feat(engine): Deal has not moved trigger on a stage clock members cannot change"`.

---

### Task 80: Template gallery for existing clients

Runs after Task 79 (Amendments B5). GHL's template library browses by category with search, sort and preview, and "Continue" copies the whole workflow into the editor to adjust (https://help.gohighlevel.com/support/solutions/articles/155000005613-template-library-for-workflows); its landing page offers three starts: describe it, browse templates, or from scratch (https://help.gohighlevel.com/support/solutions/articles/155000004871-workflows-landing-page). Until now Trifecta's templates arrived only with the pack when a client was created (Task 17); this task lets any client browse every pack's templates later and add one, switched off, for review.

**Used by:** "New workflow" ("Start from a template" or "Start blank"); "Browse templates" on the Workflows list; every later template (Tasks 23, 26, 30, 33, 35–37) appears here with no change.

**Files:**
- Create: `src/lib/automation/gallery.ts`, `src/components/template-gallery.tsx`, `"src/app/(app)/clients/[clientId]/workflows/templates/page.tsx"`, `tests/unit/automation/gallery.test.ts`
- Modify: `src/lib/actions/workflows.ts` (`addTemplate`), `src/components/workflow-list.tsx` ("Browse templates"; "New workflow" offers both starts), `tests/unit/actions/workflows.test.ts`, `tests/e2e/workflows.spec.ts`; no new e2e helper: a client with no workflows is `createClientAsAdmin(name)` (`tests/e2e/users.ts`, a client without a pack; EF45)

**Interfaces:**
- Consumes: the `packs` table (members read it), `WorkflowTemplate` and `loadAllPacks` (Task 17), `createDraftWorkflow` (Task 18), `neededConnectors` (Task 13), each spec's `describe`.
- Produces (`gallery.ts`, no server imports):
  - `type GalleryTemplate = { key: string; name: string; category: string; packKeys: string[]; triggers: string[]; steps: string[]; needs: Needs[]; definition: WorkflowDefinition }`.
  - `galleryFrom(packs: { key: string; name: string; definition: { workflows?: Record<string, WorkflowTemplate> } }[]): GalleryTemplate[]`: one entry per template key (a key in every base pack is "For every business"; otherwise the pack's name), sorted by category, then name.
  - `describeDefinition(def: WorkflowDefinition): { triggers: string[]; steps: string[] }`: each trigger's and step's `describe`, in order; branches as "If <describeWhen>: …" lines.
- `addTemplate(input: { client_id: number; template_key: string }): Promise<ActionResult<{ id: number }>>` (members): reads the template from the latest version of the packs and calls `createDraftWorkflow` (strict-parsed, off, unpublished) with `key = template_key` (members may insert `key`: Task 3's column grant, EF22) when the client has no workflow with that key, else no key and the name "<name> (copy)". Owners and admins publish and switch it on as usual.
- Page `/clients/[clientId]/workflows/templates` (title "Workflow templates"): a search box and a category select (`?q=`, `?category=`: template names only); a card per template with its name, "Starts when …", the number of steps, "Needs: …" for this client, "Preview" (a `<details>` with the step sentences), and "Add to this client" (`method="post"`), or "Added" with a link when the client already has that key.
- **Usability acceptance:** an owner finds "Speed to lead" by typing "lead", reads its steps as sentences, and adds it in one click; it lands in the list Off, as a draft, with its Needs.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/gallery.test.ts
test("a shared template appears once, under For every business", ...)
test("an industry template is listed under its pack's name", ...)
test("every gallery template passes the strict schema and publish checks", ...)   // over loadAllPacks()
test("describeDefinition reads triggers and steps as sentences with no codes", ...)
// tests/unit/actions/workflows.test.ts (added)
test("addTemplate creates an off, unpublished workflow with the template key", ...)
test("adding the same template twice makes a copy with no key", ...)
// tests/e2e/workflows.spec.ts
test("a client with no workflows adds Speed to lead from the gallery and sees it Off in the list", ...)   // createClientAsAdmin()
test("a template the client already has shows Added with a link", ...)
test("the gallery works at 375 px and passes axe", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation/gallery.test.ts tests/unit/actions/workflows.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/gallery.ts src/components/template-gallery.tsx "src/app/(app)/clients/[clientId]/workflows/templates/page.tsx" src/lib/actions/workflows.ts src/components/workflow-list.tsx tests/unit/automation/gallery.test.ts tests/unit/actions/workflows.test.ts tests/e2e/workflows.spec.ts`, then `git commit -m "feat(workflows): template gallery for existing clients, added off for review"`.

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
- Before this task, merge `main` if F has merged (F's Task 35 edits the same four files: `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `tests/unit/scripts/demo-data.test.ts`, `docs/demo.md`); if F has not merged, the report lists the conflict the later merge will bring (EN5, EF42). Demo writes that call a definer go through the demo owner's aal2 session (`owner.session` in `scripts/seed-demo.ts`, F FC51); direct table inserts may use the service role. The demo has no credit-repair client (F FR55).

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

Tasks 20–66 and 70 (69 too, for its redirects) each name **Renan first** (the outside account, approval or key Renan creates himself; Claude never creates accounts or enters keys), **Verify first** (the official URL and the exact fact; the finding goes in the report, and a fact that differs from the research wins over the research), **Used by** (the trigger, action, template, screen number or Proposal feature, rule A2), and a test that proves that use end to end against a mock server in `tests/integration/mocks/<provider>.ts` (the style of `tests/e2e/mock-ghl.ts`: real paths and bodies as the provider documents them, 404 for anything else, so a wrong path fails a test). Provider base URLs come from one env var per provider (`<PROVIDER>_BASE_URL`, default the real host), read at call time, never at module load. An integration mock listens on port 0 and sets that env var to its own address for the test; an e2e mock reads `<PROVIDER>_MOCK_PORT` from the environment with a default and is wired in `playwright.config.ts` the way `GHL_MOCK_PORT` is (`tests/e2e/app-url.ts`), so nothing collides with the funding checkout's ports (EN6, EF15). Every connector:
- adds its key to `CONNECTOR_KEYS`, its specs to `catalog.ts`, its card to `CONNECTOR_CARDS`, its executors to `executors.ts`, its sender to `liveProviders()`, and its server files to the ruling 53 allow-list;
- builds every address it shows or registers (webhook address, OAuth `redirect_uri`) with `appUrl` (EF14), and adds any server-action file it makes that uses the service role to `ALLOWED` in the same commit (EF13);
- passes any contact it creates or fills through `prepareImportRows` (EF19);
- stores per-client secrets only in Vault (`conn_<provider>_<client id>`) through `connection_secret_store`, reads them for one call, and never logs them;
- for texting, calling, email and payments, connects the client's own account, never a Trifecta account (PR1); its card says who bills the client (`billedBy`), and "Disconnect" (Task 26's `disconnectProvider`) deletes its secret at once and tells the owner what to change at the provider (`afterDisconnect`; EN28 16);
- maps provider errors to codes in its `mapError` (added to `PERMANENT_CODES` where permanent);
- verifies every inbound webhook on the raw body before parsing, dedupes on the provider's event id through `engine_event_add`, and answers 2xx fast;
- shows its status and outside wait on the Connections page, in words;
- if it connects by OAuth and runs after Task 69 (Tasks 39, 50, 53, 54, 55, 61, 63), registers its invite starter in `INVITE_STARTERS` and adds `https://<app>/c/callback/<provider>` to its "Renan first" redirects, with the test `the invite flow connects <provider> for the invite's client` (GHL row Q8).

## Phase E2: Gmail and Google Calendar

### Task 20: Google connection (one OAuth app), the poll seam

**Renan first:** a Google Cloud project "Trifecta" with the Gmail API and Google Calendar API enabled, an OAuth client (Web) with redirect `https://<app>/api/oauth/google/callback` (and `<APP_URL>/api/oauth/google/callback` of each checkout used for manual tests, e.g. `http://localhost:3100/api/oauth/google/callback` in the engine worktree; integration tests use the mock; EN6), the consent screen with the live domain, privacy policy and terms, scopes `gmail.send` and `calendar.events`, and Renan's own accounts as test users (keep it to a few: the 100-user cap is for life); `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in Vercel and `.env.local`. Then submit verification (see "For Renan").

**Verify first:** https://developers.google.com/workspace/gmail/api/auth/scopes: `gmail.send` is Sensitive, not Restricted; the Cloud Console Data access picker: the class of `calendar.events`; https://developers.google.com/identity/protocols/oauth2/web-server: `access_type=offline`, `prompt=consent`, the refresh token returned on first consent, and incremental authorization (`include_granted_scopes`).

**Used by:** the email provider (Task 21), Calendar (Task 22), Business Profile (Task 31); runs held with `CONNECTION_INVALID` resume on reconnect.

**Files:**
- Create: `src/lib/connectors/google/spec.ts`, `src/lib/connectors/google/oauth.ts`, `src/lib/automation/polls.ts`, `src/app/api/oauth/google/callback/route.ts`, `supabase/migrations/<stamp>_oauth_and_polls.sql`, `supabase/tests/oauth_states.test.sql`, `tests/unit/connectors/google-oauth.test.ts`, `tests/integration/mocks/google.ts`, `tests/integration/connectors-google.test.ts`
- Modify: `src/lib/automation/{registry,catalog,run}.ts`, `src/lib/actions/connections.ts` (`startGoogleConnect`), `src/components/connections-panel.tsx` (no change if the card list drives it), `tests/unit/admin-client-guard.test.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `private.oauth_states (state_sha256 bytea primary key, user_id uuid not null, client_id bigint not null, provider text not null, scopes text[] not null, expires_at timestamptz not null)`; `public.oauth_state_create(p_client_id bigint, p_provider text, p_scopes text[]) returns text` (definer; `private.require_client_admin(p_client_id)` then aal2; 32 random bytes base64url; stores the hash; 10 minutes); `public.oauth_state_consume(p_state text) returns table (client_id bigint, provider text, scopes text[])` (definer, authenticated: matches the hash, `user_id = auth.uid()`, not expired; deletes the row: single use, bound to the session); `public.engine_claim_polls(p_limit int) returns setof public.connections` (service role: connected, `next_poll_at <= now()`, poll lease free → `poll_locked_until = now() + 120 s`); `public.engine_poll_done(p_client_id bigint, p_connection_id bigint, p_lock timestamptz, p_next_poll_at timestamptz, p_cursor text, p_error_code text) returns boolean`.
- Produces (TS): `googleAuthUrl(state: string, scopes: string[]): string` (`redirect_uri` = `appUrl("/api/oauth/google/callback")`, EF14); `exchangeGoogleCode(code: string, redirectUri: string): Promise<{ refreshToken: string; scopes: string[] }>`; `googleAccessToken(db: ScopedDb): Promise<string>` (reads `conn_google_<client>` from Vault, exchanges it, keeps the access token in memory for the tick only; `invalid_grant` → `ProviderError("GOOGLE_AUTH_REVOKED", 401, …)`); `GOOGLE_SCOPES = { gmail: "https://www.googleapis.com/auth/gmail.send", calendar: "https://www.googleapis.com/auth/calendar.events", gbp: "https://www.googleapis.com/auth/business.manage" }`. `polls.ts`: `type PollSpec = { provider: string; everyMs: number; run(ctx: { db: ScopedDb; connection: Tables<"connections">; now: number; providers: Providers }): Promise<{ cursor: string | null }> }`, `POLLS: PollSpec[]` (tasks add theirs); `runEngine` step 3 runs due polls through `engine_claim_polls` and `engine_poll_done`.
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
select throws_ok($$select oauth_state_create((select a from fx), 'google', '{gmail}')$$, 'CR007', null, 'staff cannot start a connection');   -- S, assigned to A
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
- Modify: `src/components/contact-sections.tsx` (`Timeline`) and the contact and deal page loaders (EF20), `src/lib/automation/{catalog,executors,providers,run,placeholders}.ts`, `src/components/connections-panel.tsx` ("Use this client's email for agency alerts"), `tests/integration/engine-fixture.ts` (import `EmailSender` from its new home), `src/lib/database.types.ts`

**Interfaces:**
- Produces:
  - `src/lib/connectors/email.ts`: `type EmailSender = { send(input: { clientId: number; to: string; subject: string; body: string; headers?: Record<string, string> }): Promise<{ providerId: string }> }`; `emailSenderFor(db: ScopedDb, settings: Tables<"messaging_settings">): EmailSender | null` (`gmail` here; Tasks 53 and 58 add `microsoft` and `resend`). The send executor sets `messaging_settings.email_provider = 'gmail'` when Google connects with the Gmail scope and no provider was chosen.
  - `gmail.ts`: `buildMime(input: { from: string; to: string; subject: string; body: string; headers?: Record<string, string> }): string` (UTF-8, RFC 2047 subject, base64url), `gmailSender(db): EmailSender`; errors → `GMAIL_HTTP_<status>`, 401 → auth.
  - `links.ts`: `linkToken(kind: "u" | "r" | "e", payload: { c: number; k: number; m?: number }, secret = process.env.LINK_TOKEN_SECRET): string` (base64url JSON of ids only, then `.` and an HMAC-SHA256 tag); `readLinkToken(token: string, kind): { c: number; k: number; m?: number } | null` (constant-time; a wrong kind or tag is null).
  - Placeholders: `review.link` (the tracked link `appUrl("/r/<token>")`; requires `clients.review_url`) and `unsubscribe.link` (`appUrl("/u/<token>")`); both fail closed with `APP_URL_MISSING` when `APP_URL` is unset (EF14).
  - Marketing email gets `List-Unsubscribe: <appUrl("/u/<token>")>`, `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, and the footer line "Unsubscribe: <link>" (CH §6).
  - `GET /u/[token]`: a minimal no-store, `X-Robots-Tag: noindex` HTML page "Stop marketing email from <business name>?" with a POST button; `POST /u/[token]` (also the RFC 8058 one-click POST): inserts a `revoked` email marketing consent (`source 'unsubscribe_link'`), answers 200 "You are unsubscribed." Idempotent.
  - `GET /r/[token]`: emits `link.clicked` (source `link`, external id `<token>:<local date>`), then 302 to `clients.review_url` (https only), else 404 text "This link is no longer active."
  - Timeline (EF20): an `sms` or `email` activity whose body is `{"message_id": n}` shows that message's subject (email) or first 80 characters (text) and its status in words, read with the member's RLS client; a message removed by retention shows "Message older than 13 months".
  - `internal_notice` executor: a task, plus an email (purpose `internal`, no consent gate, no quiet hours) to the chosen members (`to: "owners_and_admins" | { user_id }`) through the client's email provider; with no provider, the task alone. Task 82 adds in-app and text channels, the assigned person and a message; this `{ to }` form stays valid there.
  - SQL: `agencies.alert_client_id bigint` (FK to clients, set null; index `(alert_client_id)`, EF28) and `public.agency_set_alert_client(p_client_id bigint) returns void` (definer, an owner of that client's agency); `public.engine_due_alerts() returns table (client_id bigint, workflow_id bigint, workflow_name text, problems int, alert_client_id bigint)` (service role; workflows with problems and `alerted_on < today`), `public.engine_alert_sent(p_workflow_id bigint) returns void`. `runEngine` runs alerts once per tick when due: one email per failing workflow per day [A] to the agency's owners and admins (emails read with the auth admin API, never logged), sent through the alert client's email provider; no alert client or no provider → skipped (the HQ flag still shows).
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
test("an email activity shows the message's subject and status on the timeline", ...)   // EF20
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
- Modify: `src/lib/automation/{catalog,executors,providers,polls,conditions,step}.ts` (`step.ts`: the `record` wait reads `appointment.starts_at` from now on, EF18), contact and deal pages, `supabase/tests/{rls,schema,access}.test.sql`, `tests/integration/engine-branches.test.ts`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `public.appointments` (client conventions; members select, insert, update, delete like tasks): `contact_id` (FK cascade), `opportunity_id` (FK set null), `title text not null`, `starts_at timestamptz not null`, `ends_at timestamptz not null check (ends_at > starts_at)`, `status text not null default 'booked' check (status in ('booked','confirmed','cancelled','no_show','completed'))`, `source text not null default 'manual' check (source in ('manual','google','microsoft','calendly','calcom','jobber','housecallpro','servicetitan'))`, `external_id text`, `unique (client_id, source, external_id)`. Triggers emit `appointment.booked` (insert), `appointment.changed` (update of `starts_at`), `appointment.no_show`, `appointment.completed`, `appointment.cancelled` (status changes), subject `appointment`. `GOAL_EVENTS` adds `appointment.confirmed`, `appointment.cancelled`. Engine wait `record` with `appointment.starts_at` is recomputed when a `changed` event resumes the run (Task 9 re-enters the wait as a new visit). `CONDITION_FIELDS` (Task 73) gains `appointment.status` (choice of the five statuses), `appointment.starts_at` (date) and `appointment.title` (text); `loadFacts` reads the run's subject appointment, or for another subject the contact's next `booked` or `confirmed` appointment [A].
- Produces (TS): `type CalendarProvider = { createEvent(input: { clientId: number; appointmentId: number; title: string; startsAt: string; endsAt: string; attendeeEmail: string | null }): Promise<{ providerId: string }>; poll(...): Promise<...> }`; `mapCalendarEvent(event: unknown, contactsByEmail: Map<string, number>): AppointmentUpsert | null` (imports an event only when it was made by Trifecta (`extendedProperties.private.trifecta`) or has an attendee who is a contact of the client; a `cancelled` event cancels; personal events are never read into the CRM); `googleCalendar(db): CalendarProvider`; poll every 5 minutes [A] (CN §8) with the sync token in `connections.poll_cursor`.
- Action `calendar.create_event` "Create a calendar event" (needs `calendar_provider`, at most once).
- Actions (`"use server"`): `createAppointment`, `markAppointment(input: { id: number; status: "confirmed" | "no_show" | "completed" | "cancelled" })` (members).
- Contact page "Appointments": upcoming and past appointments with "Mark no-show" and "Mark completed" buttons. Deal page "Appointments": the same list filtered to that deal's `opportunity_id`, so two jobs for one customer stay apart (GHL row B21).
- **Usability acceptance:** staff mark a no-show in one click from the contact page, and the timeline shows it at once.

- [ ] **Step 1: Write the failing tests.** pgTAP: RLS for owner, staff and outsider; each status change emits its event once; `ends_at > starts_at`. Unit: `mapCalendarEvent` skips a personal event, links an attendee contact, cancels a cancelled event, keeps the external id. Integration (mock Calendar): `a moved appointment moves its reminders` (a run waiting for `starts_at − 24 h`; the poll sees the new start; `next_run_at` = new start − 24 h), `a 410 resets to a full sync`, `create event makes one event and is unknown on a lost outcome`. Integration (Task 73's fields): `a branch on "appointment status is confirmed" takes the confirmed path`. E2E: `staff mark a no-show from the contact page`, `a deal page lists only that deal's appointments` (one contact, two deals, one appointment each).
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the `rls`/`schema`/`access` guards for `appointments` (default full grants and verbs, so only the fixture rows).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(calendar): appointments with status events, Google Calendar events and incremental sync"`.

---

### Task 81: Workflow send window and default sender

Runs after Task 22 (Amendments B7). GHL's per-workflow settings hold a time window (start, end and active days, the same hours every day; internal steps are not held), a time zone, and default sender details (from name, from email, SMS number) that each action can override (https://help.gohighlevel.com/support/solutions/articles/48001239875-workflow-settings-overview ; seen live 2026-10-10, `docs/research/ghl/builder-observed.md`, "Settings tab"). Trifecta: a window by weekday and hours in the zone of Task 74's setting, always inside the client's quiet window (the gate still runs after it), and a default from-name and reply-to address for email. There is no per-workflow texting number: each client texts from one messaging service or one GHL account (Tasks 27, 70). "Mark as read" waits for the inbox (#3; ROADMAP row 4c).

**Used by:** "send only on weekdays 9 to 5" for business-to-business clients; review requests from "Ana at Northside" with replies to the office address.

**Files:**
- Create: `supabase/migrations/<stamp>_send_window.sql`, `supabase/tests/send_window.test.sql`, `tests/integration/engine-window.test.ts`
- Modify: `src/lib/automation/definition.ts` (`settings.send_window`, `settings.sender`), `src/lib/automation/catalog.ts` (`send_email` params `from_name?`, `reply_to?`), `src/lib/automation/step.ts`, `src/lib/automation/describe.ts` (`REASON_TEXT.SEND_WINDOW`), `src/lib/automation/test-run.ts`, `src/lib/connectors/email.ts`, `src/lib/connectors/google/gmail.ts`, `src/components/workflow-builder.tsx`, `tests/unit/automation/definition.test.ts`, `tests/unit/connectors/gmail.test.ts`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 74 (`settings.timezone`), Task 5 (the gate's quiet window, unchanged), Task 21 (`EmailSender`, `buildMime`).
- Produces:
  - `settings.send_window?: { weekdays: number[] /* 0 = Sunday … 6, 1–7 unique */; start: "HH:MM"; end: "HH:MM" /* after start */ }`; `settings.sender?: { from_name?: string /* 1–60 */; reply_to?: string /* an email address */ }`.
  - SQL `private.window_open_at(p_weekdays int[], p_start time, p_end time, p_zone text, p_at timestamptz) returns timestamptz` (null inside the window, else the next opening, built as `(local_date + start) at time zone p_zone`), and the service-role wrapper `public.engine_window_open_at(p_window jsonb, p_zone text, p_at timestamptz) returns timestamptz` (revoke from `public, anon, authenticated`).
  - Executor: before `engine_begin` of a customer message, when the version has `send_window`: outside it → `engine_hold` `SEND_WINDOW` until the opening; internal steps, waits and branches are never held by it. The gate then applies quiet hours, closed days and caps as before, so the window only narrows sending. `REASON_TEXT.SEND_WINDOW` = "outside this workflow's sending hours".
  - `EmailSender.send` input gains `fromName?: string; replyTo?: string`; `buildMime` writes `From: <RFC 2047 name> <the connected address>` and `Reply-To`. A step's `from_name` and `reply_to` win over the workflow's.
  - Test run: a send outside the window reads "Would wait for this workflow's sending hours (Mon–Fri 9:00 AM–5:00 PM, contact's time zone)".
  - Builder settings: "Send only on these days and hours" (weekday checkboxes, start, end), "From name" (with the sending address shown beside it) and "Replies go to".
- **Usability acceptance:** weekdays 9 to 5 is five checkboxes and two times; the settings summary says "Sends Mon–Fri 9:00 AM–5:00 PM"; nothing on the screen names a provider.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/send_window.test.sql (guard block)
select is(private.window_open_at('{1,2,3,4,5}', '09:00', '17:00', 'America/Chicago', '2026-10-17 15:00Z'), '2026-10-19 14:00:00+00', 'Mon–Fri 9–5 Chicago: Saturday 10:00 opens Monday 09:00');
select is(private.window_open_at('{1,2,3,4,5}', '09:00', '17:00', 'America/Chicago', '2026-10-14 15:00Z'), null, 'inside the window is null');
select is(private.window_open_at('{1,2,3,4,5}', '09:00', '17:00', 'America/Chicago', '2026-03-06 23:30Z'), '2026-03-09 14:00:00+00', 'Friday 17:30 before spring-forward opens Monday 09:00 CDT');
select ok(not has_function_privilege('authenticated', 'public.engine_window_open_at(jsonb,text,timestamptz)', 'execute'), 'the wrapper is for the service role only');
```

```ts
// tests/unit/automation/definition.test.ts (added)
test("a send window needs at least one weekday and an end after its start", ...)
// tests/unit/connectors/gmail.test.ts (added)
test("the workflow's from-name and reply-to go into the message; a step's own values win", ...)
// tests/integration/engine-window.test.ts (fake email)
test("an email outside the send window waits for it, then sends once", ...)
test("an internal step is not held by the send window", ...)
test("the window uses the contact's zone and falls back to the client's", ...)
// tests/e2e/workflows.spec.ts
test("an owner sets weekdays 9 to 5 and a from-name and the draft saves itself", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/automation/definition.test.ts tests/unit/connectors/gmail.test.ts`, `npm run test:int -- tests/integration/engine-window.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_send_window.sql supabase/tests/send_window.test.sql src/lib/automation/definition.ts src/lib/automation/catalog.ts src/lib/automation/step.ts src/lib/automation/describe.ts src/lib/automation/test-run.ts src/lib/connectors/email.ts src/lib/connectors/google/gmail.ts src/components/workflow-builder.tsx tests/unit/automation/definition.test.ts tests/unit/connectors/gmail.test.ts tests/integration/engine-window.test.ts tests/e2e/workflows.spec.ts src/lib/database.types.ts`, then `git commit -m "feat(workflows): per-workflow sending hours and default sender for email"`.

---

### Task 23: E2 templates, "Mark replied", and the E2 gate

**Files:**
- Create: `supabase/migrations/<stamp>_digest_and_replied.sql`, `tests/integration/templates-e2.test.ts`
- Modify: `packs/shared/workflows.json`, `src/lib/automation/catalog.ts` (`digest.send`), `src/lib/automation/executors.ts`, contact page and run log ("Mark replied"), `src/lib/actions/workflows.ts` (`markReplied`), `tests/unit/packs/content.test.ts`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `public.contact_mark_replied(p_contact_id bigint) returns void` (definer, any member with access and aal2; emits `message.replied`, source `user`): email replies land in the owner's inbox (Gmail is send-only), so a person presses "Mark replied" (spec §14.9). `public.client_daily_digest(p_client_id bigint, p_day date) returns table (new_leads int, deals_won int, won_cents bigint, tasks_due int, tasks_overdue int, collected_cents bigint)` (service role; the client's local day; `collected_cents` is 0 until Task 24).
- Produces (action): `digest.send` "Send the daily summary" (internal; params `{ to: "owners_and_admins"; skip_if_empty: boolean }`): numbers come from `client_daily_digest` only, in one fixed sentence (mode A): "Yesterday: 3 new leads, 1 deal won ($1,200.00). Today: 4 tasks due, 2 overdue." A day with all zeros sends nothing when `skip_if_empty`.
- Produces (templates in `packs/shared/workflows.json`, all switched off on install):
  - `appointment_reminders` "Appointment reminders": subject appointment; every send step carries `content_class: "appointment"` (gate 2a passes a status-only client's text only with a class; F ruling FR14, EN11, EF43); trigger `appointment.booked`; goals `appointment.cancelled` → exit; nodes: confirmation email (transactional, `{{appointment.when}}`) → wait record `appointment.starts_at` −24 h [A] (`if_passed: skip`) → reminder email → wait event `message.replied` 20 h, `on_timeout`: task "Call {{contact.first_name}} to confirm" → wait record −2 h [A] → reminder email.
  - `no_show_rebook` "No-show rebook": trigger `appointment.no_show`; send steps carry `content_class: "appointment"`; wait 60 min [A] → email with `{{business.booking_link}}` → wait 2 days [A] → email → task "Call to rebook".
  - `review_request` "Review request": subject opportunity; no content class (marketing; installed Off for every pack, funding included, and gate 2a keeps a status-only client's texts off, EN15); trigger `opportunity.stage_entered` `{ stage_kind: "won" }` (the event's `match` carries `stage_kind`, Task 6); purpose marketing (CW default); goals `link.clicked` → exit, `review.received` → exit (Task 31); wait 1 day [A] → email with `{{review.link}}` (the same ask to every customer: no gating, no incentive) → wait 3 days [A] → reminder email.
  - `daily_digest` "Daily summary": subject client; trigger `schedule` `{ daily_at: "07:00" }` [A]; one `digest.send` step.
- **Usability acceptance:** "Mark replied" sits next to the contact's open automations and stops their follow-ups in one click.

- [ ] **Step 1: Write the failing tests** (`templates-e2.test.ts`, fake email, time moved with `now`): `reminders: confirmation now, 24 h and 2 h before, and a moved appointment moves them`; `no-show rebook sends within an hour, again after 2 days, then a task`; `review request ends when the link is clicked`; `the daily summary skips a day with nothing and sends the sentence otherwise`; `Mark replied stops speed-to-lead's nudge`. Content: the new templates pass the strict schema and publish checks; every send step of `appointment_reminders` and `no_show_rebook` has `content_class: "appointment"` and `review_request` has none (EF43). E2E: `Mark replied from the contact page ends the follow-up`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; re-seed (`npx supabase db reset && npm run seed:packs`).
- [ ] **Step 4: Run the E2 gate:** `npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(templates): reminders, no-show rebook, review request, daily summary; Mark replied"`.

---

## Phase E3: Stripe and the payment seam

### Task 24: The payment seam: invoices, payments, default provider, manual payments, the numbers

**Credit repair hold (EN7):** the charge link (`invoices.charge_id`), the charge-based `PY002` check and their tests are deferred until credit repair resumes; each deferred part is marked below. Everything keyed only on `clients.pack_key` (`PY001`, `paymentProvidersFor`, the always-refusing `PY002`, `CREDIT_REPAIR_CHARGE_ONLY`) is built now.

**Renan first:** nothing.

**Used by:** triggers "Payment received", "Payment failed", "Payment refunded", "Invoice paid"; action "Record a payment" (manual and offline); effects on the deal (paid, value, timeline); the client dashboard "Collected this month"; HQ tile "Collected for clients this month"; `payment_summary` for the monthly money-recovered report (sub-project 3b reads it).

**Files:**
- Create: `supabase/migrations/<stamp>_payments.sql`, `supabase/tests/payments.test.sql`, `src/lib/payments/provider.ts`, `src/lib/payments/capabilities.ts`, `src/lib/payments/providers/manual.ts`, `src/lib/payments/spec.ts`, `src/lib/actions/payments.ts`, `src/components/invoice-list.tsx`, `src/app/(app)/clients/[clientId]/settings/payments/page.tsx`, `tests/unit/payments/capabilities.test.ts`, `tests/unit/actions/payments.test.ts`, `tests/integration/payments.test.ts`, `tests/e2e/payments.spec.ts`
- Modify: `src/lib/funding/thresholds.ts` (`CREDIT_REPAIR_PROVIDERS`, EF3), `tests/unit/admin-client-guard.test.ts` (`src/lib/actions/payments.ts` joins `ALLOWED`, EF13), `tests/e2e/design.spec.ts:303` (settings tabs 10 → 11, EF21), `src/lib/automation/step.ts` (the `record` wait reads `invoice.due_on` from now on, EF18), `supabase/migrations` (`agency_hq_summary` gains `collected_month_cents`: drop and re-create, body copied from the newest definition, Task 16's at that point, EF17), `supabase/tests/{rls,schema,agency_hq_summary}.test.sql`, `src/lib/hq/{summary,load}.ts`, `src/components/hq-panels.tsx`, `src/lib/dashboard/summary.ts`, `src/components/dashboard-panels.tsx`, `src/components/client-sections.tsx` ("Payments" tab, in the owner/admin bracket after Access and Authorizations, EN16), contact and deal pages ("Invoices" section), `src/lib/automation/catalog.ts`, `src/lib/automation/conditions.ts`, `src/lib/automation/describe.ts`, `src/lib/actions/common.ts` (`CODE_MESSAGES` `PY001`, `PY002`), `supabase/tests/access.test.sql`, `tests/unit/hq/summary.test.ts`, `tests/e2e/hq.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `clients.pack_key`; Team & roles' `require_client_access` / `require_client_admin`; F's `private.money_client_ids()` (EN10); F's `funding_won_guard` (`CR024`) and `lock_funded_figures` (`CR033`). **Credit repair is on hold (EN7):** `credit_repair_charges` does not exist, so nothing here links to a charge; this task **creates** `CREDIT_REPAIR_PROVIDERS = ["authorize_net", "nmi"] as const` in `src/lib/funding/thresholds.ts` with its basis comment ("Stripe prohibits credit repair, F spec §10; F decision 8") and the test `CREDIT_REPAIR_PROVIDERS never includes stripe`; F's credit repair Task 31 consumes it when credit repair resumes (EF3).
- Produces (SQL; client conventions; members select, for `invoices` and `payments` through `private.payment_reader_ids()` (EN10: accessible clients minus status-only clients outside `private.money_client_ids()`; `stable security definer`, aal2, granted to `authenticated` for policies); writes only through these functions or service-role server code after an access check; every definer starts with `require_client_access`, or `require_client_admin` where it says owners and admins):
  - `public.payment_settings` (`client_id` primary key, `default_provider text not null default 'manual' check (default_provider in ('manual','stripe','square','paypal','authorize_net','nmi','quickbooks','lawpay'))` (`authorize_net` is the key `CREDIT_REPAIR_PROVIDERS` uses), plus the Phase P columns); owners and admins insert and update `default_provider`; the settings audit trigger. One default per client (Renan, 2026-10-09). A `before insert or update` trigger (`private.refuse_stripe_for_status_only()`, definer) raises `PY001` "Stripe cannot be used for funding or credit repair clients. Use Authorize.net or NMI." when `default_provider = 'stripe'` and the client's `pack_key in ('funding', 'credit-repair')` (Stripe prohibits credit repair, F spec §10; its stance on loan brokers is not researched, EN3; EF4).
  - `public.invoices`: `contact_id` (FK set null), `opportunity_id` (FK set null), `provider text not null`, `provider_invoice_id text`, `number text`, `kind text not null default 'invoice' check (kind in ('invoice','payment_link','estimate'))`, `status text not null check (status in ('draft','open','paid','partially_paid','void','uncollectible','accepted','declined','expired'))`, `currency text not null default 'usd' check (currency = 'usd')`, `total_cents bigint not null check (total_cents >= 0)`, `amount_paid_cents bigint not null default 0`, `due_on date`, `hosted_url text check (hosted_url is null or hosted_url ~ '^https://')`, `sent_at`, `paid_at`, `created_by uuid`; `unique (client_id, provider, provider_invoice_id)`; indexes for its foreign keys (EF28). No `charge_id` while credit repair is on hold (EN7): credit repair's resume adds it. (Spec §10 names `stripe_invoice_id`; with the provider seam it is `provider` + `provider_invoice_id`.) **Deferred in part (EN7, credit repair on hold):** a `before insert` trigger (definer) raises `PY002` "Credit repair is billed only from a charge that is payable." for **every** invoice of a `credit-repair` client, since no charge can be payable yet; when credit repair resumes, its task replaces this trigger with the charge check (`charge_id` naming a `payable` charge, which then becomes `invoiced`; F's CR026 trigger), carried in F's `task-30-carries.md`. So no workflow, link, installment, recurring invoice or text-to-pay can bill credit repair (F rule 2).
  - `public.payments`: `invoice_id` (FK set null), `contact_id`, `opportunity_id`, `provider`, `provider_payment_id text not null`, `amount_cents bigint not null check (amount_cents > 0)`, `refunded_cents bigint not null default 0`, `method text check (method in ('card','ach','wallet','cash','check','financing','other'))`, `status text check (status in ('pending','succeeded','failed','refunded','partially_refunded'))`, `failure_code text`, `paid_at`, `recorded_by uuid`, `recovered_by_enrollment_id bigint`; `unique (client_id, provider, provider_payment_id)`.
  - `public.payment_record(p_client_id bigint, p_event jsonb) returns bigint` (service role): upserts the payment by provider id (a repeat changes nothing twice); updates the invoice (`amount_paid_cents`, `status` paid or partially paid, `paid_at`); on a succeeded payment that fully pays an invoice linked to an open deal, moves the deal to its pipeline's won stage (the `move_opportunity` updates) and sets `value_cents` to the net paid on that deal's paid invoices, **except a deal in a `business_funding` or `personal_funding` pipeline**, whose stage and value it never touches (Mark funded closes those deals, `CR024`, and their value is the amount funded, not the fee; EF5); writes a timeline activity `system` `{"text": "Payment received: $X (Stripe)", "payment_id": id}`; sets `recovered_by_enrollment_id` when a run with subject this invoice exists (the chaser); emits `payment.received` / `payment.failed` / `payment.refunded` / `invoice.paid` (`match` `{provider, kind}`).
  - `public.payment_record_manual(p_invoice_id bigint, p_amount_cents bigint, p_method text, p_note text) returns bigint` (definer; any member with access and aal2; `method in ('cash','check','other')`; provider `manual`, `recorded_by = auth.uid()`; the same effects). "Paid" by mistake is reversed with `payment_void_manual(p_payment_id)` (owners and admins), which writes the reverse timeline line (GHL cannot revert "Paid", GP A1).
  - `public.payment_summary(p_client_id bigint, p_from date, p_to date) returns table (collected_cents bigint, recovered_cents bigint, refunded_cents bigint, payments int)` (security invoker).
  - `agency_hq_summary` gains `collected_month_cents bigint` (the client's local month; null for a client outside the caller's `private.payment_reader_ids()`, EN10).
- Produces (TS):
  - `PAYMENT_PROVIDERS` (the eight keys above); `type Capabilities = { links: boolean; invoices: boolean; refunds: boolean; partialRefunds: boolean; recurring: boolean; offSessionRetry: boolean; cancelSubscription: boolean; tips: boolean; ach: boolean; methodLinks: boolean; estimates: boolean }`; `CAPABILITIES: Record<PaymentProviderKey, Capabilities>` (one machine-readable matrix the UI reads, so unsupported combinations are hidden: GP "match" 2 and "beat" 14; each provider task fills its row from Verify first).
  - `type PaymentEvent = { type: "succeeded" | "failed" | "refunded"; providerPaymentId: string; providerInvoiceId: string | null; amountCents: number; refundedCents?: number; method: string; failureCode?: string; occurredAt: string }`.
  - `type PaymentProvider = { key: PaymentProviderKey; createLink(ctx: PayContext, input: { amountCents: number; description: string; contact: { email: string | null; name: string | null } }, idempotencyKey: string): Promise<{ providerInvoiceId: string; url: string }>; createInvoice?(…): Promise<{ providerInvoiceId: string; url: string; number: string }>; refund?(ctx, providerPaymentId: string, cents: number, key: string): Promise<void>; retryCharge?(ctx, providerInvoiceId: string, key: string): Promise<void>; cancelSubscription?(ctx, providerSubscriptionId: string, atPeriodEnd: boolean): Promise<void>; parseWebhook(raw: string, headers: Headers, secret: string, now: number): Promise<PaymentEvent[] | null> }`; `paymentProvider(key): PaymentProvider`; `type PaymentRegistry = { forClient(db: ScopedDb): Promise<PaymentProvider | null> }` (the client's default); `paymentProvidersFor(packKey: string | null, connected: PaymentProviderKey[]): PaymentProviderKey[]` (what screens and actions may offer: `manual` plus the connected ones; for `funding` and `credit-repair` (`NO_STRIPE_PACKS = STATUS_ONLY_PACKS`, EN3), `manual` plus the connected members of `CREDIT_REPAIR_PROVIDERS`, never `stripe`). `forClient` and every provider choice in the UI go through it.
  - Actions in the registry: `payment.create_link` "Create a payment link" (params `{ amount: "deal_value" | "invoice_total" | { cents: number }; description: string }`; staff-entered amounts only, never AI (CW-1.1); idempotency key = the step key; writes `vars.pay_link`, which `{{invoice.pay_link}}` reads before `invoice.hosted_url` (`PlaceholderContext.vars`, Task 2; EF34)), `payment.refund` "Refund the payment" (owners' workflows; providers with `refunds`). Triggers: `payment.received`, `payment.failed`, `payment.refunded`, `invoice.paid`, `invoice.sent`. `GOAL_EVENTS` adds `payment.received`, `payment.disputed`. `CONDITION_FIELDS` (Task 73) gains `invoice.status` (choice), `invoice.kind` (choice), `invoice.total_cents` (money), `invoice.amount_paid_cents` (money) and `invoice.due_on` (date); `loadFacts` reads the run's subject invoice, or for another subject the contact's most recent `open` invoice [A].
  - Actions (`"use server"`): `createInvoice(input: { client_id; contact_id; opportunity_id?; description; amount: string; due_on })` (default provider; Manual makes a record with no link; a credit-repair client is refused before any provider call with "Credit repair billing is not available yet." (EN7)), `recordPayment(input: { invoice_id; amount: string; method: "cash" | "check" | "other"; note?: string })`, `voidManualPayment({ payment_id })`, `setDefaultProvider({ client_id; provider })` (refuses a provider outside `paymentProvidersFor` before the database's `PY001`).
  - The `payment.create_link` executor for a credit-repair client fails permanently with `CREDIT_REPAIR_CHARGE_ONLY` (`REASON_TEXT` in `describe.ts`: "credit repair billing is not available yet", while credit repair is on hold, EN7) before any provider call; its `on_fail` applies.
  - UI: contact and deal pages "Invoices" (number, status in words, total, due, paid, "Record a payment"; the deal page lists only that deal's invoices, GHL row B21); Payments settings tab (default provider: the providers `paymentProvidersFor` returns, with "Manual (cash, check)"; a funding or credit-repair client never sees Stripe; owners and admins only, EN16); for a funding or credit-repair client, invoices, payments and the money cells show only to members with the money power and "—" to the others (EN10); actions such as "Refund" appear only where `CAPABILITIES` says the provider supports them; dashboard cell "Collected this month"; HQ tile "Collected for clients this month" (everyone; it is the clients' revenue, like "Won for clients").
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
-- client CR on pack credit-repair and client FD on pack funding (S assigned to FD without the money grant); D (admin), aal2; no charges: credit repair is on hold (EN7)
select throws_ok($$update payment_settings set default_provider = 'stripe' where client_id = (select cr from fx)$$, 'PY001', null, 'a credit-repair client cannot make Stripe its default (PY001)');
select lives_ok($$update payment_settings set default_provider = 'authorize_net' where client_id = (select cr from fx)$$, 'a credit-repair client can use Authorize.net');
select throws_ok($$update payment_settings set default_provider = 'stripe' where client_id = (select fd from fx)$$, 'PY001', null, 'a funding client cannot make Stripe its default (PY001)');
-- set local role service_role (invoices are written by server code only)
select throws_ok($$insert into invoices (client_id, provider, status, total_cents) select cr, 'manual', 'open', 9900 from fx$$, 'PY002', null, 'a credit-repair client''s invoice is refused (PY002)');   -- EN7: the payable-charge tests return with credit repair
-- D: a funding deal fd_deal in business_funding (stage and value kept in fx.fd_before) with an open invoice inv_f
select lives_ok($$select payment_record_manual((select inv_f from fx), 50000, 'check', null)$$, 'a payment on a funding deal is recorded');
select is((select row(stage_id, value_cents)::text from opportunities where id = (select fd_deal from fx)), (select fd_before from fx), 'a payment on a funding deal records the payment and leaves the deal''s stage and value alone');   -- EF5
-- S (no money grant on FD), aal2
select is((select count(*) from invoices where client_id = (select fd from fx)), 0::bigint, 'staff without the money grant read no invoice of a funding client');   -- EN10
select throws_ok($$select payment_void_manual((select pay from fx))$$, 'CR007', null, 'staff cannot void a payment');   -- S, assigned to A
```

```ts
// tests/unit/payments/capabilities.test.ts
test("credit repair is offered Authorize.net and NMI and never Stripe", () => {
  expect(paymentProvidersFor("credit-repair", ["stripe", "authorize_net", "nmi", "square"])).toEqual(["manual", "authorize_net", "nmi"]);
  expect(paymentProvidersFor("funding", ["stripe", "authorize_net"])).toEqual(["manual", "authorize_net"]);   // EN3
  expect(paymentProvidersFor("hvac", ["stripe"])).toEqual(["manual", "stripe"]);
});
test("a provider without refunds shows no Refund action", ...)
test("CREDIT_REPAIR_PROVIDERS never includes stripe", () => expect(CREDIT_REPAIR_PROVIDERS).not.toContain("stripe"));   // EF3          // CAPABILITIES.manual.refunds false → the invoice row has no Refund button
// tests/integration/payments.test.ts (a fake provider registered in the test)
test("a payment event marks the deal paid, updates its value, writes the timeline and starts payment.received workflows", ...)
test("payment.create_link creates one link per step key, even when retried", ...)
test("a credit-repair workflow's payment link step fails into its on_fail and calls no provider", ...)
test("a provider payment on a funding deal records the payment and leaves the deal alone", ...)   // EF5
test("a branch on invoice status is paid skips the reminder for a paid invoice", ...)   // Task 73's fields
// tests/e2e/payments.spec.ts
test("staff record a cash payment and the deal shows Paid", ...)
test("an owner sets the default provider to Manual", ...)
test("a deal page lists only that deal's invoices", ...)                 // one contact, two deals, one invoice each
```

- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the guards (`payment_settings` → verbs `'INSERT,SELECT,UPDATE'`, grant lines: the read-only branch for all three (column grants do not appear in `relacl`, EF11); `invoices`, `payments` verbs `'SELECT'`; `access.test.sql` rows for A, B, C in all three); `src/lib/actions/payments.ts` joins the admin-client `ALLOWED` list (EF13).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(payments): provider seam, invoices and payments, manual payments, deal effects and the money numbers"`.

---

### Task 25: Stripe agency billing, the AI add-on flag, agency dunning, and the Proposal "pay" action

**Renan first:** Trifecta's Stripe account (a sandbox for development, the Stripe default); a **restricted** API key (`rk_…`, the Stripe skill's default) with write access to Customers, Prices, Payment Links, Billing Portal, Invoices and Subscriptions, as `STRIPE_SECRET_KEY`; a webhook destination `https://<app>/api/hooks/stripe/platform` (scope `@self`) for `customer.subscription.created/updated/deleted`, `invoice.paid`, `invoice.payment_failed`, `checkout.session.completed`, with its secret as `STRIPE_WEBHOOK_SECRET`; the Billing customer portal switched on. Package prices are flat prices only, with no metered price and no usage line, because Trifecta never resells usage (FR66, PR6). Two flat monthly Prices for the AI add-on, mirroring GHL's AI plans (FR68; research §7: $50 and $97 a month per account [A]): "AI add-on Growth" with metadata `trifecta_addon = ai_growth` and "AI add-on Unlimited" with `trifecta_addon = ai_unlimited`; Renan adds one to a client's subscription in Stripe when that client buys AI.

**Verify first:** https://docs.stripe.com/webhooks: signature on the raw body, 5-minute default tolerance, retries up to 3 days, no order guarantee; https://docs.stripe.com/api/versioning: the current API version (the Stripe skill lists `2026-08-26.dahlia`) and pin it in the client; https://docs.stripe.com/payment-links/api: Payment Links need a Price; https://docs.stripe.com/api/idempotent_requests: keys kept 24 h; https://docs.stripe.com/api/subscriptions/object: each item's `price.metadata` is on the subscription a re-fetch returns.

**Used by:** `client_billing.billing_status` (HQ "Payment problem"); `client_billing.ai_addon` (AI steps run only for clients with the add-on, Task 33); trigger "Agency subscription payment failed" → the agency dunning template (AW 7.3); the Proposal Generator's take-first-payment seam (`next_steps.actions` kind `pay`).

**Files:**
- Create: `src/lib/connectors/stripe/{spec,client,platform}.ts`, `src/app/api/hooks/stripe/platform/route.ts`, `supabase/migrations/<stamp>_stripe_billing.sql`, `tests/integration/mocks/stripe.ts`, `tests/integration/connectors-stripe-platform.test.ts`, `tests/unit/connectors/stripe-status.test.ts`
- Modify: `package.json` (`npm install --save-exact stripe`), `src/lib/proposals/build.ts` (action kind `pay`), `src/lib/actions/proposals.ts` (`take_payment`), the proposal view and editor components, `src/components/billing-form.tsx` ("Billing contact", the AI add-on in words, the providers line), `packs/overlays/ai-agency.json` (`agency_dunning`), `tests/unit/proposals/build.test.ts`, `tests/e2e/proposals.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `client_billing.stripe_customer_id text unique`, `client_billing.stripe_subscription_id text unique`, `client_billing.billing_contact_id bigint` (a contact of the agency's alert client, the one paying; index `(billing_contact_id)`, EF28), `client_billing.ai_addon text check (ai_addon in ('growth','unlimited'))` (null = no AI add-on); `public.billing_from_stripe(p_customer_id text, p_subscription_status text, p_ai_addon text) returns void` (service role): maps Stripe statuses to the four words (`active`, `trialing` → `active`; `past_due`, `unpaid` → `past_due`; `paused` → `paused`; `canceled`, `incomplete_expired` → `canceled`); writes `ai_addon` from `p_ai_addon` (null when the subscription is `canceled`); on `past_due` from a payment failure emits `agency.payment_failed` in the agency's alert client with `contact_id = billing_contact_id`.
- Produces (TS): `stripeClient(): Stripe` (one `StripeClient` instance with the pinned API version and `host`/`port`/`protocol` from `STRIPE_BASE_URL` for the mock); `stripeStatusWord(status: string): BillingStatus | null`; `stripeAddon(subscription: Stripe.Subscription): "growth" | "unlimited" | null` (reads `items.data[].price.metadata.trifecta_addon`; `ai_unlimited` wins over `ai_growth`; any other value is ignored); the platform route verifies `Stripe-Signature` on `await request.text()`, dedupes on the event id, and **re-fetches** the subscription or invoice before writing (order is not guaranteed and duplicates happen, spec §6), passing `stripeStatusWord` and `stripeAddon` of what it fetched; `checkout.session.completed` with `metadata.proposal_id` → `payment_record` in the agency's client on the proposal's deal.
- Flat prices only (FR66): every Price this code creates (the proposal's setup fee) is a one-time `unit_amount`; nothing here creates a metered price, a usage record or a usage line.
- Billing form (agency owners and admins): "AI add-on: Growth", "AI add-on: Unlimited" or "No AI add-on" (read from Stripe, not edited here), and the line "Texts, calls and emails are billed to the client by its own providers, not by Trifecta."
- Action `stripe.billing_portal_link` "Create a card-update link" (writes `vars.pay_link`; agency client only).
- Template `agency_dunning` (ai-agency): trigger `agency.payment_failed`; nodes: `stripe.billing_portal_link` → email "Your payment did not go through" with `{{invoice.pay_link}}` → wait event `agency.payment_failed` 10 days [A] → (fired) task "Second failed payment: call them"; `on_timeout`: exit.
- Proposal seam: the `Action` type of `src/lib/proposals/build.ts` (line 74; exported by this task) gains `{ kind: "pay"; label: string; url: string }` (EF46); `sendProposal` takes `take_payment?: boolean`; when true and `STRIPE_SECRET_KEY` is set, it creates a Price and a Payment Link for Option A's setup fee (idempotency keys `proposal:<id>:v<n>:price` and `:link`, `metadata.proposal_id`) before the snapshot freezes, and adds "Pay the setup fee". Card details stay on Stripe's page.
- **Usability acceptance:** the proposal editor shows one checkbox "Add a 'Pay the setup fee' button" with the amount beside it; the billing form shows the client's AI add-on in words.

- [ ] **Step 1: Write the failing tests.** Unit: `stripeStatusWord` table; `stripeAddon` table (none, growth, unlimited, both → unlimited, an unknown value → none). Integration (mock Stripe; signatures from `stripe.webhooks.generateTestHeaderString`): `a subscription event re-fetches the object and writes the billing status it finds`, `a subscription with the AI add-on price sets ai_addon, and removing the item clears it`, `a duplicate event changes nothing twice`, `a bad signature is refused with 400 and nothing written`, `a failed payment starts agency dunning: card-update email, then a task on the second failure`, `a proposal sent with take payment carries a pay action, and paying moves the deal to won`, `no price Trifecta creates is metered` (the mock records every price create: each has a `unit_amount` and none has `recurring[usage_type]=metered`). Proposal unit: `the pay action appears only when a link was made`. E2E: `the public proposal shows Pay the setup fee`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same plus `npm test -- tests/unit/proposals`, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(stripe): agency billing status and AI add-on from Stripe, agency dunning, proposal pay button"`.

---

### Task 26: Stripe Connect for clients, disconnecting a provider, the overdue sweep, the invoice chaser, and the E3 gate

**Renan first:** Connect enabled on Trifecta's Stripe account with the platform profile (name, icon, colour); the Connect OAuth client id as `STRIPE_CONNECT_CLIENT_ID` with redirect `https://<app>/api/oauth/stripe/callback`; a webhook destination for **connected accounts** (`@accounts`) at `https://<app>/api/hooks/stripe/connect` for `checkout.session.completed`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `invoice.paid`, `invoice.payment_failed`, `charge.refunded`, `charge.dispute.created`, `account.application.deauthorized`, secret as `STRIPE_CONNECT_WEBHOOK_SECRET`. No application fee is configured anywhere: Trifecta takes nothing from a client's payments (FR66, PR5).

**Verify first:** https://docs.stripe.com/connect/oauth-reference: OAuth still connects existing **Standard** accounts (EN28 11 keeps Standard via OAuth as the choice; the Stripe skill now routes new platforms to Accounts v2: if OAuth is no longer offered for this case, follow the official path, configure the connected account so that **it pays Stripe's fees itself and has the full Stripe dashboard** (the controller properties), and record the exact settings in the report); `stripe_user_id`; calls with the platform key plus `Stripe-Account` (direct charges on the connected account); `POST /oauth/deauthorize` and the `account.application.deauthorized` event (or their Accounts v2 equivalents); the authorization code is single use and lasts 5 minutes; CN §7 rate limits (100 req/s live, 25 per endpoint).

**Used by:** payment provider `stripe` (links, invoices, refunds, disputes); trigger "Invoice overdue" (daily sweep, so a missed Stripe event cannot lose a chase, spec §4.1); templates `invoice_chaser` (CW-1.2) and `payment_link_on_complete` (CW-1.1); "Disconnect" on every connection card (EN28 16; Tasks 27 and 58 use it for the secrets they hold).

**Files:**
- Create: `src/lib/payments/providers/stripe.ts`, `src/app/api/oauth/stripe/callback/route.ts`, `src/app/api/hooks/stripe/connect/route.ts`, `supabase/migrations/<stamp>_invoice_sweep.sql`, `supabase/tests/invoice_sweep.test.sql`, `supabase/migrations/<stamp>_connection_disconnect.sql`, `supabase/tests/connection_disconnect.test.sql`, `tests/integration/connectors-stripe-connect.test.ts`
- Modify: `src/lib/payments/{capabilities,provider}.ts`, `src/lib/automation/catalog.ts` (`CONNECTOR_CARDS` gains `hiddenForPacks?: string[]`, `billedBy?: string` and `afterDisconnect?: string`; the Stripe card has `hiddenForPacks: ["funding", "credit-repair"]`, EN3), `src/lib/actions/connections.ts` (`startStripeConnect`, `disconnectProvider`), `src/components/connections-panel.tsx`, `packs/shared/workflows.json` (`invoice_chaser`), `packs/base/job-estimate.json` (`payment_link_on_complete`), `tests/unit/packs/content.test.ts`, `tests/e2e/payments.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Credit repair and funding (A7, EN3, EF4): `startStripeConnect(input: { client_id })` (`requireClientAdmin` first) refuses a `funding` or `credit-repair` client with the `PY001` message before any redirect; the Connections page hides cards whose `hiddenForPacks` holds the client's pack; the `invoice_sweep` migration adds a `before insert or update` trigger on `connections` (definer) raising `PY001` for `provider = 'stripe'` on a `funding` or `credit-repair` client, so even a callback with a valid state cannot connect Stripe there.
- Money flow (FR66; research §5): every link, invoice and refund is created **on the client's own connected account** (direct charges with `Stripe-Account`), and the client pays Stripe's fees to Stripe. **No create ever sets `application_fee_amount` or `application_fee_percent`.** One Stripe account per client (`connections` is `unique (client_id, provider)`, as GHL allows one per sub-account); payments and invoices come with every package, so `startStripeConnect` checks no package beyond `PY001`.
- Produces: `stripeProvider: PaymentProvider` (links: Price + Payment Link on the connected account; invoices: find-or-create the customer by email, invoice item, finalize, `hosted_invoice_url`; refunds; `parseWebhook` re-fetches the object on the connected account and maps it to `PaymentEvent`s; `charge.dispute.created` → `payment.disputed`). Every create carries `Idempotency-Key` = the step key plus a suffix, so a re-sent create returns the first result for 24 h (spec §4.3). A Connect event whose `account` is not the `account_ref` of a `stripe` connection is ignored (200, nothing written).
- OAuth callback (behind the proxy, Task 20 state): `POST /oauth/token` → keep only `stripe_user_id` in `connections.account_ref`; tokens are not stored (deprecated, CN §7).
- Deauthorization: `account.application.deauthorized` for a client's `account_ref` sets that `stripe` connection `invalid` with `last_error_code 'STRIPE_DEAUTHORIZED'`; payment steps then hold `CONNECTION_INVALID` (Task 9), and the card says "Stripe access was removed in Stripe. Connect again to take payments."
- Disconnect (EN28 16; every connector uses it, PR7):
  - SQL `public.connection_disconnect(p_client_id bigint, p_provider text) returns boolean` (definer; `require_client_admin`, then aal2): deletes the client's `connections` row for that provider; Task 5's delete trigger deletes its Vault secret in the same transaction; audit `connection.disconnected` with the provider only (never the secret or the account id); true when a row was deleted.
  - Action `disconnectProvider(input: { client_id: number; provider: ConnectorKey })` (`requireClientAdmin` first): for `stripe`, first `POST /oauth/deauthorize` with `STRIPE_CONNECT_CLIENT_ID` and the `stripe_user_id` (a failure there is logged as a code and does not stop the local delete); then `connection_disconnect`; answers with the card's `afterDisconnect` sentence. Steps that need a disconnected provider meet Task 9's `CONNECTION_MISSING`; connecting again resumes them through `engine_connection_restored`.
  - Cards: Stripe `billedBy` "Card fees are charged by Stripe to your Stripe account. Trifecta takes no fee." and `afterDisconnect` "Disconnected. To remove Trifecta completely, check the connected apps in your Stripe dashboard."; Google `afterDisconnect` "Disconnected. We deleted the saved Google access. To remove Trifecta completely, check third-party access in your Google account."
- SQL `private.invoice_overdue_sweep()` scheduled `'5 * * * *'`: open invoices whose `due_on` is before the client's local today emit `invoice.overdue` once per invoice per local day (external id `overdue:<id>:<date>`).
- Templates: `invoice_chaser` "Invoice chaser": subject invoice; trigger `invoice.overdue`; reentry `never`; goals `payment.received`, `payment.disputed`, `message.replied` → exit; nodes: email (transactional, `kind: chase`, `{{invoice.pay_link}}`) → wait 6 days → email → wait 7 days → email → wait 16 days → task "Call about invoice {{invoice.number}}" (days 1, 7, 14, 30 [A]). `payment_link_on_complete` "Payment link when a job is done" (job-estimate packs): trigger `opportunity.stage_entered` `{ stage_key: "completed" }`; nodes: `payment.create_link` (`amount: "deal_value"`) → email with the link → `move_stage` to `invoiced` → wait event `payment.received` 7 days, `on_timeout`: task.
- **Usability acceptance:** an owner connects Stripe in 2 clicks and sets it as the default in one select; the card says who charges the card fees; the invoice chaser's Needs reads "Ready" once a provider is connected; a funding or credit-repair client's owner never sees a Stripe option, so there is nothing wrong to pick; an owner disconnects any connection with one button and a confirm, and the card then says in one sentence what to check at the provider.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/connection_disconnect.test.sql (guard block; client A with a google connection whose secret conn_google_<A> is in Vault; S staff assigned to A, D admin, M2 other agency)
select throws_ok($$select connection_disconnect((select a from fx), 'google')$$, 'CR007', null, 'staff cannot disconnect');   -- S
select throws_ok($$select connection_disconnect((select a from fx), 'google')$$, '42501', null, 'another agency cannot disconnect');   -- M2
select ok(connection_disconnect((select a from fx), 'google'), 'an admin disconnects');   -- D, aal2
select is((select count(*) from vault.secrets where name = 'conn_google_' || (select a from fx)), 0::bigint, 'the Vault secret is deleted in the same transaction');   -- superuser read
select is((select action from audit_log order by id desc limit 1), 'connection.disconnected', 'the disconnect is audited, with the provider only');
select ok(not connection_disconnect((select a from fx), 'google'), 'a second disconnect changes nothing');   -- D
```

Integration (mock Stripe): `the invoice chaser sends days 1, 7 and 14, one chase per day, a day-30 task, and stops on payment`, `a recorded check stops the chaser too` (manual provider), `a Stripe create retried after a timeout sends the same Idempotency-Key and makes one link`, `no Stripe create call carries an application fee` (every recorded create has a `Stripe-Account` header and no `application_fee_amount` or `application_fee_percent`), `a Connect event for an account no client owns is ignored`, `a refund event updates the payment and emits payment.refunded`, `a dispute ends the chaser on its goal`, `a deauthorized event marks the Stripe connection invalid and holds payment steps`, `disconnecting Stripe deauthorizes it at Stripe and deletes the connection`, `a Stripe connection for a credit-repair client is refused, even from the callback` (a valid state for a credit-repair client → the callback stores nothing and redirects with `?error=stripe_not_allowed`). pgTAP `invoice_sweep`: `the sweep emits invoice.overdue once per invoice per local day`, `a paid or void invoice is never swept`, `a stripe connections row for a credit-repair or funding client raises PY001`. E2E: `an owner creates an invoice with Stripe as default and sees its pay link`, `a credit-repair or funding client's Connections page shows no Stripe card and its payment settings list no Stripe`, `an owner disconnects Google and the card says what to check in the Google account`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; re-seed.
- [ ] **Step 4: Run the E3 gate** (the full gate). Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(stripe): Connect payments on the client's own account with no platform fee, disconnect for every connection, overdue sweep, invoice chaser and payment link on job complete"`.

---

### Task 69: Connect invite links (GHL Q8)

Runs after Task 26. GHL (Q8): a client invite link lets the client connect their own accounts without sharing passwords (Labs; for social accounts, 4 votes, Planned) (seen in app; ideas: social-planner; V). Trifecta does it for every connector the client must authorize, starting with Google and Stripe: the link works once, for 7 days [A], and is bound to one client and one provider.

**Renan first:** add the redirect `https://<app>/c/callback/google` (and `<APP_URL>/c/callback/google` of each checkout used for manual tests; EN6) to the Google OAuth client (Task 20), and `https://<app>/c/callback/stripe` to the Stripe Connect settings (Task 26).

**Used by:** "Send an invite link" on the Google card (Gmail, Calendar, Business Profile) and the Stripe card; later OAuth connectors register theirs ("Connector tasks: what every one of them carries").

**Files:**
- Create: `supabase/migrations/<stamp>_connect_invites.sql`, `supabase/tests/connect_invites.test.sql`, `src/lib/connectors/invites.ts`, `src/app/(public)/c/[token]/route.ts`, `src/app/(public)/c/callback/[provider]/route.ts`, `tests/integration/connect-invites.test.ts`, `tests/e2e/connect-invites.spec.ts`
- Modify: `src/lib/actions/connections.ts` (`createConnectInvite`, `revokeConnectInvite`), `src/components/connections-panel.tsx`, `src/lib/connectors/google/oauth.ts` and `src/lib/payments/providers/stripe.ts` (export the code exchange the session callback uses, so both callbacks share it), `src/proxy.ts` and `tests/unit/proxy-matcher.test.ts` (exclude `c/`), `tests/unit/admin-client-guard.test.ts` (allow `src/app/(public)/c/**`), `supabase/tests/{rls,schema,access}.test.sql`, `docs/go-live.md` (§6 firewall rule for `/c/*`), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 20 (`private.oauth_states`, `oauth_state_consume`, `googleAuthUrl`, `exchangeGoogleCode`, `connection_secret_store`, `engine_connection_restored`), Task 26 (the Stripe Connect start and code exchange), `newLinkToken`, `tokenHash`, `isLinkToken` (`src/lib/proposals/token.ts`).
- Produces (SQL):
  - `public.connect_invites`: client conventions; `provider text not null check (provider ~ '^[a-z0-9_]{2,32}$')`, `scopes text[] not null default '{}'`, `token_sha256 bytea not null unique check (octet_length(token_sha256) = 32)`, `expires_at timestamptz not null`, `used_at timestamptz`, `revoked_at timestamptz`, `account_ref text`, `created_by uuid default auth.uid() references auth.users on delete set null` (index `(created_by)`, EF28). Grants: authenticated `select`; policy select on `admin_client_ids()` (so it joins `pg_temp.admin_only()`; staff see the state through `connections`).
  - `public.connect_invite_create(p_client_id bigint, p_provider text, p_scopes text[], p_token_sha256 bytea) returns bigint` (definer; `require_client_admin` then aal2; expiry now + 7 days [A]; an older open invite for the same client and provider is revoked; audit `connection.invite_created`, ids and provider only). The token is made in TypeScript and only its hash reaches the database (F's document-link rule). `public.connect_invite_revoke(p_id bigint) returns void` (same checks; audit `connection.invite_revoked`).
  - `private.oauth_states` gains `invite_id bigint references public.connect_invites (id) on delete cascade`; `user_id` becomes nullable; `check ((user_id is null) <> (invite_id is null))`. Task 20's `oauth_state_consume` is unchanged: its `user_id = auth.uid()` never matches an invite state.
  - Service role: `public.connect_invite_resolve(p_token_sha256 bytea) returns table (id bigint, client_id bigint, provider text, scopes text[], business text)` (open invites only: unused, unrevoked, unexpired), `public.connect_invite_state(p_invite_id bigint) returns text` (a fresh 10-minute state bound to the invite), `public.connect_invite_finish(p_state text, p_account_ref text) returns table (client_id bigint, provider text, scopes text[])` (consumes the state; marks the invite used with `account_ref`; empty for a used, revoked or expired invite; audit `connection.connected_by_invite`).
- Produces (TS, `src/lib/connectors/invites.ts`): `INVITE_STARTERS: Record<string, { label: string; uses: string; start(ctx: { scopes: string[]; state: string; redirectUri: string }): Promise<string>; finish(ctx: { db: ScopedDb; code: string; redirectUri: string; scopes: string[] }): Promise<{ accountRef: string }> }>` with `google` ("Google", "send email and reminders as your business") and `stripe` ("Stripe", "take card payments into your own Stripe account"; its start follows Task 26's Verify first finding: OAuth, or a Stripe-hosted account link made at click time). `finish` stores the secret and upserts `connections` exactly as the session callback does, then `engine_connection_restored`.
- Routes (no sign-in; `Cache-Control: no-store`; `X-Robots-Tag: noindex`; the page names the business and the provider, never contact data):
  - `GET /c/[token]`: "Connect <business name>'s <provider label>", one sentence ("<uses>"), and one button in a POST form. `POST /c/[token]`: resolve → `connect_invite_state` → 303 to `start(...)` with `redirectUri = appUrl("/c/callback/<provider>")` (EF14). An unknown, used, revoked or expired token → 404 text "This link is no longer active. Ask for a new one."
  - `GET /c/callback/[provider]`: `connect_invite_finish` → `finish` → "Connected. You can close this page." A state that does not finish → the same 404 text, nothing stored.
- Connections card (owners and admins): "Send an invite link" → the link with a Copy button and "Works once, for 7 days"; state in words: "Invite sent on Oct 9, not used yet", "Connected through the invite on Oct 9 (<account>)", with "Cancel the invite".
- **Usability acceptance:** an owner sends an invite in 2 clicks ("Send an invite link", Copy); the client connects with one button on a page that names the business and says what the connection is for; nobody signs in, makes an account or shares a password.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/connect_invites.test.sql (guard block; client A; D admin, S staff assigned to A, M2 other agency; pg_temp.state_for(hash) returns connect_invite_state, called as service_role, for the invite with that hash, made once and reused)
select throws_ok($$select connect_invite_create((select a from fx), 'google', '{gmail}', sha256('t1'::bytea))$$, 'CR007', null, 'staff cannot create an invite');   -- S
select ok(connect_invite_create((select a from fx), 'google', '{gmail}', sha256('t1'::bytea)) is not null, 'an admin creates one');   -- D
select ok(not exists (select 1 from information_schema.columns where table_name = 'connect_invites' and column_name = 'token'), 'only the hash is stored');
select lives_ok($$select connect_invite_create((select a from fx), 'google', '{gmail}', sha256('t2'::bytea))$$, 'a second invite');
select is((select count(*) from connect_invites where used_at is null and revoked_at is null), 1::bigint, 'a second invite for the same provider revokes the first');
-- D, aal2
select is((select count(*) from oauth_state_consume(pg_temp.state_for(sha256('t2'::bytea)))), 0::bigint, 'a signed-in user cannot consume an invite state');
-- service_role
select is((select count(*) from connect_invite_finish(pg_temp.state_for(sha256('t2'::bytea)), 'acct_1')), 1::bigint, 'an invite state finishes once');
select is((select count(*) from connect_invite_finish(pg_temp.state_for(sha256('t2'::bytea)), 'acct_1')), 0::bigint, 'a used invite cannot connect again');
-- M2, aal2
select is((select count(*) from connect_invites), 0::bigint, 'another agency sees no invites');
```

```ts
// tests/integration/connect-invites.test.ts (mock Google token endpoint)
test("the invite flow stores the refresh token for the invite's client and marks the connection connected", ...)
test("an expired, used or revoked invite answers 404 and stores nothing", ...)
test("the callback refuses a state made for another invite", ...)
// tests/unit/proxy-matcher.test.ts: "/c/tok" and "/c/callback/google" skip the proxy; "/clients" and "/cx" do not
// tests/e2e/connect-invites.spec.ts
test("an owner creates an invite, a signed-out browser opens it, sees the business name and one button, and the URL holds only the token", ...)   // and axe passes at 375 px
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/proxy-matcher.test.ts tests/unit/admin-client-guard.test.ts`, `npm run test:int -- tests/integration/connect-invites.test.ts`, `npx playwright test tests/e2e/connect-invites.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the guards (`connect_invites` → verbs `'SELECT'`, grant: the read-only branch (EF11), rows for A, B, C in `access.test.sql`, and the name in `pg_temp.admin_only()`).
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(connections): one-time invite links so clients connect Google and Stripe without sharing passwords"`.

---

## Phase E4: texting on the client's own accounts, A2P help, and the client's own email sender

### Task 27: Twilio: the client's own account, its numbers, "Send text", status callbacks

Amended 2026-10-10 (PR2; FR66, EN28 1, 4–7, 16): each client connects **its own** upgraded Twilio account and pays Twilio directly. Trifecta has no parent account, no subaccounts, no Trust Hub profile and no `TWILIO_*` variable for client traffic, so it holds no wallet and meters nothing. GHL supports a client's own Twilio only through a support form, credentials typed by the agency, numbers bought in Twilio's Console and A2P done outside GHL (research §1); here it is two pasted values, one button, and numbers chosen or bought in the app.

**Renan first:** nothing for clients: each client's owner (or Renan, sitting with the client) pastes the client's Account SID and Auth Token; Claude never enters them. Trifecta's own alert texts (Task 82) go through the agency alert client's own Twilio account, connected through this same card. Tests use the Twilio mock only.

**Verify first:** https://www.twilio.com/docs/usage/webhooks/webhooks-security: callbacks for resources in an account are signed with **that account's** Auth Token (expected), an API key cannot check a signature (so the Auth Token is what the client pastes, EN28 1), and the algorithm (HMAC-SHA1 over the full URL plus sorted POST parameters, base64) with the page's own example as the unit-test vector; https://www.twilio.com/docs/iam/api/account: the Account resource's `status` (`active`, `suspended`, `closed`) and `type` (`Trial`, `Full`); https://www.twilio.com/docs/messaging/services/api: creating a Messaging Service with `FriendlyName` and `InboundRequestUrl`, adding a number to it, and whether a number can sit on only one service; https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource and https://www.twilio.com/docs/phone-numbers/api/availablephonenumberlocal-resource: listing the account's numbers, searching local numbers by area code, buying one; https://www.twilio.com/docs/phone-numbers/pricing (Pricing API, `PhoneNumbers/Countries/US`): a local number's monthly price; https://www.twilio.com/docs/api/errors: the code Twilio returns when the account's balance is empty; https://www.twilio.com/docs/messaging/api/message-resource: whether create accepts an idempotency key (without one, sends stay at most once and a lost outcome is `unknown`), the `StatusCallback` parameter, and the status values.

**Used by:** action "Send text" (every SMS path, Task 30); delivery status on the timeline; the Twilio card (connect, numbers, health); A2P (Task 29) and calls (Task 83) on the same connection and numbers.

**Files:**
- Create: `supabase/migrations/<stamp>_twilio_own_account.sql`, `supabase/tests/twilio_own_account.test.sql`, `src/lib/connectors/sms.ts`, `src/lib/connectors/twilio/{spec,client,signature,sms,account,numbers}.ts`, `src/app/api/hooks/twilio/status/route.ts`, `src/components/twilio-card.tsx`, `tests/unit/connectors/twilio-signature.test.ts`, `tests/integration/mocks/twilio.ts`, `tests/integration/connectors-twilio.test.ts`, `tests/e2e/twilio.spec.ts`
- Modify: `src/lib/automation/{catalog,executors,providers,polls}.ts`, `src/lib/actions/connections.ts` (`connectTwilio`, `checkTwilio`, `listTwilioNumbers`, `attachTwilioNumbers`, `findTwilioNumber`, `buyTwilioNumber`), `src/components/connections-panel.tsx`, `tests/unit/admin-client-guard.test.ts`, `src/lib/automation/errors.ts` (`PERMANENT_CODES` += `TWILIO_21610`, `TWILIO_21211`, `TWILIO_21614`), `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL, migration `twilio_own_account`; Task 5's migration is never edited):
  - `alter table public.messaging_settings rename column twilio_subaccount_sid to twilio_account_sid`, with `check (twilio_account_sid is null or twilio_account_sid ~ '^AC[0-9a-f]{32}$')`, an index `(twilio_account_sid)`, and a unique index on `messaging_service_sid` (one Messaging Service per Trifecta client; two clients may share one Twilio account, EN28 6). Neither column has a member grant (Task 5).
  - `public.phone_numbers`: client conventions; `provider text not null check (provider = 'twilio')`, `e164 text not null check (e164 ~ '^\+[1-9][0-9]{1,14}$')`, `provider_ref text not null` (the `PN…` SID), `bought_in_app boolean not null default false`; `unique (provider, provider_ref)` (a number belongs to one client); members select; written by the service role after an access check. Guards: verbs `'SELECT'`, the read-only grant branch (EF11), rows for A, B, C in `access.test.sql`.
  - `private.twilio_disconnected()` (definer), `after delete` on `connections` when `old.provider = 'twilio'`: deletes the client's `phone_numbers` rows, sets `twilio_account_sid` and `messaging_service_sid` to null, and sets `a2p_status = 'not_started'` where `a2p_provider = 'twilio'` (the registration belongs to the account; Task 29's poll reads it again after a reconnect). The Auth Token goes with Task 5's delete trigger, in the same transaction.
- Produces (TS):
  - `type SmsSender = { send(input: { clientId: number; to: string; body: string; messageId: number }): Promise<{ providerId: string }> }`; `smsSenderFor(db, settings): SmsSender | null` (`twilio` here, `ghl` in Task 70, `telnyx` in Task 59; the gate, not the sender, decides which provider a status-only client may use); `twilioSignature(authToken: string, url: string, params: Record<string, string>): string`, `twilioSignatureMatches(…, header: string | null): boolean` (constant time).
  - `connectTwilio(input: { client_id: number; account_sid: string; auth_token: string })` (owners and admins, `requireClientAdmin` first; zod: `account_sid` `^AC[0-9a-f]{32}$`, `auth_token` `^[0-9a-f]{32}$`): `GET /2010-04-01/Accounts/{sid}.json` with those two values; 401 → "Twilio did not accept these two values. Copy them again from your Twilio Console home page."; `type = 'Trial'` → "Upgrade your Twilio account first: trial accounts cannot register for business texting." (EN28 7); `status <> 'active'` → "This Twilio account is <status>. Fix it in Twilio first."; then `connection_secret_store(client, 'conn_twilio_<client id>', auth_token)`; upserts `connections` (`provider 'twilio'`, `status 'connected'`, `account_ref` = the account SID, `vault_secret_name`); reuses the client's stored Messaging Service when it still exists in that account, else creates "Trifecta <client id>" with `InboundRequestUrl = appUrl("/api/hooks/twilio/inbound")` (EF14; each message sets its own status address); saves `twilio_account_sid` and `messaging_service_sid`; `engine_connection_restored(client, 'twilio')`; audit `connection.connected` (provider only; `p_actor` = the member, EF29). The token is never returned, logged or kept outside Vault. These columns have no member grant, so the writes use the service role after `requireClientAdmin`, and `src/lib/actions/connections.ts` joins the admin-client `ALLOWED` list here (EF13). The routes' lookups below (by message id, Messaging Service SID or number) are ruling 53's lookups of a client by account.
  - `checkTwilio({ client_id })` ("Check again"): reads the Account with the stored token; `active` → `connected` and `engine_connection_restored`; otherwise the same words as connect.
  - Numbers (EN28 4, 5): `listTwilioNumbers({ client_id })` lists the account's numbers (number, name, and "texting through Trifecta" or "used elsewhere": on another Messaging Service or with its own SMS address); `attachTwilioNumbers({ client_id, provider_refs: string[] /* 1–10 */ })` adds only the ticked numbers to the client's Messaging Service and inserts their `phone_numbers` rows, after the screen says: "Texts to these numbers will come to Trifecta. Whatever they were set up for before (another app, an old GoHighLevel setup) stops getting them." `findTwilioNumber({ client_id, area_code })` (three digits) returns the first available local number there and Twilio's monthly price from the Pricing API; `buyTwilioNumber({ client_id, e164, monthly_price: string })` (an explicit second click on "Buy this number for $<price> a month, billed by Twilio to your Twilio account"): re-reads the price and buys nothing when it differs from the one shown ("The price changed: check it again"); buys the number **in the client's account**, attaches it to the client's service, inserts the row with `bought_in_app true`; audit `messaging.number_bought` (ids only); at most once: a lost outcome shows "Not sure it was bought: refresh the list before trying again" and is never retried.
  - `twilioSender(db): SmsSender`: reads `twilio_account_sid` and the token (`connection_secret_read`, for this call only); POST `/Accounts/{sid}/Messages.json` with `MessagingServiceSid`, `To`, `Body`, `StatusCallback = appUrl("/api/hooks/twilio/status?m=<message id>")` (EF14: our id only, no contact data); delivery at most once; `mapError` → `TWILIO_<code>`; 401 → auth (connection `invalid`, steps held `CONNECTION_INVALID`, Task 9); the empty-balance code from Verify first is auth class too, with `last_error_code` naming it, so the step is held, not failed, and the card says "Add funds to your Twilio account, then press Check again".
  - Health: `PollSpec` `twilio_account` (`everyMs` 24 h) reads the Account; 401, `suspended` or `closed` → `invalid` with `TWILIO_HTTP_401`, `TWILIO_ACCOUNT_SUSPENDED` or `TWILIO_ACCOUNT_CLOSED`, and the card says what to fix in words; `active` again → `connected` and `engine_connection_restored`.
  - Card (`CONNECTOR_CARDS` "Twilio texting", `hiddenForPacks: ["funding", "credit-repair"]`, since gate 2a sends their texts through GHL only): the Account SID and Auth Token fields and "Connect" (owners and admins); `billedBy` "Texts and numbers are billed by Twilio to your Twilio account."; `afterDisconnect` "Disconnected. We deleted the saved Auth Token. Change it in your Twilio Console too." ("Disconnect" is Task 26's `disconnectProvider`; the Messaging Service and the numbers stay in the client's account, which owns them); the numbers with ticks and "Use these numbers", and "Find a number". Staff see the state in words, never the token field or a button.
- Status route `POST /api/hooks/twilio/status?m=<id>`: reads the raw body; finds message `m` (service role, its client id only); that client's `twilio_account_sid` must equal the form's `AccountSid` (else 403, nothing written); verifies `X-Twilio-Signature` with **that client's** token; updates the message only when `MessageSid` matches its stored provider id (a forged id changes nothing); `delivered`, `undelivered`/`failed` (+ `TWILIO_<ErrorCode>`); 30034 (unregistered) is recorded as the reason.
- **Usability acceptance:** an owner connects Twilio in 2 steps (paste the Account SID and the Auth Token, press "Connect"); the card says who bills the texts; adding numbers is one tick each and "Use these numbers", or "Find a number", read the price, "Buy this number".

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/twilio_own_account.test.sql (guard block; clients A and B with messaging rows; A has a twilio connection with its secret conn_twilio_<A> in Vault and one phone_numbers row; S staff assigned to A)
select has_column('public', 'messaging_settings', 'twilio_account_sid', 'the client''s own account SID replaces the subaccount column');
select hasnt_column('public', 'messaging_settings', 'twilio_subaccount_sid', 'no subaccount column is left');
select throws_ok($$update messaging_settings set messaging_service_sid = 'MG' || repeat('0', 32) where client_id in ((select a from fx), (select b from fx))$$, '23505', null, 'one Messaging Service belongs to one client');   -- superuser
select throws_ok($$update messaging_settings set twilio_account_sid = 'AC123' where client_id = (select a from fx)$$, '23514', null, 'an account SID has Twilio''s shape');
select is((select count(*) from phone_numbers), 1::bigint, 'staff read their client''s numbers');   -- S, aal2
select throws_ok($$insert into phone_numbers (client_id, provider, e164, provider_ref) select a, 'twilio', '+13125550199', 'PN' || repeat('1', 32) from fx$$, '42501', null, 'members cannot add a number');   -- S
-- superuser: delete A's twilio connection
select is((select count(*) from vault.secrets where name = 'conn_twilio_' || (select a from fx)), 0::bigint, 'disconnecting deletes the Auth Token');
select is((select count(*) from phone_numbers where client_id = (select a from fx)), 0::bigint, 'and the client''s numbers in Trifecta');
select is((select row(twilio_account_sid, messaging_service_sid, a2p_status)::text from messaging_settings where client_id = (select a from fx)), '(,,not_started)', 'and its account, its service and its Twilio A2P state');
```

```ts
// tests/unit/connectors/twilio-signature.test.ts
test("twilioSignature matches Twilio's documented example", ...)
test("a changed parameter or URL fails", ...)
// tests/integration/connectors-twilio.test.ts (mock Twilio with two accounts, one Full and one Trial)
test("connect refuses a trial or suspended Twilio account and stores nothing", ...)
test("the auth token is stored in Vault and never returned or logged", ...)
test("connect makes one Messaging Service in the client's account, even when pressed twice", ...)
test("two clients on one Twilio account get one Messaging Service each", ...)
test("attaching ticked numbers adds only those numbers to the client's service", ...)
test("buying a number needs an explicit confirm, and a changed price buys nothing", ...)
test("a text goes out through the client's messaging service with only our message id in the callback URL", ...)
test("a status callback with a bad signature is refused", ...)
test("a callback signed with another client's token is refused", ...)
test("a callback whose AccountSid is not the message's client's account is refused", ...)
test("a callback whose MessageSid does not match the message changes nothing", ...)
test("a delivered callback marks the message delivered", ...)
test("a lost send outcome is unknown and never re-sent", ...)
test("a 401 from Twilio holds the step and marks the connection invalid; a new token resumes it", ...)
test("an empty Twilio balance holds the step with Add funds, and Check again resumes it", ...)
test("the daily check marks a suspended account invalid", ...)
test("a held quiet-hours send goes at the open slot", ...)   // spec §13 integration
// tests/e2e/twilio.spec.ts (Twilio mock on TWILIO_MOCK_PORT)
test("an owner connects Twilio with two values and one button, and the card says Twilio bills the texts", ...)
test("staff see the Twilio card in words with no token field and no buttons", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/connectors/twilio-signature.test.ts tests/unit/admin-client-guard.test.ts`, `npm run test:int -- tests/integration/connectors-twilio.test.ts`, `npx playwright test tests/e2e/twilio.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the guards for `phone_numbers`.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(twilio): the client's own Twilio account and numbers, Send text at most once, signed status callbacks"`.

---

### Task 28: Inbound texts, STOP, plain-language opt-outs, 21610

**Verify first:** https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out: the default opt-out keywords, whether Twilio replies to STOP by itself on a Messaging Service, and whether that reply can be turned off or edited. The finding sets `messaging_settings.stop_confirmation`'s default: when Twilio replies to its own keywords, Trifecta sends a confirmation only for plain-language opt-outs (one confirmation, CH §3).

**Used by:** consent revocation before the next tick; `sms_suppressions`; trigger "Reply received" (`message.replied`, which stops runs set to stop on reply); a text from an unknown number becomes a contact (a lead).

**Files:**
- Create: `src/app/api/hooks/twilio/inbound/route.ts`, `src/lib/connectors/twilio/inbound.ts`, `src/lib/connectors/sms-inbound.ts`, `supabase/migrations/<stamp>_sms_opt_out.sql`, `supabase/tests/sms_opt_out.test.sql`, `tests/unit/connectors/opt-out.test.ts`, `tests/integration/connectors-twilio-inbound.test.ts`
- Modify: `src/lib/connectors/twilio/sms.ts` (21610 → suppression), `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL, service role): `public.sms_opt_out(p_client_id bigint, p_phone text, p_source text) returns boolean` (true when this call created the suppression): revoked `sms` consents for both purposes on every contact of the client with that phone (`source` `sms_stop`, evidence "Inbound opt-out", no message text), the suppression row (`stop`, `opt_out_phrase`, `21610` or `ghl_dnd`); `public.sms_opt_in(p_client_id bigint, p_phone text) returns void` (START/UNSTOP: granted rows with source `sms_start`, and `sms_suppressions.lifted_at = now()`; the gate ignores lifted rows); the column and the gate's skip of lifted rows come from Task 5 (EF36), so `send_gate` is not re-created here. Only `sms_opt_in` lifts a suppression: a later granted consent from a form or webhook does not, until counsel answers question 12 (GHL row A29; the strict default).
- Produces (TS): `OPT_OUT_KEYWORDS` (from Verify first), `OPT_OUT_PHRASES` [A] (`stop texting`, `stop messaging`, `remove me`, `unsubscribe me`, `do not text`, `don't text`, `take me off`, `opt out`, `no more texts`); `classifyInbound(body: string): "opt_out_keyword" | "opt_out_phrase" | "opt_in" | "reply"`.
- `handleInboundSms(db: ScopedDb, input: { provider: "twilio" | "telnyx" | "ghl"; from: string; body: string; providerId: string }): Promise<"opt_out" | "opt_in" | "reply" | "duplicate">` (`src/lib/connectors/sms-inbound.ts`, provider-neutral; Tasks 59 and 70 call it too): find the contact by phone, or create one (fill-only import through `prepareImportRows` (EF19), source "Text message"; it stays a lead); store the `messages` row (`in`, `received`; its body is stored redacted by Task 5's trigger, EN14; a repeat of `(provider, providerId)` → `duplicate`, nothing else done); then by class: opt-out → `sms_opt_out`, and one confirmation within 5 minutes when `stop_confirmation` (or for a phrase) sent straight through `smsSenderFor` (it is the required reply, not a marketing message); opt-in → `sms_opt_in`; reply → `message.replied`.
- Inbound route (amended for PR2): find the client by `MessagingServiceSid` (one service per client, Task 27) and check that `AccountSid` is that client's account (else 403, nothing written); verify the signature with that client's Auth Token; `handleInboundSms`. A text for a Messaging Service no client owns is ignored (200, nothing written: the client may run other apps on the same Twilio account). Answers empty TwiML.
- The send executor treats `TWILIO_21610` as permanent and calls `sms_opt_out(…, '21610')` (AE B4 #7).

- [ ] **Step 1: Write the failing tests.** Unit: `classifyInbound` table (keywords any case, phrases inside a sentence, "Stop by at 3" is a reply). Integration: `STOP blocks a queued SMS` (Review Focus 1: a run held by quiet hours; STOP arrives; at the open slot the gate blocks with `OPTED_OUT`), `a plain-language opt-out is honoured and confirmed once`, `a keyword opt-out gets no second confirmation when Twilio replies itself` (per the finding), `21610 on a send suppresses the number`, `a text from an unknown number creates a contact and a reply event`, `a reply ends runs set to stop on reply`, `START lifts the suppression and records a new grant`, `a new form opt-in does not lift a STOP until counsel confirms` (a webhook lead with SMS consent evidence after a STOP: the next text is blocked with `OPTED_OUT`), `the same inbound message twice is handled once`, `a bad signature is refused`, `a text signed with another client's token is refused`, `a text for a Messaging Service no client owns is ignored`. pgTAP: `sms_opt_out` is idempotent and revokes both purposes; `the suppression survives the contact's deletion`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(twilio): inbound texts, STOP and plain-language opt-outs, suppressions that outlive contacts"`.

---

### Task 29: A2P help: one prefilled form, checks before any fee, API or guided filing, the daily status poll

Amended 2026-10-10 (PR4; FR66, EN28 2, 3, 9, 10): the client registers **its own** brand and campaign in **its own** Twilio account, and Twilio charges the fees to that account. Trifecta's help comes with every package (FR66): it fills what Trifecta already knows, checks the application against the carriers' rejection causes before anything costs money, shows the fees first, files every step the API allows, guides the client through any step it does not, and reads the result daily. GHL files A2P only for its own phone system and sends an own-Twilio location to Twilio's Console (research §2). Toll-free verification waits until 10DLC ships (EN28 9).

**Renan first:** nothing for Trifecta. Per client: the legal name and EIN exactly as on the IRS letter (CP-575 or 147C), or "no EIN" (sole proprietor); the business address; a website with a privacy policy and the SMS opt-in wording; an authorized representative (name, title, an email on the business's own domain, phone). The fees come out of the client's Twilio balance (EN28 3).

**Verify first** (before any build; the findings go in the report and set each step's mode):
1. https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-standard-onboarding and https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/onboarding-isv-api: holding the client's own Account SID and Auth Token, can Trifecta create through the API the client's **primary** customer profile (Trust Hub), its brand registration, the link of its Messaging Service, and its campaign? The direct guide creates the primary profile in the Console; the ISV path assigns a *secondary* profile to the ISV's own primary profile, and whether that works across a separately owned account is unverified (research §2). Record "API" or "Console only" for each step (`profile`, `brand`, `service_link`, `campaign`); that record is `A2P_STEP_MODES`. Also check that a brand's and a campaign's status can be read by API (the poll needs it).
2. The resources, their required fields and status values (brand `IN_REVIEW`, `APPROVED`, `FAILED`, `SUSPENDED`; the campaign's values); the sole-proprietor brand (its one-time code to a mobile number, and its limits: one campaign, one number, 3,000 segments a day by GHL's guide, research §1); whether a number must be on the Messaging Service before the campaign is submitted.
3. The fees, with the date read, from Twilio's A2P 10DLC pricing page: the one-time brand and vetting fees and the monthly campaign fee for each brand type; whether a rejected registration still costs the one-time fee; whether a resubmission costs anything.
4. Twilio's error pages (https://www.twilio.com/docs/api/errors) for the brand and campaign rejection codes: the research's list (research §2: 30886–30893, 30895, 30907–30925, 30932, 30942–30964, 30971, 30972) is the starting set, checked code by code.

**Used by:** gate 5 (`a2p_status`); trigger "A2P status changed"; the Twilio card's A2P section; the agency onboarding template writes the onboarding deal's A2P field (spec §7, §14.3).

**Files:**
- Create: `supabase/migrations/<stamp>_a2p.sql`, `supabase/tests/a2p.test.sql`, `src/lib/connectors/twilio/a2p.ts` (`A2P_STEP_MODES`, the API steps, the poll), `src/lib/connectors/twilio/a2p-checks.ts` (`a2pFormSchema`, `prefillA2p`, `reviewA2p`, `A2P_CODES`, `A2P_FEES`), `src/components/a2p-form.tsx`, `tests/unit/connectors/a2p-checks.test.ts`, `tests/integration/connectors-twilio-a2p.test.ts`, `tests/e2e/a2p.spec.ts`
- Modify: `src/lib/actions/connections.ts` (`saveA2pForm`, `submitA2p`, `markA2pStepDone`), `src/lib/automation/net.ts` (`safeGet`), `src/lib/automation/{catalog,polls}.ts`, `src/components/twilio-card.tsx`, `packs/overlays/ai-agency.json` (`agency_a2p_status`), `src/components/billing-form.tsx` ("Onboarding deal"), `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `public.a2p_registrations` (`client_id` primary key, `form jsonb not null` (the brand and campaign fields), `brand_type text not null check (brand_type in ('sole_proprietor','low_volume_standard','standard'))`, `mode text check (mode in ('api','guided'))` (`api` when every step went by API), `profile_sid`, `brand_sid`, `campaign_sid`, `brand_status text`, `campaign_status text`, `rejection_codes text[] not null default '{}'`, `last_error_code`, `fees_accepted_at timestamptz`, `fees_accepted_by uuid references auth.users on delete set null` (index `(fees_accepted_by)`, EF28), `submitted_at`; owners and admins select and write `form` and `brand_type`; everything else is written by the service role); `client_billing.onboarding_opportunity_id bigint` (the client's deal in the agency's alert client; index `(onboarding_opportunity_id)`, EF28); `public.a2p_status_set(p_client_id bigint, p_status text, p_label text) returns boolean` (service role): updates `messaging_settings.a2p_status` with `a2p_provider = 'twilio'` (Task 5 gate 5), and on a change emits `a2p.status_changed` in the client (subject client) **and** in the agency's alert client with subject `opportunity` = `onboarding_opportunity_id` and `payload.vars = {"status_label": p_label}` (copied into the run's `vars` at start, Task 6; `{{event.status_label}}`).
- Produces (TS):
  - `a2pFormSchema` (CH §2: description 40–4,096 characters, opt-in flow 40–2,049, 2–5 sample messages, help and stop messages). The first question, "Does the business have an EIN?", picks the path. Yes: legal name, EIN, business type, address, the authorized representative, and Low Volume Standard or Standard. No: `sole_proprietor`, with the name, a US or Canadian mobile number for Twilio's code (Verify first 2), and the limit line "Without an EIN: one number and about 3,000 texts a day" (EN28 10). A business that has an EIN cannot pick the sole-proprietor path (a brand rejection cause, research §2); a DUNS number is refused (carriers take the EIN).
  - `prefillA2p(db): Partial<A2pForm>`: fills what Trifecta already holds: business name, address and website from the client record, the owner as authorized representative, a use-case description and 2–5 sample messages from the client's own templates (sender named, opt-out line, no placeholder left), and the opt-in description from the client's consent wording on its forms and inbound webhooks. The owner sees and can edit every field; nothing is submitted unseen. (A CP-575 upload that fills the name, EIN and address, as GHL has, is not built: it means reading a scanned letter; the form says which letter holds each value.)
  - `reviewA2p(form, site: { home: string | null; privacy: string | null }): A2pProblem[]`, with `type A2pProblem = { rule: string; code: string | null; words: string; fields: string[]; warning: boolean }`: every failed rule in words, each mapped to the carrier code it prevents: the EIN's shape (`^\d{2}-?\d{7}$`); an EIN issued in the last 15 days (a warning, from the date the owner gives; research §2); a business email on a free-mail domain (30971); a website and a privacy policy that answer over https (30891, 30908; fetched with `safeGet`: Task 12's address guard, GET, 64 KB, no redirects, so a redirect says "use the final address"); a privacy policy that allows sharing phone numbers with third parties (30932); the opt-in page's wording: frequency, "message and data rates may apply", STOP and HELP (30924); samples that name the business and carry opt-out text (30893); no shortened or http links (30892); description and samples that are not copies of each other (30911); the direct-lending question answered (30895).
  - The content-class gate inside `reviewA2p`: a use case carriers never accept is refused before any call, with the reason in words, instead of letting the client pay to be rejected: credit repair (30950), loan marketing (30942), debt reduction (30949), third-party debt collection (30943), lead generation (30951), SHAFT (30953–30958) (research §2: none of these can be resubmitted).
  - `A2P_FEES = { checkedOn: "YYYY-MM-DD"; byType: Record<BrandType, { oneTimeCents: number; monthlyCents: number }> }` from Verify first 3; `A2P_CODES: Record<string, { meaning: string; fix: string; fields: string[]; resubmittable: boolean }>` from Verify first 4, in our words; an unknown code shows "Twilio code <n>" with a link to `https://www.twilio.com/docs/api/errors/<n>`.
  - `submitA2p({ client_id })` (owners and admins; the service role after `requireClientAdmin`, `connections.ts` being on the allow-list since Task 27, EF13): refuses while `reviewA2p` returns any problem that is not a warning, and until the owner ticks "Twilio charges our Twilio account $X once and $Y a month for this registration. A rejected registration still costs the $X." (figures from `A2P_FEES` for the brand type, with "prices checked <date>"; the tick is stored as `fees_accepted_at`, `fees_accepted_by`; Trifecta never pays these, EN28 3). It then runs the steps in order with the client's own credentials, saving each SID as it goes: an "API" step is called; a "Console only" step stops the run in guided mode; the first failure stops with the reason in words.
  - Guided mode (EN28 2): for each "Console only" step the card shows "Do this in your Twilio Console", a link to the exact Console page, each value from the form with its own Copy button, and "I did this", which asks for the SID Twilio showed (`markA2pStepDone({ client_id, step, sid })`: checked against the step's SID prefix and read back through the API with the client's token); the next API step then continues, and `mode = 'guided'`.
  - A daily poll (`everyMs` 24 h) reads brand and campaign status with the client's token and calls `a2p_status_set`: an `APPROVED` brand with an approved campaign → `approved`; `FAILED` or a rejected campaign → `rejected`, with `rejection_codes`; `SUSPENDED` → `suspended`; otherwise `submitted`.
  - Status card: the status in words. On a rejection, one row per code: the carrier's code, what it means and the fix (`A2P_CODES`), and "Fix and resubmit", which reopens only the fields those codes name; a code with `resubmittable: false` gets no resubmit and the reason. A timeline line built from Twilio's published ranges with the date read (brand: minutes to 7 or more business days; campaign: currently 10–15 days; research §2), never a promise. After approval, any number in `phone_numbers` that is not on the client's Messaging Service is listed with "Add to texting".
  - `buyNumber` is now Task 27's `buyTwilioNumber`.
- Template `agency_a2p_status` (ai-agency): trigger `a2p.status_changed`; nodes: `set_field` (`opportunity`, `a2p_status`, `"{{event.status_label}}"`) → task "A2P is {{event.status_label}}: check the next step".
- **Usability acceptance:** an owner opens a form already filled with what Trifecta knows, with an example beside each field, fixes what the review names, sees the fees before the one Submit, and in guided mode copies each value with one button; staff see the status in words and no Submit button.

- [ ] **Step 1: Write the failing tests.** Unit (`a2p-checks.test.ts`): form rules with each limit; `the pre-submit review lists every failed rule with its carrier code`; `the content-class gate refuses a credit-repair use case before any API call` (and loan marketing, debt reduction, SHAFT); `a business with an EIN cannot pick the sole-proprietor path`; `a DUNS number is refused`; `an EIN issued in the last 15 days warns and does not block`; `a free-mail business email fails 30971`; `samples without the business name or opt-out text fail 30893`; `a shortened or http link fails 30892`; `every resubmittable code in A2P_CODES names at least one field`; `prefill takes the name, address and samples from the client and leaves no placeholder`. Integration (mock Twilio Trust Hub and Messaging; one run with every step "API", one with `profile` and `brand` "Console only"): `API mode creates the profile, brand, service link and campaign in order with the client's credentials and stores their SIDs`, `guided mode shows copy values for console-only steps and the poll completes the record`, `nothing is submitted before the fee line is ticked, and the fees shown are A2P_FEES for the brand type`, `a failed brand step stops and shows the reason in words`, `a rejection shows each code, its meaning and its fix, and Fix and resubmit reopens only those fields`, `a credit-repair rejection offers no resubmit`, `the daily poll writes a2p_status and emits a2p.status_changed once per change`, `approval unblocks SMS at gate 5`, `a number that is not on the Messaging Service is listed after approval`, `the agency template writes the onboarding deal's A2P field and adds a task`. pgTAP: staff cannot write the form; `a2p_status_set` is service-role only and writes `a2p_provider 'twilio'`. Guards: `a2p_registrations` rows for A, B, C in `access.test.sql` and its name in `pg_temp.admin_only()` (staff cannot read it). E2E: `an owner fixes what the review names, sees the fees and submits once`, `staff see the A2P status in words and no Submit button`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces by the Verify first findings; re-seed.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(twilio): A2P help: prefilled form, checks before any fee, API or guided filing, daily status poll, agency A2P step"`.

---

### Task 70: GoHighLevel texting: the client's connected GHL account as an SMS provider

Runs after Task 29, so the E4 gate (Task 30) covers it. Spec "Scope addition: texting through the connected GHL account" (Renan, 2026-10-09), amended by EN28 13 (PR9): a client can text through its own connected GHL account, billed by GHL, once **that client's own GHL location shows its own approved campaign**; a brand and campaign belong to one business's EIN, so Trifecta's own approval never covers a client's location (research §2). Carriers refuse credit repair (30950) and loan marketing (30942) on every 10DLC provider, GHL included, and those rejections cannot be resubmitted (research §2), so funding and credit status, document, stip and appointment texts are registered as informational, with the direct-lending flag where it applies; counsel question F23 stays parked (EN28 12). Every text still passes the whole send gate; for funding and credit-repair clients this is the only provider gate 2a accepts, and only for status, document, stip and appointment texts (F rule 14). GHL-PARITY E18 (non-native providers) and A28 (STOP sets DND) apply.

**Renan first:** nothing new for Trifecta. Per client, its GHL admin adds the Conversations permission that Verify first names to the private integration token the core CRM already stores (GHL: Settings → Private Integrations), and, if Verify first chooses the webhook path, adds a GHL workflow "Customer replied (SMS)" → "Webhook" with the address and header key Trifecta shows. Whether each funding status text fits the approved GHL campaign is counsel's question (F Appendix A item 23); until answered, the four content classes are the allowed set. The client's GHL location must show its own approved texting campaign (in GHL: Settings → Phone System → Trust Center).

**Verify first** (https://marketplace.gohighlevel.com/docs/, read for this task, findings in the report): the send-message endpoint (expected `POST /conversations/messages` with `type: "SMS"`, `contactId`, `message`), its response (the message id), the scope it needs and whether a private integration token may hold it; any idempotency mechanism (none assumed: delivery stays at most once); the contact fields `dnd` and `dndSettings.SMS.status` (`src/lib/ghl/types.ts` already reads them); the rate limits (GHL-PARITY Q1 gives 100 requests per 10 seconds and 200,000 a day, partly third-party: confirm; the core client's throttle already applies per location); whether the location's A2P (10DLC) brand and campaign status can be read through the API; how replies and STOP reach Trifecta without a key in a URL (a webhook from a GHL workflow with a custom header, or a poll of conversations every 5 minutes [A]); whether GHL adds its own opt-out line to outbound texts (then the content gate's "Reply STOP to opt out." is not added twice). Anything the pages do not confirm is not built on; the task follows the page, records the change, or stops BLOCKED.

**Used by:** "Send text" for every client whose `messaging_settings.sms_provider = 'ghl'` (every SMS path of every template, Task 30); funding and credit status texts (Task 72); replies and STOP from GHL (consent revoked, suppression, `message.replied`).

**Files:**
- Create: `src/lib/connectors/ghl-sms/spec.ts`, `src/lib/connectors/ghl-sms/sms.ts`, `src/lib/connectors/ghl-sms/inbound.ts`, `src/app/api/hooks/ghl/[publicId]/route.ts`, `supabase/migrations/<stamp>_ghl_sms.sql`, `supabase/tests/ghl_sms.test.sql`, `tests/unit/connectors/ghl-sms.test.ts`, `tests/integration/connectors-ghl-sms.test.ts`, `tests/e2e/ghl-texting.spec.ts`
- Modify: `src/lib/ghl/client.ts` and `src/lib/ghl/types.ts` (`sendSms`), `tests/e2e/mock-ghl.ts` (the conversations path; its port is `GHL_MOCK_PORT` from `tests/e2e/app-url.ts`, and the integration test points `GHL_BASE_URL` at `GHL_MOCK_URL`; EN6), `src/lib/connectors/sms.ts` (`ghl` branch), `src/lib/automation/{registry,catalog,describe}.ts`, `src/lib/automation/webhooks.ts` (`PRESETS.ghl_sms`), `src/lib/automation/polls.ts` (only if Verify first chooses polling), `src/lib/automation/needs.ts` ("Turn on GoHighLevel texting"), `src/lib/actions/connections.ts` (`enableGhlTexting`, `disableGhlTexting`, `confirmGhlA2p`), `src/components/sending-rules-form.tsx` ("Text through"), `tests/unit/admin-client-guard.test.ts` (allow `src/app/api/hooks/ghl/**`), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `ghl_connections` (`client_id`, `ghl_location_id`, `status`), `public.ghl_token_read(p_client_id bigint)` (Vault `ghl_token_<client id>`, service role), `createGhlClient` with `upsertContact`, `getContact`, its throttle and `GhlAuthError` / `GhlRateLimitError` / `GhlRequestError` (`src/lib/ghl/*`), `sync_map` (`record_type 'contact'`); `SmsSender`, `smsSenderFor` (Task 27); `handleInboundSms`, `sms_opt_out` (Task 28); `webhook_endpoints`, `keyMatches`, `readPath` (Task 11); `engine_connection_restored` (Task 7); gate 2a and gate 5 (Task 5).
- Produces:
  - `createGhlClient(...).sendSms(input: { contactId: string; message: string }): Promise<{ messageId: string }>`: tried once, never retried (a create, like the client's other creates).
  - `ghlSmsSender(db: ScopedDb): SmsSender` (`src/lib/connectors/ghl-sms/sms.ts`): needs `ghl_connections.status = 'connected'` and a `connections` row `provider 'ghl'`, `status 'connected'` (else `ProviderError("GHL_TEXTING_OFF", 401, false, null)`, auth class); reads the token with `ghl_token_read` for this call only; finds the GHL contact id in `sync_map`, else `upsertContact` by phone and first name (GHL matches an existing contact) and inserts the `sync_map` row `on conflict do nothing`; reads the GHL contact, and when `dnd` is true or `dndSettings.SMS.status === "active"` calls `sms_opt_out(client, phone, 'ghl_dnd')` and throws `ProviderError("GHL_DND", 400, false, null)` (permanent, in `PERMANENT_CODES`; the step's email fallback or `on_fail` applies, and the gate blocks the number from then on); then `sendSms`. Error map, exported as `toProviderError(error: unknown): ProviderError`: `GhlAuthError` → `GHL_HTTP_401` (auth: the `connections` row turns `invalid`, held `CONNECTION_INVALID` as Task 9 does); `GhlRateLimitError` → `GHL_HTTP_429` with its `retryAfterMs`; `GhlRequestError` with status 0 and `repeatable` false (sent, then lost) → `GHL_TIMEOUT`, reached (an `unknown` outcome on a send, never re-sent); status 0 and `repeatable` true (never sent) → `GHL_UNREACHABLE`, not reached (transient); 5xx → `GHL_HTTP_<status>`, reached (`unknown` on a send); other 4xx → `GHL_HTTP_<status>`, permanent. Only the code is kept: the error's message text is never stored or logged. Delivery `at_most_once`. `REASON_TEXT` gains `GHL_DND` "they are on do-not-disturb in GoHighLevel" and `GHL_TEXTING_OFF` "GoHighLevel texting is off for this client".
  - `smsSenderFor` returns `ghlSmsSender` for `sms_provider = 'ghl'`; `CONNECTOR_KEYS` gains `"ghl"` (the same key as its `connections.provider`); `CONNECTOR_CARDS` gains "GoHighLevel texting" ("Send texts through this client's GoHighLevel account, once its own texting registration is approved there.", outsideWait "Needs the GoHighLevel connection with the Conversations permission, and this account's own approved texting campaign", billedBy "Texts are billed by GoHighLevel to your GoHighLevel account."); `workflowNeeds` says "Turn on GoHighLevel texting" when the client texts through GHL and it is off. No new executor line: "Send text" already goes through `smsSenderFor`.
  - Migration `ghl_sms`: `public.ghl_a2p_confirm(p_client_id bigint, p_approved boolean) returns void` (definer; `require_client_admin` then aal2; sets `a2p_status` to `approved` or `not_started` with `a2p_provider = 'ghl'`; audit `messaging.ghl_a2p_confirmed`). It exists only if Verify first finds no API for the location's A2P status; otherwise a daily `PollSpec` writes the same columns from GHL and this function is not created.
  - Actions (`"use server"`, `requireClientAdmin` first): `enableGhlTexting(input: { client_id: number }): Promise<ActionResult<{ address: string | null; key: string | null }>>`: refuses unless `ghl_connections.status = 'connected'` ("Connect GoHighLevel first, in Settings → GHL"); checks the Conversations permission with the read Verify first names; upserts `connections` (`provider 'ghl'`, `status 'connected'`, `account_ref` = the location id, `vault_secret_name` null: the core token is never copied, and deleting this row deletes no secret); on the webhook path creates the inbound endpoint (`preset 'ghl_sms'`, `auth_mode 'header_key'`, `header_name 'x-trifecta-key'`) and returns its address and key once; `engine_connection_restored(client, 'ghl')`; audit `connection.connected` (provider only; `p_actor` = the member, EF29; the token read uses the service role from `connections.ts`, on the allow-list since Task 27). `disableGhlTexting({ client_id })` deletes that row and the endpoint. `confirmGhlA2p({ client_id, approved })` calls `ghl_a2p_confirm`; its checkbox reads "This client's own GoHighLevel account shows an approved texting campaign" (EN28 13: Trifecta's own approval does not count).
  - Route `POST /api/hooks/ghl/[publicId]` (no-store; raw body ≤ 262,144 bytes; the endpoint must have `preset 'ghl_sms'`): `keyMatches` on `x-trifecta-key` (401 otherwise, nothing written) → the fields Verify first names (phone, body, message id) → `normalizePhone` → `handleInboundSms(db, { provider: "ghl", ... })` → 200; writes the endpoint's `last_delivery_at`, `last_status`. On the polling path the same `handleInboundSms` runs from a `PollSpec` instead.
  - "Text through" select on the Sending rules card: "Twilio" and "GoHighLevel" (Task 59 adds "Telnyx"); a status-only client sees "GoHighLevel" only, with the line "Funding and credit texts go through GoHighLevel only, and only for status, document, stip and appointment messages."
- **Usability acceptance:** an owner turns on GoHighLevel texting from the Connections page in 2 clicks ("Text through GoHighLevel", then "Turn on"), copies the reply-hook address and key with one Copy button each, and the card says in one sentence what is still missing ("Add the Conversations permission to the GoHighLevel key", "Set up the reply webhook in GoHighLevel"); a funding or credit client's owner is never offered Twilio.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/connectors/ghl-sms.test.ts
test.each([
  [new GhlAuthError(401), "GHL_HTTP_401", "auth"],
  [new GhlRateLimitError(5_000), "GHL_HTTP_429", "rate_limit"],
  [new GhlRequestError(0, "", undefined, false), "GHL_TIMEOUT", "unknown"],
  [new GhlRequestError(0, "", undefined, true), "GHL_UNREACHABLE", "transient"],
  [new GhlRequestError(422, "bad"), "GHL_HTTP_422", "permanent"],
])("a GHL error %o maps to %s and its engine class %s", ...)   // classify(toProviderError(e), "at_most_once")
// tests/integration/connectors-ghl-sms.test.ts (tests/e2e/mock-ghl.ts; Twilio mock answers 404 to everything)
test("a client set to GHL sends the text through GHL and nothing through Twilio", ...)
test("turning on GHL texting opens no text until this client's own GHL campaign is confirmed or read as approved", ...)
test("a contact with no GHL id is upserted once, mapped, then texted", ...)
test("a contact on SMS DND in GHL is not texted, is suppressed, and the step falls back to email", ...)   // Review Focus 1
test("a lost send outcome is unknown and never re-sent", ...)
test("a 401 marks GHL texting invalid and holds the step; turning it on again resumes it", ...)
test("an inbound STOP through the GHL hook suppresses the number and blocks the queued text", ...)
test("a reply through the GHL hook ends a run set to stop on reply", ...)
test("a wrong header key is refused and nothing is written", ...)
test("turning GHL texting off leaves the GHL sync token in Vault", ...)
test("no log line carries the token, the phone or the text", ...)
// tests/e2e/ghl-texting.spec.ts
test("an owner turns on GHL texting in 2 clicks and copies the reply hook address and key", ...)
test("a credit-repair client's Text through offers GoHighLevel only", ...)
```

```sql
-- supabase/tests/ghl_sms.test.sql (only when ghl_a2p_confirm is created; guard block; S assigned to A, D admin)
select throws_ok($$select ghl_a2p_confirm((select a from fx), true)$$, 'CR007', null, 'staff cannot confirm A2P');
select lives_ok($$select ghl_a2p_confirm((select a from fx), true)$$, 'an admin confirms GHL A2P');   -- D
select is((select a2p_status || ':' || a2p_provider from messaging_settings where client_id = (select a from fx)), 'approved:ghl', 'the approval belongs to GHL only');
select is((select action from audit_log order by id desc limit 1), 'messaging.ghl_a2p_confirmed', 'it is audited');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/connectors/ghl-sms.test.ts`, `npm run test:int -- tests/integration/connectors-ghl-sms.test.ts`, `npx supabase db reset && npm run test:db`, `npx playwright test tests/e2e/ghl-texting.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, by the Verify first findings.
- [ ] **Step 4: Run** the same, plus `npm run test:int -- tests/integration/worker.test.ts` (the GHL sync still passes with the client change), then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(ghl): text through the client's GoHighLevel account behind the send gate; replies and STOP from GHL"`.

---

### Task 82: Team alerts in the app, by text, and to the assigned person

Runs after Task 70 (Amendments B6). GHL's internal notification alerts staff by email, in-app, SMS or WhatsApp; recipients are all users, named users, the contact's assigned user, roles or teams; alerts are de-duplicated and rate-limited (https://help.gohighlevel.com/support/solutions/articles/155000003202-workflow-action-internal-notification). Task 21's "Notify the team" makes a task and an email to owners and admins or one member. This task adds an alert in the app, a text to members who switched texts on for themselves, and the assigned person. Roles beyond owner and admin, and teams, wait for teams (#1e, row O8); WhatsApp is not offered (no WhatsApp connector in this plan).

**Verify first:** https://www.twilio.com/docs/messaging/compliance/a2p-10dlc (campaign use cases): whether a client's registered campaign may carry alerts to the business's own staff, or they need a use case of their own; record the finding. If they do not fit, the text channel ships hidden (the step card says "Texts to the team are not available yet") and the report says so; alerts in the app and to the assigned person ship either way.

**Used by:** any workflow's "Notify the team" step, such as a hot-lead alert added to speed to lead; the assigned person hears about their own customer first.

**Files:**
- Create: `supabase/migrations/<stamp>_team_alerts.sql`, `supabase/tests/team_alerts.test.sql`, `src/components/notification-bell.tsx`, `src/components/alert-phone-form.tsx`, `"src/app/(app)/alerts/page.tsx"`, `src/lib/actions/alerts.ts`, `tests/integration/engine-alerts.test.ts`, `tests/e2e/alerts.spec.ts`
- Modify: `src/lib/automation/catalog.ts` (`internal_notice` params), `src/lib/automation/executors.ts`, `src/lib/automation/describe.ts`, `src/lib/connectors/sms.ts` (`messageId` optional), `src/lib/connectors/twilio/sms.ts` (no status callback without a message id), `src/components/top-bar.tsx` (the bell), `src/components/step-card.tsx`, `tests/unit/automation/definition.test.ts`, `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `supabase/tests/access.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 21 (`internal_notice` executor, `EmailSender`), Task 27 (`SmsSender`, `smsSenderFor`), Task 70 (`messaging_settings.sms_provider`), Task 5 (`sms_suppressions`, `phone_hash`, `a2p_status`, `a2p_provider`, `private.status_only_sms`), `contacts.owner_user_id`, `opportunities.owner_user_id`, `client_assignments`, Team & roles' `private.audit`.
- Produces (SQL):
  - `public.notifications`: client conventions; `user_id uuid not null references auth.users on delete cascade`, `text text not null check (char_length(text) between 1 and 300)`, `link text check (link is null or link ~ '^/clients/[0-9]+/')`, `read_at timestamptz`, `engine_key text`, `unique (client_id, engine_key)`; index `(user_id)` (EF28). Policy select `user_id = (select auth.uid()) and client_id = any (array(select private.accessible_client_ids()))`; column grant `update (read_at)` with the same policy; no insert or delete for users. Cron `alerts-trim` at `'47 3 * * *'` deletes notifications older than 13 months (Decision 5's window) and `private.staff_sms_log` rows older than 7 days.
  - `agency_members.alert_phone text check (alert_phone is null or alert_phone ~ '^\+[1-9][0-9]{1,14}$')` and `alert_sms_on_at timestamptz` (when the member switched texts on; null = off). `public.member_alert_sms_set(p_phone text, p_on boolean) returns void` (definer; aal2; changes only the caller's own `agency_members` rows; audit `member.alert_sms_on` or `member.alert_sms_off`, ids only): nobody switches texts on for someone else, and `authenticated` still has no update grant on `agency_members` (`20261007212353_rls_hardening.sql`).
  - `public.notification_add(p_client_id bigint, p_user_id uuid, p_text text, p_link text, p_engine_key text) returns void` (service role; `on conflict (client_id, engine_key) do nothing`).
  - `public.staff_sms_check(p_client_id bigint, p_user_id uuid) returns jsonb` (service role) `{ ok: boolean, reason?: text, phone?: text }`, the first failure deciding: `STAFF_NOT_MEMBER` (does not reach the client), `STAFF_SMS_OFF` (no phone, or texts off), `STAFF_SMS_PROVIDER` (the client's `sms_provider` is `ghl`, or the client is status-only: a GHL text would make the member a contact in the client's GHL account, and F rule 14 keeps those accounts to client status texts), `OPTED_OUT` (the number is in `sms_suppressions`), `A2P_NOT_APPROVED` (as gate 5), `STAFF_SMS_CAP` (20 alert texts to this member for this client in 24 h [A]; GHL rate-limits these too). `public.staff_sms_sent(p_client_id bigint, p_user_id uuid) returns void` records one send in `private.staff_sms_log (client_id bigint, user_id uuid, sent_at timestamptz)`.
- Produces (action params, `internal_notice` "Notify the team"): `{ to: "owners_and_admins" | "assigned" | { user_id: string }; channels: ("task" | "email" | "in_app" | "sms")[] /* 1–4 unique; default ["task", "email"] */; message: string /* 1–300, placeholders allowed */ }`; Task 21's `{ to }` reads as `channels: ["task", "email"]` with Task 21's wording (zod preprocess). `"assigned"` = the deal's owner for a deal subject, else the contact's owner; when nobody is assigned, or that person no longer reaches the client, the alert goes to owners and admins and the run event says so (`ASSIGNED_NONE`). Each channel happens once per step key: tasks and app alerts by `engine_key`; email and text at most once. A text the check refuses is skipped with its reason in the run event and the other channels still go. `REASON_TEXT`: `ASSIGNED_NONE` "nobody is assigned, so owners and admins were told", `STAFF_NOT_MEMBER` "they no longer work on this client", `STAFF_SMS_OFF` "they have not switched on alert texts", `STAFF_SMS_PROVIDER` "alert texts cannot go through this client's texting account", `STAFF_SMS_CAP` "they already got 20 alert texts today".
- `SmsSender.send` input: `messageId?: number`; without it the Twilio sender sets no status callback.
- Screens: a bell in the top bar with the unread count (`aria-label="Alerts, 3 unread"`); `/alerts` lists the member's alerts, newest first, with their links and "Mark all read"; the same page has "Get alerts by text": mobile number, a "Text me alerts" switch, and the sentence "Texts come from your clients' business numbers. Reply STOP to stop them." The step card: Who (Owners and admins / The assigned person / One person), How (Task, Email, In the app, Text: checkboxes), and the message.
- **Usability acceptance:** a member switches alert texts on for themselves with a number and one switch; an owner sets "a text and an app alert to the assigned person" with two checkboxes; the bell shows a new lead within a tick; no screen asks a member for someone else's number.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/team_alerts.test.sql (guard block; client A (sms_provider twilio, a2p approved for twilio), client G (sms_provider ghl); M owner, S staff assigned to A, S0 staff not assigned;
-- pg_temp.check(client, user) returns staff_sms_check as service_role)
select throws_ok($$update agency_members set alert_sms_on_at = now()$$, '42501', null, 'nobody switches texts on directly');   -- M
select lives_ok($$select member_alert_sms_set('+13125550100', true)$$, 'a member switches alert texts on for themselves');   -- S
select is(pg_temp.check((select a from fx), (select s from fx)) ->> 'ok', 'true', 'an opted-in member of the client can be texted');
select is(pg_temp.check((select a from fx), (select s0 from fx)) ->> 'reason', 'STAFF_NOT_MEMBER', 'a member who does not reach the client is not texted');
select is(pg_temp.check((select g from fx), (select s from fx)) ->> 'reason', 'STAFF_SMS_PROVIDER', 'no alert texts through GHL');
-- (a STOP from +13125550100 to client A)
select is(pg_temp.check((select a from fx), (select s from fx)) ->> 'reason', 'OPTED_OUT', 'a member who texted STOP is not texted');
-- (the suppression removed; 20 sends logged in the last 24 h)
select is(pg_temp.check((select a from fx), (select s from fx)) ->> 'reason', 'STAFF_SMS_CAP', 'the 21st alert text in 24 h is held back');
-- S, aal2; one notification for S and one for M in client A
select is((select count(*) from notifications), 1::bigint, 'a member reads only their own alerts');
select throws_ok($$update notifications set text = 'x'$$, '42501', null, 'alerts cannot be edited, only marked read');
select is((select count(*) from cron.job where jobname = 'alerts-trim'), 1::bigint, 'old alerts are trimmed daily');
```

```ts
// tests/unit/automation/definition.test.ts (added)
test("an older Notify the team step { to } reads as task and email", ...)
// tests/integration/engine-alerts.test.ts (fake email, fake SMS sender)
test("a new lead alerts the assigned person in the app and by text, once each, even when the step is retried", ...)
test("with nobody assigned the alert goes to owners and admins and the run says so", ...)
test("a member who has not switched texts on gets the app alert and no text", ...)
test("an older Notify the team step still makes a task and an email", ...)
// tests/e2e/alerts.spec.ts
test("a member turns on alert texts and sees a new alert under the bell", ...)
test("the alerts page works at 375 px and passes axe", ...)
```

- [ ] **Step 2: Guards (EF23):** `notifications` → verbs `'SELECT,UPDATE'`; grant line: the read-only branch (the `update (read_at)` column grant does not appear in `relacl`); its `rls.test.sql` fixture row belongs to M, the member that check signs in as; in `access.test.sql`, clients A and B each get one row for S, one for M and one for D (select is per user, and the staff, owner and admin checks each expect every table), and C one row for M2.
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/automation/definition.test.ts`, `npm run test:int -- tests/integration/engine-alerts.test.ts` and `npx playwright test tests/e2e/alerts.spec.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the Interfaces; record the Verify first finding.
- [ ] **Step 5: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_team_alerts.sql supabase/tests/team_alerts.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/components/notification-bell.tsx src/components/alert-phone-form.tsx "src/app/(app)/alerts/page.tsx" src/lib/actions/alerts.ts src/lib/automation/catalog.ts src/lib/automation/executors.ts src/lib/automation/describe.ts src/lib/connectors/sms.ts src/lib/connectors/twilio/sms.ts src/components/top-bar.tsx src/components/step-card.tsx tests/unit/automation/definition.test.ts tests/integration/engine-alerts.test.ts tests/e2e/alerts.spec.ts src/lib/database.types.ts`, then `git commit -m "feat(alerts): team alerts in the app, by text and to the assigned person"`.

---

### Task 58: The client's own bulk email sender (Resend)

Moved into E4 on 2026-10-10 (PR8; EN28 8); runs after Task 82, so the E4 gate (Task 30) covers it. Trifecta keeps no shared sender: a client's email goes out only through its own Gmail or Microsoft 365 mailbox (Tasks 21, 53; the fit for one-to-one mail) or its own Resend account (workflow and bulk mail from its own domain), each billed to the client by that provider. With nothing connected, email steps wait on the Needs line for `email_provider` and Task 9's `CONNECTION_MISSING`. GHL sends workflow and bulk mail through the account's sender and one-to-one mail through the user's mailbox (research §3); here one select says which connected account sends the client's engine email.

**Renan first:** nothing for Trifecta: no Trifecta Resend account and no `RESEND_API_KEY`. Each client: its own Resend account (Resend bills it), an API key it makes there, and the DNS records Trifecta shows, added at its domain host. Claude never enters the key.

**Verify first:** https://resend.com/docs/api-reference/api-keys/create-api-key (the permission a key needs to add and verify a domain and to send; whether a sending key can be limited to one domain); https://resend.com/docs/api-reference/domains/create-domain and verify-domain (the records and statuses); https://resend.com/docs/api-reference/emails/send-email (an `Idempotency-Key` header, if any: with one, delivery is `idempotent_key`, else at most once); https://resend.com/docs/api-reference/webhooks (whether a webhook can be created by API with the client's key; if not, the client adds it with the address Trifecta shows and pastes its signing secret); the webhook signing scheme (documented as Svix-signed, which is the Standard Webhooks format: confirm) and the bounce and complaint events; the 10 requests per second limit [E2]; the daily sending limits of a Google Workspace and a Microsoft 365 mailbox (https://support.google.com/a/answer/166852 and Microsoft's Exchange Online sending limits), for the select's lines.

**Used by:** email provider option `resend` ("Send from your own domain") for every email template and for bulk adds (Task 77); a complaint revokes marketing email consent; a bounce marks the message failed.

**Files:**
- Create: `src/lib/connectors/resend/{spec,client,domains,webhook}.ts`, `src/lib/connectors/dmarc.ts`, `src/app/api/hooks/resend/[publicId]/route.ts`, `tests/unit/connectors/dmarc.test.ts`, `tests/integration/mocks/resend.ts`, `tests/integration/connectors-resend.test.ts`, `tests/e2e/resend.spec.ts`
- Modify: `src/lib/connectors/email.ts` (`resend` in `emailSenderFor`), `src/lib/automation/{catalog,executors,providers}.ts`, `src/lib/automation/webhooks.ts` (`PRESETS.resend`), `src/lib/actions/connections.ts` (`connectResend`, `checkResendDomain`, `saveResendWebhookSecret`, `setEmailProvider`), `src/components/connections-panel.tsx` (the domain's records, a Copy button each), `src/components/sending-rules-form.tsx` ("Send email through"), `src/lib/database.types.ts`

**Interfaces:**
- `connectResend(input: { client_id: number; api_key: string; domain: string; from_email: string })` (`requireClientAdmin` first; zod: the key `^re_[A-Za-z0-9_]+$`, `domain` a host name, `from_email` on that domain): one read with the key (401 → "Resend did not accept this key"); `connection_secret_store(client, 'conn_resend_<client id>', key)`; adds the domain in the client's Resend account, or reuses it when it is already there; upserts `connections` (`provider 'resend'`, `status 'pending'` until the domain is verified, `account_ref` = Resend's domain id); creates the inbound endpoint (`webhook_endpoints`, `preset 'resend'`) and, when Verify first allows it, the Resend webhook pointing at `appUrl("/api/hooks/resend/<public id>")`, keeping its signing secret in Vault as `conn_hook_<endpoint id>`; otherwise the card shows that address and a field for the secret (`saveResendWebhookSecret`). The key is never returned or logged. Audit `connection.connected` (provider only).
- `checkResendDomain({ client_id })` ("Check again"): Resend's verify, then each record with its status in words; verified → `connected` and `engine_connection_restored(client, 'resend')`. `dmarcProblem(fromDomain: string, verifiedDomain: string, txt: string[] | null): string | null` (`src/lib/connectors/dmarc.ts`; one `dns.resolveTxt` of `_dmarc.<organizational domain>`): `p=reject` or `p=quarantine` with a From domain outside the verified domain's organizational domain → "Your domain tells inboxes to refuse mail that does not match it. Send from <verified domain>, or set DMARC to p=none while you test." (the failure GHL documents, research §3); no record or `p=none` → null.
- `resendSender(db): EmailSender` (the key read per call; `From` = `from_email`); errors → `RESEND_HTTP_<status>`, 401 → auth.
- Route `POST /api/hooks/resend/[publicId]` (no-store; raw body ≤ 262,144 bytes; the endpoint must have `preset 'resend'`): `verifyStandardWebhook` with the endpoint's secret (Task 11; else 401, nothing written); dedupe on the event id through `engine_event_add`; a bounce marks the message `failed` (`RESEND_BOUNCED`); a complaint inserts a `revoked` marketing email consent (`source 'complaint'`).
- `setEmailProvider({ client_id, provider })` and the "Send email through" select on the Sending rules card: connected accounts only, each with its line ("Gmail: from your mailbox, up to <n> a day (Google's limit)", "Resend: from <domain>, for workflows and bulk mail"); writes `messaging_settings.email_provider` (Task 5's column and grant).
- Card (`CONNECTOR_CARDS` "Resend email"): `billedBy` "Emails are billed by Resend to your Resend account."; `afterDisconnect` "Disconnected. We deleted the saved key. Delete it in Resend too." ("Disconnect" is Task 26's `disconnectProvider`; the key leaves Vault at once.)
- **Usability acceptance:** an owner pastes a key and a domain, copies each DNS record with one button, and presses "Check again" until it says "Verified"; the select says which account sends the client's email and that account's daily limit.

- [ ] **Step 1: Write the failing tests.** Unit (`dmarc.test.ts`): `p=reject with a From outside the verified domain warns`, `a From on the verified domain or p=none passes`, `no DMARC record passes`. Integration (mock Resend): `connect stores the client's key in Vault and never returns or logs it`, `a client's domain moves from pending to verified and then sends from it`, `email steps wait with nothing connected: there is no shared sender`, `a complaint revokes marketing email consent and the next marketing email is blocked`, `a bounce marks the message failed`, `a bad webhook signature is refused`, `an event signed with another client's secret is refused`, `disconnecting Resend deletes the key at once`. E2E: `an owner connects Resend, copies the DNS records and sees Verified after the check`.
- [ ] **Step 2: Run** `npm test -- tests/unit/connectors/dmarc.test.ts`, `npm run test:int -- tests/integration/connectors-resend.test.ts`, `npx playwright test tests/e2e/resend.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces by the Verify first findings.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(resend): the client's own Resend account and domain as its email sender; bounces and complaints"`.

---

### Task 30: SMS paths in the templates, and the E4 gate

**Files:**
- Create: `tests/integration/templates-sms.test.ts`
- Modify: `packs/shared/workflows.json`, `packs/base/job-estimate.json`, `src/lib/connectors/sms-inbound.ts` (reminder keywords, so they work for every SMS provider), `src/lib/automation/catalog.ts` (`send_sms` param `email_fallback`), no migration (the digest texts reuse Task 82's member alert phone and opt-in, EF24), `tests/unit/packs/content.test.ts`

**Interfaces:**
- `send_sms` params `{ body: string; email_fallback?: { subject: string; body: string } }`: when the gate blocks with fallback `email`, the executor sends the email through its own gate (Task 9).
- Templates: `speed_to_lead` replies by text first (transactional) with an email fallback, nudges the same way; `appointment_reminders` texts "Reply C to confirm or R to reschedule" [A] with email fallbacks (send steps `content_class: "appointment"`, Task 23); inbound `C` → `appointment.confirmed` (status confirmed), `R` → `appointment.reschedule_requested` → task; `invoice_chaser` (send steps `content_class: "status"`, EF43) and `review_request` (no class: marketing, EN15) text first with email fallback; `daily_digest` texts each owner or admin who switched on alert texts for themselves (`agency_members.alert_phone`, `alert_sms_on_at`, checked by `staff_sms_check`, Task 82; CW rule 2: people opt in themselves), else emails (EF24). Every SMS step fails closed into email or a task until A2P is approved (spec §7).

- [ ] **Step 1: Write the failing tests:** `speed-to-lead texts first when the gates pass and emails before A2P approval`, `a held quiet-hours text goes at the open slot`, `C confirms the appointment and R makes a reschedule task`, `the digest texts an opted-in owner and emails one who is not`, and the content test for every changed template.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement**; re-seed.
- [ ] **Step 4: Run the E4 gate** (the full gate). Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(templates): text-first paths with email fallback, reminder keywords, owner digest by text"`.

---

## Phase E5: calls, Google Business Profile and the AI step

### Task 83: Calls on the client's Twilio numbers: forwarding, voicemail, missed calls and text-back

Added 2026-10-10 (PR11; EN28 14). Runs after the E4 gate (Task 30); the E5 gate (Task 33) covers it. GHL includes inbound calls with per-number forwarding, a ring time that falls through to voicemail, a voicemail greeting, and missed-call text-back (a checkbox and a message; every missed call; do-not-disturb respected; GHL advises a 20-minute wait against repeats), with minutes billed as usage (research §4; https://help.gohighlevel.com/support/solutions/articles/48001229976-phone-number-settings-explained ; https://help.gohighlevel.com/support/solutions/articles/48001239140-where-and-how-to-configure-the-missed-call-text-back-feature). Here the numbers are the client's own (Task 27) and Twilio bills the minutes to the client (FR66). Call recording is not built: it waits for counsel on consent notices (EN28 14; lawyer question 9). Voicemail is the caller choosing to leave a message after a greeting that says so; the audio stays in the client's Twilio account and Trifecta keeps its id only. Calling out from the app is not in this task (the inbox, #3).

**Renan first:** an answer to lawyer question 1 (may a business text someone who called and was not answered, and on what consent?). Until then gate 1 (`TEXT_BACK_BLOCKED`, Task 5) and the publish check `CALL_TRIGGER_SMS` (Task 2) block every text after a call. **Without an answer**, this task ships everything but the text: the missed-call template makes an app alert and a call-back task, and the report says the text waits. **With "allow"**, Step 4 adds the text.

**Verify first:** https://www.twilio.com/docs/voice/twiml/dial (several `<Number>`s ringing at once, `timeout`, `action` with `DialCallStatus`, and whether a forwarded call may show the caller's number); https://www.twilio.com/docs/voice/twiml/record (`maxLength`, `playBeep`, `action`); https://www.twilio.com/docs/voice/twiml/say; https://www.twilio.com/docs/voice/api/call-resource (status callback values); https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource (`VoiceUrl`, `VoiceMethod` and `StatusCallback` on a number); https://www.twilio.com/docs/voice/api/recording (the `.mp3` media address and that it needs the account's credentials); voice webhooks are signed like messaging ones (Task 27).

**Used by:** calls on the contact's timeline ("Missed call, voicemail 0:42", "Call, 3 min, answered"); trigger "Missed call" (`call.missed`); the template `missed_call_text_back`; the call settings of each number on the Twilio card.

**Files:**
- Create: `supabase/migrations/<stamp>_calls.sql`, `supabase/tests/calls.test.sql`, `src/lib/connectors/twilio/voice.ts`, `src/app/api/hooks/twilio/voice/[step]/route.ts`, `"src/app/(app)/clients/[clientId]/calls/[callId]/voicemail/route.ts"`, `src/components/phone-number-settings.tsx`, `tests/unit/connectors/twilio-voice.test.ts`, `tests/integration/connectors-twilio-voice.test.ts`, `tests/e2e/calls.spec.ts`
- Modify: `src/lib/connectors/twilio/numbers.ts` (`setNumberVoice`), `src/lib/actions/connections.ts` (`saveNumberCalls`), `src/components/twilio-card.tsx`, `src/lib/automation/{catalog,describe}.ts`, `src/components/contact-sections.tsx` (call entries on the timeline), `packs/shared/workflows.json` (`missed_call_text_back`), `tests/unit/packs/content.test.ts`, `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`; with Renan's "allow" only: `supabase/migrations/<stamp>_text_back.sql`, `supabase/tests/text_back.test.sql`, `src/lib/automation/publish-check.ts`, `tests/unit/automation/publish-check.test.ts`

**Interfaces:**
- Produces (SQL, migration `calls`):
  - `public.calls`: client conventions; `contact_id` (FK set null), `phone_number_id bigint` (FK to `phone_numbers`, set null), `provider text not null`, `provider_call_id text not null`, `direction text not null check (direction in ('in','out'))`, `started_at timestamptz`, `duration_seconds int`, `answered boolean`, `source text`, `keyword text`, `landing_page text check (landing_page is null or char_length(landing_page) <= 2000)`, `outcome text`, `voicemail_ref text` (the `RE…` id), `voicemail_seconds int`; `unique (client_id, provider, provider_call_id)`; indexes for its foreign keys (EF28); members select; written only by `call_record`. `source`, `keyword`, `landing_page` and `outcome` are Task 51's (CallRail) and Task 57's (Retell), which write their calls here too. Guards: verbs `'SELECT'`, the read-only grant branch (EF11), rows for A, B, C in `access.test.sql`.
  - `phone_numbers` gains `voice_on boolean not null default false`, `forward_to text[] not null default '{}' check (array_to_string(forward_to, ',') ~ '^(\+[1-9][0-9]{1,14}(,\+[1-9][0-9]{1,14}){0,2})?$')` (up to 3 numbers ringing at once [A]; GHL rings up to 6 users), `ring_seconds int not null default 20 check (ring_seconds between 10 and 60)` (GHL's brief ring [A]), `voicemail_greeting text check (voicemail_greeting is null or char_length(voicemail_greeting) between 1 and 300)`.
  - `public.call_record(p_client_id bigint, p_call jsonb) returns bigint` (service role; definer, since it writes `private.automation_events`, EF12): upserts the row by `(provider, provider_call_id)` with the fields given; writes one timeline activity `call` (`{"call_id": id}`) on the first write; the first time a call with a contact becomes `answered = false`, emits `call.missed` once (external id `call:<provider_call_id>`, subject the contact, `payload.match {"provider": <provider>}`); a call with no contact emits nothing.
  - Cron `calls-trim` at `'53 3 * * *'`: deletes calls older than 13 months (Decision 5's window), except a status-only client's, kept 5 years like its texts (EN2).
- Produces (TS, `src/lib/connectors/twilio/voice.ts`): `voiceAnswer(n: Tables<"phone_numbers">, business: string, afterUrl: string, recordedUrl: string): string` (TwiML: with forward numbers, `<Dial timeout="<ring_seconds>" action="<afterUrl>">` with one `<Number>` each, all ringing at once; with none, the voicemail TwiML at once); `voicemailTwiml(greeting: string, recordedUrl: string): string` (`<Say>` the greeting, by default "You've reached <business>. We can't answer right now. Please leave a message after the tone.", then `<Record maxLength="120" playBeep="true" action="<recordedUrl>">` [A]); every value XML-escaped. `setNumberVoice(db, number, on: boolean)` sets or clears the number's `VoiceUrl` (`appUrl("/api/hooks/twilio/voice/in")`) and `StatusCallback` (`appUrl("/api/hooks/twilio/voice/status")`) in the client's account (EF14).
- Route `POST /api/hooks/twilio/voice/[step]` (`step` in `in`, `after`, `recorded`, `status`; no-store; raw body): finds the client by the called number (`To`, a `phone_numbers` row with `voice_on`; else 403) and checks that `AccountSid` is that client's account (else 403, nothing written); verifies `X-Twilio-Signature` with that client's token; then:
  - `in`: finds the caller's contact by phone, or creates one through `prepareImportRows` (EF19; source "Phone call"; it stays a lead); `call_record` (direction `in`); answers `voiceAnswer`. A withheld caller (`From` not E.164) gets the same answer, a call row with no contact, and starts nothing.
  - `after`: `DialCallStatus = completed` → `answered true`; otherwise `answered false` (which emits `call.missed`) and the voicemail TwiML.
  - `recorded`: stores `voicemail_ref` and `voicemail_seconds`; answers `<Hangup/>`.
  - `status`: stores the final duration; a call that ended without reaching `after` (no forward number, and the caller hung up during the greeting) is `answered false`.
- Voicemail route `GET /clients/[clientId]/calls/[callId]/voicemail` (behind the proxy; the call row read with the member's RLS client, else 404): fetches the recording's `.mp3` from the client's Twilio account with its token and streams it with `Cache-Control: no-store`; nothing is stored in Trifecta.
- `saveNumberCalls(input: { client_id: number; phone_number_id: number; voice_on: boolean; forward_to: string[]; ring_seconds: number; voicemail_greeting: string | null })` (`requireClientAdmin` first; zod checks each forward number is E.164; the service role for the row and the Twilio call): `setNumberVoice`, then the row; audit `messaging.number_calls_set` (ids only). Before the first switch-on the screen says: "Calls to this number will come to Trifecta. Whatever answered them before stops."
- Trigger `call.missed` "Missed call" (connector `twilio`, subjects `["contact"]`, `call: true`, so gate 1 and `CALL_TRIGGER_SMS` apply to it).
- Template `missed_call_text_back` "Answer a missed call" (shared, installed Off): trigger `call.missed`; reentry "after the last run ends"; nodes: `internal_notice` (`to: "assigned"`, channels `["in_app"]`, "Missed call from {{contact.first_name}}") → task "Call back {{contact.first_name}}" → wait 20 minutes (one answer per caller per 20 minutes, GHL's advice). With Renan's "allow" (Step 4), a `send_sms` step comes first: transactional, "Sorry we missed your call at {{business.name}}. How can we help?" (the content gate adds the opt-out line), and a block falls through to the alert and the task.
- Card: each number gains "Take calls here", "Forward to" (up to 3 numbers), "Ring for" (seconds) and "Voicemail greeting"; the lines "Calls and voicemail are billed by Twilio to your Twilio account." and "Call recording is not offered yet." Staff see the settings in words.
- **Usability acceptance:** an owner turns calls on for a number, adds a forward number and keeps the default greeting in one form with one "Save"; a member plays a voicemail from the contact's timeline with one click; the card says who bills the minutes.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/calls.test.sql (guard block; client A with a phone_numbers row; S staff assigned to A; pg_temp.rec(sid, answered) calls call_record as service_role for contact k)
select is(pg_temp.rec('CA1', null), pg_temp.rec('CA1', null), 'the same call twice is stored once');
select is((select count(*) from private.automation_events where kind = 'call.missed'), 0::bigint, 'a call in progress emits nothing');
select lives_ok($$select pg_temp.rec('CA1', false)$$, 'the call ends unanswered');
select lives_ok($$select pg_temp.rec('CA1', false)$$, 'the same end again');
select is((select count(*) from private.automation_events where kind = 'call.missed'), 1::bigint, 'an unanswered call emits call.missed once');
select lives_ok($$select pg_temp.rec('CA2', true)$$, 'an answered call');
select is((select count(*) from private.automation_events where kind = 'call.missed'), 1::bigint, 'an answered call emits nothing');
select is((select count(*) from calls), 2::bigint, 'staff read their client''s calls');   -- S, aal2
select throws_ok($$update phone_numbers set forward_to = '{+13125550100}'$$, '42501', null, 'members cannot change call settings');   -- S
select throws_ok($$update phone_numbers set forward_to = '{+13125550100,+13125550101,+13125550102,+13125550103}'$$, '23514', null, 'a fourth forward number is refused');   -- superuser
select is((select count(*) from cron.job where jobname = 'calls-trim'), 1::bigint, 'old calls are trimmed daily');
```

```ts
// tests/unit/connectors/twilio-voice.test.ts
test("voiceAnswer rings every forward number at once for ring_seconds", ...)
test("no forward number goes straight to the greeting and the recording", ...)
test("a greeting with < and & is escaped", ...)
// tests/integration/connectors-twilio-voice.test.ts (mock Twilio)
test("an answered forwarded call is on the timeline and starts nothing", ...)
test("an unanswered call plays the greeting, keeps the voicemail id and emits call.missed once", ...)
test("a missed call from an unknown number creates a contact through prepareImportRows", ...)
test("a withheld caller is logged and starts nothing", ...)
test("a voice webhook signed with another client's token is refused", ...)
test("a call to a number Trifecta does not manage is refused", ...)
test("switching calls on sets the number's voice address in the client's account, and off clears it", ...)
test("the missed-call template makes one app alert and one call-back task, sends no text, and a second missed call within 20 minutes starts nothing", ...)
// tests/e2e/calls.spec.ts (Twilio mock)
test("an owner turns calls on for a number with a forward number and the default greeting", ...)
test("a member plays a voicemail from the contact's timeline", ...)
test("the voicemail address answers 404 to a member of another agency", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/connectors/twilio-voice.test.ts tests/unit/packs`, `npm run test:int -- tests/integration/connectors-twilio-voice.test.ts`, `npx playwright test tests/e2e/calls.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the guards for `calls`; re-seed.
- [ ] **Step 4 (only with Renan's "allow" on lawyer question 1):** migration `text_back`: re-create `private.send_gate` from its newest body (EF17) and change gate 1 only: it lets through a `transactional` text in a workflow whose `trigger_kinds` are all `call.missed`; gate 2a and every other gate stay exactly as they are. `call_record` (re-created from its body here) inserts, for the caller of an unanswered call, the `granted` transactional SMS consent the ruling names, unless the caller's latest SMS consent is `revoked`. `CALL_TRIGGER_SMS` exempts the same case. The template gains its `send_sms` step. Tests: pgTAP `text_back.test.sql`: `a transactional text after call.missed passes gate 1`, `a marketing text after call.missed is still blocked`, `a text after call.ended is still blocked`, `a funding client's text after call.missed is still blocked by gate 2a (SMS_PROVIDER_NOT_ALLOWED)`, `a caller who texted STOP gets no consent row and no text`; unit `CALL_TRIGGER_SMS allows a transactional text after call.missed only`; integration `a missed call gets one text back, and a second missed call within 20 minutes gets none`. Without "allow", skip this step and say so in the report.
- [ ] **Step 5: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** the task's files, then `git commit -m "feat(twilio): calls on the client's numbers: forwarding, voicemail, missed calls and the missed-call template"`.

---

### Task 31: Google Business Profile reviews

**Renan first:** the Business Profile API access request (needs a profile verified and active for 60+ days, with a website); then add `business.manage` to the Google app's consent screen (it joins the verification).

**Verify first:** https://developers.google.com/my-business/content/prereqs (0 QPM before approval, 300 after); https://developers.google.com/my-business/content/review-data: the list-reviews and reply endpoints and fields; https://developers.google.com/my-business/content/limits: 10 edits per minute per profile; the class of `business.manage` in the scope picker.

**Used by:** trigger "Review received"; the review request goal (Task 23); the client dashboard "New reviews this month" with the average rating; the AI review reply (Task 33).

**Files:**
- Create: `supabase/migrations/<stamp>_reviews.sql`, `supabase/tests/reviews.test.sql`, `src/lib/connectors/google/gbp.ts`, `src/lib/actions/reviews.ts`, `src/components/review-list.tsx`, `src/app/(app)/clients/[clientId]/reviews/page.tsx`, `tests/integration/connectors-gbp.test.ts`, `tests/e2e/reviews.spec.ts`
- Modify: `tests/unit/admin-client-guard.test.ts`, `src/lib/automation/{catalog,polls}.ts`, `src/lib/actions/connections.ts` (location choice), `src/lib/dashboard/summary.ts`, `src/components/dashboard-panels.tsx`, `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `public.reviews` (`location_ref text not null`, `review_ref text not null`, `rating int check (rating between 1 and 5)`, `reviewer_name text`, `comment text`, `reviewed_at timestamptz`, `reply_text text`, `replied_at timestamptz`; `unique (client_id, review_ref)`; members select); `public.review_summary(p_client_id bigint, p_from date) returns table (reviews int, average_rating numeric)`; a new review row emits `review.received` (subject client, `payload.vars = {"review_id": id}`), and resumes, as a goal, review-request runs whose contact's full name equals the reviewer name (case-insensitive; the decision below). When the name fits the contacts of two or more such runs, no run ends and owners and admins get one task "Who left this review? <reviewer name> matches 2 customers" (`engine_key 'review_match:<review id>'`; GHL row I5).
- Produces (TS): a poll every 30 minutes per chosen location [A] (Decision 9); 403 or 429 with zero quota → connection note "Waiting for Google's API approval" (not an error); action `gbp.reply` "Post a reply to the review" (at most once; text `{{draft.reply}}`).
- Reviews page `/clients/[clientId]/reviews` (members read): newest first, in a scrolling card: rating in words ("5 of 5"), reviewer, date, comment, the posted reply. Under a review with no reply, owners and admins get a reply box and "Post reply": `replyToReview(input: { review_id: number; text: string /* 1–1,600 */ })` (`requireClientAdmin` first, then the service role for the Google call and the write: `src/lib/actions/reviews.ts` joins the admin-client `ALLOWED` list, EF13; one call to the reply endpoint, at most once: a lost outcome shows "Not sure it was posted: check Google before trying again" and is never retried; stores `reply_text`, `replied_at`; audit `review.replied`, ids only, `p_actor` = the member, EF29). GHL row I4.
- **Usability acceptance:** the dashboard shows "New reviews this month: 4 (average 4.8)" as one cell linking to the reviews list; an owner replies to a review in 2 steps (type, "Post reply") on the same page.

- [ ] **Step 1: Write the failing tests** (mock GBP): `a new review is stored once and emits review.received`, `a review request run whose contact matches the reviewer ends on the goal`, `a reviewer name that fits two contacts makes a "Who left this review?" task and ends no run`, `zero quota before approval reads as waiting, not failed`; pgTAP `review_summary` and RLS (with the `access.test.sql` rows for A, B, C); e2e `the dashboard shows new reviews this month`, `an owner replies to a review from the reviews list and the reply is posted once`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(gbp): reviews polled every 30 minutes, review goal, dashboard numbers"`.

---

### Task 32: The approval step and approvals

**Used by:** AI drafts that reach a customer (spec §8: "AI drafts, a human approves"); any message an owner wants to check first.

**Files:**
- Create: `supabase/migrations/<stamp>_approvals.sql`, `supabase/tests/approvals.test.sql`, `src/lib/actions/approvals.ts`, `src/components/approval-card.tsx`, `src/app/(app)/clients/[clientId]/approvals/page.tsx`, `tests/integration/approvals.test.ts`
- Modify: `src/lib/automation/step.ts` (the `approval` node), `src/components/app-sidebar.tsx` ("Approvals" with a count), `tests/e2e/design.spec.ts:424` (Workspace links 5 → 6, EF41), `src/components/contact-automations.tsx`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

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

**Renan first:** `ANTHROPIC_API_KEY` in Vercel (and `.env.local` if he wants local AI runs). AI is Trifecta's paid add-on on Trifecta's key (FR68, PR10; EN28 15 overridden): there is no client key, and the add-on Prices and `client_billing.ai_addon` are Task 25's.

**Verify first:** https://platform.claude.com/docs/en/about-claude/pricing: per 1M input/output tokens, `claude-haiku-4-5-20251001` $1 / $5, `claude-sonnet-5-5` $2 / $10, `claude-opus-5-5` $4 / $20 (the spec's figures, cached in the Claude API reference on 2026-09-25); https://platform.claude.com/docs/en/about-claude/models/overview: the three ids are current; https://platform.claude.com/docs/en/build-with-claude/structured-outputs: structured outputs (`output_config.format`) on all three models, and whether `client.messages.parse` with `zodOutputFormat` (`@anthropic-ai/sdk/helpers/zod`) also accepts the server-side `fallbacks` parameter (with its beta header) for the Sonnet and Opus calls; if it does not, call `client.beta.messages.create` with `output_config.format` and parse with the same zod schema.

**Used by:** actions "AI classify", "AI draft", "AI summarize"; the `review_reply` template; the classify label as a tag that branches can test. AI steps run only for clients with the AI add-on.

**Files:**
- Create: `src/lib/ai/step.ts`, `src/lib/ai/prices.ts`, `supabase/migrations/<stamp>_ai_usage.sql`, `supabase/tests/ai_usage.test.sql`, `tests/unit/ai/step.test.ts`, `tests/integration/ai-review-reply.test.ts`
- Modify: `package.json` (`npm install --save-exact @anthropic-ai/sdk`), `src/lib/automation/{catalog,executors,placeholders}.ts`, `packs/shared/workflows.json` (`review_reply`), `src/components/sending-rules-form.tsx` ("AI spending cap"), `src/components/step-card.tsx` ("Needs the AI add-on"), `src/lib/automation/describe.ts`, `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- `src/lib/ai/step.ts` (spec §8 seam; the Claude panel 2b reuses it): `runAiStep(input: { kind: "classify" | "draft" | "summarize"; input: Record<string, string>; guardrails: string[]; labels?: string[]; model?: "default" | "opus"; client?: Anthropic }): Promise<{ output: string; model: string; tokens: { input: number; output: number } }>`. Models: classify `claude-haiku-4-5-20251001`; draft and summarize `claude-sonnet-5-5`; `opus` → `claude-opus-5-5`. Output schemas: classify `{ label }` where a label outside the list counts as `none`; draft `{ text }` (≤ 1,600 characters); summarize `{ note }` (≤ 2,000). The system prompt carries the guardrails (the pack's `ai_scripts.never` lines plus fixed rules: never write an amount, never ask for card numbers, no promises of revenue or results). Inputs are whitelisted keys only (`contact.first_name`, `review.comment`, `review.rating`, `business.name`, `stage.name`, approved facts from the pack's `ai_scripts.jobs`). A draft containing an amount (`/\$\s?\d/`) fails with `AI_AMOUNT` (amounts come from fields, CW §4.5). `stop_reason === "refusal"` → `AI_REFUSED`; no key → `AI_NOT_CONFIGURED` ("AI not configured"); a client whose pack has the `hipaa` compliance flag → `AI_HEALTHCARE_EXCLUDED` (CH §1); for a status-only client (`StepContext.statusOnly`, Task 9) the AI executors fail with `AI_PACK_EXCLUDED` for every AI kind, before `runAiStep` is called (F: no AI-written client messages or letters, Renan's decision 8; the careful default also keeps funding and credit data out of a model); `REASON_TEXT.AI_PACK_EXCLUDED` = "AI steps are off for funding and credit clients". Prompts and outputs are never logged; the log keeps model, token counts and the label.
- `prices.ts`: `AI_PRICES_MICROCENTS_PER_TOKEN` from Verify first; `aiCostMicrocents(model, tokens)`.
- AI add-on (FR68, PR10): the AI executors read `client_billing.ai_addon` (Task 25) right after the status-only check and before `runAiStep`: null → `AI_ADDON_NEEDED` into `on_fail`, nothing called (`REASON_TEXT` "this client does not have the AI add-on"); the agency's own alert client (`agencies.alert_client_id`) counts as having it. Both tiers ($50 and $97 a month [A], mirroring GHL's Growth and Unlimited plans) unlock the same steps, and both stop at `ai_monthly_cap_cents`, the cost guard on Trifecta's key. The AI step card shows "Needs the AI add-on" for a client without it; the "AI spending cap" field shows the tier beside this month's use.
- SQL: `public.ai_usage` (`client_id`, `month date`, `cost_microcents bigint`, `calls int`, `created_at`, `updated_at` and the `set_updated_at` trigger (catalog guard, EF47); primary key `(client_id, month)`; members select) and `public.ai_usage_add(p_client_id bigint, p_model text, p_cost bigint) returns bigint` (service role); this migration adds `messaging_settings.ai_monthly_cap_cents int not null default 2000 check (ai_monthly_cap_cents >= 0)` [A] and adds it to the owners' and admins' column grants. Over the cap → `AI_CAP_REACHED` into `on_fail`. The "AI spending cap" field shows this month's use beside it: "$3.40 of $20.00 used this month" (GHL row G12). Guards: `ai_usage` rows for A, B, C in `access.test.sql`.
- Actions: `ai_classify` (params `{ labels: string[] /* 2–10 */; source: "review.comment" | "message.last_inbound"; tag: boolean }`: with `tag`, adds `ai_<label>` so an if/else can branch on it), `ai_draft` (params `{ name: string; instructions: string /* ≤ 500 */; inputs: string[] }` → `vars.draft_<name>` → `{{draft.<name>}}`), `ai_summarize` (→ a note). Placeholder family `draft.<name>` (Task 2).
- Template `review_reply` "Reply to new reviews": trigger `review.received`; nodes `ai_draft` (`reply`) → `approval` (`reviews: ["reply"]`, owner or admin, 72 h) → `gbp.reply`.

- [ ] **Step 1: Write the failing tests.** Unit (fake Anthropic client injected): `classify uses claude-haiku-4-5-20251001 and a label outside the list is none`, `draft uses claude-sonnet-5-5; opus uses claude-opus-5-5`, `a draft with a dollar amount fails with AI_AMOUNT`, `a refusal fails with AI_REFUSED`, `no key fails closed with AI not configured`, `a funding or credit-repair client's AI step fails with AI_PACK_EXCLUDED and calls nothing`, `a client without the AI add-on fails with AI_ADDON_NEEDED and calls nothing`, `the agency's own client needs no add-on`, `the log holds model, tokens and label only` (spy), `cost comes from the verified price table`. pgTAP: `ai_usage_add` adds per month; members read, cannot write. Integration (mock GBP, fake AI): `a review gets a draft, an owner approves it with an edit, and the reply is posted`, `the monthly cap stops AI steps into on_fail`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement**; re-seed.
- [ ] **Step 4: Run the E5 gate** (the full gate). Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(ai): classify, draft and summarize for clients with the AI add-on, behind approval and a monthly cap; review reply template"`.

---

## Phase P: payments depth and more processors

GHL's payment features, matched in the order the seam supports them, and its documented gaps beaten (A4; `ghl-payments-and-integrations.md`, "Match" and "Beat"). Every fee, limit or capability below keeps the basis tag of that file (GP) or of `connectors.md` (CN); anything either file marks unverified is checked in the task's Verify first before code. Card numbers never touch Trifecta: only provider-hosted pages and links. Task 71 (lead scoring) runs first in this phase, and Task 72 after Task 38; the P gate (Task 44) covers both.

### Task 71: Lead scoring (GHL A41)

Runs after Task 33. GHL (A41): "Manage Scoring" rules add or remove points for opens, clicks, payments and bookings into one engagement score; rules are edited one at a time, with no export, and the last save wins (HC 155000006706; V; seen in app). Trifecta does the same for the events it records (it sends without open tracking, so opens are not offered), and every score shows the events that made it.

**Used by:** contact lists and workflow filters and branches (segment field `score`); trigger "Score changed"; the contact page "Score" with its reasons.

**Files:**
- Create: `supabase/migrations/<stamp>_lead_scoring.sql`, `supabase/tests/lead_scoring.test.sql`, `src/lib/automation/scoring.ts`, `src/lib/actions/scoring.ts`, `src/components/scoring-rules-form.tsx`, `src/components/contact-score.tsx`, `src/app/(app)/clients/[clientId]/settings/scoring/page.tsx`, `tests/unit/automation/scoring.test.ts`, `tests/integration/scoring.test.ts`, `tests/e2e/scoring.spec.ts`
- Modify: `src/lib/segments/schema.ts` (field `score`), `src/lib/automation/catalog.ts` (trigger), `src/lib/automation/conditions.ts` (`contact.score`), `src/components/client-sections.tsx` ("Scoring" tab, in the group every member sees: staff read the rules, EN16), the contact page, `supabase/tests/{rls,schema,access}.test.sql`, `tests/e2e/design.spec.ts:303` (settings tabs 11 → 12 for the owner, EF21), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `private.automation_events` and `engine_match_events` (Task 6: it sets `processed_at`); `contacts_in_segment`; Team & roles' `private.audit_settings()`.
- Produces (SQL):
  - `public.scoring_rules`: client conventions; `event_kind text not null check (event_kind in ('link.clicked','payment.received','appointment.booked','message.replied','lead.received','estimate.accepted','review.received'))`, `points int not null check (points between -100 and 100 and points <> 0)`, `enabled boolean not null default true`; `unique (client_id, event_kind)`. Members select; insert, update and delete on `admin_client_ids()`; the settings audit trigger.
  - `public.contact_scores` (`contact_id` composite FK cascade, `score int not null default 0 check (score >= 0)`; `unique (client_id, contact_id)`) and `public.score_events` (`contact_id` composite FK cascade, `rule_id` FK set null, `event_kind text not null`, `points int not null`, `automation_event_id bigint not null`; `unique (client_id, automation_event_id, event_kind)`): members select; no API writes. Scores live outside `contacts`, so a score change never touches `contacts.updated_at` (the GHL sync export reads it).
  - `private.apply_scoring()` (definer), trigger `after update of processed_at on private.automation_events for each row when (old.processed_at is null and new.processed_at is not null and new.contact_id is not null)`: for the client's enabled rule of that kind, insert the `score_events` row `on conflict do nothing` and, only when it was inserted, add the points to `contact_scores` (floor 0 [A]); when the score changed, emit `contact.score_changed` for the contact (`payload.match = {}`). A rule change applies to later events only (no recount).
  - `contacts_in_segment` gains the field `score` (`eq`, `gte`, `lte`; a contact with no row has 0): `create or replace` with the body copied exactly from its latest migration (the implementer names that file from `supabase/migrations` when the task starts, EF17), the `score` case the only change. `segmentFilterSchema`'s field pattern gains `score`, numbers only. `CONDITION_FIELDS` (Task 73) gains `contact.score` (number), and `loadFacts` reads it from `contact_scores` (0 without a row).
- Produces (TS): `SUGGESTED_SCORING_RULES` [A] in `scoring.ts`: booked an appointment +10, paid +20, clicked a link +5 (Trifecta's starting points, labelled assumptions, not GHL's); `ruleSentence(rule: { event_kind: string; points: number }): string` ("When someone books an appointment, add 10 points."); `REASON_TEXT` is not touched (scoring writes no run events). Trigger `contact.score_changed` "Score changed" (subjects `contact`; its filter carries the threshold, e.g. score ≥ 50; with re-entry Never it fires once per contact). Actions (`"use server"`, `requireClientAdmin` first): `saveScoringRules(input: { client_id: number; rules: { event_kind: string; points: number; enabled: boolean }[] })` (all rows in one save), `startSuggestedRules({ client_id })`.
- Screens: Settings → Scoring (owners and admins edit, staff read): one form listing each event as a sentence with its points and an on/off switch, saved together; when empty, "Start with the suggested rules". Contact page: "Score: 35" with "Why", each scoring event in words ("+10 booked an appointment, Oct 9").
- **Usability acceptance:** an owner starts scoring with one click ("Start with the suggested rules"); every rule reads as a sentence; every score shows the events that made it; the score is a filter like any other field.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/lead_scoring.test.sql (guard block; client A with rules appointment.booked +10, payment.received +20, message.replied -50 disabled; contact k; S staff assigned to A, D admin;
-- pg_temp.score_after(kind) inserts an automation event of that kind for k, sets its processed_at and returns k's score; pg_temp.score_after_reprocess() sets the last event's processed_at to null and back and returns the score)
select is(pg_temp.score_after('appointment.booked'), 10, 'a booked appointment adds the rule''s points once');
select is(pg_temp.score_after_reprocess(), 10, 'the same event processed twice adds nothing twice');
select is(pg_temp.score_after('message.replied'), 10, 'a disabled rule adds nothing');
-- superuser enables message.replied -50
select is(pg_temp.score_after('message.replied'), 0, 'the score never goes below 0');
select throws_ok($$insert into scoring_rules (client_id, event_kind, points) select a, 'link.clicked', 5 from fx$$, '42501', null, 'staff cannot change rules');   -- S
select is((select count(*) from contacts_in_segment((select a from fx), '{"all":[{"field":"score","op":"gte","value":20}]}')), 1::bigint, 'contacts_in_segment filters score >= 20');
```

```ts
// tests/unit/automation/scoring.test.ts
test("ruleSentence reads as a sentence with no codes", () => expect(ruleSentence({ event_kind: "appointment.booked", points: 10 })).toBe("When someone books an appointment, add 10 points."));
test("the score field takes numbers only", ...)
// tests/integration/scoring.test.ts
test("a workflow filtered on score >= 30 starts when a payment lifts the score past 30", ...)
test("a branch on score at least 30 takes the hot path", ...)   // Task 73's contact.score
// tests/e2e/scoring.spec.ts
test("an owner starts with the suggested rules, a contact pays, and the contact page shows the score with its reason", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/automation/scoring.test.ts`, `npm run test:int -- tests/integration/scoring.test.ts`, `npx playwright test tests/e2e/scoring.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the guards (`scoring_rules` default verbs; `contact_scores`, `score_events` → verbs `'SELECT'`, grant: the read-only branch (EF11); rows for A, B, C in `access.test.sql`).
- [ ] **Step 4: Run** the same plus `npx playwright test tests/e2e/design.spec.ts`, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(scoring): lead score rules as sentences, scores with their reasons, score filter and trigger"`.

---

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
- Modify: `src/proxy.ts` and `tests/unit/proxy-matcher.test.ts` (exclude `e/`), `tests/unit/admin-client-guard.test.ts` (allow `src/app/(public)/e/**`), `src/lib/automation/catalog.ts`, `packs/shared/workflows.json`, `src/components/invoice-editor.tsx` ("Send as estimate")

**Interfaces:**
- An estimate is an `invoices` row with `kind 'estimate'` (statuses `open`, `accepted`, `declined`, `expired`), its lines and totals from Task 34 (coupons allowed: GP beat 12).
- `GET /e/[token]` (`linkToken("e", { c, k, m: estimateId })`; the link sent is `appUrl("/e/<token>")`, EF14): a minimal no-store page with the business name, the lines and total, "Accept" and "Decline" (with an optional reason) as POST forms; `POST` records the choice once: accept → `estimate.accepted`, and an invoice (or the deposit schedule the estimate names) through the default provider; decline → `estimate.declined` and a note on the deal with the reason. No new anon function: the route checks the token, then uses the service role (spec §11).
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
- Actions: `payment.cancel_subscription` "Cancel the subscription" (params `{ at_period_end: boolean; which: "this" | "older_active" }`, defaults true and `"this"`; `"older_active"` cancels the contact's other active subscriptions with the same provider, so an upgrade ends the old plan (GHL row M16); providers with `cancelSubscription`; idempotent key per subscription); `payment.retry` "Try the payment again" (providers with `offSessionRetry` call `retryCharge`; the others send the pay link again: every provider gets a retry). Triggers: `subscription.created`, `subscription.cancelled`, `subscription.charge_upcoming`.
- Templates: `subscription_reminder` (trigger `subscription.charge_upcoming` → email or text "Your plan renews on …"); `failed_payment` (trigger `payment.failed`; nodes `add_tag` `past_due` → wait 1 day → `payment.retry` → wait 3 days → `payment.retry` → task "Second failed payment: call them" → wait 5 days → `payment.retry`; goal `payment.received` → exit; retries 1, 3, 5 days [A], GHL's default is 3 × 1 day, GP A2); `payment_recovered` (trigger `payment.received` → `remove_tag` `past_due`); `plan_change` (trigger `subscription.created`; one step `payment.cancel_subscription` `{ at_period_end: true, which: "older_active" }`; switched off on install like every template). Guards: `subscriptions` rows for A, B, C in `access.test.sql`.

- [ ] **Step 1: Write the failing tests.** Integration (mock Stripe and a fake provider without off-session retry): `the reminder goes 3 days before the renewal`, `cancel at period end calls the provider once even when retried`, `a new subscription for a contact with an active one cancels the old one once`, `Stripe's retry pays the open invoice with the step's idempotency key`, `a provider without off-session retry gets the pay link again`, `failed payment: tag, retries on days 1, 4 and 9, a task after the second failure, and recovery removes the tag`. pgTAP: the sweep emits once per subscription per renewal.
- [ ] **Step 2: Run** them. Expected: FAIL. **Step 3: Implement**; re-seed. **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(payments): subscription reminders, Cancel Subscription action, failed-payment retry for every provider"`.

---

### Task 38: Text-to-pay (and every one-off customer message)

**Used by:** "Request a payment" on the contact page, by text (A2P-gated) or email (GP match 6); it is also the first customer message sent outside a workflow, so it brings the send gate to one-off sends.

**Files:**
- Create: `supabase/migrations/<stamp>_one_off_messages.sql`, `supabase/tests/one_off_messages.test.sql`, `src/components/request-payment.tsx`, `tests/integration/payments-text-to-pay.test.ts`
- Modify: `src/lib/actions/payments.ts` (`requestPayment`), `src/lib/automation/definition.ts` (`GOAL_EVENTS`), the contact page, `tests/e2e/payments.spec.ts`

**Interfaces:**
- SQL (service role): `public.message_begin(p_client_id bigint, p_contact_id bigint, p_send jsonb) returns jsonb` and `public.message_finish(p_client_id bigint, p_message_id bigint, p_status text, p_provider_ref text, p_error_code text) returns boolean`: the same `p_send` shape (with `content_class`), the same advisory lock, the same `private.send_gate`, the same `messages` and `activities` rows as `engine_begin`/`engine_finish`, with no run. For a status-only client the text's authored parts (the fixed sentence and what staff typed, before names are filled) first pass `clientCopyProblem` (EF7); then the rendered text passes `contentCheck`. Every customer message, in or out of a workflow, passes the gate (spec §5). `message_finish` with status `sent` also emits `team.replied` for the contact (source `db`), and `GOAL_EVENTS` adds `team.replied`, so an event wait can wait for a team member's answer (Amendments B3). A reply the owner sends from their own mailbox is not seen (Gmail is send-only).
- `requestPayment(input: { contact_id: number; amount: string; description: string; channel: "sms" | "email"; request_id: string })` (members; `request_id` is a UUID made when the form opens, used as the idempotency key, so a double click makes one link and one message): default provider `createLink` → `message_begin` → send → `message_finish`. A gate block answers in words ("Texts wait for A2P approval. Send it by email instead?"). For a credit-repair client it is refused before any provider call: "Credit repair billing is not available yet." (EN7; Task 24's `PY002`). With Manual as the client's default provider (no link to send) it is refused: "Connect a payment provider to send a payment link." (EF35). The service-role calls run from `src/lib/actions/payments.ts`, on the allow-list since Task 24.
- **Usability acceptance:** "Request a payment" is three fields and Send; a refused text explains why and offers email in one click.

- [ ] **Step 1: Write the failing tests.** pgTAP: `message_begin runs the gate and refuses a contact who opted out`. Integration: `a text-to-pay before A2P approval is refused with the reason and offers email`, `after approval the text goes with the link`, `a double click makes one link and one message`, `a credit-repair client's text-to-pay is refused and calls no provider`, `a one-off message from a member ends a wait for a team reply`. E2E: `staff request a payment by email from the contact page`.
- [ ] **Step 2: Run** them. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(payments): text-to-pay through the send gate; one-off messages share the gate"`.

---

### Task 72: Funding and credit client messages: F's reminder seam goes live

Runs after Task 38 (it sends through `message_begin`). F's `queueClientMessage` is "the seam": today it inserts one task "Send the client: <subject>" and a person sends the message; F says "After the engine ships, this is where a send is queued" (F Task 3; F spec §2, §7 "Reminders", rule 14). This task makes the engine send those messages, text first through GHL within F rule 14 and email otherwise, and keeps the task as the fallback whenever a message cannot go.

**Used by (EN11, EF8):** F's callers today queue only `stip_requested` and `offer_ready` (`src/lib/actions/offers.ts`), and both carry `{link}`, so they stay staff tasks (EN1). This task adds the first live caller: a "Send a status update" action on a funding deal's page (members who reach the client; `queueClientMessage(…, { template: "status_update", due_at: now })`), which the engine sends by GHL text or email through the gate. F ruling FR14's appointment reminders go through the shared `appointment_reminders` template, whose send steps carry `content_class: "appointment"` (Task 23). The deal's timeline shows each message.

**Files:**
- Create: `supabase/migrations/<stamp>_client_messages.sql`, `supabase/tests/client_messages.test.sql`, `src/lib/connectors/client-messages.ts`, `src/lib/actions/client-messages.ts` (`sendStatusUpdate`, EN11), `tests/integration/client-messages.test.ts`, `tests/e2e/client-messages.spec.ts`
- Modify: `"src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx"` ("Send a status update" on funding deals, EN11), `src/lib/funding/templates.ts` (the body of `queueClientMessage` only; its signature is unchanged), `tests/unit/funding/templates.test.ts`, `src/lib/automation/run.ts` (step 5), `src/lib/automation/load.ts` (`statusOnly` on the builder's data), `src/components/step-card.tsx` ("Message type"), `src/lib/automation/describe.ts` (`REASON_TEXT.CLIENT_COPY_CLAIM`), `tests/unit/packs/content.test.ts`, `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: F's `queueClientMessage(supabase, input: { client_id; contact_id: number | null; opportunity_id: number | null; template: TemplateKey; values: Record<string, string>; due_at: string; assignee_user_id: string })`, `CLIENT_TEMPLATES`, `renderTemplate`, `ContentClass`; gate 2a (Task 5); `contentCheck` with `clientCopy` (Task 8); `message_begin`, `message_finish` (Task 38); `smsSenderFor`, `emailSenderFor`; the demo recorder (Task 19).
- Produces (SQL):
  - `public.client_messages`: client conventions; `contact_id` (composite FK cascade), `opportunity_id` (composite FK set null), `template text not null check (template ~ '^[a-z_]{1,40}$')`, `content_class text not null check (content_class in ('status','document','stip','appointment'))`, `values jsonb not null default '{}' check (jsonb_typeof(values) = 'object' and not values ? 'link' and octet_length(values::text) <= 2000)` (a document-link token is never stored: F returns the link once and keeps only its hash), `fallback_title text not null check (char_length(fallback_title) between 1 and 200)`, `assignee_user_id uuid`, `due_at timestamptz not null`, `status text not null default 'queued' check (status in ('queued','sent','task'))`, `locked_until timestamptz`, `message_id bigint`, `task_id bigint`, `reason_code text`; index `(due_at) where status = 'queued'`. Grants: authenticated `select`; policy on `accessible_client_ids()`. A cron job `client-messages-trim` at `'57 3 * * *'` deletes rows older than 5 years (every row belongs to a status-only client; EN2; EF47).
  - `public.client_message_queue(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_template text, p_content_class text, p_values jsonb, p_fallback_title text, p_due_at timestamptz, p_assignee uuid) returns bigint` (definer; `require_client_access` first, then aal2).
  - Service role: `public.engine_claim_client_messages(p_limit int) returns setof public.client_messages` (`queued`, `due_at <= now()`, lease free, client not paused; `for update skip locked`; lease 120 s) and `public.client_message_done(p_client_id bigint, p_id bigint, p_lock timestamptz, p_status text, p_message_id bigint, p_reason text, p_until timestamptz default null) returns boolean` (`sent`; `held` → back to `queued` with `due_at = p_until`; `task` → inserts the task with `fallback_title`, the assignee, due now, `engine_key 'client_message:<id>'`; any other status raises `22023`; a stale lock changes nothing).
- Produces (TS):
  - `queueClientMessage`, new body (copied from the newest `templates.ts`, EF17): keeps F's claims check (`messageProblems(template, values)`; a problem is the action's failure) and F's subject-only `fill` (never `renderTemplate`, which throws on the `{link}`, `{missing}` and `{total}` placeholders the caller does not hold; EF7); when the template's body uses `{link}` or `contact_id` is null, inserts the task exactly as before (F's own test keeps passing); otherwise calls `client_message_queue` with `values` minus `link`, `content_class` from `CLIENT_TEMPLATES[template]` and `fallback_title = "Send the client: <subject>"`.
  - `sendClientMessage(ctx: { db: ScopedDb; providers: Providers; demo: boolean }, row: Tables<"client_messages">): Promise<"sent" | "held" | "task">` (`src/lib/connectors/client-messages.ts`): `messageProblems(row.template, row.values)` first (a claim or a tool word in the template or the staff-typed values → `task`, `CLIENT_COPY_CLAIM`, `REASON_TEXT` "the message breaks the funding copy rules"; never `claimProblems` on rendered output, so a contact named "Claude" is still texted; EF7); then `renderTemplate` (a missing placeholder → `task`, `MISSING_VALUE`); then `contentCheck` on the rendered text; when the contact has a phone, a text first: `message_begin` with `{ channel: "sms", purpose: "transactional", content_class }` (gate 2a lets only GHL texts of the four classes to a contact with a deal through); a gate hold → `held` until its `until` (quiet hours and closed days apply); a block → the email, the same way with `purpose: "transactional"`; both blocked → `task` with the reason. A lost outcome is `unknown`, counts as `sent` and is never re-sent; a demo agency records "Demo: not sent".
  - `runEngine` step (5): `engine_claim_client_messages(10)`, then `sendClientMessage` for each.
  - Builder, for a status-only client (`load.ts` adds `statusOnly`): each send step's card shows "Message type" (Status, Document, Stip, Appointment) bound to `content_class`; an SMS step without one says "Texts to this client's customers need a message type."
- **Usability acceptance:** staff learn nothing new: the deal's timeline shows each message sent, and anything the engine cannot send becomes the same "Send the client: …" task F already gives them; the step card for funding and credit clients asks for the message type in plain words.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/client_messages.test.sql (guard block; client F on pack funding; S staff assigned to F; O outsider; client P on pack funding, paused, with one due message;
-- pg_temp.done_as_task() calls client_message_done(..., 'task', ...) twice with the claimed lock and returns how many tasks carry engine_key 'client_message:<id>')
select throws_ok($$insert into client_messages (client_id, contact_id, template, content_class, values, fallback_title, due_at) select f, fk, 'status_update', 'status', '{"link":"https://x/d/t"}', 't', now() from fx$$, '23514', null, 'a stored client message can never hold a link');   -- superuser
select ok(client_message_queue((select f from fx), (select fk from fx), null, 'status_update', 'status', '{}', 'Send the client: An update on your file', now(), null) is not null, 'staff on the client can queue');   -- S
select throws_ok($$select client_message_queue((select f from fx), (select fk from fx), null, 'status_update', 'status', '{}', 't', now(), null)$$, '42501', null, 'an outsider cannot');   -- O
-- service_role; client P (pack funding) paused
select is((select count(*) from engine_claim_client_messages(10)), 1::bigint, 'the claim takes due messages once and skips a paused client');
select is((select count(*) from engine_claim_client_messages(10)), 0::bigint, 'a leased message is not claimed again');
select is(pg_temp.done_as_task(), 1, 'a fallback makes one task, even when called twice');
```

```ts
// tests/unit/funding/templates.test.ts (F's file, F's seam test kept)
test("a template that needs the link stays a staff task", ...)                     // documents_missing → tasks.insert, no rpc
test("other templates are queued with their content class and no link", ...)       // status_update → rpc client_message_queue { p_content_class: "status", p_values without link }
// tests/integration/client-messages.test.ts (mock GHL, fake email, Twilio mock answering 404)
test("a funding status update goes by text through GHL to a contact with a deal and SMS consent", ...)
test("the same message to a contact without SMS consent goes by email", ...)
test("a credit-repair client set to Twilio texts nothing and emails instead", ...)
test("a message naming AI or the CRM becomes a staff task and nothing is sent", ...)
test("a text due at 21:00 local waits for 09:00", ...)
test("a lost send is never re-sent", ...)
test("a contact named Claude gets the status update", ...)   // EF7
// tests/e2e/client-messages.spec.ts
test("staff send a status update from a funding deal and the timeline shows it", ...)   // EN11
// tests/unit/packs/content.test.ts
test("every workflow template a funding or credit-repair client inherits passes the claims check", ...)   // each send step's own text, placeholders unfilled → clientCopyProblem(...) is null (EF7)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/funding/templates.test.ts tests/unit/packs/content.test.ts`, `npm run test:int -- tests/integration/client-messages.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the guards (`client_messages` → verbs `'SELECT'`, grant: the read-only branch (EF11), rows for A, B, C in `access.test.sql`).
- [ ] **Step 4: Run** the same plus `npm test -- tests/unit/funding`, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(funding): client messages sent by the engine through the gate, with the staff task as fallback"`.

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

**Credit repair hold (EN7):** this task's credit-repair charge test is deferred (marked in Steps); the provider itself is built now.

**Renan first:** an Authorize.net sandbox account (developer.authorize.net, free) for tests; per client, the merchant's API Login ID, Transaction Key and Signature Key pasted by an owner (GP A1). Renan's own production account can be the first real client.

**Verify first:** https://developer.authorize.net/api/reference/features/accept-hosted.html (the hosted payment page, its token lifetime, the return and cancel URLs); whether a reusable payment-link product exists in the API (if it does, prefer it); https://developer.authorize.net/api/reference/features/webhooks.html (`X-ANET-Signature`, HMAC-SHA512 with the Signature Key; event names); refunds versus voids before settlement (GP: "Refund needs 24 h wait").

**Files:** Create `src/lib/payments/providers/authorizenet.ts`, `src/app/(public)/pay/[token]/route.ts` (links built with `appUrl("/pay/<token>")`, EF14; when no link product exists: a no-store page that asks Authorize.net for a fresh hosted-page token at click time and posts the customer straight to Authorize.net's page; the page holds no card field), `src/app/api/hooks/authorizenet/[connectionId]/route.ts`, `tests/integration/mocks/authorizenet.ts`, `tests/integration/payments-authorizenet.test.ts`; Modify capabilities, catalog card, allow-list, `src/proxy.ts` and its test (exclude `pay/`).

**Key and users (A7, GHL row M2):** the provider key is `authorize_net`, the key `CREDIT_REPAIR_PROVIDERS` (Task 24, `src/lib/funding/thresholds.ts`) uses; it is the default for Trifecta Funding and Trifecta Credit Solutions (F decision 8; "Authorize.net is connected and default", `ghl-seen-in-app.md`). The `/pay/` page names the business only, never a tool (F rule 12).

- [ ] Steps: as Task 39, plus `the pay page makes a fresh hosted token at click time and contains no card input` and, **deferred (EN7, credit repair on hold):** `a credit-repair client invoices a payable charge through Authorize.net and the charge becomes paid` waits for credit repair to resume (carry in F's `task-30-carries.md`); commit `feat(payments): Authorize.net provider through its hosted payment page`.

### Task 42: NMI

**Renan first:** an NMI sandbox or a client's gateway credentials (Security Key; GP A1 lists Gateway ID, Security Key, Public Key).

**Verify first:** https://docs.nmi.com/ : whether NMI offers a **provider-hosted** payment page or payment link that keeps card entry entirely on NMI's pages, its webhook signing scheme, refunds, and ACH. **If NMI offers only fields rendered on Trifecta's own page (Collect.js, Three Step Redirect or similar), NMI is cut**: card numbers would pass through a page Trifecta serves. Record the finding and the cut in the report, and skip Steps 1–5. A cut NMI is never connected, so `paymentProvidersFor` never offers it, even though `CREDIT_REPAIR_PROVIDERS` keeps the key; the report tells Renan that credit repair then has Authorize.net only.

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

**Files:** Create `src/lib/connectors/slack/{spec,post}.ts`, `tests/unit/connectors/slack.test.ts`, `tests/integration/connectors-slack.test.ts`. Modify catalog, executors, `CONNECTOR_KEYS`, `src/lib/automation/placeholders.ts` (`contact.link`: `appUrl("/clients/<id>/contacts/<id>")`, ids only, EF14), `packs/shared/workflows.json`, the Task 21 alert sender.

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

**Tests:** `connecting creates one webhook subscription with our signing key`; `a signed invitee.created makes a contact and an appointment and starts the reminders`; `a cancel cancels the appointment and ends its reminders`; `a reschedule moves the appointment and its reminders` (however Verify first finds a reschedule arrives; GHL row D21); `a bad signature or a stale timestamp is refused`; `the same invitee event twice makes one appointment`.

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

**Files:** Create `src/lib/connectors/callrail/{spec,client,poll}.ts`, `tests/integration/mocks/callrail.ts`, `tests/integration/connectors-callrail.test.ts`. CallRail's calls are rows of `public.calls`, which Task 83 creates with `source`, `keyword`, `landing_page` and `outcome` (filled here from CallRail's attribution fields, as Verify first names them, GHL row F12; PR11). Modify catalog, `src/lib/automation/polls.ts` (or the webhook route, per the finding), `packs/shared/workflows.json`, `TriggerSpec` `call.ended` with `call: true`.

**Tests:** `a tracked call shows on the timeline with its source`; `a tracked call stores its source, keyword and landing page`; `a missed call makes a call-back task and never a text`; `a form submission starts speed-to-lead`; `a 429 waits for Retry-After`; `the same call twice is stored once`.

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

**Files:** Create `supabase/migrations/<stamp>_connector_map.sql` (`public.connector_map`: `provider`, `record_type`, `local_id`, `external_id`; `unique (client_id, provider, record_type, local_id)`, `unique (client_id, provider, record_type, external_id)`; members select), `src/lib/connectors/quickbooks/{spec,oauth,books,webhook}.ts`, `src/lib/payments/providers/quickbooks.ts`, `src/app/api/oauth/quickbooks/callback/route.ts`, `src/app/api/hooks/quickbooks/route.ts`, `tests/integration/mocks/quickbooks.ts`, `tests/integration/connectors-quickbooks.test.ts`. Modify catalog, polls, capabilities, `packs/shared/workflows.json` (`paid_invoice_to_books`: trigger `invoice.paid` → `quickbooks.record_sale`), `src/lib/actions/connections.ts` (`backfillBooks`), allow-list, guards (`connector_map` rows for A, B, C in `access.test.sql`).

**Back-fill (GHL row M28: GHL syncs no older invoices):** the QuickBooks card has "Send paid invoices from <date>" (owners and admins): `backfillBooks(input: { client_id: number; provider: "quickbooks" | "xero"; from: string /* YYYY-MM-DD */ })` (`requireClientAdmin` first; the service-role work runs from `src/lib/actions/connections.ts`, on the allow-list since Task 27; audited with `p_actor` = the member; EF13, EF29) runs the nightly reconcile once from that date; `connector_map` keeps each invoice to one record.

**Tests:** `a paid invoice creates one QuickBooks customer and one sales receipt, even when retried`; `an owner back-fills paid invoices from a chosen date, each once`; `the refresh token is replaced by the newest one each time`; `a signed QuickBooks payment event marks the Trifecta invoice paid and the deal won`; `a bad intuit-signature is refused`; `the nightly reconcile creates what a missed event left out`; `QuickBooks as default provider sends an invoice with its online payment link`.

Commit: `feat(quickbooks): paid invoices into QuickBooks, QuickBooks Payments as a provider`.

---

### Task 55: Jobber

**Renan first:** a Jobber Developer Center app (GraphQL, OAuth); review is needed only above 5 paying Jobber accounts (CN §21 †).

**Verify first:** https://developer.getjobber.com/docs/ : OAuth, the webhook topics (client created, job or visit completed), the webhook HMAC header, the 1-second answer requirement, the query-cost and request limits (10,000 points; 2,500 requests per 5 minutes: CN †).

**Used by:** a Jobber client becomes a contact (fill-only, `connector_map`); a completed Jobber job moves the customer's open deal to the `completed` stage, so the existing stage templates run (payment link on job complete, review request).

**Files:** Create `src/lib/connectors/jobber/{spec,oauth,graphql,webhook}.ts`, `src/lib/connectors/field-service.ts` (`type FieldServiceEvent = { kind: "customer" | "job_completed" | "job_status"; externalCustomerId: string; customer?: { name: string | null; email: string | null; phone: string | null }; externalJobId?: string; status?: string }`; `applyFieldServiceEvent(db, provider, event)`: shared with Housecall Pro and ServiceTitan), `src/app/api/oauth/jobber/callback/route.ts`, `src/app/api/hooks/jobber/route.ts`, `supabase/migrations/<stamp>_connection_last_event.sql` (`connections.last_event_at timestamptz`, `last_event_kind text`, written by the service role whenever a connector's webhook or poll records an event; every later connector card can show it), `tests/integration/mocks/jobber.ts`, `tests/integration/connectors-jobber.test.ts`. Modify catalog, allow-list, `src/components/connections-panel.tsx` ("Last event: job completed, Oct 9, 9:02 AM"; GHL row D26: GHL shows no sync log).

**Tests:** `a new Jobber client becomes one contact`; `a completed job moves the open deal to Completed and the payment-link template runs`; `the Jobber card shows the last event received, in words`; `the webhook answers within 1 second and the work happens in the tick`; `a bad signature is refused`.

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

### Task 59: Telnyx as an SMS provider option (not a separate connector)

**Renan first:** a Telnyx account, `TELNYX_API_KEY`; 10DLC brand and campaign through Telnyx for clients that use it (carrier review about 72 business hours, CN †).

**Verify first:** https://developers.telnyx.com/docs/api/v2/overview (Bearer auth; webhooks signed with ed25519: `telnyx-signature-ed25519` and `telnyx-timestamp`); the messaging profile per client; the 10DLC status API (to feed `a2p_status`); the default 50 messages per second (CN †).

**Used by:** `send_sms` when `messaging_settings.sms_provider = 'telnyx'`; inbound texts, STOP and replies exactly as Twilio's (Task 28's `handleInboundSms`); `a2p_status` from Telnyx's campaign status, written with `a2p_provider = 'telnyx'` (Task 5 gate 5). Not for funding or credit clients: gate 2a refuses any provider but GHL for them.

**Files:** Create `src/lib/connectors/telnyx/{spec,sms,inbound,a2p}.ts`, `src/app/api/hooks/telnyx/route.ts`, `tests/integration/mocks/telnyx.ts`, `tests/integration/connectors-telnyx.test.ts`. Modify `src/lib/connectors/sms.ts`, polls, the sending-rules form (adds "Telnyx" to Task 70's "Text through" select, hidden for status-only clients), allow-list.

**Tests:** `a client set to Telnyx sends through Telnyx and nothing through Twilio`; `an inbound STOP through Telnyx suppresses the number`; `a bad ed25519 signature is refused`; `the campaign status poll writes a2p_status for Telnyx only`.

Commit: `feat(telnyx): Telnyx as the SMS provider option`.

---

### Task 60: Google Ads API reporting

**Renan first:** a Google Ads manager (MCC) account with client accounts linked; a developer token from its API Center (Explorer is automatic; Basic needs brand verification; Standard needs a manual review of about 10 business days, [GA1]); the `adwords` scope added to the Google app.

**Verify first:** https://developers.google.com/google-ads/api/docs/api-policy/access-levels (operations per day per level: Explorer 2,880 is enough for one daily pull per client); https://developers.google.com/google-ads/api/docs/query/overview (GAQL for `metrics.cost_micros`, `metrics.clicks`, `metrics.conversions` by day); the `login-customer-id` header; the class of the `adwords` scope.

**Used by:** the client dashboard cells "Ad spend this month" and "Cost per Google Ads lead" (spend ÷ leads whose source is Google Ads); the HQ tile "Ad spend for clients this month"; the numbers the monthly report (3b) reads from `ad_spend_summary`.

**Files:** Create `supabase/migrations/<stamp>_ad_spend.sql` (`public.ad_spend_daily`: `provider`, `account_ref`, `day date`, `cost_cents`, `clicks`, `conversions`; `unique (client_id, provider, account_ref, day)`; members select; `public.ad_spend_summary(p_client_id, p_from, p_to)`), `src/lib/connectors/googleads/{spec,report}.ts`, `tests/integration/mocks/googleads.ts`, `tests/integration/connectors-googleads.test.ts`. Modify polls (daily), dashboard summary and panels, HQ summary (drop and re-create `agency_hq_summary` with `ad_spend_month_cents`, body from the newest definition, Task 24's at that point, EF17), guards.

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

**Tests:** `a paid invoice creates one Xero invoice and payment, even when retried`; `the intent-to-receive handshake passes and a bad signature fails`; `the nightly reconcile creates what a missed event left out`; `the Xero back-fill sends paid invoices from a chosen date, each once` (Task 54's `backfillBooks` with `provider: "xero"`).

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
| 7 | **Twilio**: no Trifecta parent account, API key or `TWILIO_*` variable for client texting (PR2). Each client brings its own upgraded Twilio account and pays Twilio; its owner pastes the Account SID and Auth Token (Task 27), and its brand and campaign go through Task 29, billed to the client's Twilio balance. For Trifecta's own alert texts (Task 82), Renan connects Trifecta's own upgraded Twilio account to the agency's alert client the same way and registers it through Task 29. | Tasks 27–30, 82, 83 | Twilio's published A2P ranges: brand minutes to 7+ business days, campaign 10–15 days (research §2); fees read in Task 29. |
| 8 | **Intuit Developer** app with Accounting and Payments scopes; the self-attested questionnaire for production keys. `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_WEBHOOK_VERIFIER`. | Task 54 | Unverified [Q1]. |
| 9 | **Clio** developer account (7-day trial, then Clio reviews the application). `CLIO_CLIENT_ID`, `CLIO_CLIENT_SECRET`. | Task 61 | App Directory review aimed at 2 business days † [CL6]; application review time unverified [CL3]. |
| 10 | **DocuSign** (only for clients who use it): integration key, paid production account, Go-Live review. | Task 64 | "A few minutes, up to three business days" † [D2]. |
| 11 | **Microsoft Entra** multitenant app, Microsoft AI Cloud Partner Program account, publisher verification. `MS_CLIENT_ID`, `MS_CLIENT_SECRET`. | Task 53 | "Minutes" when the prerequisites are met [M4]. |
| 12 | **Stripe**: Trifecta's account (sandbox for development), a restricted key, the `@self` webhook, Connect with the platform profile, the Connect OAuth client id and the `@accounts` webhook (with `account.application.deauthorized`); the two flat AI add-on Prices with their `trifecta_addon` metadata (Task 25). No application fee anywhere: clients pay Stripe's fees in their own accounts. `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_CONNECT_WEBHOOK_SECRET`. | Tasks 25–26 | None documented; platform profile time unverified (CN §7). |
| 13 | **Square** developer application (sandbox first): `SQUARE_APPLICATION_ID`, `SQUARE_APPLICATION_SECRET`, `SQUARE_WEBHOOK_SIGNATURE_KEY`, `SQUARE_WEBHOOK_URL`. **PayPal** developer account. **Authorize.net** sandbox (free). **NMI** sandbox. | Tasks 39–42 | Verified in each task. |
| 14 | **Financing provider** agreement, once Task 43 picks one (or none). | Task 43 | Unknown until Task 43. |
| 15 | **LawPay**: only after counsel answers question 7 below. | Task 44 | Unknown. |
| 16 | **Jobber** Developer Center app (review only above 5 paying accounts †). Housecall Pro needs nothing from Renan (clients on MAX make keys). | Tasks 55–56 | † |
| 17 | No-wait accounts and keys: `ANTHROPIC_API_KEY` (Task 33); Retell and `RETELL_API_KEY` (Task 57); Telnyx and `TELNYX_API_KEY` (Task 59); BoldSign API plan ($30 a month minimum including 40 envelopes [BS1]) (Task 52); `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN` (Task 50). Clients bring their own Twilio accounts (Task 27), Resend accounts and keys (Task 58), Slack webhook URLs, Calendly tokens, CallRail keys, Clio Grow tokens and Cal.com settings. | as listed | None. |
| 18 | Platform secrets: `APP_URL=https://<app>` in Vercel (every link the engine sends or shows, Task 15 on; EF14); `LINK_TOKEN_SECRET` (Task 21); Vault `engine_url` = `https://<app>/api/engine` (Task 10; `worker_secret` exists); at go-live, read the pg_cron and Postgres versions for the 30-second tick (Task 10), and add Vercel Firewall rate limits on `/api/hooks/*`, `/u/*`, `/r/*`, `/e/*`, `/pay/*`. | Tasks 10, 21, 36, 41 | None. |
| 19 | **GoHighLevel texting**, per client that texts through GHL (Trifecta Funding and Trifecta Credit Solutions first): in that GHL account, add the Conversations permission to the private integration key the CRM already uses, and (if Task 70's check picks the webhook) a "Customer replied (SMS)" workflow with a webhook to the address and key Trifecta shows. Claude never enters these. | Task 70 | None documented; each client's GHL location needs its own approved campaign (EN28 13). |
| 20 | **Invite-link redirects**: add `https://<app>/c/callback/google` to the Google OAuth client and `https://<app>/c/callback/stripe` to the Stripe Connect settings; each later OAuth connector lists its own. Add a Vercel Firewall rate limit on `/c/*`. | Task 69 | None. |

## Questions for Renan's lawyer

The five from the spec (§15.12), then the ones this plan adds. Each blocks only what it names; until answered, the engine applies the strict default shown.
1. **Missed-call text-back:** what consent basis allows a text to someone who called and was not answered? (Default: blocked everywhere; gate 1 and the publish check. EN28 14 asks for the text-back: Task 83 builds the rest, and its text step waits for this answer.)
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
12. **Opting back in after STOP:** may a new opt-in with evidence (a web form, a signed authorization on F's document link) lift an earlier STOP, or only a START reply? (Default: only START or UNSTOP lifts it; Task 28, GHL row A29.)
13. **Funding and credit status texts on the GHL campaign** (F Appendix A item 23, the same question): which status, document, stip and appointment texts fit the approved GHL campaign, and must any move to email? (Default: the four content classes, transactional, to contacts with a deal, through GHL only; gate 2a.)
14. **Alert texts to a client's own staff** (Task 82): is a member's own opt-in (their number and a switch they turn on themselves, with STOP honoured) enough, may these texts go at any hour, and may they ride on the client's customer campaign? (Default: only to members who switched texts on themselves, any hour, at most 20 a day per member and client, never through GHL; the text channel stays hidden if Task 82's Verify first finds the campaign does not cover it.)

---

## Decisions this plan makes where the spec is open

- **Where each gate runs.** Gates 1–7 run in SQL inside `engine_begin`, in the same transaction as the message insert and under the per-contact advisory lock (a separate gate call would let two workflows pass a cap together). Gate 8 (content) runs in TypeScript on the rendered text just before `engine_begin`; for a status-only client F's copy check runs first, on the authored text (EF7). The quiet-window and closed-day arithmetic exists once, in SQL, so its DST, unknown-zone, Sunday and 907/808 cases are pgTAP tests (spec §13 lists them as unit tests).
- **The pack "never" lists** are AI guardrails (Task 33), not a text filter: they are instructions ("Write or gate reviews"), not phrases. The content gate checks what can be checked: card numbers, Reg Z terms in marketing, revenue promises. The five card-number lines become exactly "Never take card numbers; send a payment link instead" (spec §14.10).
- **Engine functions beyond the spec's list:** `engine_hold`, `engine_stop`, `engine_event_add`, `engine_fire_schedules`, `engine_contact_matches`, `engine_connection_restored`, `engine_closed_until`, `engine_claim_polls`, `engine_poll_done`, `message_begin`, `message_finish`; `engine_match_events` is the spec's `engine_claim_events`.
- **Private tables.** `automation_events`, `sms_suppressions`, `oauth_states` and `assignment_rotations` live in schema `private` (spec: "None" for users; the guards require every public table to have a select policy). `enrollment_events` partitions also live in `private`, with a default partition; the catalog guards now include partitioned tables; the engine role cannot update or delete history either.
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
- **AI.** A classify label becomes the tag `ai_<label>`, so branches use the existing segment grammar. The monthly AI cap defaults to $20 a client [A]. AI steps run only for clients with the AI add-on (FR68; Task 25 reads it from Stripe). Whether `fallbacks` can ride on `messages.parse` is a Verify first item.
- **Polling instead of webhooks** for CallRail and Housecall Pro if their webhooks cannot be authenticated without a key in the URL (spec §6 forbids that).
- **Retention.** `messages` older than 13 months are deleted; the timeline keeps the message id only and shows "Message older than 13 months".
- **Tick cadence** follows the pg_cron version (1.5+ → 30 seconds), checked at go-live.
- **Status-only clients** are found by pack key (`funding`, `credit-repair`), in one SQL function and one TypeScript list, each pinned by a test; a new lending or credit pack must be added to both. "Existing client" in F rule 14 is read as "the contact has a deal" [A].
- **A2P belongs to a provider** (`messaging_settings.a2p_provider`): an approval on GHL never opens Twilio or Telnyx, and the reverse. Where GHL's API cannot report a location's A2P status, an owner's audited confirmation stands in (Task 70).
- **GHL texting reuses the core GHL connection and Vault token** (`ghl_connections`, `ghl_token_<client id>`); its `connections` row holds no secret, so turning texting off never deletes the sync token. A contact on GHL do-not-disturb is suppressed in Trifecta too (`ghl_dnd`), and a contact missing from GHL is upserted and mapped in `sync_map`, the table the sync export already reads.
- **Credit repair, funding and payments:** never Stripe for either pack (`PY001` on the default and on the connection, and the card is hidden; EN3). While credit repair is on hold (EN7), every credit-repair invoice is refused (`PY002`), so workflow payment links, installments, recurring invoices and text-to-pay never bill credit repair; its resume brings the payable-charge link. A payment never moves a funding deal or changes its value (EF5). Status-only clients' invoices and payments follow F's money rule (EN10). The provider key is `authorize_net`, the spelling of `CREDIT_REPAIR_PROVIDERS` (made by Task 24 in `src/lib/funding/thresholds.ts`; the earlier `authorizenet` key is dropped; the file name stays).
- **F's seam:** a message whose template needs the document link stays a staff task, because F never stores the link token (see "Cross-plan items for a ruling"); the others are queued in `client_messages` and sent text-first through the gate. AI steps are off for status-only clients. The first live caller is "Send a status update" on funding deals (EN11).
- **Team & roles is consumed:** definers start with `require_client_access` or `require_client_admin`, so staff meet `CR007` (`ADMIN_ONLY`); owner and admin changes go to `audit_log` with ids only (outbound webhook URLs are never audited, as they can carry a secret path).
- **Pausing a client** keeps its runs and lets events start new ones; nothing runs until the pause is lifted, and every held step meets its gates again then (GHL drafts the workflows instead).
- **Round-robin counters** live in `private.assignment_rotations` and only grow; a lost apply leaves the split one step off, never a second assignment.
- **Lead scores** live outside `contacts` so the GHL export does not see a change; rules apply to new events only.
- **Several triggers (B1).** A definition holds 1–10 triggers with ids; `workflows.trigger_kinds` indexes them for matching; one event starts at most one run per workflow (the first matching trigger in order), and the run keeps `trigger_id`. A `manual` event names its workflow, so one click starts one workflow.
- **Branch conditions (B2)** are evaluated in TypeScript over loaded record facts (`matchesWhen`), not in SQL, because deal, appointment, invoice and run fields sit outside `contacts_in_segment`; trigger filters stay in SQL. An agreement test keeps the two in step on contact fields. A run whose subject is a contact reads the contact's most recently updated open deal, next booked or confirmed appointment and most recent open invoice [A].
- **Condition waits (B3)** re-check every 60 minutes [A] with quiet holds (no history row) and wake at once on any event for the contact; the team reply event comes from one-off messages only, since Gmail is send-only.
- **Bulk adds (B4)** are `manual` events with a `not_before` time, so batches, re-entry, loop guards and the send gate all reuse the normal start path; a selection is a snapshot of at most 10,000 contacts [A]; only owners and admins start one.
- **Deleted workflows (B9)** are kept 90 days (GHL's window) and restored Off with versions, folder and history; the purge keeps run history, which has no foreign key.
- **The stale clock (B10)** is `opportunities.stage_entered_at`, kept by a trigger members cannot bypass; each stage visit can fire once per threshold.
- **A/B split (B12)** hashes workflow, node and subject, so a path is sticky without storing an assignment.
- **Staff alert texts (B6)** go only to members who switched them on themselves, through Twilio or Telnyx (never GHL, never for status-only clients), past their own suppression, A2P and a daily cap; they are not customer messages, so they skip the consent gate and write no `messages` row.

- **Stored message bodies (EN4, EN14)** never keep a `/d/` or `/p/` link token or an SSN or card number: one trigger on `messages` redacts them (Task 5).
- **The stage clock (EN12)** belongs to the engine (Task 79); the pipelines upgrade consumes it.

## Cross-plan items for a ruling

All four are ruled: 1 → EN1 (the plan default), 2 → EN4 and EN14 (redaction, Task 5), 3 → EN2 (5 years with bodies), 4 → EN3 (Stripe blocked for funding too, Tasks 24 and 26).

1. **Document-link reminders need the link, and F never stores it.** F returns the `/d/<token>` link once and stores only its hash (F Task 13 test "the token is returned once and never sent to the database"), yet F's spec §7 wants `documents_missing` emailed at days 1, 3 and 7 and texted through GHL. Plan default (Task 72): those reminders stay staff tasks and no token is stored; the other templates are sent by the engine. Options for Renan: keep the default; or let the engine keep each link token in Supabase Vault until the link expires or is turned off (changes F's rule); or have each reminder mint a fresh link (needs an F change).
2. **Sent message bodies are kept** (`messages.body`). If a person ever puts a document link into an engine message, the token would sit in that body. Plan default: no engine template carries `{link}` (item 1), so nothing stores it; Renan may want a rule that message bodies never store a `/d/` token at all.
3. **Retention of texts for funding and credit clients.** The engine spec keeps message metadata 13 months (Decision 5); F's spec keeps "call and text records" 5 years (TSR 310.5). Plan default (Task 10): a status-only client's `messages` rows are kept 5 years, bodies included. Ruling needed on whether the bodies, or only the metadata, must stay that long.
4. **Stripe for funding clients.** F hides Stripe for credit repair only and says Stripe's stance on loan brokers was not researched; both businesses use Authorize.net by F decision 8. Plan default: `PY001` covers `credit-repair` only, as instructed; Renan may extend it to `funding`.

## Notes for the GHL parity pack (1a)

- Ruling 53 is used here and F's is 54 (or the next free number); the parity ledger's next ruling takes the number after F's.
- Team & roles (parity Tasks 19, 20, 24) is consumed, not changed: every engine table gets its `access.test.sql` rows in its own task, and `connect_invites` and `a2p_registrations` join `pg_temp.admin_only()`.
- When trash lands (parity Task 21), add `deleted_at is null` to `engine_match_events`, `engine_claim`, `engine_claim_client_messages`, `payment_record` and `agency_hq_summary`'s new CTEs, and end a trashed contact's runs (spec §11).
- GHL row A18: the bulk runs (parity Task 32) set `set_config('engine.bulk', 'on', true)` when "Do not start automations" is ticked (ticked by default), so the engine emits nothing for those writes (Task 6 test `a tag change made with engine.bulk on emits nothing`); the bulk run row records the choice and the bulk bar (parity Task 33) shows the checkbox.
- `agency_hq_summary` is re-created by Tasks 16, 24 and 60; each copies the previous body exactly.
- Filters v2 (parity Task 25) drops the 2-argument `contacts_in_segment`: re-create `enrollment_job_preview` and `enrollment_job_create` (Task 77) on the 3-argument form, and `branchWhenSchema` (Task 73) may then take `{ any }` contact filters as they are.
- The contact bulk bar (parity Task 33) gets "Add to workflow" by calling `enrollment_job_create` with `{ "ids": [...] }`; the deal bulk bar (parity Task 34) is where adding deals to a workflow in bulk lands (ROADMAP row 4c).
- When trash lands, Task 77's selection, Task 79's sweep and Task 73's `loadFacts` also add `deleted_at is null`.

## Self-review

- **Spec coverage:**
  - §2 scope → engine Tasks 1–10; gates Task 5 (+8, 28); connectors Tasks 11–12, 20–33; templates Tasks 17, 23, 26, 30, 33; AI seam Task 33; UI Tasks 13–16.
  - §3 model: definition, triggers, steps, waits, goals, re-entry → Tasks 1, 6, 9; versions and drafts → Tasks 4, 13; publish checks and placeholders → Task 2; limits → Task 1.
  - §4 execution: events → 6; tick and lease → 6, 9, 10; kick → 10, 11; idempotent steps → 7, 9; concurrency → 6, 7; errors and dead letters → 8, 9, 4; loop guards → 6, 7, 9; audit and retention → 3, 10.
  - §5 gates → 5, 8, 9, 28, 38; revocation → 28.
  - §6 connectors → 11, 12, 20–22, 25–29, 31; one error helper → 8.
  - §7 templates → 17 (speed to lead, agency), 23 (reminders, review, digest), 26 (invoice chaser, payment link), 25 (agency dunning), 30 (SMS paths), 29 (agency A2P).
  - §8 AI → 32, 33. §9 UI → 13–16, 21, 24, 32. §10 data → 3–7, 11, 22, 24. §11 security → Global Constraints, 10, 11, 12, 20, 21. §12 costs → Verify first in 27, 33, processor tasks. §13 tests → each task; demo → 19. §14 → "Decisions" and Tasks 6, 17, 23, 29. §15 decisions 1–12 → Tasks 4/13 (1), 33 (2), 5 (3, 11), 3/15 (4), 10 (5), 13 (6), 17 (7), 21 (8), 31 (9), 19 (10), "For Renan" (12).
  - Scope additions: E6–E10 → 45–66; the usefulness rule → "Connector value", each task's Used by and its test, the cut list; payment processors → 24, 26, 34–44, 54; GHL items → closed days 3/5/9/15, auto-save 13, describe-it 18, registry 1 (+ every connector), usability lines on every screen task; GHL payments match/beat → 24, 34–38 (surcharging reserved only); texting through the connected GHL account → 70, with gate 2a and the per-provider A2P rule in 5 and the inbound path shared through 28.
  - Amendments A5–A8 (2026-10-09): GHL texting → 5, 27, 28, 59, 70; status-only texts and F's copy rules → 1, 5, 8, 9, 33, 72; F's reminder seam → 72; Stripe hidden and charge-only billing for credit repair → 24, 26, 38, 41, 42; Team & roles consumed → Before Task 1, Global Constraints, 3, 4, 5, 11, 13, 15, 20, 29, 31, 69, 70, 72; every #4 parity row → "GHL parity rows owned by #4" (59 rows; H10, M27, O12, Q1 and Q9 not placed, and the C1–C5 build, E15's team, A18's checkbox and M20's PDF on the deal placed only in part, each with its reason); F's 5-year text retention → 10.
  - Amendments 2026-10-10: B1 several triggers → 1, 2, 3, 4, 5, 6, 13, 14, 17, 18; B2 branch conditions → 73 (+ 22, 24, 71 for their fields); B3 eight waits → 4, 6, 7, 74, 38 (team reply); B4 bulk adds → 3, 6, 77 (deals: ROADMAP 4c); B5 gallery → 80; B6 team alerts → 82 (+ 21); B7 settings → 1, 3, 6 (already), 74 (time zone), 81 (window, sender), ROADMAP 4c (mark as read); B8 history and logs → 10, 14, 77; B9 list → 3, 4, 78; B10 stale deals → 79; B11 math → 7, 76 (formatters not built); B12 split → 75; B13 other workflows → 7, 76; B14 webhooks → 11, 12 (custom requests: ROADMAP 4c). Each ruling's GHL claim keeps its URL or its "seen live" note.
  - Amendments 2026-10-10 (providers): PR1 → Global Constraints, connector rules, Connector value, For Renan; PR2 → 27; PR3 → 28; PR4 → 29; PR5 → 26; PR6 → 25; PR7 → 26 (used by 27, 58); PR8 → 58 (moved into E4); PR9 → 70; PR10 → 25, 33; PR11 → 83 (+ 51's table, lawyer question 1); PR12 → not built.
- **Step scan:** every test step names its tests and key assertions; every code step names files, signatures and values; no TBD. Connector tasks in Parts 1 and 2 share one stated step pattern instead of repeating it.
- **Names checked across tasks:** `parseDefinition(raw, mode)`, `publishErrors`, `PublishError`, `ActionSpec.fields`, `TriggerSpec.call`/`vars`, `actionSpec`, `triggerSpec`, `listActions`, `CONNECTOR_KEYS`, `CONNECTOR_CARDS`, `GOAL_EVENTS`, `renderText`, `PlaceholderContext`, `neededConnectors`, `workflowNeeds`, `ProviderError`, `classify`, `retryDelayMs`, `providerFetch`, `contentCheck`, `runEngine`, `EngineDeps`, `Providers`, `runStep`, `executorFor`, `kickEngine`, `liveProviders`, `verifyStandardWebhook`, `signStandardWebhook`, `mapPayload`, `PRESETS`, `safePost`, `isBlockedAddress`, `linkToken`, `readLinkToken`, `EmailSender`, `SmsSender`, `CalendarProvider`, `PaymentProvider`, `PaymentEvent`, `CAPABILITIES`, `EsignProvider`, `BookingEvent`, `applyBooking`, `FieldServiceEvent`, `applyFieldServiceEvent`, `runAiStep`; SQL `engine_*`, `send_gate`, `send_gate_preview`, `workflow_*`, `enrollment_*`, `webhook_endpoint_*`, `connection_secret_*`, `oauth_state_*`, `payment_record`, `payment_record_manual`, `payment_summary`, `message_begin`/`message_finish`, `sms_opt_out`/`sms_opt_in`, `a2p_status_set`, `enrollment_approve`, `ai_usage_add`. Added 2026-10-09: `ContentClass`, `content_class`, `STATUS_ONLY_PACKS`, `isStatusOnly`, `StepContext.statusOnly`, `CLIENT_COPY_CLAIM`, `handleInboundSms`, `ghlSmsSender`, `toProviderError`, `sendSms`, `paymentProvidersFor`, `INVITE_STARTERS`, `SUGGESTED_SCORING_RULES`, `ruleSentence`, `sendClientMessage`, `setClientPause`, `backfillBooks`, `replyToReview`; SQL `private.status_only_sms`, `a2p_provider`, `paused_reason`, `engine_pick_owner`, `connect_invite_*`, `ghl_a2p_confirm`, `client_message_queue`, `engine_claim_client_messages`, `client_message_done`, `apply_scoring`; codes `CR007` (Team & roles), `PY001`, `PY002`, `SMS_PROVIDER_NOT_ALLOWED`, `SMS_CONTENT_CLASS`, `SMS_NOT_A_CLIENT`, `GHL_DND`, `NO_ASSIGNEE`, `AI_PACK_EXCLUDED`, `CREDIT_REPAIR_CHARGE_ONLY`. `send_gate` and `send_gate_preview` gained `p_content_class`, and every caller (Tasks 7, 14, 38) passes it. Added 2026-10-10: `WorkflowTrigger`, `triggers`, `newTriggerId`, `LIMITS.triggers`, `ONE_SCHEDULE`, `trigger_kinds`, `trigger_id`, `started_by`, `job_id`, `not_before`, `startReason`, `findContactRuns`, `CONDITION_FIELDS`, `ConditionField`, `Condition`, `ConditionOp`, `BranchWhen`, `BRANCH_LIMITS`, `branchWhenSchema`, `ConditionFacts`, `matchesWhen`, `loadFacts`, `describeWhen`, `settings.timezone`, `settings.send_window`, `settings.sender`, `splitPath`, `splitCounts`, `calculate`, `CalcOp`, `parseListParams`, `filterWorkflows`, `needsAttention`, `ListParams`, `galleryFrom`, `describeDefinition`, `GalleryTemplate`, `addTemplate`, `previewBulkAdd`, `startBulkAdd`, `cancelBulkAdd`, `fromName`/`replyTo` on `EmailSender.send`, optional `messageId` on `SmsSender.send`; SQL `engine_next_fire`, `engine_hold(... p_quiet)`, effects `run_start` and `runs_exit`, `enrollment_job_preview`/`_create`/`_cancel`/`_status`, `workflow_delete`, `workflow_restore`, `private.purge_deleted_workflows`, `stage_entered_at`, `private.stale_deal_sweep`, `private.window_open_at`, `engine_window_open_at`, `notifications`, `notification_add`, `member_alert_sms_set`, `staff_sms_check`, `staff_sms_sent`; codes `WF005`, `WF006`, `WF007`, `UNKNOWN_FIELD`, `UNKNOWN_TRIGGER`, `SPLIT_TOTAL`, `CONDITION_WAIT`, `REMOVED_BY_WORKFLOW`, `TARGET_NOT_STARTABLE`, `CALC_DIVIDE_BY_ZERO`, `CALC_TYPE`, `SEND_WINDOW`, `ASSIGNED_NONE`, `STAFF_NOT_MEMBER`, `STAFF_SMS_OFF`, `STAFF_SMS_PROVIDER`, `STAFF_SMS_CAP`. The manual trigger's label is "Started from a contact" everywhere a screen names it. Added 2026-10-10 (providers): `connectTwilio(account_sid, auth_token)`, `checkTwilio`, `listTwilioNumbers`, `attachTwilioNumbers`, `findTwilioNumber`, `buyTwilioNumber`, `twilio_account_sid`, `phone_numbers`, `private.twilio_disconnected`, `connection_disconnect`, `disconnectProvider`, `billedBy`, `afterDisconnect`, `stripeAddon`, `client_billing.ai_addon`, `billing_from_stripe(..., p_ai_addon)`, `A2P_STEP_MODES`, `a2pFormSchema`, `prefillA2p`, `reviewA2p`, `A2P_CODES`, `A2P_FEES`, `markA2pStepDone`, `safeGet`, `connectResend`, `checkResendDomain`, `dmarcProblem`, `setEmailProvider`, `calls`, `call_record`, `call.missed`, `voiceAnswer`, `voicemailTwiml`, `setNumberVoice`, `saveNumberCalls`; codes `TWILIO_ACCOUNT_SUSPENDED`, `TWILIO_ACCOUNT_CLOSED`, `STRIPE_DEAUTHORIZED`, `RESEND_BOUNCED`, `AI_ADDON_NEEDED`.
- **Existing tests this plan changes on purpose:** `rls.test.sql` and `schema.test.sql` guards (Tasks 3, 5, 11, 22, 24 and every new table); `access.test.sql` (Team & roles; every task that adds a client table); `tests/unit/admin-client-guard.test.ts` (F's; Tasks 10, 11, 20, 36, 41, 69, 70); `tests/unit/funding/templates.test.ts` (F's; Task 72); `proxy-matcher.test.ts` (Tasks 10, 36, 41, 69); `design.spec.ts:303` and `:424` (Tasks 13, 15, 24, 32, 71); `agency_hq_summary.test.sql`, `hq_scale.test.sql`, `tests/unit/hq/*` (Tasks 16, 24, 60); `apply_pack.test.sql` and `tests/unit/packs/*` (Task 17 on); `demo-data.test.ts` (Task 19); `proposals` tests (Tasks 25, 52). Added 2026-10-10: `tests/unit/automation/{definition,publish-check,test-run,registry}.test.ts` (Tasks 73–76, 79, 81, 82), `tests/integration/engine.test.ts` (Tasks 75, 79), `tests/integration/engine-branches.test.ts` (Tasks 22, 24), `tests/unit/actions/workflows.test.ts` (Task 80), `tests/unit/connectors/gmail.test.ts` (Task 81), `tests/e2e/workflows.spec.ts` (Tasks 73–81), `tests/e2e/users.ts` (Tasks 77, 80), and the `rls`/`schema`/`access` guards (Tasks 77, 82).
- **Proportion:** the plan gives signatures, rules, values and tests; bodies are left to the implementers except the SQL step lists and gate order, whose order is the behaviour.

---

## Amendment 2026-10-13: Documents & Contracts replaces BoldSign (Rulings EN122, EN148–EN151)

# E-sign plan amendment (EN122, EN148–EN151), 2026-10-13

Docs-only amendment to `docs/superpowers/plans/2026-10-09-automation-engine.md`. Applies `esign-plan-review.md` (C1–C3, I1–I30, M1–M18). The briefs `task-84a/84b/85a/85b-brief.md` replace `task-84-brief.md` and `task-85-brief.md` (EN151).

## Tasks

### Task 84a: Documents & Contracts — signing core
Tables, service and user definers, the vault class `contract`, the PDF helpers (`textToPdf`, `checkPdf`, `stampSigned` built flat), the `/s/` random-token link (EN148) with copy mode, the public routes and the signer page (one-post signing without JavaScript).
Tests: pgTAP, unit, integration, and a signer e2e on a seeded request. Commit: `feat(signing): signing core: consent and sign by link, signed PDF with a certificate`.

### Task 84b: Documents & Contracts — staff side
Documents tab and sidebar link, the send form on deal and contact, the request page, the staff download through `vault_open` (EN149), the `document.*` triggers, reminders in the tick, `agency_contract_signed` installed Off, the delete-dialog line, audit labels.
No migration; the full staff e2e. Commit: `feat(signing): Documents tab, send for signature from a deal or contact, reminders and the document triggers`.

### Task 85a: Documents & Contracts — several signers in order, decline, void, in-person
Up to 10 signers signing one at a time (member countersigners included), each signer's name, method, time and drawn PNG kept for the final stamp, decline, void, paper for everyone, in-person signing with a recorded host.
`signing_create`/`signing_complete` dropped and re-created (no overloads); disclosure v2. Commit: `feat(signing): several signers in order, decline, void and in-person signing`.

### Task 85b: Documents & Contracts — fields on any PDF, templates and the Send for signature step
`signing_fields` and `signing_templates`, the keyboard-accessible field editor on `pdfjs-dist@6.3.289` (canvas only), prefill keys resolved in TS, rotation- and CropBox-aware stamping.
The workflow action `signing.send` through the service-role `signing_send_from_template` (review C2). Commit: `feat(signing): fields on any PDF, templates and the Send for signature step`.

## Build order

After calls (Task 83): **84a → 84b → 85a → 85b**, then payments (Task 24) and the rest of the order unchanged.

## Dropped tasks

- Task 52 (BoldSign e-signature): dropped (Ruling EN122, own e-sign).
- Task 64 (DocuSign and Dropbox Sign as e-sign provider options): dropped (Ruling EN150); Task 84b removes the `esign_provider` need.

## ROADMAP row 4d (add after row 4c in `docs/product/ROADMAP.md`)

| 4d | Documents & Contracts, later (automation plan, EN122 amendment): signing in parallel; a "Sign" button on proposals; payment inside the contract (Task 24's "Collect a deposit when signed" template); a Unicode font for names outside Windows-1252; a signer code by text, if the lawyer asks for it (lawyer line 5) | Later (ruled 2026-10-13) |

## Lawyer packet: e-sign lines (one question, EN122)

1. Do ESIGN/UETA (and NY ESRA) cover our clients' typical documents in every state they serve, and which types must they never send (beyond rows 14, 14b and 18)? (84a)
2. Does per-document consent with disclosure v1 and an on-page PDF view "reasonably demonstrate" access (§7001(c)(1)(C)(ii)), and the record of whether the PDF was opened? (84a)
3. Is an emailed download link (90 days [A]) plus an immediate download enough for §7001(e), or must the PDF be attached? (84a)
4. How long must signed contracts be kept, and may an owner dispose of one (now: kept until the client is deleted, with no dispose path; a client delete removes them after 30 days unless on legal hold)? (84a)
5. Is an email link alone enough attribution (UETA §9) for high-value contracts, or is a code by text needed? (84a)
6. May a funding client send contracts to its customers this way, and must F's `e_records` authorization be in force first? (84a)
7. May a business charge for paper copies (we say free)? (84a)
8. Which of our clients' documents need a notary or witness? (84a, review I29)
9. Is in-person signing on the business's device, with the member recorded as host, enough attribution (UETA §9) and consent for the signer? (85a)
10. May a business countersign through a workflow step that sends on its behalf, or must a person press Sign each time (today a person always signs; the step only sends)? (85b)

---

### Task 84a: Documents & Contracts — signing core

Added 2026-10-13 (Ruling EN122: "yes, own e-sign"; replaces the dropped BoldSign Task 52; split from Task 84 by Ruling EN151, applying `esign-plan-review.md`). Runs after Task 83; then 84b, 85a, 85b; then payments (24). GHL-PARITY row M20 (TAKE), core half: the tables and functions, the PDF helpers, the signer link, the public `/s/` routes and the signer page. Ours: no provider, no per-signature cost, the signed PDF and its certificate stay in the vault. Estimate [A]: 1.5–2 days. One signer per document; the staff screens are 84b; several signers, decline, void and in-person are 85a; fields and templates are 85b. Consumes no earlier e-sign brief.

**Renan first:** nothing to set up. The lawyer packet (end of brief) holds the open legal questions; the build ships with the safe defaults below.

**Product rule (M17):** no screen, email or PDF says "legally binding", "valid in court", "compliant", "ESIGN" or "UETA". A unit test greps the signing copy for those words.

**Verify first (done 2026-10-13, official sources; quotes under 15 words):**

| # | Fact | Source | Status | Build requirement it creates |
|---|------|--------|--------|------|
| 1 | A record or signature is not denied effect "solely because it is in electronic form" | 15 U.S.C. §7001(a); UETA §7 | VERIFIED | Signing is valid only with the rows below kept |
| 2 | E-signature = adopted "with the intent to sign the record" | §7006(5); UETA §2(8) | VERIFIED | The Sign button says "Sign and agree"; typed name or drawing is adopted by that press, recorded as an event |
| 3 | Consumer must have "affirmatively consented" and not withdrawn | §7001(c)(1)(A) | VERIFIED | A separate, unticked consent box before signing; `signing_complete` refuses without a `consented` event (SG003); the one-post `sign` records consent only with `consent=on` |
| 4 | Clear statement: paper option, right to withdraw and its "conditions, consequences … or fees" | §7001(c)(1)(B)(i) | VERIFIED | Disclosure items 1–2; "Ask for paper instead" on the page and in each email |
| 5 | Statement of whether consent covers one transaction or more | §7001(c)(1)(B)(ii) | VERIFIED | Disclosure item 3: "this document only"; consent is per document |
| 6 | Procedures to withdraw and "to update information needed to contact" | §7001(c)(1)(B)(iii) | VERIFIED | Disclosure item 4 names the business's reply address |
| 7 | How to get a paper copy and "whether any fee will be charged" | §7001(c)(1)(B)(iv) | VERIFIED | Disclosure item 5: free of charge [A] |
| 8 | Hardware and software statement before consent | §7001(c)(1)(C)(i) | VERIFIED | Disclosure item 6 |
| 9 | Consent given in a way that "reasonably demonstrates" access | §7001(c)(1)(C)(ii) | VERIFIED | The document is shown on the same page (below 768 px the page leads with "Open the document"); event `opened` records the first fetch before signing; the certificate states whether the signer opened it (I14) |
| 10 | Changed hardware/software needs re-notice; withdraw "without the imposition of any fees" | §7001(c)(1)(D) | VERIFIED | `DISCLOSURE_VERSION`; a new text = new version; consent is per document, so no old consent carries over |
| 11 | Missing consent alone does not void the contract | §7001(c)(3) | VERIFIED | Nothing extra; we still require consent |
| 12 | Retained record "accurately reflects" and "remains accessible" | §7001(d)(1); UETA §12(a) | VERIFIED | Signed PDF sealed in the vault, never edited, built flat (no script, form or attachment), SHA-256 kept and re-checked on every read |
| 13 | Record must be "capable of being retained and accurately reproduced" by all parties | §7001(e); UETA §8(a), (c) | VERIFIED | Signer downloads the signed PDF at once and for 90 days [A] from the same link in copy mode (I4); no print or save blocking; the completion email gives the file's SHA-256 |
| 14 | Excluded: wills/trusts, family law, most UCC, court papers, utility shutoff, default/foreclosure/eviction notices, insurance cancellation, recalls, hazmat papers | §7003(a), (b); UETA §3(b) | VERIFIED | A send-time tick confirming the document is none of these (SG006) |
| 14b | Notarization or acknowledgment needs the notary's own electronic signature | §7001(g) | VERIFY FIRST (the implementer quotes §7001(g) from uscode.house.gov, under 15 words, before building on it) | The exclusion tick adds "needs a notary or witness"; `EXCLUDED_KINDS` gains it (I29) |
| 15 | UETA applies only between parties who "agreed to conduct transactions by electronic means" | UETA §5(b) | VERIFIED | Covered by the consent row (3) |
| 16 | Attribution "may be shown in any manner", including a security procedure | UETA §9(a) | VERIFIED | Events keep time, IP, user agent, the email the link went to; the link is single-signer and expiring |
| 17 | New York ESRA: e-signature has "the same validity and effect" as by hand | N.Y. State Tech. Law §304(2) | VERIFIED | No NY-specific branch |
| 18 | ESRA excludes death/incompetence documents (wills, trusts, POAs) and negotiable instruments | N.Y. State Tech. Law §307 | VERIFIED | Same tick as row 14, with "power of attorney" and "negotiable instrument" added |
| 19 | Which states enacted UETA (New York is not one) | uniformlaws.org | NOT FOUND (no list on the act page) | Nothing built on it; lawyer line 1 |

**Used by:** Task 84b (Documents tab, send form, request page, staff download, catalog triggers, reminders in the tick, the overlay template); Task 85a (several signers, decline, void, in-person); Task 85b (fields, templates, the engine step). The SQL here emits `document.sent`, `document.viewed` and `document.signed` through `private.engine_emit`; 84b adds them to the catalog so workflows can choose them.

**Files:**
- Create: `supabase/migrations/<stamp>_signing.sql`, `supabase/tests/signing.test.sql`, `src/lib/signing/{disclosure,pdf}.ts` (pure), `src/lib/signing/{link,store,mail}.ts` (`server-only`), `src/lib/actions/signing.ts`, `"src/app/(public)/s/[token]/page.tsx"`, `"src/app/(public)/s/[token]/{document,view,consent,sign,paper}/route.ts"`, `src/components/signature-pad.tsx`, `tests/unit/signing/{disclosure,pdf,copy}.test.ts`, `tests/integration/signing.test.ts`, `tests/e2e/signing-signer.spec.ts`
- Modify: `package.json` (`@pdfme/pdf-lib` `--save-exact`), `next.config.ts` (the `/s/` header sets, I1), `src/proxy.ts` (exclude `s/`), `src/lib/vault/files.ts` (class `contract`, label "Contract"), `src/lib/vault/link.ts` (`smallBody` max argument, M1), `src/lib/automation/redact.ts` and `private.redact_text` (newest body, `20261012201958_email_and_alerts.sql`, EF17), `src/lib/actions/common.ts` (`CODE_MESSAGES` SG001–SG007), `tests/unit/admin-client-guard.test.ts` (ALLOWED: `src/app/(public)/s/**`, `src/lib/signing/**`, `src/lib/actions/signing.ts`; ruling 53), `tests/unit/automation/redact.test.ts`, `tests/e2e/users.ts` (`seedSigningRequest`), `supabase/tests/{rls,schema,access,vault,client_trash}.test.sql`, `src/lib/database.types.ts`

**PDF library:** none installed. `@pdfme/pdf-lib@6.2.1` (MIT; published 2026-09-26; 2,195,857 B unpacked; single maintainer; deps pako, color, @pdf-lib/upng, @pdf-lib/standard-fonts, node-html-better-parser (MIT); 6.2.2–6.2.4 (2026-09-29 to 10-06) are newer than two weeks or borderline. Read their changelog for fixes; GHSA-vrqm-gvq7-rrwh (FlateDecode bomb, ≤ 5.5.9) is fixed in 6.2.1 (M6)): the maintained fork of `pdf-lib` (same `PDFDocument.load`/`create`/`copyPages`/`embedPng`/`drawText` API; upstream's last release is 1.17.1 of 2021-11-06, with no fix for the FlateDecode bomb). `pdfkit` cannot edit an existing PDF. Standard Helvetica/Times only. `// ponytail: winAnsi() prints "?" for characters outside Windows-1252 (the events keep the exact text); embed a Unicode font with fontkit when a client needs it.`

**Interfaces:**
- SQL (`<stamp>_signing.sql`; client conventions; composite `(client_id, id)` FKs, each indexed, EF28):
  - `vault_documents`: class check gains `'contract'`; source check gains `'signing'`. Retention: `vault_retain_until` returns null for `contract` (no change: its `case` has no `else`, M16), so a contract is kept until the client is deleted (no dispose path; lawyer line 4 decides whether an owner may dispose of one) (I9).
  - `public.signing_requests`: `contact_id` (FK set null), `opportunity_id` (FK set null), `title text check (char_length(btrim(title)) between 1 and 200 and title !~ '[[:cntrl:]]')` (M12), `source text check (source in ('upload','text'))`, `original_document_id bigint not null` (FK `vault_documents`), `original_sha256 bytea not null check (octet_length(original_sha256) = 32)`, `page_count int check (page_count between 1 and 100)` [A], `signed_document_id bigint` (FK), `signed_sha256 bytea`, `status text check (status in ('sent','viewed','signed','paper_requested','expired'))` (the request's status follows its signer; a `consented` signer shows the request as `viewed`, M3), `remind_every_days int not null default 3 check (remind_every_days between 0 and 14)` [A] (0 = off), `sent_by uuid`, `sent_at`, `signed_at`. Select: `client_id = any (array(select private.accessible_client_ids()))`; no member writes.
  - `public.signing_signers` (one per request here; Task 85a lifts it): `request_id` FK cascade, `position smallint not null default 1 check (position = 1)`, `name text` (≤200, `!~ '[[:cntrl:]]'`), `email text` (≤320), `token_hash bytea unique not null check (octet_length(token_hash) = 32)` (as `document_links`: the SHA-256 of a 256-bit token is not a credential; members may read it through the table grant, I12), `expires_at timestamptz not null`, `status text check (status in ('sent','viewed','consented','signed','paper_requested','expired'))`, `signed_name text check (char_length(btrim(signed_name)) between 1 and 200 and signed_name !~ '[[:cntrl:]]')`, `method text check (method in ('typed','drawn'))`, `signed_at timestamptz` (I3), `last_reminded_at`, `reminders_sent int not null default 0`. Members select through RLS (read-only grant branch, EF11).
  - `public.signing_events`: append-only for every role (no update/delete grant, service role included); `signer_id`, `kind text check (kind in ('sent','email_sent','email_blocked','viewed','opened','consented','signed','reminded','paper_requested','expired','downloaded','tamper_detected'))` (`opened` = the first fetch of `/document` before signing, deduplicated per hour, I14), `at timestamptz default now()`, `ip text` (≤100, first `x-forwarded-for` entry), `user_agent text` (≤400), `email text` (≤320, the address the link went to), `detail jsonb` (codes, versions, method, hex hashes only; ≤2 KB).
  - User definer `public.signing_create(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_title text, p_source text, p_document_id bigint, p_original_sha256 bytea, p_page_count int, p_token_hash bytea, p_expires_at timestamptz, p_remind_every_days int, p_not_excluded boolean) returns bigint`: `require_client_access` (assigned staff may send; S0 gets 42501), aal2; SG001 contact has no email; SG002 document is not this client's stored `contract`; SG006 `p_not_excluded` false; deal must be the contact's (22023, mapped to "Choose one of this contact's deals.", M4); 22023 unless `p_expires_at` is between `now() + interval '1 day'` and `now() + interval '60 days 1 hour'`; the signer's name and email are read from the contact inside the function, never passed (I15). Writes request, signer, `sent` event, timeline activity `system` `{"signing_id": n, "event": "sent"}`, audit `signing.sent` (ids only). It does not emit `document.sent` (see `signing_message_finish`, M2).
  - Service-role definers (EF12; revoke from public, anon, authenticated; grant service_role):
    - `signing_viewed(p_client_id, p_signer_id, p_ip, p_user_agent)` (first view: status, event, timeline, emits `document.viewed`).
    - `signing_consent(p_client_id, p_signer_id, p_disclosure_version int, p_disclosure_sha256 bytea, p_ip, p_user_agent)`.
    - `signing_document_begin(p_client_id, p_signer_id, p_size int, p_wrapped_key bytea, p_kek_version text) returns table (id bigint, storage_path text)` (pending `contract`, source `signing`).
    - `signing_complete(p_client_id, p_signer_id, p_method text /* 'typed'|'drawn' */, p_signed_name text, p_signed_document_id bigint, p_signed_sha256 bytea, p_ip, p_user_agent)`: locks the signer row `for update` and refuses a second completion (SG005, M9); SG003 no consent; SG005 not open or expired; stores `signed_name`, `method`, `signed_at` on the signer; marks the document stored; `signed` event; sets the signer's `expires_at = now() + interval '90 days'` [A] (copy mode, I4); emits `document.signed`; `notification_add` to `sent_by` if they still reach the client, engine key `signing:<id>:signed`; audit `signing.signed`, actor null.
    - `signing_paper_requested(p_client_id, p_signer_id, p_ip, p_user_agent)` (stops reminders, kills the link, alerts the sender).
    - `signing_document_key(p_client_id, p_document_id, p_actor uuid) returns table (storage_path, wrapped_key, kek_version)`: only a `contract` of `p_client_id` that is a document of a signing request, or is stored, has `source = 'staff'`, was uploaded by `p_actor` in the last 24 hours [A] and is on no request yet; writes a `vault_access_log` row each call (C1).
    - `signing_message_begin(p_client_id, p_signer_id, p_kind text /* signing_request|signing_reminder|signing_done */, p_subject, p_body) returns jsonb` (`private.send_gate(..., 'email', 'transactional', ...)`; on ok a `messages` row `sending` whose body the EN14 trigger redacts; a hold (CLOSED_DAY, ZONE_NEEDED, GATE_ERROR) or a block writes `email_blocked` with the code, M2).
    - `signing_message_finish(p_client_id, p_message_id, p_provider_id text, p_error_code text)` (writes `email_sent`; `document.sent` is emitted on the signer's first `email_sent`, M2).
    - `signing_due_reminders(p_limit int) returns table (client_id bigint, signer_id bigint)` (cross-client due rows, ruling 53; skips Deleted clients; `for update skip locked`; due when `coalesce(last_reminded_at, sent_at) + days <= now()`, fewer than 3 [A], not expired, not signed or paper; a signer whose request email was held (no `email_sent` yet) is due on the next sweep, M2; sets `last_reminded_at` on claim, so at most once). Its caller (the tick) is Task 84b.
  - Cron `signing-expire` `'17 * * * *'`: open signers (`sent`, `viewed`, `consented`) past `expires_at` → `expired`, event, timeline; touches only open statuses (I4); skips clients in Deleted (M5, EN100).
  - Delete client (EN100–EN102, EN104): links of a Deleted client resolve to nothing and reminders skip it; `client_restore` (copy from `20261012194253_client_trash_grants.sql`, M13) sets open signers' `last_reminded_at = now()`, so no reminder lands for time spent in Deleted; the purge deletes the client's contracts after 30 days unless one is on legal hold (55000 keeps the client, kept_reason as today). The delete-dialog line is Task 84b.
- TS:
  - `disclosure.ts`: `DISCLOSURE_VERSION = 1`; `disclosureText(business: { name: string; replyTo: string }): string[]` (6 items: paper copy available; withdraw any time before signing with "Ask for paper instead", no fee, the business then sends paper and this link stops; covers this document only; to withdraw or change your email, reply to <replyTo>; a paper copy of the signed document is free on request; you need a device with a current browser, this email address, and a way to open and save PDF files); `disclosureSha256(lines): string`; `CONSENT_LINE = "I agree to use electronic records and signatures for this document, and I could open and read it above."`; `EXCLUDED_KINDS: string[]` (rows 14, 14b, 18: adds "power of attorney", "negotiable instrument", "needs a notary or witness").
  - `pdf.ts`:
    - `winAnsi(text: string): string` replaces every character the standard font cannot encode with "?" before any `drawText` (I7).
    - `textToPdf(title: string, body: string, business: string): Promise<Uint8Array>` (wraps, pages).
    - `checkPdf(bytes): Promise<{ pages: number } | { error: "SG007" }>`: not a PDF, encrypted, unreadable, an XFA form, over 10 MB [A] or over 100 pages (I8). Load with `{ updateMetadata: false, throwOnInvalidObject: true }`.
    - `stampSigned(input: { original: Uint8Array; title: string; business: string; signer: { name: string; email: string }; method: "typed" | "drawn"; png?: Uint8Array; signedAt: Date; timeZone: string; originalSha256: string; opened: boolean; events: CertificateEvent[]; requestRef: string }): Promise<Uint8Array>`: builds a new document (`PDFDocument.create()` + `copyPages`) after `getForm().flatten()`, so no catalog script, form, XFA or attachment survives (I8); the original pages, each with an 8 pt footer "Signed electronically · Ref <id>", + a signature page + a certificate page (title, ref, pages, original SHA-256, business, signer, consent version and its hash, whether the signer opened the document before signing (I14), method, the first 50 events [A] with UTC and local time, IP, user agent cut to 120 chars, then "and N more, kept with the request" (I5)).
    - `textToPdf` and `stampSigned` set Title to the document title, Producer and Creator to the business name, and Keywords/Subject empty (I6).
  - `link.ts`: `signingLinkPath(token) = /s/<token>`; `resolveSigningLink(admin, token)` and `signingRoute(...)` copied from `resolveDocumentLink`/`linkRoute` (token via `isLinkToken`/`tokenHash`/`newLinkToken` of `src/lib/proposals/token.ts`: 32 random bytes, only the SHA-256 stored; dead = unknown = expired; Deleted clients excluded). Not an HMAC token: Ruling EN148 records this exception to Global Constraint §11, as `/d/` and `/p/`, so expiry, paper request, re-send and Task 85a's void can kill it. On signing, `expires_at = now() + interval '90 days'` [A]. A signed link resolves in "copy" mode: `document` serves the signed copy, and `view`, `consent`, `sign` and `paper` answer SG005. The expire cron touches only open statuses (I4).
  - `vault/link.ts`: `smallBody(request, max = LINK_MAX_BODY_BYTES)` (digits up to 7) (M1).
  - `redact.ts` and `private.redact_text`: `/s/<43 chars>` → "[signing link]" (both forms, as `/d/`).
  - `store.ts`: `readSealed(db, admin, docId, actor): Promise<Uint8Array>` (through `signing_document_key`); `sha256Hex(bytes)`; `storeSigned(...)` (`newWrappedKey` → `signing_document_begin` → `seal(documentContext(id, "contract"))` → upload).
  - `mail.ts`: `sendSigningRequest`, `sendSigningReminder`, `sendSigningDone` (each `signing_message_begin` → provider → `signing_message_finish`; `emailSenderFor`). Plain text, or HTML with every value escaped (M12). Each email carries "Ask for paper instead". The completion email links the signed copy (the same `/s/` link in copy mode, 90 days [A]) and gives the signed copy's SHA-256 (M11).
  - Actions (`signing.ts`, zod, actor from session, `dbFailure`):
    - `sendForSignature(input: { client_id: number; contact_id: number; opportunity_id: number | null; title: string; source: "upload" | "text"; document_id?: number; body?: string /* 1–50,000 */; expires_in_days: number /* 1–60, default 30 [A] */; remind_every_days: number; not_excluded: boolean })`: no email provider → "Connect an email account first"; status-only clients: `clientCopyProblem(title)`; title and body refuse control characters (M12); text → `textToPdf` stored through the vault's own upload path; upload → the vault upload already done, then `signing_document_key(client, document_id, actor)` → `readSealed` → `checkPdf` + hash; the action never returns the bytes (C1); then `signing_create`, then the request email.
    - `sendSigningAgain({ client_id, request_id })`: new token, old one dead; uses the contact's current email (SG001 if none) and stores it on the signer; event `sent` with that address (M10); audit `signing.link_renewed`. Its button is Task 84b.
  - Public routes (no-store, `X-Robots-Tag: noindex`, body limits: 4 KB, `sign` 300 KB [A] through `smallBody(request, 300_000)`): `GET /s/[token]` page; `GET /s/[token]/document` (original before signing, recording `opened` once per hour; signed copy after, re-hashed, mismatch → 409 "This file has changed since it was signed. Contact <business>." + `tamper_detected` + audit `signing.tamper_detected`; `downloaded` is recorded at most once per signer per hour [A], I5); `POST view|consent|sign|paper`. `view` stays POST-only, so link scanners that GET the page record nothing (I2).
    - `sign` accepts one form post with `consent=on`, `name` and `method`. It records `viewed` (if missing) and `consented` (if missing, needs `consent=on`, else SG003), then signs, in one request. A form post gets `303` to `/s/<token>?done=signed`; a `fetch` gets JSON (I2). Order: resolve the link (status open, consent present or in the post) → read the body → re-hash the original (SG004 on mismatch), validate the PNG (magic bytes, ≤1200×400), stamp, store → `signing_complete`, which locks the signer row `for update` and refuses a second completion (SG005) (M9) → email the signed-copy link.
    - `sign` and `document` set `maxDuration` (I8).
  - Headers (`next.config.ts`, I1): apply `PRIVATE_LINK` (noindex, no-referrer, no-store, `frame-ancestors 'none'`, `X-Frame-Options: DENY`) to `/s/:token` and `/s/:token/(view|consent|sign|paper|decline)`. Give `/s/:token/document` the same headers except `frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`, plus `X-Content-Type-Options: nosniff`, `Content-Type: application/pdf` and `Content-Disposition: inline; filename="document.pdf"`.
  - Codes: SG001 "This contact has no email address." SG002 "Choose a PDF saved as a contract for this client." SG003 "Tick the box to agree to sign electronically first." SG004 "This document changed after it was sent. Ask the sender for a new link." SG005 "This document can no longer be signed." SG006 "Confirm the document is not one that cannot be signed electronically." SG007 "Use a PDF of 100 pages or fewer, under 10 MB, that is not password-protected."
- Screens: signer page: business name, title, the document (`<iframe title>` plus "Open the document" link; below 768 px the page leads with "Open the document" (a button-sized link), I14), the six disclosure items, the consent box, "Type your name" (default) or "Draw instead", "Sign and agree", "Ask for paper instead"; after signing (`?done=signed` and copy mode) "Download signed copy" and the SHA-256. Typed signing works without JavaScript (one form post, I2).
- **Usability acceptance:** the signer needs no account and signs in three actions (tick, type, Sign), with or without JavaScript; the signed copy downloads at once and from the email for 90 days; the signer page works at 375 px, keyboard only (drawing has the typed alternative, WCAG 2.5.7), one h1, status messages in a live region, AA contrast. (The staff half of the acceptance is Task 84b.)

- [ ] **Step 1: Write the failing tests.**
  - pgTAP `signing.test.sql` (guard block; clients A, B; M, S on A, S0, O, D): `a member who reaches the client sends a document`; `unassigned staff cannot send (42501)`; `a contact without an email is refused (SG001)`; `another client's document is refused (SG002)`; `a deal of another contact is refused (22023)`; `sending needs the exclusions tick (SG006)`; `a link longer than 60 days is refused`; `members read only their clients' requests`; `signing_events is append-only for every role`; `signing without consent is refused (SG003)`; `a signed or expired signer cannot sign (SG005)`; `two signing_complete calls for one signer: the second gets SG005`; `signing keeps the signer's name, method and time`; `signing moves the link to copy mode for 90 days`; `the first view emits document.viewed once`; `document.sent fires on the first email_sent, not at create`; `a held request email writes email_blocked with its code`; `signing emits document.signed once with the deal as subject`; `a due reminder is claimed once and at most three are sent`; `a held signer is due on the next sweep`; `reminders skip a client in Deleted and count from a Restore`; `the expire job marks overdue signers expired and skips Deleted clients`; `each key read writes a vault access row`; `the key read refuses another member's upload and a non-contract document`; `the key read refuses a document of no signing request`; `private.redact_text masks a signing link`; `audit rows hold ids only`; `service functions are refused to anon and authenticated`; `a contract has no retention date`.
  - `client_trash.test.sql`: a line `the signing-expire job skips a Deleted client` (M5).
  - Unit: `disclosure.test.ts` `the disclosure covers paper, withdrawal and its fee, scope, how to withdraw and update the email, paper copy fee, and what you need`, `changing the text needs a new version`, `the exclusions list names a notary or witness`; `pdf.test.ts` `the signed PDF keeps every original page and adds a signature page and a certificate`, `the certificate prints the original SHA-256, whether the document was opened, and the first 50 events`, `an encrypted, XFA, broken or over-10-MB PDF is refused (SG007)`, `text becomes a wrapped, paged PDF`, `the signed PDF's metadata names no tool`, `a typed name with non-Latin letters signs; the PDF shows ? and the event keeps the exact text`, `a PDF with a fill-in form and a script is signed flat, with no script`; `copy.test.ts` `no signing copy promises legal effect` (M17); `redact.test.ts` `a signing link is redacted`.
  - Integration `signing.test.ts` (fake email): `sending emails one link and the stored message has no token`, `a staff upload is checked and hashed before sending and the bytes never leave the action`, `view, consent and sign store a signed PDF whose hash matches and start Document signed`, `a no-JS form post with consent signs in one request`, `a changed original is refused at signing (SG004)`, `a tampered signed file is refused on download and audited`, `downloads record one event per hour`, `sending again kills the old link`, `Send again uses the contact's current email and records it`, `asking for paper stops reminders and alerts the sender`, `a link of a Deleted client is not found`.
  - E2E `signing-signer.spec.ts` (the request is made by `seedSigningRequest(clientId, pdf)` in `tests/e2e/users.ts`: service role, as `seedDocumentLink` does, sealing the PDF with `seal` as `vault.spec.ts` and `document-link.spec.ts` do, and writing the rows `signing_create` writes; returns the token): `the contact signs with a typed name without JavaScript`, `a drawn signature signs and the signer downloads the copy`, `the signing page works at 375 px, leads with Open the document, and passes axe`, `the signer page and the document carry their header sets` (I1).
- [ ] **Step 2: Guards:** `signing_requests`, `signing_signers`, `signing_events` → verbs `'SELECT'`, the read-only grant branch (EF11), fixture rows in `rls.test.sql`, rows for A, B, C in `access.test.sql`; `vault.test.sql` class list.
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`, the unit files, `npm run test:int -- tests/integration/signing.test.ts`, `npx playwright test tests/e2e/signing-signer.spec.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the Interfaces; record row 14b's quote.
- [ ] **Step 5: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`, and `npm run demo:seed`. Expected: PASS.
- [ ] **Step 6: Commit** the task's files by path, then `git commit -m "feat(signing): signing core: consent and sign by link, signed PDF with a certificate"`.

**Lawyer packet (one question with these lines, EN122; lines 9–10 are in 85a and 85b):** 1. Do ESIGN/UETA (and NY ESRA) cover our clients' typical documents in every state they serve, and which types must they never send (beyond rows 14, 14b and 18)? 2. Does per-document consent with disclosure v1 and an on-page PDF view "reasonably demonstrate" access (§7001(c)(1)(C)(ii)), and the record of whether the PDF was opened? 3. Is an emailed download link (90 days [A]) plus an immediate download enough for §7001(e), or must the PDF be attached? 4. How long must signed contracts be kept, and may an owner dispose of one (now: kept until the client is deleted, with no dispose path; a client delete removes them after 30 days unless on legal hold)? 5. Is an email link alone enough attribution (UETA §9) for high-value contracts, or is a code by text needed? 6. May a funding client send contracts to its customers this way, and must F's `e_records` authorization be in force first? 7. May a business charge for paper copies (we say free)? 8. Which of our clients' documents need a notary or witness?

---

### Task 84b: Documents & Contracts — staff side

Added 2026-10-13 (Ruling EN122; split from Task 84 by Ruling EN151, applying `esign-plan-review.md`). Runs right after Task 84a; then 85a, 85b; then payments (24). GHL-PARITY row M20 (TAKE), staff half: send a document from a deal or contact, see its status and events, open the signed copy, triggers when sent, viewed or signed, reminders. Estimate [A]: 1 day. No migration.

**Consumes (Task 84a):** tables `signing_requests`, `signing_signers`, `signing_events`; `signing_create`, `signing_due_reminders`, `signing_document_key`, `signing_message_begin`/`finish`; the timeline activity `system` `{"signing_id", "event"}`; actions `sendForSignature`, `sendSigningAgain`; `mail.ts` (`sendSigningReminder`); `store.ts` (`readSealed`, `sha256Hex`); codes SG001–SG007; audit actions `signing.sent`, `signing.signed`, `signing.link_renewed`, `signing.tamper_detected`; the emitted events `document.sent`, `document.viewed`, `document.signed`; the product rule (M17).

**Renan first:** nothing. Lawyer lines 1–8 are in Task 84a; lines 4 (retention) and 8 (notary) bear on this brief's delete-dialog line and exclusions tick.

**Verify first (rows carried from Task 84a; no new source):**

| # | Fact | Source | Status | Build requirement it creates here |
|---|------|--------|--------|------|
| 12 | Retained record "accurately reflects" and "remains accessible" | §7001(d)(1); UETA §12(a) | VERIFIED (84a) | The staff download re-hashes the signed copy; a mismatch is refused (409) and audited |
| 14, 14b, 18 | Excluded documents; notarization needs a notary's e-signature | §7003; §7001(g); N.Y. State Tech. Law §307 | VERIFIED / VERIFY FIRST (84a) | The send form's exclusions tick lists `EXCLUDED_KINDS` in words, unticked |

**Used by:** members on the deal, the contact and the Documents tab; workflows (`document.sent`, `document.viewed`, `document.signed`); the agency overlay's Contract out stage (`agency_contract_signed`); Tasks 85a and 85b extend the send form and the request page. Plan Task 64 (DocuSign and Dropbox Sign as e-sign providers) is dropped with Task 52 (Ruling EN150), so the `esign_provider` need goes (I16).

**Files:**
- Create: `"src/app/(app)/clients/[clientId]/documents/page.tsx"`, `"src/app/(app)/clients/[clientId]/documents/[requestId]/page.tsx"`, `"src/app/(app)/clients/[clientId]/documents/[requestId]/signed/route.ts"`, `src/components/{send-for-signature-form,signing-events}.tsx`, `tests/integration/signing-staff.test.ts`, `tests/e2e/signing.spec.ts`
- Modify (I11): `src/components/app-sidebar.tsx` (the Documents link) and `tests/e2e/design.spec.ts:444` (Workspace link count 5 → 6); `src/lib/automation/{catalog,describe,run,needs,load}.ts` (triggers; reminders per tick; drop the unused `esign_provider` need); `src/lib/automation/registry.ts` (the `Needs` type holds `esign_provider`) and `tests/unit/automation/needs.test.ts:117`; `tests/unit/admin-client-guard.test.ts` (ALLOWED: the `signed` route; `ENGINE_DIRECT_CALLS`: `src/lib/automation/run.ts: rpc signing_due_reminders`, the cross-client claim; ruling 53); `src/components/client-list.tsx` (the delete dialog's "N signed documents…" line); `src/lib/audit/labels.ts` (labels for `signing.*`); `src/components/contact-sections.tsx` (timeline); `"src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx"` and `"src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx"` (the "Send for signature" button and the deal's signing status); `packs/overlays/ai-agency.json`; `tests/unit/packs/content.test.ts`; `tests/unit/signing/copy.test.ts` (adds the staff screens to the grep)

**Interfaces:**
- Screens (server components read `signing_requests`, `signing_signers` and `signing_events` through RLS with the user's client):
  - Documents tab per client (sidebar link "Documents"): list of title, contact, status in words, sent, signed; filter by status. A request whose request email was held or blocked shows "Not sent yet: <reason in words>" with "Send again" (M2).
  - "Send for signature" (`send-for-signature-form.tsx`, on the deal and the contact; the deal and contact are preset): contact, deal, title, "Choose a saved contract" / "Upload a PDF" (vault upload, class `contract`) / "Write the text", expires in (1–60 days, default 30 [A]), reminders (every 0–14 days, default 3 [A]; 0 = off), the exclusions tick (unticked, `EXCLUDED_KINDS` in words). Calls `sendForSignature`. Errors shown by code message; status in a live region.
  - Request page (`documents/[requestId]`): events with time, IP, device (`signing-events.tsx`); the signed copy's SHA-256 (M11); "Send again" (`sendSigningAgain`); "Download signed copy" for owners, admins and staff with the vault grant; other staff see "Ask an owner for the signed copy" (Ruling EN149, I10).
  - Contact timeline (`contact-sections.tsx`): the `system` activity `{"signing_id", "event"}` reads "Document sent for signature: <title>" (and viewed, signed, paper, expired) with a link to the request page.
- Staff download `GET /clients/[clientId]/documents/[requestId]/signed` (Ruling EN149): `vault_open` (owners, admins and staff with the vault grant; fresh MFA within 5 minutes; reason 'review'), re-hash against `signed_sha256`, mismatch → 409 "This file has changed since it was signed." + `tamper_detected` + audit `signing.tamper_detected`; stream with `Cache-Control: no-store`, `Content-Disposition: attachment`.
- Triggers (`catalog.ts`, `describe.ts`, `load.ts`; `connector: "core"`, `subjects: ["contact","opportunity"]`, subject = the deal if any): `document.sent` "Document sent for signature", `document.viewed` "Document opened", `document.signed` "Document signed"; external id `signing:<signer>:<event>`.
- Needs: `esign_provider` leaves the `Needs` type (`registry.ts`) and `needs.ts`; `needs.test.ts:117` updated (I11, I16).
- Reminders per tick (`run.ts`): `signing_due_reminders(p_limit)` with the service client (listed in `ENGINE_DIRECT_CALLS`), then `sendSigningReminder` per row through `scopedDb`; increments `reminders_sent`, event `reminded`. A held request email is retried the same way (Task 84a, M2).
- Overlay (`packs/overlays/ai-agency.json`, I30): `agency_contract_signed` (installed Off, Task 17): trigger `document.signed` → `move_stage` `{ pipeline_key: 'sales', stage_key: 'won' }`.
- Delete dialog (`client-list.tsx`): "N signed documents will be deleted after 30 days. Download them first, or put one on legal hold." (count of the client's `signed` requests; hidden when 0).
- Audit labels (`labels.ts`): `signing.sent` "Sent a document for signature", `signing.signed` "Document signed", `signing.link_renewed` "Sent a signing link again", `signing.tamper_detected` "Signed file failed its check".
- **Usability acceptance:** from a deal, a member sends a saved PDF in one form and one click; the deal shows "Signed" within a tick; the signed copy opens from the deal for owners, admins and staff with the vault grant (fresh MFA, reason 'review'); other staff see "Ask an owner for the signed copy" (EN149, I10); a request that was not emailed says so in words with Send again; every screen works at 375 px, keyboard only, one h1, status messages in a live region, AA contrast.

- [ ] **Step 1: Write the failing tests.**
  - Unit: `content.test.ts` `agency_contract_signed moves to sales/won and installs Off`; `needs.test.ts` `no workflow needs an e-sign provider`; `copy.test.ts` (extended) `no staff signing screen promises legal effect`.
  - Integration `signing-staff.test.ts` (fake email): `reminders every 3 days, at most 3, none after signing`, `a held request email is retried on the next tick`, `the staff download re-hashes and refuses a tampered copy (409, audited)`, `document.signed starts a workflow that moves the deal to won`.
  - E2E `signing.spec.ts`: `an owner sends a PDF from a deal and the contact signs with a typed name`, `the deal shows Signed within a tick and the owner opens the signed copy with fresh MFA`, `staff without the vault grant see the status but not the copy`, `staff not assigned to the client cannot see its documents`, `a request that was not emailed shows Not sent yet with Send again`, `the Documents tab, send form and request page pass axe at 375 px`; `design.spec.ts` link count 6.
- [ ] **Step 2: Guards:** `admin-client-guard.test.ts` ALLOWED and `ENGINE_DIRECT_CALLS` lines as above (no new tables).
- [ ] **Step 3: Run** the unit files, `npm run test:int -- tests/integration/signing-staff.test.ts`, `npx playwright test tests/e2e/signing.spec.ts tests/e2e/design.spec.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the Interfaces; re-seed packs.
- [ ] **Step 5: Run** the same plus Task 84a's signing tests, then `npm run typecheck && npm run lint`, and `npm run demo:seed`. Expected: PASS.
- [ ] **Step 6: Commit** the task's files by path, then `git commit -m "feat(signing): Documents tab, send for signature from a deal or contact, reminders and the document triggers"`.

**Lawyer packet:** no new lines (Task 84a holds 1–8).

---

### Task 85a: Documents & Contracts — several signers in order, decline, void, in-person

Added 2026-10-13 (Ruling EN122; split from Task 85 by Ruling EN151, applying `esign-plan-review.md` I27). Runs right after Task 84b; then 85b; then payments (24). Closes GHL-PARITY row M20's "several signers in order". Estimate [A]: 3–5 days. Signing order is strictly one signer at a time (positions 1–10 [A]); signing in parallel and a proposal "Sign" button are later (new ROADMAP row 4d "Documents & Contracts, later", added by the EN122 plan amendment, M14). Fields and templates are Task 85b.

**Consumes:** Task 84a: tables `signing_requests`, `signing_signers` (with `signed_name`, `method`, `signed_at`), `signing_events`; `signing_create`, `signing_complete`, `signing_document_begin`, `signing_document_key`, `signing_message_begin`/`finish`, `signing_due_reminders`, `signing_paper_requested`; `link.ts` (copy mode, EN148), `store.ts`, `mail.ts`, `pdf.ts` (`stampSigned`, `winAnsi`), `disclosure.ts`; the `/s/[token]` page and its routes; `next.config.ts` header sets (already list `decline`); codes SG001–SG007. Task 84b: the send form, the request page, `catalog.ts`/`describe.ts`, `labels.ts`, reminders in the tick.

**Renan first:** nothing. Lawyer lines 1–8 (Task 84a) still apply; this task adds line 9 (end).

**Verify first (done 2026-10-13; Task 84a's rows carry over):**

| # | Fact | Source | Status | Build requirement it creates |
|---|------|--------|--------|------|
| 20 | Consent is given by "the consumer" | 15 U.S.C. §7001(c)(1)(A) | VERIFIED | Every signer gets the disclosure and ticks their own consent; no signer's consent covers another |
| 21 | Withdrawal and its "conditions, consequences … or fees" must be stated | §7001(c)(1)(B)(i) | VERIFIED | "Decline to sign" and "Ask for paper instead" both on every signer's page; disclosure item 2 says a decline stops the document for everyone (a new text, so `DISCLOSURE_VERSION = 2`, row 10) |
| 22 | Attribution "may be shown in any manner" | UETA §9(a) | VERIFIED | In-person signing records the hosting member, the device's IP and user agent, and "signed in person" on the certificate; a member signer cannot be signed for in person (I18) |
| 23 | Effect is read from "the context and surrounding circumstances" | UETA §9(b) | VERIFIED | The certificate lists each signer's order and times (fields filled: Task 85b) |

**Used by:** multi-party agreements (the client and the business's countersigner); trigger "Document declined"; in-person signing at a desk or on site; Task 85b's templates and the workflow step.

**Files:**
- Create: `supabase/migrations/<stamp>_signing_signers.sql`, `supabase/tests/signing_signers.test.sql`, `src/lib/signing/signers.ts` (pure), `"src/app/(public)/s/[token]/decline/route.ts"`, `tests/unit/signing/signers.test.ts`, `tests/integration/signing-signers.test.ts`, `tests/e2e/signing-signers.spec.ts`
- Modify: `src/lib/signing/{disclosure,pdf,mail,link,store}.ts`, `src/lib/actions/signing.ts`, `"src/app/(public)/s/[token]/{page.tsx,sign/route.ts,document/route.ts}"`, `"src/app/(app)/clients/[clientId]/documents/[requestId]/page.tsx"`, `"src/app/(app)/clients/[clientId]/documents/page.tsx"`, `src/components/send-for-signature-form.tsx`, `src/lib/automation/{catalog,describe}.ts` (`document.declined`), `src/lib/actions/common.ts` (SG009, SG011, SG012), `src/lib/audit/labels.ts`, `tests/unit/signing/{pdf,disclosure}.test.ts`, `supabase/tests/{schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- SQL (`<stamp>_signing_signers.sql`; copy each re-created function from its newest body, EF17):
  - `signing_signers`: `position` check becomes `between 1 and 10`, `unique (client_id, request_id, position)`; `token_hash` and `expires_at` become nullable (null = "Waiting": no link until its turn); adds `role text check (char_length(role) between 1 and 60 and role !~ '[[:cntrl:]]')`, `contact_id bigint` (FK set null), `user_id uuid` (a member countersigner), `declined_reason text check (char_length(declined_reason) <= 500)`, `in_person_token_hash bytea unique check (octet_length(in_person_token_hash) = 32)`, `in_person_expires_at timestamptz`, `in_person_host uuid`, `signature_document_id bigint` (composite FK to `vault_documents`, indexed; the drawn PNG sealed as class `contract`, source `signing`, mime `image/png`, through `signing_document_begin`) (C3); status adds `'waiting','declined','voided'`.
  - `signing_requests`: status adds `'partly_signed','declined','voided'`; `voided_reason text` (≤500); `expires_in_days int not null default 30 check (expires_in_days between 1 and 60)` (I22; `signing_create` stores the asked length).
  - `signing_events.kind` check gains `'link_sent','fields_filled','declined','voided','in_person_started'`; `detail` may also hold `in_person` and `host` (a user id) (I21). (`fields_filled` is written from Task 85b.)
  - Re-created signatures (I17): `drop function public.signing_create(<Task 84a args>)`, `public.signing_complete(<Task 84a args>)` and `public.signing_document_begin(<Task 84a args>)`, then create them with the new arguments (new ones default null, copied from the newest body, EF17) and re-grant:
    - `signing_create(…Task 84a's args, p_signers jsonb default null)`: null = Task 84a's single contact signer; else 1–10 entries `{ position, role, signer: "contact" | { user_id } | { name, email } }` (zod `rolesSchema` in `signers.ts`, checked again in SQL); position 1 gets `p_token_hash` and `p_expires_at`, the rest `waiting`. A member signer's name and email are read from `auth.users` and the member's profile at send (definer); they sign from an emailed link like any signer; SG012 "This team member no longer works on this client." when `private.client_ids_of(user)` lacks the client (I23). SG001 a signer with no email.
    - `signing_complete(…Task 84a's args, p_signature_document_id bigint default null, p_next_token_hash bytea default null)`: refuses out of turn (SG009). It stores, for every signer, `signed_name`, `method`, `signed_at` and `signature_document_id` (C3). After a signer who is not last: the next signer gets the token (`p_next_token_hash`), `expires_at = now() + expires_in_days` (I22), `waiting` → `sent`, event `link_sent`, request `partly_signed`, emits nothing. After the last: `p_signed_document_id`/`p_signed_sha256` are required, it stores the signed document, sets every signer's `expires_at = now() + interval '90 days'` [A] (copy mode, I4) and emits `document.signed` (Task 84a's behaviour).
    - `signing_document_begin(…Task 84a's args, p_mime text default 'application/pdf' check in ('application/pdf','image/png'))`.
  - `signing_document_key` (same args, `create or replace`): a signer's `signature_document_id` counts as a document of a signing request. The last signer's route reads every earlier PNG through it to stamp (C3).
  - User definers (`require_client_access`, aal2):
    - `signing_void(p_client_id, p_request_id, p_reason text)`: owners, admins or `sent_by`, else CR007; open requests only, SG005; every link dead; `voided_reason` passes `private.redact_text` (M12); event `voided`; audit `signing.voided`.
    - `signing_in_person_start(p_client_id, p_signer_id, p_token_hash bytea) returns timestamptz`: only the signer whose turn it is (SG009); refuses a signer with `user_id` (member signers sign from their own link) with SG011 "A team member signs from their own email link."; the host is recorded and cannot be the signer's own `user_id` (I18); 15 minutes [A], one use; event `in_person_started`; audit `signing.in_person_started`.
  - Service-role definers (EF12):
    - `signing_decline(p_client_id, p_signer_id, p_reason text, p_ip, p_user_agent)`: only the signer whose turn it is; request and every signer `declined`, links dead; `declined_reason` passes `private.redact_text` (M12); sender alerted (`notification_add`); emits `document.declined`; audit `signing.declined`.
    - `signing_paper_requested` (same args, `create or replace`): a paper request from any signer ends the electronic request for everyone, like a decline (links dead, the cancelled email to signers who had a link).
    - In-person links resolve through `in_person_token_hash` (one use: cleared on completion) and write `detail {"in_person": true, "host": <uuid>}` on each event.
    - `signing_message_begin` (same args, `create or replace`): `p_kind` adds `signing_turn` and `signing_cancelled`.
  - `signing_due_reminders` (same args, `create or replace`) reminds only the signer whose turn it is.
- TS:
  - `signers.ts`: `MAX_SIGNERS = 10`, `signerSchema`, `rolesSchema` (positions 1..n with no gap; at most one `"contact"`).
  - `disclosure.ts`: `DISCLOSURE_VERSION = 2`; item 2 adds "Declining stops this document for everyone who signs it."
  - `pdf.ts`: `stampSigned` input becomes `{ …Task 84a's fields without signer, method, png, signedAt; signers: { position: number; role: string; name: string; email: string; method: "typed" | "drawn"; png?: Uint8Array; signedAt: Date; opened: boolean; inPersonHost?: string }[] }`: a signature page with every signer in order (drawn image or typed name); the certificate lists every signer in order with their events and marks "signed in person" with the host.
  - `store.ts`: `storeSignature(png)` (`signing_document_begin` with `image/png` → seal → upload); the last signer's `sign` reads each earlier PNG with `readSealed`.
  - `link.ts`: resolves `in_person_token_hash` too; between turns an earlier signer's link shows "Signed <n> of <N>. You will get the signed copy by email when everyone has signed." and `document` serves the original.
  - Signer page: "Decline to sign" (reason optional, ≤500) beside "Ask for paper instead"; `POST /s/[token]/decline` (form post 303 to `?done=declined`; `fetch` gets JSON; 4 KB).
  - Actions: `sendForSignature` gains `signers?: { position; role; signer }[]` (`rolesSchema`; SG012 for a member who no longer reaches the client); `voidSigning({ client_id, request_id, reason })`; `startInPerson({ client_id, signer_id })` (returns the `/s/` address to open in a new tab).
  - Emails (`mail.ts`, transactional, through `signing_message_begin`): your turn; a reminder; signed copy to every signer when all have signed; "cancelled" to signers who had a link when a request is voided, declined or turned to paper.
  - Send form: "Add a signer" (up to 10): role, who ("This contact" / a team member / name and email); order is the list order with "Move up"/"Move down" buttons (keyboard).
  - Request page: each signer with position, role, status in words ("Waiting", "Signed", "Declined"); "Void" (one confirm, reason); "Sign in person" on the signer whose turn it is (not on a member signer). Documents list and deal: "Signed 1 of 2" for `partly_signed`.
  - Trigger `document.declined` "Document declined" (`connector: "core"`, subjects `contact`, `opportunity`).
  - Audit labels: `signing.voided` "Voided a signing request", `signing.declined` "Signer declined", `signing.in_person_started` "Started in-person signing".
  - Codes: SG009 "It is not this signer's turn yet." SG011 "A team member signs from their own email link." SG012 "This team member no longer works on this client."
- **Usability acceptance:** a member adds a countersigner in the send form with the keyboard alone; the deal shows "Signed 1 of 2" between turns; a host starts in-person signing in two clicks and hands over the device; void and decline each take one confirm and tell every signer; all screens work at 375 px, keyboard only, AA contrast, one h1, live-region status.

- [ ] **Step 1: Write the failing tests.**
  - pgTAP `signing_signers.test.sql`: `only one signing_create and one signing_complete exist`; `only the signer whose turn it is can sign (SG009)`; `the next signer gets a link only after the one before signs`; `the next link lives expires_in_days`; `document.signed fires once, after the last signer`; `each signer's name, method, time and drawn signature are kept`; `after the last signer every link turns to copy mode for 90 days`; `a member signer's name and email come from their account`; `a member who no longer reaches the client cannot be added (SG012)`; `staff who did not send cannot void (CR007); the sender can`; `voiding kills every link and refuses later signing (SG005)`; `a decline ends the request for everyone and emits document.declined once`; `decline and void reasons are masked`; `a paper request ends the request for everyone`; `an in-person link is one use, 15 minutes, and records the host`; `in-person signing is refused for a member signer`; `reminders go only to the signer whose turn it is`; `the new event kinds insert`.
  - Unit: `signers.test.ts` `at most 10 signers, positions without gaps, one contact`; `pdf.test.ts` `the signature page shows each signer's typed name or drawing`, `the certificate lists signers in order and marks in-person signing`; `disclosure.test.ts` `version 2 says a decline stops the document for everyone`.
  - Integration `signing-signers.test.ts` (fake email): `two signers sign in order and both get the signed copy`, `a drawn first signature reaches the final PDF`, `a decline stops the request and tells earlier signers`, `void tells everyone who had a link`, `in-person signing completes without an email link`.
  - E2E `signing-signers.spec.ts`: `a client signs, then the owner countersigns from their own link, and the deal shows Signed`, `the deal shows Signed 1 of 2 between turns`, `a host runs in-person signing`, `the signer declines and the request page says Declined`, `the send form with two signers and the signer page pass axe at 375 px`.
- [ ] **Step 2: Guards:** no new tables; `schema.test.sql` for the new columns and checks; `access.test.sql` rows for A, B, C of a two-signer request.
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`, the unit files, `npm run test:int -- tests/integration/signing-signers.test.ts`, `npx playwright test tests/e2e/signing-signers.spec.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the Interfaces.
- [ ] **Step 5: Run** the same plus Tasks 84a and 84b's signing tests, then `npm run gen:types && npm run typecheck && npm run lint`, and `npm run demo:seed`. Expected: PASS.
- [ ] **Step 6: Commit** the task's files by path, then `git commit -m "feat(signing): several signers in order, decline, void and in-person signing"`.

**Lawyer packet (added to Task 84a's):** 9. Is in-person signing on the business's device, with the member recorded as host, enough attribution (UETA §9) and consent for the signer?

---

### Task 85b: Documents & Contracts — fields on any PDF, templates and the Send for signature step

Added 2026-10-13 (Ruling EN122; split from Task 85 by Ruling EN151, applying `esign-plan-review.md` I27). Runs right after Task 85a; then payments (24). Closes the rest of GHL-PARITY row M20 (templates with fields) except payment inside the contract, which Task 24 adds as a "Collect a deposit when signed" template once payments exist. Estimate [A]: 4–6 days. Later items sit in the new ROADMAP row 4d "Documents & Contracts, later", added by the EN122 plan amendment (M14).

**Consumes:** Task 84a: `signing_requests`, `signing_signers`, `signing_events`, `signing_document_key`, `signing_message_begin`, `link.ts`, `store.ts`, `mail.ts`, `pdf.ts`, the `/s/` page and `sign` route, codes SG001–SG007, the vault class `contract`. Task 84b: the send form, the request page, `catalog.ts`/`describe.ts`, the overlay template `agency_contract_signed`, `labels.ts`. Task 85a: `signing_create` and `signing_complete` (with `p_signers`, `p_next_token_hash`, `p_signature_document_id`), `signers.ts` (`rolesSchema`, `MAX_SIGNERS`), `signing_requests.expires_in_days`, the event kind `fields_filled`, multi-signer `stampSigned`, SG009, SG012.

**Renan first:** nothing. Lawyer lines 1–9 (Tasks 84a, 85a) still apply; this task adds line 10 (end).

**Verify first (done 2026-10-13; earlier rows carry over):**

| # | Fact | Source | Status | Build requirement it creates |
|---|------|--------|--------|------|
| 23 | Effect is read from "the context and surrounding circumstances" | UETA §9(b) | VERIFIED | The certificate lists, per signer, the fields filled and when (order and times: Task 85a) |
| 24 | pdf.js ran attacker code from a crafted PDF in pdfjs-dist "<= 4.1.392"; fixed in 4.2.67; workaround `isEvalSupported: false` | github.com/advisories/GHSA-wgrm-67xf-hhpq | VERIFIED | Use `pdfjs-dist@6.3.289` (Apache-2.0, published 2026-08-29; latest 6.4.299 is under two weeks old) |
| 24b | pdf.js arbitrary JS when `enableScripting` is on and no CSP blocks it; affects ≥ 5.6.83 < 6.2.108 | github.com/advisories/GHSA-hq66-cqwq-w95j (published 2026-08-06) | VERIFIED (review 2026-10-13) | 6.3.289 is outside both ranges. Canvas render only (`getDocument({ data, isEvalSupported: false, enableXfa: false })`, no `pdf_viewer`, no annotation, text or scripting layer); pages are drawn in the browser only, the server never renders (I24) |
| 25 | pdf.js worker setup in Next 16 (bundled worker URL) | mozilla.github.io/pdf.js and `node_modules/next/dist/docs/` | NOT FOUND yet (implementer reads both first) | Record the setup used in the report |

**Used by:** templates ("Service agreement" with the client and the business's countersigner); workflow action "Send a document for signature" (e.g. deal enters Contract out → send the agreement → `document.signed` → move to won, the overlay's `agency_contract_signed`); Task 24's deposit template.

**Files:**
- Create: `supabase/migrations/<stamp>_signing_fields.sql`, `supabase/tests/signing_fields.test.sql`, `src/lib/signing/fields.ts` (pure), `src/components/{signing-field-editor,pdf-pages,signing-fields-form}.tsx` (`'use client'` where they import `pdfjs-dist`), `"src/app/(app)/clients/[clientId]/documents/templates/page.tsx"`, `"src/app/(app)/clients/[clientId]/documents/templates/[templateId]/page.tsx"`, `"src/app/(app)/clients/[clientId]/documents/templates/[templateId]/pdf/route.ts"` (I25), `tests/unit/signing/{fields,pdf-pages}.test.ts`, `tests/integration/signing-fields.test.ts`, `tests/e2e/signing-fields.spec.ts`
- Modify: `package.json` (`pdfjs-dist@6.3.289 --save-exact`), `src/lib/signing/{pdf,mail}.ts`, `src/lib/actions/signing.ts`, `"src/app/(public)/s/[token]/{page.tsx,sign/route.ts}"`, `"src/app/(app)/clients/[clientId]/documents/[requestId]/page.tsx"`, `"src/app/(app)/clients/[clientId]/documents/page.tsx"` (Templates link), `src/components/send-for-signature-form.tsx`, `src/lib/automation/{catalog,executors,describe,providers}.ts`, `src/lib/automation/placeholders.ts` (new keys and resolvers, I19), `src/lib/actions/common.ts` (SG008, SG010), `src/lib/audit/labels.ts`, `tests/unit/admin-client-guard.test.ts` (ALLOWED: the template `pdf` route, if it reads storage with the admin client, as 84b's `signed` route), `tests/unit/signing/pdf.test.ts`, `tests/unit/automation/definition.test.ts`, `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- SQL (`<stamp>_signing_fields.sql`; copy each re-created function from its newest body, EF17):
  - `signing_requests.template_id bigint` (FK set null).
  - `public.signing_templates`: `name text` (1–120, `!~ '[[:cntrl:]]'`), `title text` (1–200, `!~ '[[:cntrl:]]'`), `document_id bigint not null` (FK `vault_documents`), `roles jsonb not null check (jsonb_typeof(roles) = 'array' and jsonb_array_length(roles) between 1 and 10)` (each `{ position, role, signer: "contact" | { user_id } | { name, email } }`, checked by zod `rolesSchema`, Task 85a), `expires_in_days int not null default 30 check (between 1 and 60)`, `remind_every_days int not null default 3 check (between 0 and 14)`, `archived_at`; members select; owners and admins write (`private.admin_client_ids()`), audited by `private.audit_settings()`. A `before insert or update` trigger (security definer, `search_path = ''`) refuses a `document_id` that is not a stored `contract` with SG002 (I26).
  - `public.signing_fields`: exactly one of `request_id` / `template_id` (FKs cascade; check), `signer_position smallint` (1–10), `kind text check (kind in ('signature','initials','name','date_signed','text','checkbox'))`, `page int check (page >= 1)`, `x, y, w, h numeric(6,5) check (each between 0 and 1, x + w <= 1, y + h <= 1)` (fractions of the page as displayed (after `/Rotate`, inside the CropBox), top-left origin, I20), `required boolean default true`, `label text` (≤80), `prefill text` (∈ `PREFILL_KEYS`, checked by zod and a SQL list), `value text` (≤500), `filled_at`; at most 100 per request or template [A]. Members select; template fields written by owners and admins; request fields only by the functions below. `private.audit_settings()` is attached with `when (new.template_id is not null)` (or an equivalent row filter), so template field edits are audited (M18).
  - Re-created signature (I17): `drop function public.signing_create(<Task 85a args>)`, then create it with `p_fields jsonb default null` (a one-off send with fields) and `p_prefill jsonb default null`, copied from the newest body, and re-grant.
  - `signing_complete` (same args, `create or replace`, from Task 85a's body): refuses when the signer's required `text` or `checkbox` fields are empty (SG008); fills that signer's `signature`, `initials`, `name` and `date_signed` fields from the signing itself.
  - User definer (`require_client_access`, aal2): `signing_create_from_template(p_client_id, p_template_id, p_contact_id, p_opportunity_id, p_token_hash bytea, p_expires_at timestamptz, p_prefill jsonb, p_remind_every_days int, p_not_excluded boolean) returns bigint` (copies fields and roles; `template_id` set; prefill values come in `p_prefill`, pass `private.redact_text`; position 1 gets the link, the rest `waiting`; `p_remind_every_days` null = the template's; Task 84a's expiry bounds; SG001 a signer with no email; SG010 template without a signature field per signer; SG012 a member signer who no longer reaches the client).
  - Service-role definers (EF12; revoke from public, anon, authenticated; grant service_role):
    - `signing_send_from_template(p_client_id, p_template_id, p_contact_id, p_opportunity_id, p_token_hash bytea, p_expires_at timestamptz, p_prefill jsonb, p_workflow_id bigint) returns bigint` (same checks and codes as `signing_create_from_template`; `sent_by` null; the 'signed', 'declined' and 'paper' alerts go to the deal's assigned person, else the client's owners) (C2). The template's `remind_every_days` applies.
    - `signing_field_fill(p_client_id, p_signer_id, p_values jsonb)`: only that signer's `text` and `checkbox` fields; SG008 a required one empty; text through `private.redact_text`, so no SSN or card number is kept; event `fields_filled`.
- TS:
  - `fields.ts`: `FIELD_KINDS`, `fieldSchema`, `MAX_FIELDS = 100`, `fieldsForSigner(fields, position)`, `missingRequired(fields, values): number[]` (`signature`, `initials`, `name` and `date_signed` are filled by signing itself; `text` and `checkbox` are typed; SG008 applies to those, M15); `PREFILL_KEYS`: `contact.first_name`, `contact.last_name`, `contact.email`, `opportunity.name`, `opportunity.value`, `business.name`, `business.address`, `business.phone` (I19). The new keys are added to `PLACEHOLDERS` (`placeholders.ts`) with resolvers. Values are resolved in TypeScript at send, passed as `p_prefill jsonb`, and pass `private.redact_text`.
  - `pdf.ts`: `stampSigned` input gains `fields: { page: number; x: number; y: number; w: number; h: number; kind: FieldKind; value: string | null; signerPosition: number; filledAt: Date | null }[]`: each field drawn at its box (signature and initials as the signer's image or typed name; text through `winAnsi`); `stampSigned` converts to PDF space per page rotation and CropBox (I20); with no fields, Task 85a's signature page; the certificate lists each signer's fields filled and when (row 23).
  - `pdf-pages.tsx`: renders pages with `pdfjs-dist`, canvas only: `getDocument({ data, isEvalSupported: false, enableXfa: false })`, no `pdf_viewer`, no annotation, text or scripting layer (I24); each `<canvas>` with `aria-hidden` and a text "Page n of N". Import `pdfjs-dist` only in `'use client'` files. A unit test asserts no server file imports it (M7). Worker setup per row 25.
  - Template PDF route `GET /clients/[clientId]/documents/templates/[templateId]/pdf` (I25): `requireClientAdmin`, then `vault_open` (fresh MFA, reason 'review'), decrypt, re-hash, stream with `Cache-Control: no-store`.
  - `signing-field-editor.tsx`: drag a kind onto a page; keyboard and pointer alternative (WCAG 2.5.7): "Add field" places it at the page's centre, arrows move 1 %, Shift+arrows 10 %, number boxes for page, x, y, width, height; each field labelled with its kind and signer in words (colour is extra only); Delete removes.
  - Signer page: their own fields as a plain form in order ("Initials, page 2"), the page images beside them; typed-only signing still works without JavaScript (the `sign` form post carries the field values; `signing_field_fill` then `signing_complete`).
  - Actions: `saveSigningTemplate`, `archiveSigningTemplate` (`requireClientAdmin`; a funding client's template title passes `clientCopyProblem` on save, EF7), `sendFromTemplate` (resolves `PREFILL_KEYS` in TS; calls `signing_create_from_template`); `sendForSignature` gains `fields?` (one-off send with fields).
  - Action `signing.send` "Send a document for signature" (`connector: "core"`, `needs: ["email_provider"]`, delivery `at_most_once`, subjects `contact`, `opportunity`): params `{ template_id: number; expires_in_days: number /* 1–60 */; remind_every_days: number /* 0–14 */ }` (the step's `remind_every_days` is written to the request after send); the role `contact` is the run's contact; the executor resolves the prefill and calls `signing_send_from_template` through `scopedDb` (C2), then sends the request email (`mail.ts`); a member signer who no longer reaches the client fails the step `SIGNER_NOT_MEMBER`.
  - Audit labels: template create, update and archive through `private.audit_settings()` names.
  - Codes: SG008 "Fill every required field first." SG010 "Each signer needs at least one signature field."
- **Usability acceptance:** an owner saves a template from any PDF by dropping fields and choosing who fills each, and does the same with the keyboard alone; sending from a template is one contact choice and one click; each signer sees only their own fields, in order; a workflow sends the agreement when a deal enters Contract out; all screens work at 375 px, keyboard only, AA contrast, one h1, live-region status.

- [ ] **Step 1: Write the failing tests.**
  - pgTAP `signing_fields.test.sql`: `only one signing_create exists`; `a required empty field is refused (SG008)`; `a signer fills only their own fields`; `field boxes stay inside the page`; `at most 100 fields per request or template`; `a template needs a signature field per signer (SG010)`; `a template cannot use a non-contract document`; `owners and admins write templates; staff read them`; `template changes are audited` (template rows and template field edits); `request fields are written only by the functions`; `a field value with a card number is masked`; `prefill values are stored masked`; `signing_send_from_template is refused to anon and authenticated`; `the engine send has no sender and alerts the deal's assigned person, else the owners`.
  - Unit: `fields.test.ts` `limits: 100 fields, 10 signers, boxes inside the page`, `missingRequired lists empty required text and checkbox fields only`, `every prefill key has a placeholder resolver`; `pdf.test.ts` `each field is drawn inside its box on its page`, `a field on a 90°-rotated, cropped page is drawn inside its box`; `pdf-pages.test.ts` `pdf-pages passes isEvalSupported false and enableXfa false`, `no server file imports pdfjs-dist`; `definition.test.ts` `Send a document for signature needs an email provider and a template`.
  - Integration `signing-fields.test.ts` (fake email): `a workflow step sends from a template to the run's contact`, `a member signer who left the client fails the step SIGNER_NOT_MEMBER`, `two signers fill their own fields and the final PDF draws every field`, `the template PDF opens only through vault_open with fresh MFA`.
  - E2E `signing-fields.spec.ts`: `an owner places fields with the keyboard only and saves a template`, `a client signs, then the countersigner signs, and the deal moves to won` (with `agency_contract_signed` turned On), `the field editor and signer page pass axe at 375 px`.
- [ ] **Step 2: Guards:** `signing_templates` (verbs `'SELECT,INSERT,UPDATE,DELETE'`, full grant branch), `signing_fields` (verbs `'SELECT,INSERT,UPDATE,DELETE'`, full grant branch; the write policies admit only `template_id is not null` rows of `private.admin_client_ids()`), rows in `rls.test.sql` and for A, B, C in `access.test.sql`.
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`, the unit files, `npm run test:int -- tests/integration/signing-fields.test.ts`, `npx playwright test tests/e2e/signing-fields.spec.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the Interfaces; record row 25's finding.
- [ ] **Step 5: Run** the same plus Tasks 84a, 84b and 85a's signing tests, then `npm run gen:types && npm run typecheck && npm run lint`, and `npm run demo:seed`. Expected: PASS.
- [ ] **Step 6: Commit** the task's files by path, then `git commit -m "feat(signing): fields on any PDF, templates and the Send for signature step"`.

**Lawyer packet (added to Tasks 84a and 85a's):** 10. May a business countersign through a workflow step that sends on its behalf, or must a person press Sign each time (today a person always signs; the step only sends)?
