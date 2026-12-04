# Broker Back Office P1 (agents) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents (referral partners and sub-ISOs) sign up on their own, get approved, sign their partner agreement, send full funding files with documents, and follow each file to their paid commission without calling the broker.

**Architecture:** Built on the partner portal that exists (`src/app/(public)/partners/[code]/`): its own session cookie, service-role security-definer functions that check the session hash, SQL rate limits, the partner agreement and W-9 flow, referrals, commission lines and earnings. A self-signup request lives in its own table until a broker approves it; approval runs the existing add-partner path. A file an agent sends becomes a referral plus a deal plus the owner's existing application link (`private.funding_link_make`), emailed to the owner as a system client message. Agent emails go through an outbox that the engine tick drains.

**Tech Stack:** Next.js (this repo's version: read `node_modules/next/dist/docs/` before writing routes), Supabase (Postgres 17, RLS, pg_cron), TypeScript, vitest (`npm test`, `npm run test:int`), pgTAP (`npx supabase test db <file>`), Playwright (`npm run test:e2e -- <spec>`).

**Spec:** `docs/superpowers/specs/2026-12-03-broker-back-office-design.md`, section 6 (P1 Agents) and section 7.1 (use before build).

## Global Constraints

- Repo: `C:\Users\Renan\Desktop\Broker Back Office`, branch `main`, remote `origin` (private `broker-back-office`). No push without Renan's yes.
- Never edit an existing file in `supabase/migrations/`. New migrations only, named `2026120400NN00_broker_p1_<topic>.sql` with NN from 10 upward, in task order.
- Functions the portal calls are `security definer`, `set search_path = ''`, executable by `service_role` only, and take `(p_code text, p_session_hash bytea, ...)`. Each one reads the session the way `partner_session_read` does and answers as if the row did not exist when the file is not the caller's. Portal POST routes check `sameOrigin` and the CSRF token (`src/lib/partners/auth.ts`).
- Agents get email only, never texts. Agents never see a lender's name, another agent's file, or download an owner's document. No user-visible "Trifecta".
- Error codes continue the partner series: `PD012` agent may not send files yet, `PD013` signup is off for this program, `PD014` request already decided.
- Use before build (spec 7.1): nothing new from GitHub for P1. Reuse in-repo: SQL try tables for rate limits (`partner_sign_in_tries` pattern), the hidden `website` honeypot (`src/components/partners/referral-form.tsx`), vault sealing and `link_document_begin`/`link_document_complete`, `sendPlain` (`src/lib/partners/mail.ts`), `notification_add`, `newLinkToken`.
- New migrations that add functions update the guard lists the way P0 did (pgTAP `function_grants`, `tests/unit/describe.test.ts` filters).
- Commits: conventional prefix, plain English body, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Explicit paths, never `git add -A`.

## Rulings made while planning (Renan can overturn any)

1. A signup request lives in a new table `partner_applications`. The `partners` row is made only on approval, through the existing `partner_add`. Partner statuses stay `active` and `paused`. Cost if wrong: a later migration moves requests into `partners`.
2. Self-signup is off per program until the broker turns it on in Partners settings (`partner_programs.self_signup`, default false). Cost if wrong: one default.
3. An agent sends files only when `private.partner_on_file` is true: the agreement is signed, plus the W-9 and taxpayer ID when the agent earns commission. The public referral link (`/r/[ref]`, the business fills it) stays as it is.
4. Self-signed-up agents are kind `iso` and earn commission at the program rate.
5. The commission line stays where it is made today: when the broker's fee on the deal is paid (`private.commission_from_fee`). From funding, the agent sees the expected amount from the rule and the billed fee; after the payout, the paid amount.
6. Lender names are never shown to agents in P1. The spec's "by default" setting waits for a buyer to ask.
7. A file an agent sends has no owner. Owners and admins get its alerts until a processor takes the deal; after that, the deal owner gets them.
8. In the portal, "Send a file" replaces "Refer a business". The referrals list keeps its five words and links each row to the new file page, where the details show.

## Review Focus

1. Agent A changes the file id in a file page address, an upload post or a form: the answer is the same "not found" as for a missing file, and nothing changes. Test in Task 6 (integration).
2. A waiting, declined or paused agent, or an active one with no signed agreement, tries to send a file or upload: refused with PD012's words, nothing created. Tests in Task 4 (pgTAP) and Task 5 (integration).
3. A lender's name never reaches an agent: not on the file page, not in the offer email, not in any JSON a portal route returns. Tests in Tasks 6 and 8 (a lender named `ZZ-SECRET-LENDER`, asserted absent).
4. Signup flooding: a fourth request for one email in 24 hours, or a sixth from one IP in an hour, gets the same "Check your email" reply and sends no email; a filled honeypot shows the same reply and stores nothing. Tests in Tasks 1 and 2.
5. An agent sends a business that is already a contact: no second deal; the request goes to the existing referral review, and the agent's file page says "Received. The broker is checking this business." Test in Task 4.

## File structure

- `supabase/migrations/20261204001000_broker_p1_agent_signup.sql`, `..._001100_broker_p1_agent_files.sql`, `..._001200_broker_p1_agent_file_read.sql`, `..._001300_broker_p1_processor_side.sql`, `..._001400_broker_p1_agent_notices.sql`
- `src/lib/partners/signup.ts` (form schema, pure), `src/lib/partners/signup-server.ts` (submit, confirm, staff alert email)
- `src/lib/partners/files.ts` (send-a-file schema and the agent file view, pure), `src/lib/partners/files-server.ts`
- `src/lib/partners/notices.ts` (notice words, pure, and the tick sender)
- Portal routes: `join/`, `join/send/route.ts`, `join/[token]/`, `send/`, `files/[ref]/`, `files/[ref]/upload/` under `src/app/(public)/partners/[code]/`
- Staff: the Partners list page gains "Waiting for approval"; Funding HQ gains "Sent by agents"

---

### Task 1: Signup requests in the database

**Files:** Create `supabase/migrations/20261204001000_broker_p1_agent_signup.sql`, `supabase/tests/broker_p1_agent_signup.test.sql`

**Interfaces:**
- Produces: table `public.partner_applications (id, client_id, program_id, name, company, email, email_key, phone, status check in ('unconfirmed','waiting','approved','declined'), token_hash bytea, token_expires_at, ip inet, created_at, confirmed_at, decided_by, decided_at, partner_id)`; column `partner_programs.self_signup boolean not null default false`.
- `public.partner_application_submit(p_code text, p_name text, p_company text, p_email text, p_phone text, p_token_hash bytea, p_ip inet) returns boolean`: service role. True when the caller should email the confirm link. Same rules as `partner_sign_in_request`: never says why it is false.
- `public.partner_application_confirm(p_code text, p_token_hash bytea) returns bigint`: service role; the request id, or null for a bad, used or expired token.
- `public.partner_application_decide(p_application_id bigint, p_approve boolean) returns bigint`: client admin (`private.require_client_admin`); on approve calls `public.partner_add` with kind `iso` and returns the new partner id; on decline returns null.
- Staff read the table through RLS (`private.accessible_client_ids()`), select only.

- [ ] **Step 1: Write the pgTAP test** `broker_p1_agent_signup.test.sql` with these cases:
  - `submit` returns false and stores nothing when `self_signup` is off.
  - With it on: the first request stores an `unconfirmed` row and returns true. The fourth for the same `email_key` in 24 hours returns false, and so does the sixth from one IP in an hour.
  - A request for an email that already belongs to a partner user in the program returns false.
  - `confirm` sets `waiting` and `confirmed_at`, makes one task "Approve or decline the partner request from <name>" and one `notification_add` alert for each owner and admin. A second confirm with the same token returns null. An expired token (over 24 hours) returns null.
  - `decide`: a staff member who is not an admin is refused. Approve makes a `partners` row (kind `iso`, `earns_commission` true) and a `partner_users` row with the request's email, and sets `approved` with `partner_id`. A second decide raises PD014. Decline sets `declined`.
  - Signup never writes `partner_sessions`.
- [ ] **Step 2: Run it**: `npx supabase test db supabase/tests/broker_p1_agent_signup.test.sql`. Expected: FAIL, the functions do not exist.
- [ ] **Step 3: Write the migration** to the interfaces above. Keep the token hash only, and expire it 24 hours after the request.
- [ ] **Step 4: Run** the same command, then `npm run test:db`. Expected: PASS, with the guard lists updated.
- [ ] **Step 5: Commit** `feat(broker p1): agent signup requests in the database`.

### Task 2: Signup pages and emails

**Files:** Create `src/lib/partners/signup.ts`, `src/lib/partners/signup-server.ts`, `src/app/(public)/partners/[code]/join/page.tsx`, `join/send/route.ts`, `join/[token]/page.tsx`, `join/[token]/confirm/route.ts`; Modify `src/lib/partners/mail.ts`. Test: `tests/unit/partners/signup.test.ts`, `tests/integration/broker-agent-signup.test.ts`

**Interfaces:**
- Consumes the Task 1 functions.
- Produces `signupSchema` (zod): name 2 to 120 characters, company 2 to 160, email, phone (the repo's phone check), `website` honeypot. Also `sendSignupConfirm(to, program, url)`, `sendPartnerRequestAlert(clientId, application)` (to each owner and admin by email), and `sendSignupDeclined(to, program)`.
- Copy, exact:
  - Page title: "Become a partner of {program}".
  - Reply after any submit: "Check your email. If this address can sign up, we sent a link to confirm it."
  - Confirm page button: "Confirm my email". After it: "Thanks. {program} will review your request and email you."
  - Staff email subject: "New partner request: {name}, {company}".
  - Decline email subject "Your partner request". Body: "Thanks for your interest. {program} is not adding new partners right now."
  - With signup off, the join page answers 404.

- [ ] **Step 1: Write the unit tests**:
  - The schema refuses a filled `website`, a one-letter name and a bad email.
  - Each email's subject and body match the copy.
- [ ] **Step 2: Write the integration test**:
  - A POST to `join/send` with signup on sends one confirm email (fake Resend). Its link opens the confirm page; a GET changes nothing, and the POST confirms.
  - A filled honeypot gives the same reply and stores nothing.
  - The flooding limits from Review Focus 4 give the same reply with no email.
  - A cross-site POST is refused.
- [ ] **Step 3: Run** `npx vitest run tests/unit/partners/signup.test.ts` and `npm run test:int -- tests/integration/broker-agent-signup.test.ts`. Expected: FAIL.
- [ ] **Step 4: Build** the pages and routes, copying the shape of `sign-in/send/route.ts` and `sign-in/[token]/confirm/route.ts`. That includes `callerIp`, `sameOrigin`, the token from `newLinkToken()`, and a confirm page that shows a button so link scanners cannot confirm.
- [ ] **Step 5: Run** both again. Expected: PASS. Then run `npm test`.
- [ ] **Step 6: Commit** `feat(broker p1): agent signup pages and emails`.

### Task 3: Broker approves or declines

**Files:** Modify `src/app/(app)/clients/[clientId]/funding/partners/(list)/page.tsx`, `src/lib/actions/partners.ts`, `src/components/funding/partner-forms.tsx` (the program settings form), `docs/broker-setup.md`. Test: `tests/integration/broker-agent-approve.test.ts`, `tests/unit/partners/signup.test.ts` (extend)

**Interfaces:**
- Produces the server action `decidePartnerApplication({ clientId, applicationId, approve }): Promise<ActionResult>`.
  - On approve: `partner_application_decide`, then the existing invite path (`issueAndMail` with `invite=true`), then `sendPartnerDocument` for the agreement and, because the agent earns commission, the W-9.
  - On decline: `sendSignupDeclined`.
- The settings form gets a "Let agents sign up" switch that saves `self_signup`. When it is on, the form shows the join link `/partners/{code}/join`.

- [ ] **Step 1: Write the integration test**:
  - Approve makes the partner, sends the invite email and creates the agreement and W-9 requests.
  - Decline sends the decline email and makes no partner.
  - Deciding twice returns the PD014 words "This request was already decided."
  - A staff member who is not an admin gets the existing admin-only words.
- [ ] **Step 2: Run** `npm run test:int -- tests/integration/broker-agent-approve.test.ts`. Expected: FAIL.
- [ ] **Step 3: Build**:
  - "Waiting for approval" goes above "Referrals to check" on the Partners page. Each row shows name, company, email, phone and date, with Approve and Decline buttons. An empty section is hidden.
  - Add the switch to the settings form.
  - Map PD013 and PD014 in `src/lib/actions/common.ts`.
- [ ] **Step 4: Add the step** "Turn on agent signup (optional)" to `docs/broker-setup.md`.
- [ ] **Step 5: Run** the test, then `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(broker p1): broker approves or declines agent requests`.

### Task 4: An agent sends a file (database)

**Files:** Create `supabase/migrations/20261204001100_broker_p1_agent_files.sql`, `supabase/tests/broker_p1_agent_files.test.sql`

**Interfaces:**
- `document_links.source` also allows `'partner'`: drop the check and add it again with the three values.
- `public.partner_file_submit(p_code text, p_session_hash bytea, p_business text, p_first text, p_last text, p_email text, p_phone text, p_amount_cents bigint, p_use_of_funds text, p_ip inet) returns table (referral_id bigint, outcome text)`, service role.
  - It raises PD012 "Sign your partner agreement first. It is on your Documents page." when `private.partner_on_file` is false. When only the W-9 or taxpayer ID is missing, the words are "Sign your partner agreement and W-9 first. They are on your Documents page."
  - It uses `partner_referral_submit`'s limit of 20 an hour per partner.
  - When the business is already a contact (the same `email_key`, then phone, match as `partner_referral_submit`), it takes the existing `existing_contact` path and its staff alert, with no deal. Otherwise it makes the company, the contact (source "Partner referral"), and the deal in the program pipeline's first stage with `custom.amount_requested` (dollars) and `custom.use_of_funds`. It then adds the `referrals` row (source `form`, `partner_user_id` from the session), calls `private.funding_link_make(client, contact, deal, 'partner')`, and calls `private.link_system_email(link, 'application_from_partner')`.
- Re-create `private.link_system_email` with the title "Send the client: Finish your application" for `application_from_partner`. Keep the other titles and the 3-a-day limit.
- `public.partner_uploads (id, client_id, referral_id, partner_user_id, vault_document_id, created_at)`. No grants to anon or authenticated; staff can select it through RLS.
- `public.partner_upload_begin(p_code text, p_session_hash bytea, p_referral_id bigint, p_request_id bigint, <the rest of link_document_begin's parameters>)` and `public.partner_upload_complete(p_code text, p_session_hash bytea, p_document_id bigint)`.
  - They work like `link_document_begin` and `link_document_complete` on the deal's open partner link, with the same 50-upload cap and the same PD012 gate.
  - `p_request_id` null stores an extra document on the deal, titled "From the agent".
  - Complete marks the request `received` and inserts `partner_uploads`.

- [ ] **Step 1: Write the pgTAP test**:
  - An agent with no agreement gets PD012, and so does a paused one.
  - An agent with everything on file gets a deal with the custom fields, one referral, a link with source `partner` and its requests, and one queued system `client_messages` row with template `application_from_partner`.
  - A known business goes to `existing_contact` with no new deal.
  - The 21st submit in an hour is refused.
  - Agent B's session cannot begin an upload on agent A's referral; it gets the same refusal as for a missing id.
  - Complete marks the request `received` and records `partner_uploads`.
- [ ] **Step 2: Run** `npx supabase test db supabase/tests/broker_p1_agent_files.test.sql`. Expected: FAIL.
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Run** the same command, then `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(broker p1): agents send files and upload documents (database)`.

### Task 5: Send a file in the portal

**Files:** Create `src/lib/partners/files.ts`, `src/lib/partners/files-server.ts`, `src/app/(public)/partners/[code]/send/page.tsx`, `send/route.ts`, `files/[ref]/upload/route.ts`, `files/[ref]/upload/[documentId]/route.ts`. Modify `src/components/partners/portal-frame.tsx` (the menu: "Send a file" in place of "Refer a business"), `src/lib/funding/templates.ts` (the `application_from_partner` template), and the files route under `src/app/(public)/d/[token]/files/` (move its begin and seal handling into a shared helper that both routes use). Test: `tests/unit/partners/files.test.ts`, `tests/integration/broker-agent-send.test.ts`

**Interfaces:**
- Produces:
  - `sendFileSchema` (zod): business, the owner's first and last name, email, phone, amount 1,000 to 10,000,000 dollars, and use of funds 3 to 500 characters.
  - `submitAgentFile(code, sessionHash, input, ip)`, which returns `{ referralId }` or the PD012 words.
  - Template `application_from_partner`:
    - Subject: "Finish your funding application with {business_of_broker}".
    - Body: "{agent} sent us your request for {amount}. Finish the application, sign, and add any missing documents here: {link}".
    - The footer is the funding footer used by `application_ready`.
- `sendNewAgentFileAlert(clientId, referralId)` in `files-server.ts` emails each owner and admin "New file from {partner}: {business}" with the deal's address (spec 6.3: the processor gets the new file by email). It is sent only when a deal was made: the known-business path keeps the existing review alert.
- After a send, the agent lands on the new file's page (Task 6) with "We received your file. Add any documents you have below."
- Uploads post one file at a time. A failed upload shows the vault's reason (type or size) next to that file with "Try again"; the file and the other uploads are kept.

- [ ] **Step 1: Write the unit tests**:
  - The schema's limits.
  - The template's subject and body with a sample agent and amount.
- [ ] **Step 2: Write the integration test**:
  - A signed-in agent with documents on file sends a file. Each owner and admin gets the new-file email. The owner email goes out on the engine tick (`tick` and `fakeEmail` from `tests/integration/engine-fixture.ts`) with a working `/d/` link.
  - A 30 MB file and a `.exe` are refused with the vault's words while the file stays.
  - An agent with no agreement sees PD012's words and nothing is created.
  - A cross-site POST is refused.
- [ ] **Step 3: Run** `npx vitest run tests/unit/partners/files.test.ts` and `npm run test:int -- tests/integration/broker-agent-send.test.ts`. Expected: FAIL.
- [ ] **Step 4: Build** the form, the routes, the template and the shared upload helper. Run the existing `/d/[token]/files` tests after moving the helper.
- [ ] **Step 5: Run** both, then `npm test` and `npm run test:int -- tests/integration/funding-portal`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(broker p1): send a file and upload documents in the agent portal`.

### Task 6: The agent's file page

**Files:** Create `supabase/migrations/20261204001200_broker_p1_agent_file_read.sql`, `src/app/(public)/partners/[code]/files/[ref]/page.tsx`. Modify `src/lib/partners/files.ts`, `src/app/(public)/partners/[code]/referrals/page.tsx` (each row links to its file page). Test: `tests/unit/partners/files.test.ts` (extend), `tests/integration/broker-agent-file.test.ts`, `supabase/tests/broker_p1_agent_file_read.test.sql`

**Interfaces:**
- `public.partner_file_read(p_code text, p_session_hash bytea, p_referral_id bigint) returns jsonb`, service role. It returns null when the file is not the caller's.
  - Keys: `business`, `opened_on`, `stage` (the stage's name), `state` (`received_check`, `open`, `funded`, `lost` or `stopped`), `waiting_on` [`{request_id, title, status}`] (the open document and stip requests on the deal's newest live link), and `offers` [`{amount_cents, term_months, payment_cents, payment_frequency, total_repayment_cents}`] (published offers only).
  - More keys: `funded` `{amount_cents, on}` or null, `commission` `{expected_cents, paid_cents}`, and `uploads` [`{name, at}`] (this partner's `partner_uploads` only).
  - It never joins `lenders`.
  - `stopped` means the owner closed the file (the lost stage `changed_mind`) or revoked sharing with lenders. `received_check` is the `existing_contact` outcome before a decision.
  - `expected_cents` is `private.commission_amount` on the deal's fee once one is billed, otherwise null.
- `agentFileView(raw): AgentFileView` in `files.ts` (pure) turns that into words:
  - "Stopped by the business owner".
  - "Received. The broker is checking this business."
  - "Waiting on: {title}", with an Upload button.
  - "Set when the file funds" for a null expected commission.
  - Money in USD through the repo's formatter.

- [ ] **Step 1: Write the unit tests**:
  - One case for each `state`.
  - `JSON.stringify(view)` never contains `ZZ-SECRET-LENDER` when that name sits on the raw offer's submission. This guards against a later join.
- [ ] **Step 2: Write the pgTAP test**:
  - Agent B gets null for agent A's referral.
  - No key in the result holds the lender's name.
  - A closed file reads `stopped`.
  - Funded with a billed fee gives `expected_cents` from the rule.
  - A paid payout gives `paid_cents`.
- [ ] **Step 3: Write the integration test**: agent A's session on `/partners/{code}/files/{B's ref}` gets a 404, and so does an upload post to it. The page shows waiting-on items and offers without lender names.
- [ ] **Step 4: Run** the three tests. Expected: FAIL.
- [ ] **Step 5: Build** the migration, the view and the page. Show the five-word badge on the list and the detail on the page.
- [ ] **Step 6: Run** the three tests, then `npm test`. Expected: PASS.
- [ ] **Step 7: Commit** `feat(broker p1): the agent's file page`.

### Task 7: What the processor sees

**Files:** Create `supabase/migrations/20261204001300_broker_p1_processor_side.sql`. Modify `src/app/(app)/clients/[clientId]/funding/(hq)/page.tsx` and `src/lib/pipelines/board.ts` with the board card component it feeds. Test: `supabase/tests/broker_p1_processor_side.test.sql`, `tests/integration/broker-agent-hq.test.ts`

**Interfaces:**
- `public.agent_files_new(p_client_id bigint) returns table (opportunity_id, deal_name, partner_name, sent_at, missing text[])` for members, through RLS on the tables it reads. It lists open deals with a referral of source `form` that are still in the pipeline's first stage, newest first. `missing` holds the titles of needed requests on the deal's newest live link.
- The board card gains `partnerName` (null when the deal has no referral) and shows "from {partner}".
- Trigger `private.agent_file_alert` on `document_requests` (status becomes `received`, or an authorization is signed) for deals with a partner referral.
  - It calls `notification_add` with text "{business}: new {title} from the {owner|agent}" and `engine_key` `agent_file:<request id>:<status>`.
  - The alert goes to the deal owner, or to each owner and admin when the deal has no owner.

- [ ] **Step 1: Write the pgTAP test**:
  - The list holds a new agent file with its missing titles, and stops holding it once the deal leaves the first stage.
  - An upload alerts each admin while the deal has no owner, and only the owner once one is set.
  - The same upload never alerts twice.
- [ ] **Step 2: Write the integration test**: Funding HQ shows "Sent by agents" with "from {partner}" and the missing list; the board card shows "from {partner}".
- [ ] **Step 3: Run** both. Expected: FAIL.
- [ ] **Step 4: Build** the migration and the screens. The HQ card is hidden when the list is empty.
- [ ] **Step 5: Run** both, then `npm test` and `npm run test:db`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(broker p1): agent files on Funding HQ, the board and alerts`.

### Task 8: Emails to the agent

**Files:** Create `supabase/migrations/20261204001400_broker_p1_agent_notices.sql`. Modify `src/lib/partners/notices.ts` and `src/lib/automation/run.ts` (drain the outbox on the tick, next to the client-message send at about line 270). Test: `tests/unit/partners/notices.test.ts`, `supabase/tests/broker_p1_agent_notices.test.sql`, `tests/integration/broker-agent-notices.test.ts`

**Interfaces:**
- Table `public.partner_notices (id, client_id, referral_id, kind check in ('received','waiting_on','offer','funded','commission_paid'), detail jsonb, key text unique, created_at, sent_at, tries int default 0, last_error text)`. No grants to anon or authenticated.
- Triggers that insert one notice each:
  - A partner file's referral is created: `received`.
  - A stip `document_requests` row is made on a partner file's link: `waiting_on`, with detail `{title}`.
  - An offer on a partner file gets `published_at`: `offer`, with detail `{amount_cents, term_months, payment_cents, payment_frequency}` and never the lender.
  - `referrals.funded_at` is set: `funded`, with detail `{amount_cents}`.
  - A commission line for the partner becomes `paid`: `commission_paid`, with detail `{amount_cents}`.
- `noticeWords(kind, detail, business): { subject, text }` (pure). Subjects:
  - "We received your file: {business}"
  - "Waiting on: {title} for {business}"
  - "Offer in for {business}"
  - "Funded: {business}"
  - "Commission paid: {amount}"
  - Each body ends with the file page's address.
- `sendPartnerNotices(db)` sends up to 50 unsent notices per tick with `sendPlain` to the email of the partner user who sent the file. It sets `sent_at`, or raises `tries` and keeps the error code; it gives up after 5 tries. Paused agents still get `commission_paid`.

- [ ] **Step 1: Write the unit tests**:
  - Each subject and body.
  - An `offer` detail carrying a `lender` key never prints it.
- [ ] **Step 2: Write the pgTAP test**:
  - Each trigger makes exactly one notice.
  - A repeat (for example, an offer republished) makes none.
  - The `offer` detail has no lender key.
- [ ] **Step 3: Write the integration test**: one tick sends a queued notice with fake email and sets `sent_at`. A failed send raises `tries` and sends again on the next tick.
- [ ] **Step 4: Run** the three tests. Expected: FAIL.
- [ ] **Step 5: Build** the migration, the words and the sender.
- [ ] **Step 6: Run** the three tests, then `npm test`, `npm run test:db` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 7: Commit** `feat(broker p1): emails to the agent through an outbox`.

### Task 9: End to end

**Files:** Create `tests/e2e/agents.spec.ts`. Test helpers go in `tests/e2e/users.ts` only when nothing there fits.

- [ ] **Step 1: Write the spec** for spec 6.6's journey, on screen where P1 added the screen:
  1. Turn signup on in Partners settings.
  2. The agent signs up and confirms from the email (Resend mock, `linkIn` as in `partners.spec.ts`).
  3. The owner approves on the Partners page.
  4. The agent signs in from the invite and signs the agreement and W-9 with a taxpayer ID.
  5. The agent sends a file and uploads a bank statement.
  6. The owner opens the application link from the email and signs. Use the walkthrough's helpers (`passPortalCode` and others).
  7. Staff ask for a stip. The agent sees "Waiting on" and uploads it.
  8. Staff record and publish an offer (`saveOffer` may seed it). The agent sees it with no lender name.
  9. Mark funded (`openMarkFunded`). The fee is paid (`seedPaidReferralFee` may seed it).
  10. Staff approve the commission and record the payout.
  11. The agent's Earnings and the file page show the paid amount.
  - Run axe on each new screen, at 1440 and 390 px.
- [ ] **Step 2: Run** `npm run test:e2e -- tests/e2e/agents.spec.ts`. Expected: PASS.
- [ ] **Step 3: Run** the whole set once: `npm test`, `npm run test:int`, `npm run test:db`, `npm run typecheck`, `npm run lint`, and `npm run test:e2e -- tests/e2e/partners.spec.ts tests/e2e/brand-guard.spec.ts`. Expected: PASS.
- [ ] **Step 4: Commit** `test(broker p1): agent journey end to end`.
