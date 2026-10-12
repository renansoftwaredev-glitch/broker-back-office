-- Automation engine Task 5: the messaging tables and the send gate, the compliance core that decides whether a text or an email may go
-- out (spec §5: consent, STOP, closed days, the quiet window, A2P approval, and F rule 14 for funding and credit-repair clients).
--  * Client tables follow the core conventions (client_id cascades, created_at, updated_at with set_updated_at, composite foreign keys,
--    an index on every foreign key). Members read messages, connections and the sending rules of the clients they reach; owners and
--    admins write the sending rules through column grants. Messages and connections are written by the engine (service role) only.
--  * Stored message bodies keep no link token and no sensitive number (EN4, EN14, EF9): one trigger on messages covers outbound sends
--    and inbound texts. It masks, never refuses: an inbound text must still be stored.
--  * private.send_gate runs inside the engine's definers (Tasks 7, 38) under the caller's per-contact advisory lock, and in
--    send_gate_preview for the test run (Task 14). The first failing gate decides. Any error holds GATE_ERROR for 15 minutes (fail
--    closed); the executor blocks into a task on the second one (Task 9).
--  * Gate codes: TEXT_BACK_BLOCKED, COUNSEL_HOLD, SMS_PROVIDER_NOT_ALLOWED, SMS_CONTENT_CLASS, SMS_NOT_A_CLIENT, NO_CONSENT,
--    OPTED_OUT, A2P_NOT_APPROVED, CLOSED_DAY, QUIET_HOURS, ZONE_NEEDED, CAP_MARKETING, CAP_SMS, CAP_CHASE, GATE_ERROR.
--    ZN001 (internal): no time zone and an Alaska or Hawaii number. 22023: a bad gate input or a bad secret name.

-- ---------------------------------------------------------------- messages

create table public.messages (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  -- null for a staff notice (purpose internal, Task 21)
  contact_id bigint,
  enrollment_id bigint,
  step_run_id bigint,
  channel text not null check (channel in ('sms', 'email')),
  direction text not null check (direction in ('out', 'in')),
  purpose text check (purpose in ('marketing', 'transactional', 'internal')),
  -- 'chase' for invoice and estimate chases (gate 7: one a day)
  kind text,
  status text not null check (status in ('sending', 'sent', 'delivered', 'failed', 'unknown', 'blocked', 'demo', 'received')),
  provider text,
  provider_id text,
  error_code text,
  subject text,
  body text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, provider, provider_id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade
);
-- the contact's timeline, and the gate's caps and first_sms
create index messages_client_id_contact_id_created_at_idx on public.messages (client_id, contact_id, created_at desc);

-- ---------------------------------------------------------------- connections

create table public.connections (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  -- 'hook' is not a provider: conn_hook_<id> names a webhook endpoint's secret (Task 11)
  provider text not null check (provider ~ '^[a-z][a-z0-9_]{0,39}$' and provider <> 'hook'),
  status text not null default 'pending' check (status in ('pending', 'connected', 'invalid')),
  account_ref text,
  scopes text[] not null default '{}',
  -- the connection's own Vault secret (connection_secret_store), or none; deleting the row deletes it
  vault_secret_name text check (vault_secret_name is null or vault_secret_name = 'conn_' || provider || '_' || client_id),
  last_error_code text,
  next_poll_at timestamptz,
  poll_locked_until timestamptz,
  poll_cursor text,
  connected_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  -- the default payment provider lives in payment_settings (Task 24)
  unique (client_id, provider)
);
create index connections_connected_by_idx on public.connections (connected_by);

-- The delete_ghl_secret pattern. Security definer, owned by postgres: vault is closed to the roles that delete connections.
create function private.delete_connection_secret() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from vault.secrets where name = old.vault_secret_name;
  return old;
end;
$$;
revoke execute on function private.delete_connection_secret() from public, anon, authenticated, service_role;

create trigger delete_connection_secret after delete on public.connections
  for each row execute function private.delete_connection_secret();

-- ---------------------------------------------------------------- sending rules

