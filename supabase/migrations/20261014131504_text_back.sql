-- Automation engine Task 93 (Ruling EN179; the engine plan's Task 83 Step 4): missed-call text-back on.
--  * private.send_gate re-created from its newest body (20261013131014_calls.sql) with gate 1 changed only: a transactional text in a
--    workflow whose triggers are all call.missed passes it. Every other gate is exactly as it was (the owner's pause, DND, the funding text
--    rules, consent and STOP, A2P, closed days, quiet hours, caps; send_anyway still skips only the closed-day hold). A marketing text, a
--    text after any other call trigger, or in a run that inherited a call (EN32b) is still TEXT_BACK_BLOCKED. Revoke restated.
--    Also (Ruling EN189, Task 72's review): the first-text check counts only earlier texts that went (sent, delivered, demo), so a stuck
--    first text (sending, unknown) does not take the next text's intro; the daily and marketing caps count as before.
--  * public.call_record re-created from its newest body (the same file) with one addition: when a call with a contact is first unanswered,
--    a granted transactional SMS consent (source missed_call, evidence "call <id>") for the caller, unless their latest SMS consent is
--    revoked or their number is suppressed (STOP). Grants restated.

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
  -- below still applies to it)
  if v_sms and not (p_purpose = 'transactional' and exists (select 1 from public.workflows w
                                                             where w.id = p_workflow_id and w.client_id = p_client_id
                                                               and cardinality(w.trigger_kinds) > 0 and w.trigger_kinds <@ array['call.missed']))
     and (exists (select 1 from public.workflows w, unnest(w.trigger_kinds) t (kind)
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
