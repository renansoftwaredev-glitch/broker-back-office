-- Task R4b-1 (Ruling EN257, EN309): calls out by ring-my-phone, calls in the thread, outcomes and the call.outcome trigger.
--  * public.user_call_settings: each person's own row (not per client): how they take calls ('phone' only offered now, EN309) and the cell
--    Trifecta rings first. RLS: a person reads and writes only their own row, after MFA.
--  * calls: placed_by (who pressed Call), status of a call out ('demo', 'ringing_agent', 'connecting', 'ended', 'not_connected'; null for
--    calls in), out_key_sha256 (the hash of the outbound address's random key: the voice/out and status addresses carry the key, only
--    its hash is kept), and the outcome a person chose (one of five), who chose it and when it was first chosen.
--  * public.call_start (members): reach first (CL001); one ringing call per person (an advisory lock per person, CL008 while their call
--    out from the last 45 seconds [A] still rings or connects; fix round 1, M-1); then the contact's phone (CL003), the caller's cell
--    (CL002, not for a demo agency), the business's number (CL004), then the send gate on the voice channel (owner's pause, Do not disturb,
--    a revoked call consent, a closed day; no prior consent needed for a call a person makes, which the lawyer packet notes), and the call
--    row with its timeline line. A closed day (Ruling EN312) or the contact's quiet hours (EN313) ask first; p_anyway is the person's
--    "Call anyway" and skips both, never Do not disturb. A demo agency's call is recorded "demo" and goes nowhere (EN283).
--  * public.call_connect (service role): the voice/out route's connect step, after the person pressed 1 (Ruling EN310), under the row's
--    lock: ringing_agent -> connecting once, with Twilio's call id; a replay, an unknown call or another call's id gets null (the route
--    answers 404, never a second dial).
--  * public.call_record re-created from its newest body (20261014131506_missed_call_consent_transactional.sql): call.missed and the
--    missed-call consent only for a call IN (a call out nobody answered is no missed call); "ended" closes a call out (connecting -> ended,
--    ringing_agent -> not_connected); call.missed carries the call's id in its vars, so a run reads its length (call.duration_seconds).
--    Grants restated.
--  * private.call_preview re-created from its newest body (20261017031025_conversations.sql): "Demo call" and "Call, not connected".
--  * public.call_outcome_set (members): reach first (CL005, the same for another client's call and an unknown one), then the outcome; a
--    finished call made or answered only, first chosen within a day [A] of its end (CL006; fix round 1, M-3); changeable for 15 minutes [A]
--    after it is first chosen (CL007); each change fires call.outcome once.
--  * private.send_gate re-created from its newest body (20261014131504_text_back.sql) with gate 1 reading call.outcome as no call trigger:
--    a workflow After a call texts under the normal rules (consent for its purpose, STOP, DND, A2P, quiet hours, caps); the missed-call
--    exception stays for workflows that only Missed call starts, and a workflow with Missed call among its triggers is still blocked. Gate
--    3 does not count the missed-call reply's consent (source missed_call) for a workflow After a call (Ruling EN311: the exception is one
--    reply). Revoke restated. private.enrollment_from_call re-created from its newest body (20261013131014_calls.sql) the same way.
--  * private.calls_trim re-created from its newest body (20261013131014_calls.sql): a call out whose end never came is closed first
--    (fix round 1, M-2; fix round 2, N-8): one that reached connecting, 2 hours [A] on, as ended; one still ringing the person's cell, 4
--    hours [A] on, as not connected.

-- ---------------------------------------------------------------- each person's call settings