-- One row per client, written by owners and admins (the window, the caps, the holds, the providers) and by the engine (A2P, Twilio ids,
-- the STOP confirmation). Owners may narrow the quiet window, never widen it (Decision 3). No row yet: the gate reads every field as
-- unset, so texts wait for A2P approval.
create table public.messaging_settings (
  client_id bigint primary key references public.clients (id) on delete cascade,
  a2p_status text not null default 'not_started' check (a2p_status in ('not_started', 'submitted', 'approved', 'rejected', 'suspended')),
  twilio_subaccount_sid text,
  messaging_service_sid text,
  sms_provider text not null default 'twilio' check (sms_provider in ('twilio', 'telnyx', 'ghl')),
  -- the provider whose registration a2p_status describes (Tasks 29, 59, 70 write both)
  a2p_provider text check (a2p_provider in ('twilio', 'telnyx', 'ghl')),
  email_provider text check (email_provider in ('gmail', 'microsoft', 'resend')),
  -- counsel holds (gate 2): every message of the client, or of the listed workflow ids
  holds jsonb not null default '{"all": false, "workflows": []}'
    check (jsonb_typeof(holds) = 'object' and jsonb_typeof(holds -> 'all') = 'boolean' and jsonb_typeof(holds -> 'workflows') = 'array'
           and not jsonb_path_exists(holds, '$.workflows[*] ? (@.type() != "number")')),
  -- set: the client's workflows are paused (GHL row O16; Task 6 stops claiming its runs)
  paused_reason text check (paused_reason is null or char_length(paused_reason) between 1 and 200),
  marketing_sms_per_day int not null default 3 check (marketing_sms_per_day between 0 and 3),
  sms_per_day int not null default 5 check (sms_per_day between 0 and 5),
  quiet_start time not null default '09:00' check (quiet_start >= '09:00'),
  quiet_end time not null default '20:00',
  sunday_start time not null default '12:00' check (sunday_start >= '12:00'),
  stop_confirmation boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (quiet_end <= '20:00' and quiet_end > quiet_start),
  check (sunday_start < quiet_end)
);

create trigger audit_settings after insert or update or delete on public.messaging_settings
  for each row execute function private.audit_settings();

-- ---------------------------------------------------------------- suppressions (private)

