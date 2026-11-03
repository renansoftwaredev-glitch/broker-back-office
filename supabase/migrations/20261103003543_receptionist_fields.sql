-- Task RXb-3 (spec rx-receptionist-spec.md revision 2.2, §8.4, §8.7, §10.10, §12, §15.3, §15.4; C288, C312; Rulings EN514-EN516): the
-- receptionist's field writes and workflow starts, and the verified-caller rules in the database. Only adds (§15.8: a socket on an older
-- deployment keeps working).
--  * calls.contact_new: the call's contact was made by this call (the `in` step's caller ID matched no contact). A contact that existed
--    before the call is the one caller ID could lie about (I3); one the call made holds nothing but what this call said.
--  * public.call_record re-created from its newest body (20261101201147_receptionist_data.sql) for that one field, kept by any later write
--    that does not name it, as caller_verified is. Nothing else changed. Grants restated.
--  * private.receptionist_field_forbidden(key): the contact fields no receptionist write touches, whatever the owner ticked: every core
--    column but first_name and last_name (email, phone, owner and tags among them), an owner key, and any key that reads as consent, DND,
--    opt-in or opt-out, stage, lifecycle or status (EN541 m6: also dnc, the do-not words run together, unsub, subscribed, stop, permission,
--    and no_ before a channel). The same list is src/lib/receptionist/tools.ts fieldForbidden (an integration test checks both agree).
--  * private.receptionist_writer(client, session, generation): the session a write comes from: this client's (not in Deleted, EN100), live,
--    not ended, and the generation its socket claimed (C288, NI1: an older socket's write is refused), else RC023; its call's own contact,
--    the session's too, else RC021. Answers that contact, whether it existed before the call, and whether caller ID verifies it: the call
--    was exactly TN-Validation-Passed-A (NI2) and the contact's phone is the caller's number (a contact found by a typed number never is).
--  * public.receptionist_field_set (service role): one field on the call's own contact. The owner's list (RC012), never a forbidden field,
--    and of a client's own fields only text, a choice or a yes or no (§8.7: digits are code's, so no number, date, money or phone; RC012);
--    the value checked by type: a name of letters, at most 50; text 1 to 300 characters, trimmed, no control character; a choice on the
--    field's list; a yes or no (RC022). A contact this call made takes any value; one that existed before only from a verified caller
--    (RC021), only into a blank field: a filled one keeps its value and staff get a note on the contact naming the call, once per value.
--    Answers 'set' or 'note'. TS checks first (validateCustom, links, masked numbers); this is the boundary.
--  * public.receptionist_workflow_start (service role): one workflow for the call's own contact, as a member's start by hand
--    (enrollment_start_manual's event; the engine's normal path, so every message goes through the send gate, consent and quiet hours). On
--    the owner's list (RC013); this client's, on, not deleted, started by hand, and on the contact, never the business (WF004), so it never
--    sends to another contact than the caller's. An unverified caller on a contact that existed before: a note for staff instead, once per
--    workflow and call. Once per workflow and call (the event's key). Answers 'started' or 'note'; a start is audited.
-- Every refusal raises its code (CODE_MESSAGES) and writes nothing.

-- ---------------------------------------------------------------- the call made its contact

alter table public.calls add column contact_new boolean not null default false;
comment on column public.calls.contact_new is
  'Task RXb-3: the call made its contact (no contact had the caller''s number). Set by the voice route''s `in` step through call_record.';

-- ---------------------------------------------------------------- call_record (newest body: 20261101201147_receptionist_data.sql)

-- As before, with one more field: contact_new (the `in` step's contactFor made the contact), kept by any later write that does not name it.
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
    -- Task RXb-3: the `in` step's contactFor made the call's contact (a contact that existed before is the one caller ID could lie about, I3)
    contact_new = coalesce((g ->> 'contact_new')::boolean, x.contact_new),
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

-- ---------------------------------------------------------------- the fields no receptionist write touches

create function private.receptionist_field_forbidden(p_key text) returns boolean
language sql stable set search_path = ''
as $$
  select p_key is null
      or p_key !~ '^[a-z][a-z0-9_]{0,62}$'
      or (p_key not in ('first_name', 'last_name')
          and (exists (select 1 from pg_catalog.pg_attribute a
                       where a.attrelid = 'public.contacts'::regclass and a.attname = p_key and a.attnum > 0 and not a.attisdropped)
               or p_key ~ '^(owner|owner_id|owner_user_id|assigned_to|tag|tags)$'
               or p_key ~ '(^|_)(consent|consents|consented|dnd|dnc|do_not|donotcall|donottext|donotemail|donotcontact|opt|optin|optout|opted|unsubscribe|unsubscribed|unsub|subscribed|stop|stopped|permission|permissions|stage|stages|lifecycle|status)(_|$)'
               or p_key ~ '(^|_)no_(text|texts|sms|call|calls|email|emails|contact|marketing|message|messages)(_|$)'));
$$;
revoke execute on function private.receptionist_field_forbidden(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the session a write comes from

create function private.receptionist_writer(p_client_id bigint, p_session uuid, p_gen int,
                                            out o_call_id bigint, out o_contact_id bigint, out o_existed boolean, out o_verified boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
  c public.calls;
  v_phone text;
begin
  select * into s from public.receptionist_sessions x where x.id = p_session and x.client_id = p_client_id for update;
  if not found or s.kind <> 'live' or s.ended_at is not null or s.key_used_at is null or s.socket_gen is distinct from p_gen
     or exists (select 1 from public.clients x where x.id = p_client_id and x.deleted_at is not null) then
    raise exception 'This call has ended.' using errcode = 'RC023';
  end if;
  select * into c from public.calls x where x.id = s.call_id and x.client_id = p_client_id;
  -- the call's own contact, which is the session's: a contact made later from a typed number is set on both (RXb-1)
  if c.contact_id is null or c.contact_id is distinct from s.contact_id then
    raise exception 'The receptionist can''t change this caller''s record.' using errcode = 'RC021';
  end if;
  select k.phone into v_phone from public.contacts k where k.id = c.contact_id and k.client_id = p_client_id;
  o_call_id := c.id;
  o_contact_id := c.contact_id;
  o_existed := not c.contact_new;
  -- NI2: exactly TN-Validation-Passed-A (set by `in`, copied by begin), for the number this contact holds
  -- EN541 m1: never null, so a session with no caller hash is never verified
  o_verified := coalesce(s.caller_verified and v_phone is not null and private.phone_hash(v_phone) = s.caller_sha256, false);
end;
$$;
revoke execute on function private.receptionist_writer(bigint, uuid, int) from public, anon, authenticated, service_role;

-- A note for staff on the contact, naming the call, once per text and call.
create function private.receptionist_note(p_client_id bigint, p_contact_id bigint, p_call_id bigint, p_text text) returns void
language sql security definer set search_path = ''
as $$
  insert into public.activities (client_id, contact_id, type, body)
  select p_client_id, p_contact_id, 'note', jsonb_build_object('text', p_text, 'call_id', p_call_id)
  where not exists (select 1 from public.activities a
                    where a.client_id = p_client_id and a.contact_id = p_contact_id and a.type = 'note'
                      and a.body ->> 'call_id' = p_call_id::text and a.body ->> 'text' = p_text);
$$;
revoke execute on function private.receptionist_note(bigint, bigint, bigint, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- one field

create function public.receptionist_field_set(p_client_id bigint, p_session uuid, p_gen int, p_key text, p_value jsonb) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  w record;
  k public.contacts;
  v_key text := substr(p_key, 9);
  v_type text;
  v_label text;
  v_options jsonb;
  v_text text := p_value #>> '{}';
  v_old jsonb;
begin
  if p_client_id is null or p_session is null or p_gen is null or p_key !~ '^contact\.[a-z][a-z0-9_]{0,62}$' or p_value is null then
    raise exception 'a client, a session and its generation, a contact field and a value' using errcode = '22023';
  end if;
  select * into w from private.receptionist_writer(p_client_id, p_session, p_gen);
  if not exists (select 1 from public.receptionist_settings s where s.client_id = p_client_id and p_key = any (s.allowed_fields))
     or private.receptionist_field_forbidden(v_key) then
    raise exception 'That field isn''t on the receptionist''s list.' using errcode = 'RC012';
  end if;
  if v_key in ('first_name', 'last_name') then
    v_type := 'name';
    v_label := case v_key when 'first_name' then 'First name' else 'Last name' end;
  else
    select d.type, d.label, d.options into v_type, v_label, v_options
    from public.field_definitions d where d.client_id = p_client_id and d.object = 'contact' and d.key = v_key;
    -- §8.7: a number, date, amount or phone is code's to take, never what the model heard
    if v_type is null or v_type not in ('text', 'dropdown', 'boolean') then
      raise exception 'That field isn''t on the receptionist''s list.' using errcode = 'RC012';
    end if;
  end if;
  if not coalesce(case v_type
                    when 'name' then jsonb_typeof(p_value) = 'string' and v_text ~ '^[[:alpha:]]([[:alpha:]''’ -]{0,48}[[:alpha:]])?$'
                    when 'text' then jsonb_typeof(p_value) = 'string' and v_text = btrim(v_text) and char_length(v_text) between 1 and 300 and v_text !~ '[[:cntrl:]]'
                    when 'dropdown' then jsonb_typeof(p_value) = 'string' and jsonb_typeof(v_options) = 'array' and v_options @> jsonb_build_array(v_text)
                    else jsonb_typeof(p_value) = 'boolean'
                  end, false) then
    raise exception 'That value can''t be saved in this field.' using errcode = 'RC022';
  end if;
  -- I3: a contact that existed before the call, only for a verified caller
  if w.o_existed and not coalesce(w.o_verified, false) then
    raise exception 'The receptionist can''t change this caller''s record.' using errcode = 'RC021';
  end if;

  select * into k from public.contacts x where x.id = w.o_contact_id and x.client_id = p_client_id for update;
  v_old := case v_key when 'first_name' then to_jsonb(nullif(btrim(k.first_name), '')) when 'last_name' then to_jsonb(nullif(btrim(k.last_name), ''))
                      else nullif(nullif(nullif(k.custom -> v_key, 'null'::jsonb), '""'::jsonb), '[]'::jsonb) end;
  if v_old = p_value then
    return 'set'; -- no change
  end if;
  -- I3: on a contact that existed before, a filled field keeps its value; staff get a note
  if w.o_existed and v_old is not null and not (jsonb_typeof(v_old) = 'string' and btrim(v_old #>> '{}') = '') then
    perform private.receptionist_note(p_client_id, k.id, w.o_call_id,
      format('On a call, the caller gave a different %s: %s. The record was not changed.', v_label,
             case jsonb_typeof(p_value) when 'boolean' then case when (p_value #>> '{}')::boolean then 'yes' else 'no' end else v_text end));
    return 'note';
  end if;
  if v_type = 'name' then
    update public.contacts x set first_name = case when v_key = 'first_name' then v_text else x.first_name end,
                                 last_name = case when v_key = 'last_name' then v_text else x.last_name end
    where x.id = k.id and x.client_id = p_client_id;
  else
    update public.contacts x set custom = x.custom || jsonb_build_object(v_key, p_value) where x.id = k.id and x.client_id = p_client_id;
  end if;
  return 'set';
end;
$$;
revoke execute on function public.receptionist_field_set(bigint, uuid, int, text, jsonb) from public, anon, authenticated;
grant execute on function public.receptionist_field_set(bigint, uuid, int, text, jsonb) to service_role;

-- ---------------------------------------------------------------- one workflow

create function public.receptionist_workflow_start(p_client_id bigint, p_session uuid, p_gen int, p_workflow_id bigint) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  w record;
  f record;
  v_id bigint;
begin
  if p_client_id is null or p_session is null or p_gen is null or p_workflow_id is null then
    raise exception 'a client, a session and its generation, and a workflow' using errcode = '22023';
  end if;
  select * into w from private.receptionist_writer(p_client_id, p_session, p_gen);
  if not exists (select 1 from public.receptionist_settings s where s.client_id = p_client_id and p_workflow_id = any (s.allowed_workflows)) then
    raise exception 'That workflow isn''t on the receptionist''s list.' using errcode = 'RC013';
  end if;
  select x.name, x.enabled, x.deleted_at, x.trigger_kinds, v.definition into f
  from public.workflows x left join public.workflow_versions v on v.id = x.current_version_id and v.client_id = x.client_id
  where x.id = p_workflow_id and x.client_id = p_client_id;
  -- this client's, on, started by hand, and on the contact (engine_match_events' subject), so its runs only ever reach the caller's contact
  if not found or not f.enabled or f.deleted_at is not null or not ('manual' = any (f.trigger_kinds))
     or coalesce(f.definition #>> '{settings,subject}', 'contact') <> 'contact' then
    raise exception 'This workflow cannot be started by hand.' using errcode = 'WF004';
  end if;
  -- I3: an unverified caller on a contact that existed before the call: a note for staff instead
  if w.o_existed and not coalesce(w.o_verified, false) then
    perform private.receptionist_note(p_client_id, w.o_contact_id, w.o_call_id,
      format('On a call, the caller asked for "%s". It was not started, because their number could not be confirmed.', f.name));
    return 'note';
  end if;
  -- as enrollment_start_manual queues a member's start (newest body: 20261011050733_workflow_functions.sql), once per workflow and call
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  values (p_client_id, 'manual', 'receptionist', 'session:' || p_session || ':' || p_workflow_id, 'contact', w.o_contact_id, w.o_contact_id,
          jsonb_build_object('match', jsonb_build_object('workflow_id', p_workflow_id)))
  on conflict (client_id, source, external_id) do nothing
  returning id into v_id;
  if v_id is not null then
    perform private.audit(c.agency_id, c.id, 'runs.started', 'workflow', p_workflow_id::text, null,
                          jsonb_build_object('contact_id', w.o_contact_id, 'call_id', w.o_call_id, 'by', 'receptionist'), null)
    from public.clients c where c.id = p_client_id;
  end if;
  return 'started';
end;
$$;
revoke execute on function public.receptionist_workflow_start(bigint, uuid, int, bigint) from public, anon, authenticated;
grant execute on function public.receptionist_workflow_start(bigint, uuid, int, bigint) to service_role;
