-- Carry C279 (Ruling EN550; the R6f-3 re-review's re-check 2): engine_begin's first-customer-email mark (C249's system email, EN503, EN504
-- R1) counted only the statuses that went (sending, sent, delivered, unknown, demo), so after a first email that went and then did not arrive
-- (undelivered: a soft bounce), or failed, a later email of the run took the mark and reached a prospect. Now every customer email of the
-- run counts but a failed one at the step being begun: a failed send's own retry (the same step, a new visit) is still the first, and a
-- gate-blocked step writes no message, as before. Re-created from its newest body (20261030180200_health_privacy.sql); only that one
-- condition and its comment changed. Grants restated.

create or replace function public.engine_begin(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_node_id text, p_visit_no int,
                                    p_provider text, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
  s public.step_runs;
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_users uuid[];
  v_phone text;
  v_email text;
  v_gate jsonb := '{"first_sms": false}';
  v_to jsonb;
  v_step bigint;
  v_message bigint;
  v_begun jsonb;
begin
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  -- an expired lease may be claimed again at any moment: no step begins on it
  if r.id is null or r.node_id is distinct from p_node_id or r.visit_no is distinct from p_visit_no or r.locked_until <= now() then
    return '{"applied": false, "reason": "STALE"}';
  end if;
  if r.visit_no >= 500 then
    return private.engine_loop_pause(r);
  end if;

  select * into s from public.step_runs x where x.enrollment_id = r.id and x.node_id = r.node_id and x.visit_no = r.visit_no;
  if found then
    return jsonb_build_object('existing', s.status, 'step_run_id', s.id, 'message_id', s.message_id);
  end if;

  if p_send is not null then
    if jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
       or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'internal', 'outreach') or p_send ->> 'body' is null then
      raise exception 'p_send is not a message' using errcode = '22023';
    end if;
    if p_send ? 'tag' and (jsonb_typeof(p_send -> 'tag') <> 'string' or char_length(btrim(p_send ->> 'tag')) not between 1 and 50 or v_purpose = 'internal') then
      raise exception 'a message''s tag is 1 to 50 characters, on a message to a customer' using errcode = '22023';
    end if;
    if v_purpose = 'outreach' then
      -- Task R6c-3: the one way out for prospecting email (message_begin: the check, the footer, the gate); a new request each try, since a
      -- step begins once (its step run) and a freed step's message failed
      if r.contact_id is null or p_send ? 'tag' or p_send ? 'request_id' then
        raise exception 'an outreach email is to the run''s contact, with no tag, and begins with its own request' using errcode = '22023';
      end if;
      v_begun := public.message_begin(r.client_id, r.contact_id, p_send || jsonb_build_object('request_id', gen_random_uuid()));
      if v_begun ->> 'decision' = 'demo' then
        v_to := null; -- recorded as a demo send by message_begin; nothing to hand over
      elsif coalesce((v_begun ->> 'go')::boolean, false) then
        v_message := (v_begun ->> 'message_id')::bigint;
        v_to := v_begun -> 'to';
      else
        return jsonb_build_object('go', false) || (v_begun - 'go');
      end if;
    elsif v_purpose = 'internal' then
      -- a staff notice: no gate and no send lock; members who reach the client only (Task 82 adds texts)
      if v_channel <> 'email' or jsonb_typeof(p_send -> 'to_user_ids') is distinct from 'array' then
        raise exception 'a staff notice is an email to members' using errcode = '22023';
      end if;
      v_users := array(select x::uuid from jsonb_array_elements_text(p_send -> 'to_user_ids') as x);
      if cardinality(v_users) = 0 then
        raise exception 'a staff notice needs a member' using errcode = '22023';
      end if;
      if exists (select 1 from unnest(v_users) as u where r.client_id not in (select private.client_ids_of(u))) then
        raise exception 'That person does not work on this client.' using errcode = 'EN001';
      end if;
      select coalesce(jsonb_agg(u.email order by u.email), '[]'::jsonb) into v_to
      from auth.users u where u.id = any (v_users) and u.email is not null;
      if jsonb_array_length(v_to) = 0 then
        raise exception 'None of these members has an email address' using errcode = '22023';
      end if;
    else
      if r.contact_id is null then
        raise exception 'A message to a customer needs the run''s contact' using errcode = '23514';
      end if;
      perform pg_advisory_xact_lock(hashtextextended('send:' || r.contact_id, 0));
      -- locked for share to the end of this call: the address the gate checks is the one returned
      select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = r.contact_id for share;
      -- R6f-3 fix round (EN503): a run the contact's own form (lead.received) or a booking event started sends its first customer email (the
      -- auto-confirmation, the cancellation confirmation) as a system email, which the send gate lets reach a prospect (C249): read from the
      -- run's event, which only the engine records, never from the step's send. Fix round 2 (EN504 R1): only while the run has no earlier
      -- email to a customer (a staff notice does not count). Carry C279 (EN550): every such email counts, one that went and then bounced
      -- (undelivered) and another step's failed one too, but a failed one at this step, so a failed send's own retry is still the first
      v_gate := private.send_gate(r.client_id, r.contact_id, v_channel, v_purpose, r.workflow_id, p_send ->> 'kind', p_send ->> 'content_class',
                                  coalesce((p_send ->> 'send_anyway')::boolean, false), now(),
                                  case when exists (select 1 from private.automation_events e
                                                    where e.id = r.caused_by_event_id and e.client_id = r.client_id and e.contact_id = r.contact_id
                                                      and (e.kind = 'lead.received' or e.kind like 'appointment.%'))
                                            and not exists (select 1 from public.step_runs x join public.messages m on m.id = x.message_id
                                                            where x.client_id = r.client_id and x.enrollment_id = r.id and m.channel = 'email'
                                                              and m.purpose <> 'internal'
                                                              and (m.status <> 'failed' or x.node_id <> r.node_id))
                                       then '{"system": true}'::jsonb end);
      -- the gate checks a text's number (NO_PHONE); an email needs an address too
      if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
        v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
      end if;
      if v_gate ->> 'decision' is distinct from 'send' then
        return jsonb_build_object('go', false) || v_gate;
      end if;
      v_to := to_jsonb(case when v_channel = 'sms' then v_phone else v_email end);
      -- Task 92-8 fix round 1 (review I-1): the step's "tag when it goes" must fit. A contact with 50 tags (the most a contact holds) who
      -- lacks it is held as the gate holds (TAGS_FULL, a day [A] as ZONE_NEEDED, a task for staff): nothing goes, so the ask is never sent
      -- without its "asked" mark. The tag itself is added when the outcome is recorded (engine_finish, review M-1).
      if p_send ? 'tag' and exists (select 1 from public.contacts k
                                    where k.id = r.contact_id and not btrim(p_send ->> 'tag') = any (k.tags) and cardinality(k.tags) >= 50) then
        return jsonb_build_object('go', false, 'decision', 'hold', 'reason', 'TAGS_FULL', 'until', now() + interval '24 hours', 'fallback', 'task');
      end if;
    end if;
  end if;

  insert into public.step_runs (client_id, enrollment_id, node_id, visit_no, status, attempt, provider, lease_until, tag_when_sent)
  values (r.client_id, r.id, r.node_id, r.visit_no, 'started', r.attempt, p_provider, r.locked_until, btrim(p_send ->> 'tag'))
  returning id into v_step;
  if v_purpose = 'outreach' then
    -- Task R6c-3: message_begin wrote the email; it joins this run and step
    if v_message is not null then
      update public.messages m set enrollment_id = r.id, step_run_id = v_step where m.client_id = r.client_id and m.id = v_message;
      update public.step_runs x set message_id = v_message where x.id = v_step;
    end if;
  elsif p_send is not null then
    -- the redact_message trigger stores the masked copy (Task 5)
    insert into public.messages (client_id, contact_id, enrollment_id, step_run_id, channel, direction, purpose, kind, status, provider,
                                 subject, body)
    values (r.client_id, case when v_purpose <> 'internal' then r.contact_id end, r.id, v_step, v_channel, 'out', v_purpose, p_send ->> 'kind',
            'sending', p_provider, p_send ->> 'subject', p_send ->> 'body')
    returning id into v_message;
    update public.step_runs x set message_id = v_message where x.id = v_step;
  end if;
  return jsonb_build_object('go', true, 'step_run_id', v_step, 'message_id', v_message,
                            'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false), 'to', v_to);
end;
$$;
revoke execute on function public.engine_begin(bigint, bigint, timestamptz, text, int, text, jsonb) from public, anon, authenticated;
grant execute on function public.engine_begin(bigint, bigint, timestamptz, text, int, text, jsonb) to service_role;
