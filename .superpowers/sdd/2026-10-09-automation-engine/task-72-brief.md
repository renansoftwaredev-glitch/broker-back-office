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

