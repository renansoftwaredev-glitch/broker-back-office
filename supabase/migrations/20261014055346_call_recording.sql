-- Automation engine Task 93 (Ruling EN179): call recording, per number, off by default (task-93-verify.md).
--  * phone_numbers.record_calls (default off) and record_notice, what the caller hears first while recording is on ("This call may be
--    recorded." by default, 1-200 characters, so it can never be empty). Members read them; they change through number_calls_set only.
--  * calls.recording_ref / recording_seconds: the forwarded call's recording in the client's own Twilio account (<Dial record>, its RE id);
--    the audio is never stored here. Kept, played and trimmed exactly like the voicemail: played only through the member-checked voicemail
--    route, the id goes with the call row at 13 months (5 years for a status-only client), the audio stays in the client's account.
--  * public.call_record re-created from its newest body (20261014055344_text_back.sql) with the two fields; grants restated.
--  * public.number_calls_set takes the two settings as trailing arguments (null: unchanged), so it is dropped and re-created from its
--    newest body (20261013131014_calls.sql) with no overload left; grants restated.

alter table public.phone_numbers
  add column record_calls boolean not null default false,
  add column record_notice text not null default 'This call may be recorded.' check (char_length(btrim(record_notice)) between 1 and 200);

alter table public.calls
  add column recording_ref text check (recording_ref is null or char_length(recording_ref) between 1 and 100),
  add column recording_seconds int check (recording_seconds is null or recording_seconds >= 0);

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
    recording_seconds = coalesce((g ->> 'recording_seconds')::int, x.recording_seconds)
  where x.id = c.id
  returning * into c;

  if v_new and c.contact_id is not null then
    insert into public.activities (client_id, contact_id, type, body) values (p_client_id, c.contact_id, 'call', jsonb_build_object('call_id', c.id));
  end if;
  if c.answered is false and v_was is null and c.contact_id is not null then
    select coalesce(nullif(btrim(k.first_name), ''), k.phone, 'a caller') into v_caller from public.contacts k where k.id = c.contact_id and k.client_id = p_client_id;
    perform public.engine_event_add(p_client_id, 'call.missed', c.provider, 'call:' || c.provider_call_id, 'contact', c.contact_id, c.contact_id,
                                    jsonb_build_object('match', jsonb_build_object('provider', c.provider), 'vars', jsonb_build_object('caller', v_caller)));
    -- Task 93 (EN32, EN179): the caller asked for an answer by calling; their transactional SMS consent for the missed-call reply, unless
    -- their latest SMS consent is revoked or their number texted STOP (the gate checks both again before any text)
    insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence)
    select p_client_id, k.id, 'sms', 'transactional', 'granted', 'missed_call', 'call ' || c.id
    from public.contacts k
    where k.id = c.contact_id and k.client_id = p_client_id
      and (select x.status from public.consents x where x.client_id = p_client_id and x.contact_id = k.id and x.channel = 'sms'
           order by x.captured_at desc, x.id desc limit 1) is distinct from 'revoked'
      and not exists (select 1 from private.sms_suppressions s
                      where s.client_id = p_client_id and k.phone is not null and s.phone_sha256 = private.phone_hash(k.phone) and s.lifted_at is null);
  end if;
  return c.id;
end;
$$;
revoke execute on function public.call_record(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.call_record(bigint, jsonb) to service_role;

drop function public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid);
create function public.number_calls_set(p_client_id bigint, p_phone_number_id bigint, p_voice_on boolean, p_forward_to text[], p_ring_seconds int,
                                        p_greeting text, p_before jsonb, p_actor uuid,
                                        p_record_calls boolean default null, p_record_notice text default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.phone_numbers n
  set voice_on = p_voice_on, forward_to = coalesce(p_forward_to, '{}'), ring_seconds = p_ring_seconds, voicemail_greeting = p_greeting,
      record_calls = coalesce(p_record_calls, n.record_calls), record_notice = coalesce(p_record_notice, n.record_notice)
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
revoke execute on function public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text) to service_role;
