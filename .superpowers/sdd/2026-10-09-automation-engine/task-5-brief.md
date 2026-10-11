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

