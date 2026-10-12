-- Automation engine Task 7, fix round 2 (ruling EN38): a release frees only a step begun under the caller's own lease.
-- 20261010212449_engine_steps_fixes.sql stays as committed; engine_begin and engine_hold are re-created from their bodies there (the newest),
-- with only the changes named here.
--  * step_runs.lease_until: the lease (enrollments.locked_until) the step was begun under; set by engine_begin, null for internal steps.
--  * engine_hold's release (p_release, RATE_LIMIT, CONNECTION_INVALID) deletes the started step run only when lease_until = p_lock. A step
--    begun under an earlier lease that crashed is a lost outcome: it stays, and engine_begin keeps reporting it as existing (never a
--    second message).

alter table public.step_runs add column lease_until timestamptz;
comment on column public.step_runs.lease_until is
  'The run''s lease (enrollments.locked_until) when engine_begin started this step. engine_hold frees a refused step only under that lease (EN38).';

-- ---------------------------------------------------------------- begin records its lease

-- As in 20261010212449_engine_steps_fixes.sql, with the step run's lease_until.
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
       or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'internal') or p_send ->> 'body' is null then
      raise exception 'p_send is not a message' using errcode = '22023';
    end if;
    if v_purpose = 'internal' then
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
      v_gate := private.send_gate(r.client_id, r.contact_id, v_channel, v_purpose, r.workflow_id, p_send ->> 'kind', p_send ->> 'content_class',
                                  coalesce((p_send ->> 'send_anyway')::boolean, false), now());
      -- the gate checks a text's number (NO_PHONE); an email needs an address too
      if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
        v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
      end if;
      if v_gate ->> 'decision' is distinct from 'send' then
        return jsonb_build_object('go', false) || v_gate;
      end if;
      v_to := to_jsonb(case when v_channel = 'sms' then v_phone else v_email end);
    end if;
  end if;

  insert into public.step_runs (client_id, enrollment_id, node_id, visit_no, status, attempt, provider, lease_until)
  values (r.client_id, r.id, r.node_id, r.visit_no, 'started', r.attempt, p_provider, r.locked_until)
  returning id into v_step;
  if p_send is not null then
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

-- ---------------------------------------------------------------- a release is bound to the lease

-- As in 20261010212449_engine_steps_fixes.sql, the release matching lease_until = p_lock.
create or replace function public.engine_hold(p_client_id bigint, p_enrollment_id bigint, p_lock timestamptz, p_until timestamptz, p_reason text,
                                   p_detail jsonb, p_attempt int, p_quiet boolean default false, p_release boolean default false)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  r public.enrollments;
begin
  if p_until is null or p_reason is null or p_reason !~ '^[A-Z0-9_]{1,64}$' or p_attempt is null or p_attempt < 0
     or p_reason = 'CONNECTION_INVALID' and coalesce(p_detail ->> 'provider', '') = '' then
    raise exception 'a hold needs a time, a reason, an attempt (and a connection hold its provider)' using errcode = '22023';
  end if;
  r := private.engine_lease(p_client_id, p_enrollment_id, p_lock);
  if r.id is null then
    return false;
  end if;
  -- the provider refused the call, so nothing was sent: the step key is freed (its message failed, which the caps do not count), and the
  -- next engine_begin runs the gate again and makes a new message. Only a step this lease began (EN38): one begun under an earlier lease
  -- whose outcome was lost is never freed, so it is never sent again.
  if coalesce(p_release, false) or p_reason in ('RATE_LIMIT', 'CONNECTION_INVALID') then
    with freed as (
      delete from public.step_runs x
      where x.enrollment_id = r.id and x.node_id = r.node_id and x.visit_no = r.visit_no and x.status = 'started' and x.lease_until = p_lock
      returning x.message_id)
    update public.messages m set status = 'failed', error_code = p_reason
    where m.client_id = r.client_id and m.id in (select f.message_id from freed f);
  end if;
  update public.enrollments e
  set next_run_at = case when e.wait -> 'late' = 'true'::jsonb then now() else p_until end,
      attempt = p_attempt,
      first_failed_at = case when p_reason in ('TRANSIENT', 'CONNECTION_INVALID', 'GATE_ERROR') then coalesce(e.first_failed_at, now())
                             else e.first_failed_at end,
      locked_until = null,
      error_code = p_reason,
      -- the next claim reads wait as it is, a late reply or goal included, so it is no longer late
      wait = (e.wait - 'late') || case when p_reason = 'CONNECTION_INVALID' then jsonb_build_object('provider', p_detail ->> 'provider')
                                       else '{}'::jsonb end
  where e.id = r.id;
  if not coalesce(p_quiet, false) then
    perform private.engine_history(r.id, 'held', p_reason, null, private.engine_detail(p_detail));
  end if;
  return true;
end;
$$;
