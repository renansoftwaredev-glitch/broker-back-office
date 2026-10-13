-- Automation engine Task 83: calls on the client's own Twilio numbers (forwarding, voicemail, missed calls). No text after a call: lawyer
-- question 1 is parked, so gate 1 (TEXT_BACK_BLOCKED) and the publish check CALL_TRIGGER_SMS stay as they are. No call recording (lawyer
-- question 9): voicemail only, after a greeting that says so; the audio stays in the client's Twilio account and only its RE id is kept.
--  * public.calls: one row per call, by (client, provider, provider's call id); members read them; written by call_record only (the voice
--    route, through the service role). source, keyword, landing_page and outcome are for CallRail (Task 51) and Retell (Task 57).
--  * phone_numbers gains each number's call settings: voice_on, forward_to (up to 3 numbers ringing at once [A]), ring_seconds (10-60 [A]),
--    voicemail_greeting (1-300 characters [A], EN145). Members read them; they change through number_calls_set only.
--  * private.number_voice_before: where the number's calls went before Trifecta took them (its VoiceUrl and the rest, EN143), kept from the
--    first switch-on until calls are switched off and Twilio has it back. Private: a voice address can hold a credential (EN59).
--  * public.call_record (service role): upserts a call by its id from whichever callback arrives (EN144); a call once answered stays
--    answered; the first write adds one timeline line for its contact; the first time a call with a contact is unanswered, call.missed
--    once (external id call:<id>, payload.vars.caller for the alert). A client in Deleted gets nothing (EN100).
--  * public.number_calls_set / number_voice_before (service role, after the owner's or admin's check in TypeScript); audit
--    messaging.number_calls_set, ids only.
--  * private.calls_trim + cron calls-trim: calls older than 13 months (Decision 5), a status-only client's after 5 years (EN2).
--  * EN32b (Task 83's carry): enrollments.from_call, set when a run is started by an event that a run of a call workflow made ("Add to
--    another workflow"), or that such an inheriting run made. private.send_gate (newest body: 20261013100629_resend.sql) blocks a text in a
--    live run that carries the call (gate 1), and takes the channel 'voice' (Task 28b's carry: Do not disturb on calls, consents and closed
--    days apply to a call out; the email-only bounce check is for email only). Nothing else in the gate changes; the revoke is restated.

-- ---------------------------------------------------------------- calls

create table public.calls (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  contact_id bigint,
  phone_number_id bigint,
  provider text not null check (provider ~ '^[a-z][a-z0-9_]{0,31}$'),
  provider_call_id text not null check (char_length(provider_call_id) between 1 and 100),
  direction text not null check (direction in ('in', 'out')),
  started_at timestamptz,
  duration_seconds int check (duration_seconds is null or duration_seconds >= 0),
  answered boolean,
  source text check (source is null or char_length(source) <= 200),
  keyword text check (keyword is null or char_length(keyword) <= 200),
  landing_page text check (landing_page is null or char_length(landing_page) <= 2000),
  outcome text check (outcome is null or char_length(outcome) <= 200),
  -- the recording's id in the client's own account (Twilio's RE...); the audio is never stored here
  voicemail_ref text check (voicemail_ref is null or char_length(voicemail_ref) between 1 and 100),
  voicemail_seconds int check (voicemail_seconds is null or voicemail_seconds >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, provider, provider_call_id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete set null (contact_id),
  foreign key (client_id, phone_number_id) references public.phone_numbers (client_id, id) on delete set null (phone_number_id)
);
create index calls_client_id_contact_id_idx on public.calls (client_id, contact_id);
create index calls_client_id_phone_number_id_idx on public.calls (client_id, phone_number_id);
create trigger set_updated_at before update on public.calls for each row execute function private.set_updated_at();

alter table public.calls enable row level security;
revoke all on public.calls from anon, authenticated, service_role;
grant select on public.calls to authenticated;
grant select, insert, update, delete on public.calls to service_role;
create policy calls_select on public.calls for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- each number's call settings

alter table public.phone_numbers
  add column voice_on boolean not null default false,
  add column forward_to text[] not null default '{}'
    check (array_to_string(forward_to, ',') ~ '^(\+[1-9][0-9]{1,14}(,\+[1-9][0-9]{1,14}){0,2})?$'
           and array_position(forward_to, null) is null and coalesce(array_ndims(forward_to), 1) = 1),
  add column ring_seconds int not null default 20 check (ring_seconds between 10 and 60),
  add column voicemail_greeting text check (voicemail_greeting is null or char_length(voicemail_greeting) between 1 and 300);

create table private.number_voice_before (
  phone_number_id bigint primary key references public.phone_numbers (id) on delete cascade,
  before jsonb not null check (jsonb_typeof(before) = 'object'),
  created_at timestamptz not null default now()
);
revoke all on private.number_voice_before from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- call_record

-- p_call: provider and provider_call_id (required), then any of direction (needed on the first write), contact_id, phone_number_id,
-- started_at, duration_seconds, answered, source, keyword, landing_page, outcome, voicemail_ref, voicemail_seconds. A key that is missing
-- or JSON null is not given and leaves the stored value. Returns the call's id, or null for a client in Deleted.
create function public.call_record(p_client_id bigint, p_call jsonb) returns bigint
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
    voicemail_seconds = coalesce((g ->> 'voicemail_seconds')::int, x.voicemail_seconds)
  where x.id = c.id
  returning * into c;

  if v_new and c.contact_id is not null then
    insert into public.activities (client_id, contact_id, type, body) values (p_client_id, c.contact_id, 'call', jsonb_build_object('call_id', c.id));
  end if;
  if c.answered is false and v_was is null and c.contact_id is not null then
    select coalesce(nullif(btrim(k.first_name), ''), k.phone, 'a caller') into v_caller from public.contacts k where k.id = c.contact_id and k.client_id = p_client_id;
    perform public.engine_event_add(p_client_id, 'call.missed', c.provider, 'call:' || c.provider_call_id, 'contact', c.contact_id, c.contact_id,
                                    jsonb_build_object('match', jsonb_build_object('provider', c.provider), 'vars', jsonb_build_object('caller', v_caller)));
  end if;
  return c.id;
end;
$$;
revoke execute on function public.call_record(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.call_record(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- call settings (service role, after the owner's or admin's check)

-- Saves one number's call settings and audits it with ids only. Switched on: the number's earlier voice settings (p_before, read from
-- Twilio before Trifecta's address went in) are kept, unless some are kept already (a second save keeps the first). Switched off: let go,
-- as the app has put them back in Twilio first. P0002 for a number that is not this client's.
create function public.number_calls_set(p_client_id bigint, p_phone_number_id bigint, p_voice_on boolean, p_forward_to text[], p_ring_seconds int,
                                        p_greeting text, p_before jsonb, p_actor uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.phone_numbers n
  set voice_on = p_voice_on, forward_to = coalesce(p_forward_to, '{}'), ring_seconds = p_ring_seconds, voicemail_greeting = p_greeting
  where n.id = p_phone_number_id and n.client_id = p_client_id;
  if not found then
    raise exception 'number not found' using errcode = 'P0002';
  end if;
  if p_voice_on and p_before is not null then
    insert into private.number_voice_before (phone_number_id, before) values (p_phone_number_id, p_before) on conflict (phone_number_id) do nothing;
  elsif not p_voice_on then
    delete from private.number_voice_before b where b.phone_number_id = p_phone_number_id;
  end if;
  perform private.audit(c.agency_id, c.id, 'messaging.number_calls_set', 'phone_number', p_phone_number_id::text, null, null, p_actor)
  from public.clients c
  where c.id = p_client_id;
end;
$$;
revoke execute on function public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid) to service_role;

-- The number's earlier voice settings, or null.
create function public.number_voice_before(p_client_id bigint, p_phone_number_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select b.before from private.number_voice_before b
  join public.phone_numbers n on n.id = b.phone_number_id
  where n.id = p_phone_number_id and n.client_id = p_client_id;
$$;
revoke execute on function public.number_voice_before(bigint, bigint) from public, anon, authenticated;
grant execute on function public.number_voice_before(bigint, bigint) to service_role;

-- ---------------------------------------------------------------- the daily trim

create function private.calls_trim() returns void
language sql set search_path = ''
as $$
  delete from public.calls c
  where c.created_at < now() - interval '13 months'
    and (c.created_at < now() - interval '5 years' or not private.status_only_sms(c.client_id));
$$;
revoke execute on function private.calls_trim() from public, anon, authenticated, service_role;

select cron.schedule('calls-trim', '53 3 * * *', 'select private.calls_trim()');

-- ---------------------------------------------------------------- EN32b: a run added by a call-started run carries the call

alter table public.enrollments add column from_call boolean not null default false;

-- A run started by an event that a run made (run_start's events carry caused_by_enrollment_id) carries the call when that run's workflow
-- has a call trigger (as gate 1 reads it: any trigger kind call.*) or that run carries it. Set once, at insert, while the event exists
-- (events go 7 days after they are matched).
create function private.enrollment_from_call() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.from_call := exists (
    select 1
    from private.automation_events e
    join public.enrollments p on p.id = e.caused_by_enrollment_id and p.client_id = e.client_id
    join public.workflows w on w.id = p.workflow_id
    where e.id = new.caused_by_event_id and e.client_id = new.client_id
      and (p.from_call or exists (select 1 from unnest(w.trigger_kinds) t (kind) where t.kind like 'call.%')));
  return new;
end;
$$;
revoke execute on function private.enrollment_from_call() from public, anon, authenticated, service_role;

create trigger enrollment_from_call before insert on public.enrollments
  for each row when (new.caused_by_event_id is not null) execute function private.enrollment_from_call();

-- ---------------------------------------------------------------- the gate

-- As in 20261013100629_resend.sql, with two changes: gate 1 also blocks a text in a live run of the workflow, for this contact, that carries
-- a call (EN32b); and p_channel may be 'voice' (check 4b reads p_channel = 'email' instead of "not a text").
create or replace function private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                  p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  v_sms boolean := p_channel = 'sms';
  v_s public.messaging_settings;
  v_phone text;
  v_email text;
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
  if p_client_id is null or p_contact_id is null or p_at is null or p_channel is null or p_channel not in ('sms', 'email', 'voice')
     or p_purpose is null or p_purpose not in ('marketing', 'transactional') then
    raise exception 'not a customer message' using errcode = '22023';
  end if;
  select k.phone, k.timezone, k.email into strict v_phone, v_zone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id;
  select * into v_s from public.messaging_settings m where m.client_id = p_client_id;
  v_first := not exists (select 1 from public.messages m
                         where m.client_id = p_client_id and m.contact_id = p_contact_id and m.channel = 'sms' and m.direction = 'out'
                           and m.status = any (c_counted));

  -- 1
  if v_sms and (exists (select 1 from public.workflows w, unnest(w.trigger_kinds) t (kind)
                        where w.id = p_workflow_id and w.client_id = p_client_id and t.kind like 'call.%')
                or exists (select 1 from public.enrollments r
                           where r.client_id = p_client_id and r.workflow_id = p_workflow_id and r.contact_id = p_contact_id and r.from_call
                             and r.status in ('active', 'paused', 'failed'))) then
    return private.gate_result('block', 'TEXT_BACK_BLOCKED', null, 'task', v_first);
  end if;
  -- 2
  if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(p_workflow_id), false) then
    return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', v_first);
  end if;
  -- 2b Do not disturb (Task 28b): the contact's switch for this channel blocks every customer message on it; consents stay as they are
  if exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = p_channel) then
    return private.gate_result('block', 'DND', null, case when v_sms then 'email' else 'none' end, v_first);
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
  -- 4 (a text needs a number to check)
  if v_sms and v_phone is null then
    return private.gate_result('block', 'NO_PHONE', null, 'email', v_first);
  end if;
  if v_sms and exists (select 1 from private.sms_suppressions x
                       where x.client_id = p_client_id and x.phone_sha256 = private.phone_hash(v_phone) and x.lifted_at is null) then
    return private.gate_result('block', 'OPTED_OUT', null, 'email', v_first);
  end if;
  -- 4b (Task 58, EN139) an address that bounced for good: no email to it from this client until the contact's address changes
  if p_channel = 'email' and v_email is not null and exists (select 1 from private.email_suppressions x
                                                   where x.client_id = p_client_id and x.email_sha256 = private.email_hash(v_email)) then
    return private.gate_result('block', 'EMAIL_BOUNCED', null, 'none', v_first);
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
      and m.created_at > p_at - interval '24 hours';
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


revoke execute on function private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz)
  from public, anon, authenticated, service_role;
