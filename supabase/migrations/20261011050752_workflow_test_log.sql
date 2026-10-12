-- Automation engine Task 14: the test run's log, and what members read for the test run and the run log.
--  * public.workflow_test_log(p_workflow_id, p_contact_id, p_steps) returns bigint: a finished test run (test = true, status completed,
--    no version: it ran the draft) and one history line per step in the normal format, every line marked test (spec 9). Steps carry
--    codes and ids only; a step's detail keeps only the keys the log reads (until, branch, channel, then, key), so no message text or
--    field value is ever stored.
--  * public.send_gate_preview gains p_send_anyway and p_at (defaults false and now()), so the test run asks the gate about the time its
--    waits lead to and honours a step's send anyway. Re-created from its only body (20261010182040_send_gate.sql); its signature
--    changes, so the old one is dropped first (nothing in the app called it yet).
--  * public.client_closed_until(p_client_id, p_at): the workflow-level closed-day pause, for the test run (engine_closed_until is the
--    service role's).
--  * public.workflow_set_aside_events(p_workflow_id): the events of the workflow's trigger kinds that the matcher set aside with an error
--    code (private.automation_events, Task 6), newest 50, so the run log can say so in words (progress.md carry to Task 14).
-- Each is a member definer: the client's access first (42501), MFA (42501), search_path ''. EN13: re-stamped before the engine merges.

-- ---------------------------------------------------------------- the gate preview

drop function public.send_gate_preview(bigint, bigint, text, text, bigint, text);

create function public.send_gate_preview(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                         p_content_class text, p_send_anyway boolean default false, p_at timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  return private.send_gate(p_client_id, p_contact_id, p_channel, p_purpose, p_workflow_id, null, p_content_class, coalesce(p_send_anyway, false),
                           coalesce(p_at, now()));
end;
$$;
revoke execute on function public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz) from public, anon;
grant execute on function public.send_gate_preview(bigint, bigint, text, text, bigint, text, boolean, timestamptz) to authenticated;

-- ---------------------------------------------------------------- the closed-day pause

create function public.client_closed_until(p_client_id bigint, p_at timestamptz) returns timestamptz
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  return private.closed_until(p_client_id, coalesce(p_at, now()));
end;
$$;
revoke execute on function public.client_closed_until(bigint, timestamptz) from public, anon;
grant execute on function public.client_closed_until(bigint, timestamptz) to authenticated;

-- ---------------------------------------------------------------- events set aside

create function public.workflow_set_aside_events(p_workflow_id bigint)
returns table (id bigint, kind text, error_code text, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client bigint;
  v_kinds text[];
begin
  select w.client_id, w.trigger_kinds into v_client, v_kinds from public.workflows w where w.id = p_workflow_id;
  if v_client is null then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  -- a manual start names its workflow (Task 6), so one set aside shows only on that workflow
  return query
    select a.id, a.kind, a.error_code, a.created_at
    from private.automation_events a
    where a.client_id = v_client and a.error_code is not null and a.kind = any (v_kinds)
      and (a.kind <> 'manual' or a.payload -> 'match' ->> 'workflow_id' = p_workflow_id::text)
    order by a.created_at desc, a.id desc
    limit 50;
end;
$$;
revoke execute on function public.workflow_set_aside_events(bigint) from public, anon;
grant execute on function public.workflow_set_aside_events(bigint) to authenticated;

-- ---------------------------------------------------------------- the test run's log

create function public.workflow_test_log(p_workflow_id bigint, p_contact_id bigint, p_steps jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  c_kinds constant text[] := array['step_done', 'step_failed', 'step_unknown', 'held', 'blocked', 'branch', 'waiting', 'resumed', 'skipped',
                                   'paused', 'failed', 'completed', 'exited'];
  v_client bigint;
  v_run bigint;
  v_actor uuid := (select auth.uid());
begin
  select w.client_id into v_client from public.workflows w where w.id = p_workflow_id and w.deleted_at is null;
  if v_client is null then
    raise exception 'client not found' using errcode = '42501';
  end if;
  perform private.require_client_access(v_client);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.contacts k where k.id = p_contact_id and k.client_id = v_client) then
    raise exception 'contact not found' using errcode = '23503';
  end if;
  -- at most 600 steps (a run pauses at 500 visits), each a known kind with a code and a step id (or none)
  if jsonb_typeof(p_steps) is distinct from 'array' or jsonb_array_length(p_steps) > 600
     or exists (select 1 from jsonb_array_elements(p_steps) s (v)
                where jsonb_typeof(s.v) <> 'object'
                   or not coalesce(s.v ->> 'kind' = any (c_kinds), false)
                   or coalesce(s.v ->> 'reason_code', 'X') !~ '^[A-Z0-9_]{1,64}$'
                   or coalesce(s.v ->> 'node_id', 'n_xxxxxx') !~ '^n_[a-z0-9]{6,16}$') then
    raise exception 'not a test run''s steps' using errcode = '22023';
  end if;

  insert into public.enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, node_id, test, started_by,
                                  ended_at)
  values (v_client, p_workflow_id, null, p_contact_id, 'contact', p_contact_id, 'completed', null, true, v_actor, now())
  returning id into v_run;

  -- the member is the actor of the start line (who ran the test); the steps are the engine's, as in a real run
  insert into public.enrollment_events (client_id, enrollment_id, workflow_id, version, node_id, kind, reason_code, detail, actor_user_id, test)
  select v_client, v_run, p_workflow_id, null, x.node_id, x.kind, x.reason_code, x.detail, case when x.n = 0 then v_actor end, true
  from (
    select 0::bigint as n, null::text as node_id, 'started'::text as kind, null::text as reason_code, '{}'::jsonb as detail
    union all
    select s.n, s.v ->> 'node_id', s.v ->> 'kind', s.v ->> 'reason_code',
           (select coalesce(jsonb_object_agg(d.key, d.value), '{}'::jsonb)
            from jsonb_each(case when jsonb_typeof(s.v -> 'detail') = 'object' then s.v -> 'detail' else '{}'::jsonb end) d
            where (d.key = 'until' and jsonb_typeof(d.value) = 'string' and (d.value #>> '{}') ~ '^\d{4}-\d{2}-\d{2}T[0-9:.]{5,15}Z$')
               or (d.key = 'branch' and (jsonb_typeof(d.value) = 'number' or d.value = '"else"'::jsonb))
               or (d.key = 'channel' and d.value in ('"sms"'::jsonb, '"email"'::jsonb))
               or (d.key = 'then' and jsonb_typeof(d.value) = 'string' and (d.value #>> '{}') ~ '^[a-z]{1,10}$')
               or (d.key = 'key' and jsonb_typeof(d.value) = 'string' and (d.value #>> '{}') ~ '^[a-z]+\.[A-Za-z0-9_]{1,60}$'))
    from jsonb_array_elements(p_steps) with ordinality s (v, n)
  ) x
  order by x.n;
  return v_run;
end;
$$;
revoke execute on function public.workflow_test_log(bigint, bigint, jsonb) from public, anon;
grant execute on function public.workflow_test_log(bigint, bigint, jsonb) to authenticated;