create table public.user_call_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  mode text not null default 'phone' check (mode in ('phone', 'browser', 'both')),
  -- US or Canada (the app's phone rules, normalizePhone): +1, an area code and an exchange that do not start with 0 or 1
  cell_e164 text check (cell_e164 is null or cell_e164 ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on public.user_call_settings for each row execute function private.set_updated_at();

alter table public.user_call_settings enable row level security;
revoke all on public.user_call_settings from anon, authenticated, service_role;
grant select, delete on public.user_call_settings to authenticated;
grant insert (user_id, mode, cell_e164), update (user_id, mode, cell_e164) on public.user_call_settings to authenticated;
grant select, insert, update, delete on public.user_call_settings to service_role;
create policy user_call_settings_select on public.user_call_settings for select to authenticated
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');
create policy user_call_settings_insert on public.user_call_settings for insert to authenticated
  with check (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');
create policy user_call_settings_update on public.user_call_settings for update to authenticated
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');
create policy user_call_settings_delete on public.user_call_settings for delete to authenticated
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');

-- ---------------------------------------------------------------- calls out and outcomes

-- placed_by and outcome_by have no foreign key: a call outlives the account of the person who made it (as a note's author, EN300)
alter table public.calls
  add column placed_by uuid,
  add column status text check (status is null or status in ('demo', 'ringing_agent', 'connecting', 'ended', 'not_connected')),
  add column out_key_sha256 text check (out_key_sha256 is null or out_key_sha256 ~ '^[0-9a-f]{64}$'),
  add column outcome_by uuid,
  add column outcome_at timestamptz,
  add constraint calls_outcome_choice check (outcome is null or outcome in ('connected', 'left_voicemail', 'no_answer', 'wrong_number', 'booked'));

-- the live calls out (fix round 2, M-7): call_start's one-ringing-call check reads this, never every client's calls; it holds only the
-- calls still ringing or connecting, so it stays small
create index calls_out_live_idx on public.calls (placed_by, created_at) where direction = 'out' and status in ('ringing_agent', 'connecting');

-- ---------------------------------------------------------------- ring my phone

-- A call out by the caller (auth.uid()) to a contact of a client they reach, from one of its numbers. Returns {call_id, demo, cell} (cell:
-- the caller's own, for the app to ring); {refused: <the gate's reason>, until} when the voice gate does not let it go; or {ask: true,
-- closed, quiet, local, why, first_name} when it is a closed day (EN312) or the contact's quiet hours (EN313, the client's texting window
-- in their zone; local: their time and why: before, after or sunday, both null when their zone is not known, fix round 2, M-6), so the
-- person may confirm (p_anyway). Nothing is written but the call.
-- p_key_sha256: the hash of the outbound address's random key (the app keeps the key only in the addresses it gives Twilio).
create function public.call_start(p_client_id bigint, p_contact_id bigint, p_phone_number_id bigint, p_key_sha256 text,
                                  p_anyway boolean default false) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text;
  v_zone text;
  v_first text;
  v_demo boolean;
  v_cell text;
  v_gate jsonb;
  v_closed boolean := false;
  v_quiet boolean := false;
  v_s public.messaging_settings;
  v_local timestamp;
  v_why text;
  v_call bigint;
begin
  select k.phone, k.timezone, k.first_name into v_phone, v_zone, v_first from public.contacts k
  where k.id = p_contact_id and k.client_id = p_client_id and k.client_id = any (array(select private.accessible_client_ids()));
  if not found then
    raise exception 'contact not found' using errcode = 'CL001';
  end if;
  -- one ringing call per person (fix round 1, M-1): two tabs, Call and Call back, or a retry wait for each other here
  perform pg_advisory_xact_lock(hashtextextended('call_start:' || (select auth.uid())::text, 0));
  if exists (select 1 from public.calls x
             where x.placed_by = (select auth.uid()) and x.direction = 'out' and x.status in ('ringing_agent', 'connecting')
               and x.created_at > now() - interval '45 seconds') then
    raise exception 'a call is ringing' using errcode = 'CL008';
  end if;
  if v_phone is null then
    raise exception 'no phone' using errcode = 'CL003';
  end if;
  if p_key_sha256 is null or p_key_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'not a call key' using errcode = '22023';
  end if;
  select coalesce(a.is_demo, false) into v_demo from public.clients c join public.agencies a on a.id = c.agency_id where c.id = p_client_id;
  select s.cell_e164 into v_cell from public.user_call_settings s where s.user_id = (select auth.uid()) and s.mode in ('phone', 'both');
  if v_cell is null and not v_demo then
    raise exception 'no cell' using errcode = 'CL002';
  end if;
  if not v_demo and not exists (select 1 from public.phone_numbers n where n.id = p_phone_number_id and n.client_id = p_client_id and n.provider = 'twilio') then
    raise exception 'number not found' using errcode = 'CL004';
  end if;
  -- every gate runs for a demo agency too (EN283); "Call anyway" skips only the closed-day hold, as a member's own text does (EN187)
  v_gate := private.send_gate(p_client_id, p_contact_id, 'voice', 'transactional', null, 'call', null, coalesce(p_anyway, false), now());
  if v_gate ->> 'reason' = 'CLOSED_DAY' then
    v_closed := true;
  elsif v_gate ->> 'decision' is distinct from 'send' then
    return jsonb_strip_nulls(jsonb_build_object('refused', coalesce(v_gate ->> 'reason', 'GATE_ERROR'), 'until', v_gate -> 'until'));
  end if;
  if not coalesce(p_anyway, false) then
    select * into v_s from public.messaging_settings m where m.client_id = p_client_id;
    if found then -- a client with no texting window asks nothing
      begin
        v_quiet := private.quiet_until(v_zone, v_phone, now(), v_s) is not null;
      exception when sqlstate 'ZN001' then
        v_quiet := false; -- a number whose zone cannot be told (outside North America) and no zone set: nothing to ask (fix round 2, N-9)
      end;
    end if;
    if v_quiet and private.is_zone_name(v_zone) then
      v_local := now() at time zone v_zone;
      v_why := case when v_local::time >= v_s.quiet_end then 'after' when extract(isodow from v_local) = 7 then 'sunday' else 'before' end;
    end if;
    if v_closed or v_quiet then
      return jsonb_build_object('ask', true, 'closed', v_closed, 'quiet', v_quiet, 'first_name', v_first,
                                'local', to_char(v_local, 'FMHH12:MI AM'), 'why', v_why);
    end if;
  end if;
  insert into public.calls (client_id, contact_id, phone_number_id, provider, provider_call_id, direction, started_at, placed_by, status, out_key_sha256)
  values (p_client_id, p_contact_id, case when v_demo then null else p_phone_number_id end, case when v_demo then 'demo' else 'twilio' end,
          'pending-' || gen_random_uuid()::text, 'out', now(), (select auth.uid()), case when v_demo then 'demo' else 'ringing_agent' end,
          case when v_demo then null else p_key_sha256 end)
  returning id into v_call;
  insert into public.activities (client_id, contact_id, type, body) values (p_client_id, p_contact_id, 'call', jsonb_build_object('call_id', v_call));
  return jsonb_build_object('call_id', v_call, 'demo', v_demo, 'cell', v_cell);
end;
$$;
revoke execute on function public.call_start(bigint, bigint, bigint, text, boolean) from public, anon;
grant execute on function public.call_start(bigint, bigint, bigint, text, boolean) to authenticated;

-- The person answered their cell and pressed 1 (EN310): the call moves from ringing_agent to connecting once, under the row's lock, with Twilio's call id, and
-- the route gets what it dials ({to, first_name, from, record_calls, record_notice}). null for an unknown call, one already connected (a
-- replay), another call's id, or a contact, number or phone gone meanwhile: the route answers 404 and dials nothing.
create function public.call_connect(p_client_id bigint, p_call_id bigint, p_call_sid text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calls;
  v_dial jsonb;
begin
  if p_call_sid is null or p_call_sid !~ '^CA[0-9a-f]{32}$' then
    raise exception 'not a call' using errcode = '22023';
  end if;
  select * into c from public.calls x where x.id = p_call_id and x.client_id = p_client_id and x.direction = 'out' for update;
  if c.id is null or c.status is distinct from 'ringing_agent' or (c.provider_call_id not like 'pending-%' and c.provider_call_id <> p_call_sid) then
    return null;
  end if;
  select jsonb_build_object('to', k.phone, 'first_name', k.first_name, 'from', n.e164, 'record_calls', n.record_calls, 'record_notice', n.record_notice)
  into v_dial
  from public.contacts k
  join public.phone_numbers n on n.id = c.phone_number_id and n.client_id = c.client_id
  where k.id = c.contact_id and k.client_id = c.client_id and k.phone is not null;
  if v_dial is null then
    return null;
  end if;
  update public.calls x set status = 'connecting', provider_call_id = p_call_sid where x.id = c.id;
  return v_dial;
end;
$$;
revoke execute on function public.call_connect(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.call_connect(bigint, bigint, text) to service_role;

-- ---------------------------------------------------------------- call_record (newest body: 20261014131506)

-- As before, with three changes: call.missed and the missed-call consent only for a call in; p_call.ended (Twilio's end of the call)
-- closes a call out: one that was connecting has ended, one still ringing the caller's cell was never connected; and call.missed's vars
-- name the call (call_id), so a run it starts reads the call's length.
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

-- ---------------------------------------------------------------- the preview (newest body: 20261017031025)

-- A call's preview, the words of callPreview in src/lib/conversations/words.ts (keep the two the same). Task R4b-1: a demo call and a call
-- out that never reached the contact.
create or replace function private.call_preview(c public.calls) returns text
language sql immutable set search_path = ''
as $$
  select case
    when c.status = 'demo' then 'Demo call'
    when c.status = 'not_connected' then 'Call, not connected'
    when c.answered is not true and c.voicemail_ref is not null
      then 'Voicemail, ' || (coalesce(c.voicemail_seconds, 0) / 60) || ':' || lpad((coalesce(c.voicemail_seconds, 0) % 60)::text, 2, '0')
    when c.answered is null then 'Call in progress'
    when not c.answered then case when c.direction = 'in' then 'Missed call' else 'Call, no answer' end
    when c.duration_seconds is null then 'Call, answered'
    when c.duration_seconds < 60 then 'Call, ' || c.duration_seconds || ' sec'
    else 'Call, ' || ceil(c.duration_seconds / 60.0)::int || ' min'
  end;
$$;
revoke execute on function private.call_preview(public.calls) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- outcomes

-- The outcome of a call of a client the caller reaches (CL005 otherwise, and for an unknown id): a finished call out (ended, not connected,
-- demo), or one in that was answered and has its length, with a contact, first chosen within a day [A] of the call's end (CL006 otherwise;
-- fix round 1, M-3). The same outcome again changes nothing; another one can be chosen until 15 minutes [A] after the first was (CL007).
-- Each change fires call.outcome once, for the contact, with {outcome, direction} to match a trigger's choices.
create function public.call_outcome_set(p_call_id bigint, p_outcome text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calls;
  v_caller text;
begin
  select * into c from public.calls x where x.id = p_call_id and x.client_id = any (array(select private.accessible_client_ids())) for update;
  if c.id is null then
    raise exception 'call not found' using errcode = 'CL005';
  end if;
  if p_outcome is null or p_outcome not in ('connected', 'left_voicemail', 'no_answer', 'wrong_number', 'booked') then
    raise exception 'not an outcome' using errcode = '22023';
  end if;
  if c.contact_id is null
     or not (case when c.direction = 'out' then coalesce(c.status in ('ended', 'not_connected', 'demo'), false)
                  else coalesce(c.answered, false) and c.duration_seconds is not null end)
     or (c.outcome_at is null and c.created_at + make_interval(secs => coalesce(c.duration_seconds, 0)) < now() - interval '24 hours') then
    raise exception 'no outcome for this call' using errcode = 'CL006';
  end if;
  if c.outcome is not distinct from p_outcome then
    return;
  end if;
  if c.outcome_at is not null and c.outcome_at < now() - interval '15 minutes' then
    raise exception 'outcome can no longer change' using errcode = 'CL007';
  end if;
  update public.calls x set outcome = p_outcome, outcome_by = (select auth.uid()), outcome_at = coalesce(x.outcome_at, now()) where x.id = c.id;
  select coalesce(nullif(btrim(k.first_name), ''), k.phone, 'a caller') into v_caller from public.contacts k where k.id = c.contact_id and k.client_id = c.client_id;
  perform private.engine_emit(c.client_id, 'call.outcome', 'contact', c.contact_id, c.contact_id,
    jsonb_build_object('match', jsonb_build_object('outcome', p_outcome, 'direction', c.direction),
                       'vars', jsonb_build_object('caller', v_caller, 'call_id', c.id::text,
                                                  'outcome', case p_outcome when 'connected' then 'Connected' when 'left_voicemail' then 'Left voicemail'
                                                                            when 'no_answer' then 'No answer' when 'wrong_number' then 'Wrong number'
                                                                            else 'Booked' end)));
end;
$$;
revoke execute on function public.call_outcome_set(bigint, text) from public, anon;
grant execute on function public.call_outcome_set(bigint, text) to authenticated;

-- ---------------------------------------------------------------- EN32b (newest body: 20261013131014_calls.sql)

-- As before, with call.outcome left out: a run added by an After a call run texts under the normal rules, as that run does.
create or replace function private.enrollment_from_call() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.from_call := exists (
    select 1
    from private.automation_events e
    join public.enrollments p on p.id = e.caused_by_enrollment_id and p.client_id = e.client_id
    join public.workflows w on w.id = p.workflow_id
    where e.id = new.caused_by_event_id and e.client_id = new.client_id
      and (p.from_call or exists (select 1 from unnest(w.trigger_kinds) t (kind) where t.kind like 'call.%' and t.kind <> 'call.outcome')));
  return new;
end;
$$;
revoke execute on function private.enrollment_from_call() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the gate (newest body: 20261014131504_text_back.sql)

-- As before, with gate 1's call triggers leaving out call.outcome (Task R4b-1), and gate 3 leaving out the missed-call reply's consent for a
-- workflow After a call (EN311). ponytail: gate 1 checks live runs of the workflow by
-- contact (Task 83 review M1): a from_call run on one deal or appointment also blocks texts in a sibling run of the same workflow for the
-- same contact (it over-blocks, which fails safe). Upgrade: pass the run's id to the gate.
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
  -- EN189: only a text that went counts as the first one (sent, delivered, demo); one stuck in sending or unknown does not cost the next
  -- text its business name and STOP line. The caps below still count c_counted.
  v_first := not exists (select 1 from public.messages m
                         where m.client_id = p_client_id and m.contact_id = p_contact_id and m.channel = 'sms' and m.direction = 'out'
                           and m.status in ('sent', 'delivered', 'demo'));

  -- 1 (Task 93, EN179: a transactional text in a workflow that only a missed call starts is the missed-call reply and passes; every gate
  -- below still applies to it. Task R4b-1: After a call (call.outcome) is no call trigger here: its texts meet the gates below as any other)
  if v_sms and not (p_purpose = 'transactional' and exists (select 1 from public.workflows w
                                                             where w.id = p_workflow_id and w.client_id = p_client_id
                                                               and cardinality(w.trigger_kinds) > 0 and w.trigger_kinds <@ array['call.missed']))
     and (exists (select 1 from public.workflows w, unnest(w.trigger_kinds) t (kind)
                        where w.id = p_workflow_id and w.client_id = p_client_id and t.kind like 'call.%' and t.kind <> 'call.outcome')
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
  -- 3 (Ruling EN311: the missed-call reply's consent never counts for a workflow After a call; the exception is one reply)
  select c.status into v_consent
  from public.consents c
  where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = p_channel and c.purpose = p_purpose
    and not (coalesce(c.source, '') = 'missed_call' and exists (select 1 from public.workflows w
                                                   where w.id = p_workflow_id and w.client_id = p_client_id and 'call.outcome' = any (w.trigger_kinds)))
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

-- ---------------------------------------------------------------- the daily trim (newest body: 20261013131014_calls.sql)

-- As before, after closing a call out whose end never came (fix round 1, M-2; fix round 2, N-8), so its thread line and preview stop
-- reading "in progress": one that reached connecting (the person pressed 1) 2 hours [A] after it began has ended; one still ringing the
-- person's cell 4 hours [A] after it began was never connected. Nothing can dial either: only Twilio's own signed request can.
create or replace function private.calls_trim() returns void
language sql set search_path = ''
as $$
  update public.calls c set status = 'ended', answered = coalesce(c.answered, false)
  where c.direction = 'out' and c.status = 'connecting' and c.created_at < now() - interval '2 hours';
  update public.calls c set status = 'not_connected', answered = coalesce(c.answered, false)
  where c.direction = 'out' and c.status = 'ringing_agent' and c.created_at < now() - interval '4 hours';
  delete from public.calls c
  where c.created_at < now() - interval '13 months'
    and (c.created_at < now() - interval '5 years' or not private.status_only_sms(c.client_id));
$$;
revoke execute on function private.calls_trim() from public, anon, authenticated, service_role;