-- The phone numbers a client may no longer text (STOP, an opt-out phrase, Twilio 21610, GHL's DND, by hand), by the SHA-256 of the
-- E.164 number, so a suppression outlives the contact (spec §14 item 4). Never trimmed (CH §3, §7: 5+ years). A later START sets
-- lifted_at (Task 28's sms_opt_in); the gate skips lifted rows (EF36). Written and read by definer functions only.
create table private.sms_suppressions (
  client_id bigint not null references public.clients (id) on delete cascade,
  phone_sha256 bytea not null check (octet_length(phone_sha256) = 32),
  source text not null check (source in ('stop', 'opt_out_phrase', '21610', 'ghl_dnd', 'manual')),
  created_at timestamptz not null default now(),
  lifted_at timestamptz,
  primary key (client_id, phone_sha256)
);
revoke all on private.sms_suppressions from public, anon, authenticated, service_role;

create function private.phone_hash(p_phone text) returns bytea
language sql immutable strict parallel safe set search_path = ''
as $$
  select sha256(convert_to(p_phone, 'UTF8'));
$$;

-- ---------------------------------------------------------------- redaction of stored bodies (EN4, EN14, EF9)

-- p_text cut at every match of p_pattern, in order: odd tokens are the text between matches, even tokens the matches. p_pattern has
-- two groups: a part that stays with the text before, then the match itself. before: the token before (for a look at what precedes).
create function private.regexp_tokens(p_text text, p_pattern text, p_flags text) returns table (i bigint, part text, before text)
language sql immutable strict parallel safe set search_path = ''
as $$
  select u.i, u.part, lag(u.part) over (order by u.i)
  from unnest(string_to_array(regexp_replace(p_text, p_pattern, '\1' || chr(1) || '\2' || chr(1), p_flags), chr(1)))
    with ordinality as u (part, i);
$$;

-- p_text with every SSN and card number F's check finds replaced by "[number removed]", the rest unchanged; p_text itself when there is
-- none. The steps and patterns are those of stripSensitive (src/lib/funding/sensitive.ts) and private.sensitive_kind
-- (20261009110510_sensitive_guard_v2.sql): SSNs first (dashed or spaced, or nine digits after a label; the label stays), then, with
-- those gone and slashed dates set apart, cards as whole runs of digits joined by single spaces or dashes and not after a "+".
-- No-break spaces count as spaces (and stay where no number is). Each step rebuilds the text in one pass, so a long body with many
-- numbers stays fast. sensitive_guard.test.sql runs the shared case table through it. If the check still finds a number afterwards,
-- every digit goes (it never should).
create function private.mask_sensitive(p_text text) returns text
language plpgsql immutable strict parallel safe set search_path = ''
as $$
declare
  -- an SSN SSA issues or an ITIN; a card number of a length its network issues (as in private.sensitive_kind)
  c_issued constant text := '^(?:(?!000|666|9)[0-9]{3}(?!00)[0-9]{2}(?!0000)[0-9]{4}|9[0-9]{2}(?:5[0-9]|6[0-5]|7[0-9]|8[0-8]|9[0-2]|9[4-9])[0-9]{4})$';
  c_card constant text := '^(?:4(?:[0-9]{15}|[0-9]{18})|(?:5[1-5][0-9][0-9]|222[1-9]|22[3-9][0-9]|2[3-6][0-9][0-9]|27[01][0-9]|2720)[0-9]{12}|3[47][0-9]{13}|3(?:0[0-5]|[689][0-9])[0-9]{11,16}|(?:6011|6[245][0-9][0-9]|35(?:2[89]|[3-8][0-9]))[0-9]{12,15})$';
  c_sp constant text := ' ' || chr(160) || chr(8199) || chr(8239);  -- a space or a no-break space
  c_mask constant text := '[number removed]';
  v text := p_text;
begin
  if private.sensitive_kind(p_text) is null then
    return p_text;
  end if;
  if strpos(p_text, chr(1)) > 0 or strpos(p_text, chr(2)) > 0 then  -- the markers below; never in a real message
    return regexp_replace(p_text, '[0-9]', '#', 'g');
  end if;
  -- SSNs, dashed or spaced
  select string_agg(case when t.i % 2 = 0 and translate(t.part, '-' || c_sp, '') ~ c_issued then c_mask else t.part end, '' order by t.i)
  into v
  from private.regexp_tokens(v, '()((?<![0-9-])[0-9]{3}[-' || c_sp || '][0-9]{2}[-' || c_sp || '][0-9]{4}(?![0-9-]))', 'g') t;
  -- nine digits right after an SSN label
  select string_agg(case when t.i % 2 = 0 and t.part ~ c_issued then c_mask else t.part end, '' order by t.i)
  into v
  from private.regexp_tokens(v, '((?<![a-z])(?:ssn|ss#|social[' || c_sp || ']security|soc\.?[' || c_sp || ']?sec\.?)(?:[' || c_sp
                                || ']number|[' || c_sp || ']no\.?|[' || c_sp || ']#)?[' || c_sp || ':#.=-]{0,3})([0-9]{9})(?![0-9])', 'gi') t;
  -- a slashed date (an expiry) is set apart, so a card written next to one is a run of its own
  v := regexp_replace(v, '(?<![0-9/])[0-9]{1,2}/(?:[0-9]{1,2}/)?[0-9]{2}(?:[0-9]{2})?(?![0-9/])', chr(2) || '\&' || chr(2), 'g');
  select string_agg(case when t.i % 2 = 0 and right(t.before, 1) is distinct from '+' and translate(t.part, '-' || c_sp, '') ~ c_card
                              and private.luhn(translate(t.part, '-' || c_sp, '')) then c_mask else t.part end, '' order by t.i)
  into v
  from private.regexp_tokens(v, '([+]?)([0-9](?:[' || c_sp || '-]?[0-9])*)', 'g') t;
  v := replace(v, chr(2), '');
  if private.sensitive_kind(v) is not null then
    return regexp_replace(v, '[0-9]', '#', 'g');
  end if;
  return v;
end;
$$;

-- A stored subject or body: document and proposal links (a 43-character token after /d/ or /p/) become "[document link]" and
-- "[proposal link]", then SSNs and card numbers "[number removed]". Links first: a token can hold a run of digits.
create function private.redact_text(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select private.mask_sensitive(
    regexp_replace(regexp_replace(p_text, 'https?://\S*/d/[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
                   'https?://\S*/p/[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'));
$$;

-- Only the stored row changes, never the text sent. Security definer, owned by postgres: the engine (service role) inserts messages
-- and has no usage on schema private.
create function private.redact_message() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.subject is distinct from old.subject or new.body is distinct from old.body then
    new.subject := private.redact_text(new.subject);
    new.body := private.redact_text(new.body);
  end if;
  return new;
end;
$$;

create trigger redact_message before insert or update on public.messages
  for each row execute function private.redact_message();

-- ---------------------------------------------------------------- connection secrets (service role only)

-- A connection secret is named conn_<provider>_<client id>, or conn_hook_<endpoint id> for a webhook endpoint of the client (Task 11);
-- anything else is 22023, so no other Vault secret (a GHL token, another client's) is reached through these functions. plpgsql binds
-- late: public.webhook_endpoints is read only for a conn_hook_ name, and until Task 11 creates it every such name is refused (EF44).
create function private.connection_secret_name_check(p_client_id bigint, p_name text) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if p_client_id is null or p_name is null or not exists (select 1 from public.clients c where c.id = p_client_id) then
    raise exception 'not a connection secret of this client' using errcode = '22023';
  end if;
  if p_name ~ '^conn_hook_[0-9]{1,18}$' then
    if to_regclass('public.webhook_endpoints') is null then
      raise exception 'not a connection secret of this client' using errcode = '22023';
    end if;
    if not exists (select 1 from public.webhook_endpoints e where e.id = substr(p_name, 11)::bigint and e.client_id = p_client_id) then
      raise exception 'not a connection secret of this client' using errcode = '22023';
    end if;
  elsif p_name !~ ('^conn_[a-z][a-z0-9_]{0,39}_' || p_client_id || '$') then
    raise exception 'not a connection secret of this client' using errcode = '22023';
  end if;
end;
$$;
revoke execute on function private.connection_secret_name_check(bigint, text) from public, anon, authenticated, service_role;

-- Creates or replaces the secret; its Vault id. The ghl_token_store pattern: one writer per name, so two saves never both create it.
create function public.connection_secret_store(p_client_id bigint, p_name text, p_secret text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform private.connection_secret_name_check(p_client_id, p_name);
  if p_secret is null or btrim(p_secret) = '' then
    raise exception 'secret is empty' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('connection_secret_store:' || p_name, 0));
  select s.id into v_id from vault.secrets s where s.name = p_name;
  if v_id is null then
    v_id := vault.create_secret(p_secret, p_name, 'Connection secret');
  else
    perform vault.update_secret(v_id, p_secret);
  end if;
  return v_id;
end;
$$;

-- The secret, or null when there is none. Read for one call only (spec §11); never logged.
create function public.connection_secret_read(p_client_id bigint, p_name text) returns text
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.connection_secret_name_check(p_client_id, p_name);
  return (select d.decrypted_secret from vault.decrypted_secrets d where d.name = p_name);
end;
$$;

revoke execute on function public.connection_secret_store(bigint, text, text), public.connection_secret_read(bigint, text)
  from public, anon, authenticated;
grant execute on function public.connection_secret_store(bigint, text, text), public.connection_secret_read(bigint, text) to service_role;

-- ---------------------------------------------------------------- the gate's clocks

-- Null when p_at is inside the window in p_zone (Mon-Sat p_start to p_end, Sun p_sunday_start to p_end, the end excluded), else the
-- next opening instant, (local date + start) at time zone p_zone, so a daylight saving change keeps the local time.
create function private.sms_open_at(p_zone text, p_at timestamptz, p_start time, p_end time, p_sunday_start time) returns timestamptz
language plpgsql stable set search_path = ''
as $$
declare
  v_local timestamp;
  v_day date;
  v_start time;
begin
  if p_zone is null or p_at is null or p_start is null or p_end is null or p_sunday_start is null then
    raise exception 'the quiet window needs a zone, a time and its hours' using errcode = '22023';
  end if;
  v_local := p_at at time zone p_zone;
  v_day := v_local::date;
  if v_local::time >= p_end then
    v_day := v_day + 1;
  end if;
  v_start := case when extract(isodow from v_day) = 7 then p_sunday_start else p_start end;
  if v_day = v_local::date and v_local::time >= v_start then
    return null;
  end if;
  return (v_day + v_start) at time zone p_zone;
end;
$$;

-- Null when a text may go now. Known zone: its window. Unknown zone: open only when open in both New York and Los Angeles (the overlap
-- of the continental zones, spec §5 gate 6), found by moving to the later of the two openings until both agree. Unknown zone with an
-- Alaska or Hawaii number: ZN001 (the gate holds ZONE_NEEDED).
create function private.quiet_until(p_zone text, p_phone text, p_at timestamptz, s public.messaging_settings) returns timestamptz
language plpgsql stable set search_path = ''
as $$
declare
  v_at timestamptz := p_at;
  v_ny timestamptz;
  v_la timestamptz;
begin
  if p_zone is not null then
    return private.sms_open_at(p_zone, p_at, s.quiet_start, s.quiet_end, s.sunday_start);
  end if;
  if p_phone ~ '^\+1(907|808)' then
    raise exception 'Set this contact''s time zone' using errcode = 'ZN001';
  end if;
  for i in 1 .. 10 loop
    v_ny := private.sms_open_at('America/New_York', v_at, s.quiet_start, s.quiet_end, s.sunday_start);
    v_la := private.sms_open_at('America/Los_Angeles', v_at, s.quiet_start, s.quiet_end, s.sunday_start);
    if v_ny is null and v_la is null then
      return nullif(v_at, p_at);
    end if;
    v_at := greatest(v_ny, v_la);
  end loop;
  raise exception 'no common window' using errcode = '22023';
end;
$$;

-- Null unless the client's local date (clients.timezone) is a closed day; then the local midnight after the range ends, carried on
-- through adjacent or overlapping ranges. A yearly range is compared by month and day: its occurrence starting last year or this year
-- (ranges are shorter than 366 days), so a range across New Year holds too; Feb 29 falls on Feb 28 in other years.
create function private.closed_until(p_client_id bigint, p_at timestamptz) returns timestamptz
language plpgsql stable set search_path = ''
as $$
declare
  v_zone text;
  v_day date;
  v_next date;
begin
  select c.timezone into strict v_zone from public.clients c where c.id = p_client_id;
  v_day := (p_at at time zone v_zone)::date;
  for i in 1 .. 400 loop
    select max(o.ends_on) + 1 into v_next
    from public.client_closed_days d
    cross join lateral (
      select d.starts_on, d.ends_on where not d.repeats_yearly
      union all
      select y.s, y.s + (d.ends_on - d.starts_on)
      from (select (d.starts_on + make_interval(years => n - extract(year from d.starts_on)::int))::date as s
            from unnest(array[extract(year from v_day)::int - 1, extract(year from v_day)::int]) n) y
      where d.repeats_yearly
    ) o (starts_on, ends_on)
    where d.client_id = p_client_id and v_day between o.starts_on and o.ends_on;
    if v_next is null then
      return case when i > 1 then v_day::timestamp at time zone v_zone end;
    end if;
    v_day := v_next;
  end loop;
  raise exception 'closed days never end' using errcode = '22023';
end;
$$;

create function private.status_only_sms(p_client_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce((select c.pack_key in ('funding', 'credit-repair') from public.clients c where c.id = p_client_id), false);
$$;
comment on function private.status_only_sms(bigint) is
  'F rule 14; Twilio rejects credit-repair and loan content (Renan 2026-10-09); `STATUS_ONLY_PACKS` in `src/lib/automation/content.ts` holds the same two keys';

-- ---------------------------------------------------------------- the gate

-- { decision, reason?, until?, fallback?, first_sms }. until is timestamptz text in UTC ('2026-10-15 14:00:00+00').
create function private.gate_result(p_decision text, p_reason text, p_until timestamptz, p_fallback text, p_first_sms boolean) returns jsonb
language sql stable set search_path = '' set timezone = 'UTC' set datestyle = 'ISO, MDY'
as $$
  select jsonb_strip_nulls(jsonb_build_object('decision', p_decision, 'reason', p_reason, 'until', p_until::text, 'fallback', p_fallback))
         || jsonb_build_object('first_sms', p_first_sms);
$$;

-- Whether one message may go to a contact now: 'send', 'hold' until a time, or 'block' with a fallback ('email': the SMS step's email
-- fallback runs its own gate; 'task'; 'none': the run goes on, nobody chases a person who opted out). The caller holds
-- pg_advisory_xact_lock(hashtextextended('send:' || p_contact_id, 0)), so two workflows never pass a cap together. In order, the first
-- failure decides:
--   1 TEXT_BACK_BLOCKED  a text in a workflow a call started (trigger kind call.*; TriggerSpec.call)
--   2 COUNSEL_HOLD       the client, or this workflow, is held (any message)
--   2a status-only client (F rule 14), texts only: SMS_PROVIDER_NOT_ALLOWED unless through GHL; SMS_CONTENT_CLASS unless a
--                        transactional status, document, stip or appointment text; SMS_NOT_A_CLIENT when the contact has no deal
--   3 consent            the latest row (newest captured_at, then highest id: consentsInForce). A text needs granted, a marketing
--                        email granted, a transactional email "not revoked". NO_CONSENT or OPTED_OUT.
--   4 OPTED_OUT          the phone is suppressed (lifted rows skipped)
--   5 A2P_NOT_APPROVED   texts need A2P approved for the provider that sends them
--   6 CLOSED_DAY         unless p_send_anyway; then, for texts, QUIET_HOURS or ZONE_NEEDED (24 h, a task to set the zone)
--   7 caps over the last 24 h of sent messages: CAP_MARKETING, CAP_SMS, CAP_CHASE, held until the oldest counted one is 24 h old
-- first_sms: no text has gone to the contact before. Any error holds GATE_ERROR for 15 minutes (fail closed).
create function private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                  p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  v_sms boolean := p_channel = 'sms';
  v_s public.messaging_settings;
  v_phone text;
  v_zone text;
  v_first boolean;
  v_consent text;
  v_until timestamptz;
  v_marketing int;
  v_marketing_oldest timestamptz;
  v_texts int;
  v_texts_oldest timestamptz;
  v_chase_oldest timestamptz;
begin
  if p_client_id is null or p_contact_id is null or p_at is null or p_channel is null or p_channel not in ('sms', 'email')
     or p_purpose is null or p_purpose not in ('marketing', 'transactional') then
    raise exception 'not a customer message' using errcode = '22023';
  end if;
  select k.phone, k.timezone into strict v_phone, v_zone from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id;
  select * into v_s from public.messaging_settings m where m.client_id = p_client_id;
  v_first := not exists (select 1 from public.messages m
                         where m.client_id = p_client_id and m.contact_id = p_contact_id and m.channel = 'sms' and m.direction = 'out'
                           and m.status = any (c_counted));

  -- 1
  if v_sms and exists (select 1 from public.workflows w, unnest(w.trigger_kinds) t (kind)
                       where w.id = p_workflow_id and w.client_id = p_client_id and t.kind like 'call.%') then
    return private.gate_result('block', 'TEXT_BACK_BLOCKED', null, 'task', v_first);
  end if;
  -- 2
  if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(p_workflow_id), false) then
    return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', v_first);
  end if;
  -- 2a
  if v_sms and private.status_only_sms(p_client_id) then
    if v_s.sms_provider is distinct from 'ghl' then
      return private.gate_result('block', 'SMS_PROVIDER_NOT_ALLOWED', null, 'email', v_first);
    end if;
    if p_purpose <> 'transactional' or p_content_class is null or p_content_class not in ('status', 'document', 'stip', 'appointment') then
      return private.gate_result('block', 'SMS_CONTENT_CLASS', null, 'email', v_first);
    end if;
    if not exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.contact_id = p_contact_id) then
      return private.gate_result('block', 'SMS_NOT_A_CLIENT', null, 'email', v_first);
    end if;
  end if;
  -- 3
  select c.status into v_consent
  from public.consents c
  where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = p_channel and c.purpose = p_purpose
  order by c.captured_at desc, c.id desc
  limit 1;
  if v_consent = 'revoked' then
    return private.gate_result('block', 'OPTED_OUT', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  if v_consent is null and (v_sms or p_purpose = 'marketing') then
    return private.gate_result('block', 'NO_CONSENT', null, case when v_sms then 'email' else 'task' end, v_first);
  end if;
  -- 4
  if v_sms and exists (select 1 from private.sms_suppressions x
                       where x.client_id = p_client_id and x.phone_sha256 = private.phone_hash(v_phone) and x.lifted_at is null) then
    return private.gate_result('block', 'OPTED_OUT', null, 'email', v_first);
  end if;
  -- 5
  if v_sms and not coalesce(v_s.a2p_status = 'approved' and v_s.a2p_provider = v_s.sms_provider, false) then
    return private.gate_result('block', 'A2P_NOT_APPROVED', null, 'email', v_first);
  end if;
  -- 6
  if not coalesce(p_send_anyway, false) then
    v_until := private.closed_until(p_client_id, p_at);
    if v_until is not null then
      return private.gate_result('hold', 'CLOSED_DAY', v_until, null, v_first);
    end if;
  end if;
  if v_sms then
    v_until := private.quiet_until(v_zone, v_phone, p_at, v_s);
    if v_until is not null then
      return private.gate_result('hold', 'QUIET_HOURS', v_until, null, v_first);
    end if;
  end if;
  -- 7
  if v_sms or p_kind = 'chase' then
    select count(*) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           min(m.created_at) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           count(*) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.kind = 'chase')
    into v_marketing, v_marketing_oldest, v_texts, v_texts_oldest, v_chase_oldest
    from public.messages m
    where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.status = any (c_counted)
      and m.created_at > p_at - interval '24 hours' and m.created_at <= p_at;
    -- a cap of 0 with nothing counted holds a day at a time
    if v_sms and p_purpose = 'marketing' and v_marketing >= v_s.marketing_sms_per_day then
      return private.gate_result('hold', 'CAP_MARKETING', coalesce(v_marketing_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if v_sms and v_texts >= v_s.sms_per_day then
      return private.gate_result('hold', 'CAP_SMS', coalesce(v_texts_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if p_kind = 'chase' and v_chase_oldest is not null then
      return private.gate_result('hold', 'CAP_CHASE', v_chase_oldest + interval '24 hours', null, v_first);
    end if;
  end if;
  return private.gate_result('send', null, null, null, v_first);
exception
  when sqlstate 'ZN001' then
    return private.gate_result('hold', 'ZONE_NEEDED', p_at + interval '24 hours', 'task', v_first);
  when others then
    return private.gate_result('hold', 'GATE_ERROR', coalesce(p_at, now()) + interval '15 minutes', null, v_first);
end;
$$;

revoke execute on function private.phone_hash(text), private.regexp_tokens(text, text, text), private.mask_sensitive(text),
  private.redact_text(text), private.redact_message(), private.sms_open_at(text, timestamptz, time, time, time),
  private.quiet_until(text, text, timestamptz, public.messaging_settings), private.closed_until(bigint, timestamptz),
  private.status_only_sms(bigint), private.gate_result(text, text, timestamptz, text, boolean),
  private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz)
  from public, anon, authenticated, service_role;

-- The gate for the test run (Task 14): any member who reaches the client, after MFA. No lock: it sends nothing.
create function public.send_gate_preview(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                         p_content_class text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  return private.send_gate(p_client_id, p_contact_id, p_channel, p_purpose, p_workflow_id, null, p_content_class, false, now());
end;
$$;
revoke execute on function public.send_gate_preview(bigint, bigint, text, text, bigint, text) from public, anon;
grant execute on function public.send_gate_preview(bigint, bigint, text, text, bigint, text) to authenticated;

-- The workflow-level closed-day pause for the engine (Task 9): the service role has no usage on schema private.
create function public.engine_closed_until(p_client_id bigint, p_at timestamptz) returns timestamptz
language sql stable security definer set search_path = ''
as $$
  select private.closed_until(p_client_id, p_at);
$$;
revoke execute on function public.engine_closed_until(bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.engine_closed_until(bigint, timestamptz) to service_role;

-- ---------------------------------------------------------------- updated_at, RLS, grants, policies

create trigger set_updated_at before update on public.messages for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.connections for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.messaging_settings for each row execute function private.set_updated_at();

alter table public.messages enable row level security;
alter table public.connections enable row level security;
alter table public.messaging_settings enable row level security;

revoke all on public.messages, public.connections, public.messaging_settings from anon, authenticated, service_role;
grant select on public.messages, public.connections, public.messaging_settings to authenticated;
-- owners and admins set the sending rules (policies below); the A2P fields, Twilio ids and the STOP confirmation are the engine's
grant insert (client_id, sms_provider, email_provider, holds, paused_reason, marketing_sms_per_day, sms_per_day, quiet_start, quiet_end,
              sunday_start),
      update (sms_provider, email_provider, holds, paused_reason, marketing_sms_per_day, sms_per_day, quiet_start, quiet_end, sunday_start)
  on public.messaging_settings to authenticated;
grant select, insert, update, delete on public.messages, public.connections, public.messaging_settings to service_role;

create policy messages_select on public.messages for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy connections_select on public.connections for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy messaging_settings_select on public.messaging_settings for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));
create policy messaging_settings_insert on public.messaging_settings for insert to authenticated
  with check (client_id = any (array(select private.admin_client_ids())));
create policy messaging_settings_update on public.messaging_settings for update to authenticated
  using (client_id = any (array(select private.admin_client_ids())))
  with check (client_id = any (array(select private.admin_client_ids())));
