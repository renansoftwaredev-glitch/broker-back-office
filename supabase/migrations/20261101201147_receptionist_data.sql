-- Task RXa-1 (spec rx-receptionist-spec.md revision 2.2, §5, §6, §7.7, §9.6, §14, §15; Rulings EN513 to EN516): the receptionist's data.
-- Every change only adds (§15.8: sockets on an older deployment keep working while this one serves relay, status and recording).
--  * public.receptionist_settings: one row per client. status draft, live or paused (with its reason); record is on by default and
--    retention has no default: the owner chooses 90 days, 13 months or keep when turning recording on (EN514 Q3), and a live receptionist
--    that records must hold that choice (a check, so no path can go live without it). The template, voice, name greeting, allowed lists,
--    on-call people (at most 3), keys 2 and 3, who takes messages and who approved what. Members and the service role read it; only
--    definers write it (no write grant to any API role, the service role included: fix round 1, m8).
--  * phone_numbers: receptionist_mode (off until go-live; backup, after_hours, always) and text_optin_listed with who and when (agency
--    staff set it in RXb-2). Members read them with the rest of the number; no member write grant, as before.
--  * calls: handled_by ('receptionist' or null), caller_verified (only exactly TN-Validation-Passed-A, set by `in`, NI2) and
--    recording_hidden_at; the outcome check gains the receptionist's answered, message_taken, transferred, emergency, spam and hung_up
--    (booked is both; RECEPTIONIST_OUTCOMES in src/lib/receptionist/outcomes.ts holds the same seven).
--  * call_transcripts: origin (recording by default, or receptionist); source_ref may be null for the receptionist's only.
--  * private.blocked_callers: a client's blocked numbers by hash, with the last 4 digits and the contact so Settings can show and remove them
--    (M3). No API role reads it, and row-level security is on with no policy (closed even if a grant ever slips; fix m1). RXa-4 adds the
--    people's functions.
--  * public.receptionist_sessions: one per receptionist call (call_id unique), id a uuid (the socket's path segment, §7.7). Members read
--    every column but key_sha256, turns and caller_sha256 (§15.2); the service role reads it; only definers write it (no write grant to
--    any API role, so the claim, rotation and close are the only way to the key and the generation, and NI1's "an older generation is
--    refused" is the database's; fix m8). A socket is never open on an unspent key (a check; fix m6). The session goes with its call (on
--    delete cascade): the 13-month call trim, an erased call and a purged client take it along.
--  * public.call_record re-created from its newest body (20261017212339_calls_outbound.sql) for one new field: caller_verified, which `in`
--    passes. Everything else is unchanged, so a caller who hangs up during the notice still ends unanswered and emits call.missed (Nm1).
--    Grants restated.
--  * private.receptionist_blocked(client): the entitlements, in order: a funding, credit-repair or hipaa pack RC001; no receptionist in the
--    plan or no AI at all RC002; a plan with no receptionist minutes limit RC018 unless the client is internal (EN514 Q5; go-live reuses
--    it, RXc-3); the $20 AI cap reached RC006 (the model's cap, which speech never counts against); no minute left this month RC005, read
--    only (usage_take's rules: internal or a JSON null is no cap, a missing cap is 0). Null when it may answer.
--  * public.receptionist_session_begin (service role): the call's checks (a client in Deleted or a demo agency never answers; a call
--    answered or ended gets none; the number must have calls on and the receptionist not off; the receptionist live, else not_live or
--    paused), then the entitlements, the blocked list (RC015) and the per-caller limit (3 answered calls or 30 minutes a day, the client's
--    day; withheld numbers share one bucket; §9.6), then the session with notice_sent_at (the notice is the first verb of its answer, NC1)
--    and a one-time key, of which only the hash is kept. Returns {session, key} or {handoff: code}, writing nothing on a hand-off; a call
--    that already has its session is call_over (fix m5). It never marks the call answered and takes no minute (Nm1).
--  * private.receptionist_answer(session): the session's first minute (usage_take, never past the cap) and the call marked answered and
--    handled by the receptionist, once; refused once status has recorded the call's end (fix m3); a test call takes no minute and marks no
--    call (§11.3; fix m2). public.receptionist_socket_claim (the §7.7 lock: the key's hash, unused, not ended, the notice
--    sent, the call's CallSid and the client's AccountSid; answers the generation) and public.receptionist_key_answered (the `key` step
--    before any claim) call it.
--  * public.receptionist_key_rotate (relay only, NI1): a new key, the lock cleared, the generation bumped. public.receptionist_socket_close:
--    clears the lock only for the current generation, so a cut-off socket cannot release a newer one's.

-- ---------------------------------------------------------------- settings

create table public.receptionist_settings (
  client_id bigint primary key references public.clients (id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'live', 'paused')),
  paused_reason text check (paused_reason in ('minutes', 'cap', 'tests', 'owner')),
  template_key text check (template_key ~ '^[a-z][a-z0-9-]{0,62}$'),
  template_version int check (template_version >= 1),
  voice text check (voice ~ '^[a-z0-9-]{1,60}$'),
  record boolean not null default true,
  retention text check (retention in ('90_days', '13_months', 'keep')), -- no default (EN514 Q3)
  name_greeting boolean not null default false,
  allowed_calendars bigint[] not null default '{}' check (array_position(allowed_calendars, null) is null and cardinality(allowed_calendars) <= 100),
  -- object.key, contact only in v1 (§8.4)
  allowed_fields text[] not null default '{}'
    check (array_to_string(allowed_fields, ',') ~ '^(contact\.[a-z][a-z0-9_]{0,62}(,contact\.[a-z][a-z0-9_]{0,62}){0,49})?$' and array_position(allowed_fields, null) is null),
  allowed_workflows bigint[] not null default '{}' check (array_position(allowed_workflows, null) is null and cardinality(allowed_workflows) <= 100),
  -- in the order they are called (§9.3); member ids carry no foreign key, as calls.placed_by
  on_call uuid[] not null default '{}' check (array_position(on_call, null) is null and cardinality(on_call) <= 3),
  key_2 jsonb check (key_2 is null or (jsonb_typeof(key_2) = 'object' and coalesce(key_2 ->> 'kind' in ('person', 'team', 'message'), false))),
  key_3 jsonb check (key_3 is null or (jsonb_typeof(key_3) = 'object' and coalesce(key_3 ->> 'kind' in ('person', 'team', 'message'), false))),
  message_to uuid,
  emergency_approved_by uuid,
  emergency_approved_at timestamptz,
  not_health_by uuid,
  not_health_at timestamptz,
  live_by uuid,
  live_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint receptionist_settings_paused_reason check ((status = 'paused') = (paused_reason is not null)),
  constraint receptionist_settings_retention_chosen check (status <> 'live' or not record or retention is not null)
);
create trigger set_updated_at before update on public.receptionist_settings for each row execute function private.set_updated_at();

alter table public.receptionist_settings enable row level security;
revoke all on public.receptionist_settings from anon, authenticated, service_role;
grant select on public.receptionist_settings to authenticated;
grant select on public.receptionist_settings to service_role; -- only definers write it (fix m8)
create policy receptionist_settings_select on public.receptionist_settings for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- numbers, calls and transcripts

alter table public.phone_numbers
  add column receptionist_mode text not null default 'off' check (receptionist_mode in ('off', 'backup', 'after_hours', 'always')),
  add column text_optin_listed boolean not null default false,
  add column text_optin_by uuid,
  add column text_optin_at timestamptz;

alter table public.calls
  add column handled_by text check (handled_by = 'receptionist'),
  add column caller_verified boolean not null default false,
  add column recording_hidden_at timestamptz;
alter table public.calls drop constraint calls_outcome_choice;
alter table public.calls add constraint calls_outcome_choice
  check (outcome is null or outcome in ('connected', 'left_voicemail', 'no_answer', 'wrong_number', 'booked', 'do_not_call',
                                        'answered', 'message_taken', 'transferred', 'emergency', 'spam', 'hung_up'));

alter table public.call_transcripts
  add column origin text not null default 'recording' check (origin in ('recording', 'receptionist')),
  alter column source_ref drop not null,
  add constraint call_transcripts_source_ref_origin check (origin = 'receptionist' or source_ref is not null);

-- ---------------------------------------------------------------- blocked callers

create table private.blocked_callers (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  number_sha256 bytea not null check (octet_length(number_sha256) = 32), -- private.phone_hash of the E.164 number
  last4 text not null check (last4 ~ '^[0-9]{4}$'),
  contact_id bigint,
  blocked_by uuid,
  blocked_at timestamptz not null default now(),
  unique (client_id, number_sha256),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id)
);
create index blocked_callers_client_id_contact_id_idx on private.blocked_callers (client_id, contact_id);
alter table private.blocked_callers enable row level security; -- no policy: closed even if a grant ever slips (fix m1)
revoke all on private.blocked_callers from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- sessions

