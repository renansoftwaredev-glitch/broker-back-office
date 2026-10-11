-- Automation engine Task 75, fix round 1 (EN72): a split path has an id that stays with it when it is renamed or moved.
--  * public.workflow_split_counts(p_workflow_id, p_node_id) now returns the runs per path ID (path_id, runs), not per path number, so a
--    renamed or moved path keeps its counts and a removed path's counts drop out of the card. Its return type changes, so the first
--    version (20261011142617_workflow_split_counts.sql) is dropped and made again. Same rules: security invoker, search_path empty, the
--    last 30 days, no test runs, runs not lines, grouped in the database through enrollment_events_workflow_id_created_at_idx.
--  * public.workflow_test_log re-created from its only body (20261011041628_workflow_test_log.sql); the one change is the keys a step's
--    detail may keep: it also keeps `split` (true) and `path` (a path id, p_ and 6 to 16 lowercase letters or digits), so a test run's
--    line reads in the run log like a live split line. Nothing else of a step's detail changes. Grants restated.
-- EN13: re-stamped before the engine merges, like the other engine migrations.

drop function public.workflow_split_counts(bigint, text);

create function public.workflow_split_counts(p_workflow_id bigint, p_node_id text)
returns table (path_id text, runs int)
language sql stable security invoker set search_path = ''
as $$
  select h.detail ->> 'path', count(distinct h.enrollment_id)::int
  from public.enrollment_events h
  where h.workflow_id = p_workflow_id and h.created_at > now() - interval '30 days' and not h.test
    and h.node_id = p_node_id and h.kind = 'branch' and h.detail ->> 'split' = 'true' and h.detail ->> 'path' ~ '^p_[a-z0-9]{6,16}$'
  group by 1
$$;
revoke execute on function public.workflow_split_counts(bigint, text) from public, anon;
grant execute on function public.workflow_split_counts(bigint, text) to authenticated;

create or replace function public.workflow_test_log(p_workflow_id bigint, p_contact_id bigint, p_steps jsonb) returns bigint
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
               or (d.key = 'key' and jsonb_typeof(d.value) = 'string' and (d.value #>> '{}') ~ '^[a-z]+\.[A-Za-z0-9_]{1,60}$')
               or (d.key = 'split' and d.value = 'true'::jsonb)
               or (d.key = 'path' and jsonb_typeof(d.value) = 'string' and (d.value #>> '{}') ~ '^p_[a-z0-9]{6,16}$'))
    from jsonb_array_elements(p_steps) with ordinality s (v, n)
  ) x
  order by x.n;
  return v_run;
end;
$$;
revoke execute on function public.workflow_test_log(bigint, bigint, jsonb) from public, anon;
grant execute on function public.workflow_test_log(bigint, bigint, jsonb) to authenticated;