create table public.receptionist_sessions (
  id uuid primary key default gen_random_uuid(),
  client_id bigint not null references public.clients (id) on delete cascade,
  call_id bigint unique, -- null for a text test
  contact_id bigint,
  kind text not null check (kind in ('live', 'test_call', 'test_text')),
  caller_sha256 bytea check (octet_length(caller_sha256) = 32), -- private.phone_hash of the number, or of 'withheld'
  caller_verified boolean not null default false,
  key_sha256 bytea check (octet_length(key_sha256) = 32),
  key_used_at timestamptz,
  socket_open_at timestamptz,
  socket_gen int not null default 0 check (socket_gen >= 0),
  notice_sent_at timestamptz,
  next jsonb check (next is null or (jsonb_typeof(next) = 'object' and coalesce(next ->> 'kind' in ('transfer', 'voicemail', 'hang_up'), false))),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  seconds int check (seconds >= 0),
  minutes_taken int not null default 0 check (minutes_taken >= 0),
  outcome text constraint receptionist_sessions_outcome_check
    check (outcome in ('answered', 'booked', 'message_taken', 'transferred', 'emergency', 'spam', 'hung_up')),
  handover_reason text check (handover_reason ~ '^[a-z_]{1,40}$'),
  life_safety boolean not null default false,
  actions jsonb not null default '[]' check (jsonb_typeof(actions) = 'array' and jsonb_array_length(actions) <= 15),
  turns jsonb not null default '[]' check (jsonb_typeof(turns) = 'array' and char_length(turns::text) <= 60000), -- masked (§8.7)
  latency_p50_ms int check (latency_p50_ms >= 0),
  latency_p95_ms int check (latency_p95_ms >= 0),
  ai_cost_microcents bigint not null default 0 check (ai_cost_microcents >= 0),
  speech_cost_microcents bigint not null default 0 check (speech_cost_microcents >= 0),
  failure text check (failure ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  reconnects int not null default 0 check (reconnects >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  foreign key (client_id, call_id) references public.calls (client_id, id) on delete cascade,
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id),
  check (kind <> 'live' or call_id is not null),
  check (kind = 'test_text' or key_sha256 is not null),
  -- the claim's lock (§7.7): a socket is held only on a spent key, so an unspent key always means no socket (fix m6)
  constraint receptionist_sessions_socket_on_spent_key check (socket_open_at is null or key_used_at is not null)
);
create index receptionist_sessions_client_id_call_id_idx on public.receptionist_sessions (client_id, call_id);
create index receptionist_sessions_client_id_contact_id_idx on public.receptionist_sessions (client_id, contact_id);
create index receptionist_sessions_client_id_started_at_idx on public.receptionist_sessions (client_id, started_at);
create index receptionist_sessions_caller_idx on public.receptionist_sessions (client_id, caller_sha256, started_at); -- the per-caller limit
create trigger set_updated_at before update on public.receptionist_sessions for each row execute function private.set_updated_at();

alter table public.receptionist_sessions enable row level security;
revoke all on public.receptionist_sessions from anon, authenticated, service_role;
grant select (id, client_id, call_id, contact_id, kind, caller_verified, key_used_at, socket_open_at, socket_gen, notice_sent_at, next, started_at, ended_at,
              seconds, minutes_taken, outcome, handover_reason, life_safety, actions, latency_p50_ms, latency_p95_ms, ai_cost_microcents,
              speech_cost_microcents, failure, reconnects, created_at, updated_at)
  on public.receptionist_sessions to authenticated;
grant select on public.receptionist_sessions to service_role; -- only definers write it (fix m8)
create policy receptionist_sessions_select on public.receptionist_sessions for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- call_record (newest body: 20261017212339_calls_outbound.sql)

-- As before, with one more field: caller_verified (the `in` step's StirVerstat check), kept by any later write that does not name it.
create or replace function public.call_record(p_client_id bigint, p_call jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calls;
  v_new boolean;
  v_was boolean;
  v_caller text;
  g jsonb := jsonb_strip_nulls(coalesce(p_call, 'null'::jsonb));
begin
  if p_client_id is null or jsonb_typeof(g) is distinct from 'object' or g ->> 'provider' is null or g ->> 'provider_call_id' is null then
    raise exception 'not a call' using errcode = '22023';
  end if;
  if exists (select 1 from public.clients x where x.id = p_client_id and x.deleted_at is not null) then
    return null; -- EN100: nothing is written for a client in Deleted
  end if;

  -- (not null is checked before the conflict, so a later write that names no direction does not try the insert)
  if g ? 'direction' then
    insert into public.calls (client_id, provider, provider_call_id, direction)
    values (p_client_id, g ->> 'provider', g ->> 'provider_call_id', g ->> 'direction')
    on conflict (client_id, provider, provider_call_id) do nothing
    returning * into c;
  end if;
  v_new := c.id is not null;
  select * into c from public.calls x
  where x.client_id = p_client_id and x.provider = g ->> 'provider' and x.provider_call_id = g ->> 'provider_call_id'
  for update;
  if c.id is null then
    raise exception 'a new call needs its direction' using errcode = '22023';
  end if;
  v_was := c.answered;

  update public.calls x set
    contact_id = coalesce((g ->> 'contact_id')::bigint, x.contact_id),
    phone_number_id = coalesce((g ->> 'phone_number_id')::bigint, x.phone_number_id),
    started_at = coalesce((g ->> 'started_at')::timestamptz, x.started_at),
    duration_seconds = coalesce((g ->> 'duration_seconds')::int, x.duration_seconds),
    -- answered stays answered: callbacks arrive in any order (EN144), and nothing turns a picked-up call into a missed one
    answered = case when x.answered then true else coalesce((g ->> 'answered')::boolean, x.answered) end,
    source = coalesce(g ->> 'source', x.source),
    keyword = coalesce(g ->> 'keyword', x.keyword),
    landing_page = coalesce(g ->> 'landing_page', x.landing_page),
    outcome = coalesce(g ->> 'outcome', x.outcome),
    voicemail_ref = coalesce(g ->> 'voicemail_ref', x.voicemail_ref),
    voicemail_seconds = coalesce((g ->> 'voicemail_seconds')::int, x.voicemail_seconds),
    recording_ref = coalesce(g ->> 'recording_ref', x.recording_ref),
    recording_seconds = coalesce((g ->> 'recording_seconds')::int, x.recording_seconds),
    -- Task RXa-1: the `in` step's StirVerstat check (exactly TN-Validation-Passed-A, NI2)
    caller_verified = coalesce((g ->> 'caller_verified')::boolean, x.caller_verified),
    -- Task R4b-1: the end of a call out (a call in has no status and keeps none)
    status = case
               when coalesce((g ->> 'ended')::boolean, false) and x.status = 'connecting' then 'ended'
               when coalesce((g ->> 'ended')::boolean, false) and x.status = 'ringing_agent' then 'not_connected'
               else x.status
             end
  where x.id = c.id
  returning * into c;

  if v_new and c.contact_id is not null then
    insert into public.activities (client_id, contact_id, type, body) values (p_client_id, c.contact_id, 'call', jsonb_build_object('call_id', c.id));
  end if;
  -- Task R4b-1: a call in only; a call out nobody answered is not a missed call and gives no consent
  if c.direction = 'in' and c.answered is false and v_was is null and c.contact_id is not null then
    select coalesce(nullif(btrim(k.first_name), ''), k.phone, 'a caller') into v_caller from public.contacts k where k.id = c.contact_id and k.client_id = p_client_id;
    perform public.engine_event_add(p_client_id, 'call.missed', c.provider, 'call:' || c.provider_call_id, 'contact', c.contact_id, c.contact_id,
                                    jsonb_build_object('match', jsonb_build_object('provider', c.provider),
                                                       'vars', jsonb_build_object('caller', v_caller, 'call_id', c.id::text)));
    -- Task 93 (EN32, EN179): the caller asked for an answer by calling; their transactional SMS consent for the missed-call reply, unless
    -- their latest SMS consent is revoked or their number texted STOP (the gate checks both again before any text)
    insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
    select p_client_id, k.id, 'sms', 'transactional', 'granted', 'missed_call', 'call ' || c.id
    from public.contacts k
    where k.id = c.contact_id and k.client_id = p_client_id
      and (select x.status from public.consents x where x.client_id = p_client_id and x.contact_id = k.id and x.channel = 'sms'
           order by x.captured_at desc, x.id desc limit 1) is distinct from 'revoked'
      and (select x.status from public.consents x where x.client_id = p_client_id and x.contact_id = k.id and x.channel = 'sms'
             and x.purpose = 'transactional'
           order by x.captured_at desc, x.id desc limit 1) is distinct from 'revoked'
      and not exists (select 1 from private.sms_suppressions s
                      where s.client_id = p_client_id and k.phone is not null and s.phone_sha256 = private.phone_hash(k.phone) and s.lifted_at is null);
  end if;
  return c.id;
end;
$$;
revoke execute on function public.call_record(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.call_record(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- entitlements

create function private.receptionist_blocked(p_client_id bigint) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_setup jsonb;
  v_facts jsonb;
  v_internal boolean;
  v_cap jsonb;
begin
  if private.status_only_sms(p_client_id) or private.pack_hipaa(p_client_id) then
    return 'RC001';
  end if;
  v_setup := private.client_setup(p_client_id);
  v_facts := public.ai_step_facts(p_client_id);
  if v_setup is null or not private.client_has_module(p_client_id, 'ai_agents') or not coalesce((v_facts ->> 'addon')::boolean, false) then
    return 'RC002';
  end if;
  v_internal := coalesce((v_setup ->> 'internal')::boolean, false);
  v_cap := v_setup -> 'caps' -> 'ai_voice_minutes'; -- a JSON null is no limit; missing is 0 (usage_take's rules)
  if not v_internal and jsonb_typeof(v_cap) = 'null' then
    return 'RC018';
  end if;
  if (v_facts ->> 'used_microcents')::bigint >= (v_facts ->> 'cap_cents')::bigint * 1000000 then
    return 'RC006';
  end if;
  if not v_internal
     and coalesce((select u.used from public.usage_counters u
                   where u.client_id = p_client_id and u.metric = 'ai_voice_minutes' and u.month = private.usage_month(p_client_id)), 0)
         >= coalesce(case when jsonb_typeof(v_cap) = 'number' then (v_cap #>> '{}')::numeric end, 0) then
    return 'RC005';
  end if;
  return null;
end;
$$;
revoke execute on function private.receptionist_blocked(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- begin

create function public.receptionist_session_begin(p_client_id bigint, p_call_id bigint, p_from text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_client public.clients;
  v_call public.calls;
  v_status text;
  v_code text;
  v_caller bytea;
  v_day timestamptz;
  v_key text;
  v_id uuid;
begin
  if p_client_id is null or p_call_id is null or p_from !~ '^\+[1-9][0-9]{1,14}$' then
    raise exception 'a client, a call and an E.164 caller (or null for a withheld one)' using errcode = '22023';
  end if;
  select * into v_client from public.clients c where c.id = p_client_id;
  if not found or v_client.deleted_at is not null then
    return jsonb_build_object('handoff', 'not_live'); -- EN100
  end if;
  if exists (select 1 from public.agencies a where a.id = v_client.agency_id and a.is_demo) then
    return jsonb_build_object('handoff', 'demo'); -- a demo agency never answers a real call
  end if;
  select * into v_call from public.calls x where x.id = p_call_id and x.client_id = p_client_id and x.direction = 'in';
  if not found then
    raise exception 'call not found' using errcode = 'P0002';
  end if;
  if v_call.answered or v_call.duration_seconds is not null then
    return jsonb_build_object('handoff', 'call_over'); -- a person took it, or it has ended
  end if;
  if not exists (select 1 from public.phone_numbers n
                 where n.id = v_call.phone_number_id and n.client_id = p_client_id and n.voice_on and n.receptionist_mode <> 'off') then
    return jsonb_build_object('handoff', 'not_live');
  end if;
  select s.status into v_status from public.receptionist_settings s where s.client_id = p_client_id;
  if v_status is distinct from 'live' then
    return jsonb_build_object('handoff', case when v_status = 'paused' then 'paused' else 'not_live' end);
  end if;
  v_code := private.receptionist_blocked(p_client_id);
  if v_code is not null then
    return jsonb_build_object('handoff', v_code);
  end if;

  v_caller := private.phone_hash(coalesce(p_from, 'withheld'));
  if exists (select 1 from private.blocked_callers b where b.client_id = p_client_id and b.number_sha256 = v_caller) then
    return jsonb_build_object('handoff', 'RC015');
  end if;
  -- §9.6 [A]: 3 answered calls or 30 minutes a day per caller, from the client's midnight; a call never answered (a hang-up during the
  -- notice) counts for neither.
  -- ponytail: only answered sessions count, and a call is answered at its claim, so calls placed at the same moment from one number all
  -- pass here (the plan's minutes and the 12-minute call still bound them). Upgrade if it is abused: a pg_advisory_xact_lock on (client,
  -- caller hash) here that also counts this caller's unclaimed live sessions of the last 15 minutes.
  v_day := date_trunc('day', now() at time zone v_client.timezone) at time zone v_client.timezone;
  if (select count(*) >= 3 or coalesce(sum(s.minutes_taken), 0) >= 30
      from public.receptionist_sessions s
      where s.client_id = p_client_id and s.caller_sha256 = v_caller and s.kind = 'live' and s.started_at >= v_day and s.minutes_taken > 0) then
    return jsonb_build_object('handoff', 'caller_limit');
  end if;

  v_key := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.receptionist_sessions (client_id, call_id, contact_id, kind, caller_sha256, caller_verified, key_sha256, notice_sent_at)
  values (p_client_id, p_call_id, v_call.contact_id, 'live', v_caller, v_call.caller_verified, sha256(convert_to(v_key, 'UTF8')), now())
  on conflict (call_id) do nothing
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('handoff', 'call_over'); -- the call has its session already (a repeated `after`, a retried request; fix m5)
  end if;
  return jsonb_build_object('session', v_id, 'key', v_key);
end;
$$;
revoke execute on function public.receptionist_session_begin(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.receptionist_session_begin(bigint, bigint, text) to service_role;

-- ---------------------------------------------------------------- the answered mark, the claim, the rotation, the close

-- The session's first minute and the call marked answered and handled by the receptionist, once. False when no minute is left (the
-- caller then hears the voicemail and the call stays unanswered), and once status has recorded the call's end, so a late claim never turns
-- a missed call into an answered one (fix m3). A test call takes no plan minute and marks no call (§11.3; fix m2). Its callers hold the
-- session's row lock.
create function private.receptionist_answer(p_session uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v public.receptionist_sessions;
begin
  select * into v from public.receptionist_sessions s where s.id = p_session for update;
  if exists (select 1 from public.calls c where c.id = v.call_id and c.client_id = v.client_id and c.duration_seconds is not null) then
    return false;
  end if;
  if v.minutes_taken > 0 or v.kind <> 'live' then
    return true;
  end if;
  if private.usage_take(v.client_id, 'ai_voice_minutes', 1, false) <> 'ok' then
    return false;
  end if;
  update public.calls c set answered = true, handled_by = 'receptionist' where c.id = v.call_id and c.client_id = v.client_id;
  update public.receptionist_sessions s set minutes_taken = 1 where s.id = p_session;
  return true;
end;
$$;
revoke execute on function private.receptionist_answer(uuid) from public, anon, authenticated, service_role;

-- The socket's lock (§7.7): the key's hash, unused, not ended, the notice sent, the session's call and the client's account; then the key
-- is spent and the socket held. Answers the generation every later write carries (NI1), or null. An unused key already means no socket is
-- open (the claim spends it, and only the rotation, which clears the lock, mints another), so socket_open_at is not read here; the
-- socket's upgrade reads it first (RXa-3b).
create function public.receptionist_socket_claim(p_client_id bigint, p_session uuid, p_key text, p_call_sid text, p_account_sid text) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v public.receptionist_sessions;
begin
  select * into v from public.receptionist_sessions s where s.id = p_session and s.client_id = p_client_id for update;
  if not found or v.key_sha256 is distinct from sha256(convert_to(p_key, 'UTF8'))
     or v.key_used_at is not null or v.ended_at is not null or v.notice_sent_at is null
     or not exists (select 1 from public.calls c where c.id = v.call_id and c.client_id = p_client_id and c.provider = 'twilio' and c.provider_call_id = p_call_sid)
     or not exists (select 1 from public.messaging_settings m where m.client_id = p_client_id and m.twilio_account_sid = p_account_sid) then
    return null;
  end if;
  if not private.receptionist_answer(p_session) then
    return null;
  end if;
  update public.receptionist_sessions s set key_used_at = now(), socket_open_at = now() where s.id = p_session;
  return v.socket_gen;
end;
$$;
revoke execute on function public.receptionist_socket_claim(bigint, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.receptionist_socket_claim(bigint, uuid, text, text, text) to service_role;

-- The `key` step's mark when a key comes before any claim (Nm1). True once the call is the receptionist's.
create function public.receptionist_key_answered(p_client_id bigint, p_session uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.receptionist_sessions s
  where s.id = p_session and s.client_id = p_client_id and s.ended_at is null and s.notice_sent_at is not null
  for update;
  if not found then
    return false;
  end if;
  return private.receptionist_answer(p_session);
end;
$$;
revoke execute on function public.receptionist_key_answered(bigint, uuid) from public, anon, authenticated;
grant execute on function public.receptionist_key_answered(bigint, uuid) to service_role;

-- relay's reconnect (§7.5 rule 9, NI1): a new one-time key, the lock cleared and the generation bumped, so the old key is dead and a
-- cut-off socket's writes are refused. Null for a session that has ended or never sent its notice.
create function public.receptionist_key_rotate(p_client_id bigint, p_session uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  update public.receptionist_sessions s
  set key_sha256 = sha256(convert_to(v_key, 'UTF8')), key_used_at = null, socket_open_at = null, socket_gen = s.socket_gen + 1
  where s.id = p_session and s.client_id = p_client_id and s.ended_at is null and s.notice_sent_at is not null;
  return case when found then v_key end;
end;
$$;
revoke execute on function public.receptionist_key_rotate(bigint, uuid) from public, anon, authenticated;
grant execute on function public.receptionist_key_rotate(bigint, uuid) to service_role;

-- A socket's close: clears the lock only while the generation is still that socket's.
create function public.receptionist_socket_close(p_client_id bigint, p_session uuid, p_gen int) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update public.receptionist_sessions s set socket_open_at = null where s.id = p_session and s.client_id = p_client_id and s.socket_gen = p_gen;
  return found;
end;
$$;
revoke execute on function public.receptionist_socket_close(bigint, uuid, int) from public, anon, authenticated;
grant execute on function public.receptionist_socket_close(bigint, uuid, int) to service_role;
