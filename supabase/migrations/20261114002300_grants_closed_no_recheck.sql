-- Grant intelligence Task 23a fix round 1 (ruling T23-c; R3; review 1, Important 2): an application whose grant is certainly closed is never
-- checked again, by hand or automatically. "Certainly closed" is GR006's own rule (private.grant_opportunity_closed: archived or past its
-- archive date, closed at the source, or posted past its deadline: the agency's approved review's stated deadline first, then close_at,
-- else the end of the unknown-time window), read for the application's agency at now() by one helper, private.grant_application_closed.
--  * private.grant_recheck_enqueue queues nothing for such an application (every trigger and the fan-out queue through it);
--    private.grant_recheck_open and private.grant_rechecks_retry also leave them out, so their counts and the retry's limit hold.
--  * public.grant_check_save refuses such an application with GR006 ("This grant is closed."), so a check that read its data before the
--    close, a job queued before it, or Check eligibility by hand saves nothing: the application keeps its decision, its stage and its
--    missing-information task, and no new task opens. runCheck reads the refusal as "not run".
-- 20261114002000 is applied and later migrations build on it, so each function is re-created here with its full body and its grants.

-- ---------------------------------------------------------------- the one helper (GR006's rule, for an application)

-- True when the application's grant is certainly closed for its client's agency now; null for an application that does not exist.
create or replace function private.grant_application_closed(p_application_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.grant_opportunity_closed(a.opportunity_id, c.agency_id, now())
  from public.grant_applications a join public.clients c on c.id = a.client_id
  where a.id = p_application_id;
$$;
revoke execute on function private.grant_application_closed(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- queueing a re-check

-- As 20261114002000; new: nothing is queued (null) for an application whose grant is certainly closed.
create or replace function private.grant_recheck_enqueue(p_application_id bigint, p_client_id bigint, p_trigger text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text := 'recheck:application:' || p_application_id;
begin
  if private.grant_application_closed(p_application_id) then
    return null; -- T23-c: never checked again
  end if;
  if exists (select 1 from public.grant_jobs j where j.dedupe_key = v_key and j.status = 'running') then
    v_key := v_key || ':next';
  end if;
  return private.grant_job_enqueue('recheck', jsonb_build_object('application_id', p_application_id, 'trigger', p_trigger), p_client_id, v_key, now());
end;
$$;

-- As 20261114002000; new: an application whose grant is certainly closed is left out, and not counted.
create or replace function private.grant_recheck_open(p_opportunity_id bigint, p_agency_id bigint, p_trigger text) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_n int := 0;
begin
  for v in
    select a.id, a.client_id
    from public.grant_applications a
    join public.grant_workspaces w on w.id = a.workspace_id
    join public.clients c on c.id = a.client_id
    where a.opportunity_id = p_opportunity_id and private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null
      and (p_agency_id is null or c.agency_id = p_agency_id)
      and not private.grant_application_closed(a.id) -- T23-c
    order by a.id
  loop
    perform private.grant_recheck_enqueue(v.id, v.client_id, p_trigger);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke execute on function private.grant_recheck_enqueue(bigint, bigint, text), private.grant_recheck_open(bigint, bigint, text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the check's save (service role, ruling P7)

-- As 20261114002000; new: GR006 for an application whose grant is certainly closed, before anything is written.
create or replace function public.grant_check_save(p_application_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_app public.grant_applications;
  v_ws public.grant_workspaces;
  v_bad text;
  v_at timestamptz;
  v_latest timestamptz;
  v_id bigint;
  v_new text := p ->> 'decision';
  v_stage text;
  v_task bigint;
  v_items int;
  v_link text;
  v_company text;
  v_title text;
  v_words constant jsonb := '{"eligible": "Eligible", "ineligible": "Ineligible", "needs_verification": "Needs verification"}';
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'A check is a JSON object.' using errcode = '22023';
  end if;
  select k into v_bad from jsonb_object_keys(p) k
  where k <> all (array['decision', 'reasons', 'opportunity_status', 'readiness', 'days_left', 'requirement_review_id', 'opportunity_hash',
                        'facts_used', 'engine_version', 'trigger', 'checked_by', 'checked_at', 'findings', 'what_changed']) limit 1;
  if v_bad is not null then
    raise exception 'Unknown field: %', v_bad using errcode = '22023';
  end if;
  perform private.grant_instants_check(p, array['checked_at']);
  v_at := (p ->> 'checked_at')::timestamptz;
  if v_at is null or v_at > now() + interval '1 minute' then
    raise exception 'A check needs the time it read its data, and not one in the future.' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p -> 'findings', '[]')) <> 'array' or jsonb_typeof(coalesce(p -> 'reasons', '[]')) <> 'array' then
    raise exception 'Findings and reasons are lists.' using errcode = '22023';
  end if;
  select * into v_app from public.grant_applications a where a.id = p_application_id for update;
  if not found then
    raise exception 'application not found' using errcode = '22023';
  end if;
  -- T23-c (R3): a check of an application whose grant is certainly closed is never saved, so it keeps its decision, stage and task
  if private.grant_application_closed(v_app.id) then
    raise exception 'This grant is closed.' using errcode = 'GR006';
  end if;

  insert into public.grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, reasons, opportunity_status,
    readiness, days_left, requirement_review_id, opportunity_hash, facts_used, engine_version, trigger, checked_by, checked_at)
  values (v_app.client_id, v_app.workspace_id, v_app.id, v_app.opportunity_id, v_new,
          array(select jsonb_array_elements_text(coalesce(p -> 'reasons', '[]'))), p ->> 'opportunity_status', p ->> 'readiness',
          (p ->> 'days_left')::int, (p ->> 'requirement_review_id')::bigint, p ->> 'opportunity_hash',
          coalesce(nullif(p -> 'facts_used', 'null'), '[]'), p ->> 'engine_version', p ->> 'trigger', (p ->> 'checked_by')::uuid, v_at)
  returning id into v_id;
  insert into public.grant_eligibility_findings (workspace_id, check_id, requirement_id, kind, outcome, severity, requirement_text, citation_url,
    citation_section, fact_id, explanation, missing, action)
  select v_app.workspace_id, v_id, (e.f ->> 'requirement_id')::bigint, e.f ->> 'kind', e.f ->> 'outcome', e.f ->> 'severity',
         left(e.f ->> 'requirement_text', 20000), e.f ->> 'citation_url', left(e.f ->> 'citation_section', 300), (e.f ->> 'fact_id')::bigint,
         left(e.f ->> 'explanation', 2000), left(e.f ->> 'missing', 500), left(e.f ->> 'action', 500)
  from jsonb_array_elements(coalesce(p -> 'findings', '[]')) with ordinality e (f, n)
  order by e.n;

  if not private.grant_stage_open(v_app.stage) then
    return v_id; -- an application that ended keeps its result: this check is history only
  end if;
  -- concurrent re-checks: only a newer reading becomes the result
  select k.checked_at into v_latest from public.grant_eligibility_checks k where k.id = v_app.latest_check_id;
  if v_latest is not null and v_latest >= v_at then
    return v_id;
  end if;
  v_stage := case when v_app.stage in ('discovered', 'eligibility_review', 'client_information_needed')
                  then case when v_new = 'needs_verification' then 'client_information_needed' else 'eligibility_review' end
                  else v_app.stage end;
  update public.grant_applications a set latest_check_id = v_id, eligibility_decision = v_new, stage = v_stage where a.id = v_app.id;
  if v_stage <> v_app.stage then
    insert into public.grant_application_events (client_id, workspace_id, application_id, actor, from_stage, to_stage, note)
    values (v_app.client_id, v_app.workspace_id, v_app.id, (p ->> 'checked_by')::uuid, v_app.stage, v_stage,
            'Eligibility check: ' || (v_words ->> v_new));
  end if;

  select * into v_ws from public.grant_workspaces w where w.id = v_app.workspace_id;
  v_link := '/clients/' || v_app.client_id || '/grants/applications/' || v_app.id;
  -- the missing-information task (spec §9.4, T20-b): one open task per application, with no workspace data in it. An item is each hard
  -- finding not met (or with an action to take), once: by its missing item, else by its action for its rule.
  if v_new = 'needs_verification'
     and not exists (select 1 from public.tasks t where t.client_id = v_app.client_id and t.id = v_app.missing_task_id and t.done_at is null) then
    select count(distinct coalesce(f.missing, f.action || ':' || coalesce(f.requirement_id::text, f.kind))) into v_items
    from public.grant_eligibility_findings f
    where f.check_id = v_id and f.severity = 'hard' and (f.outcome <> 'met' or f.action is not null) and coalesce(f.missing, f.action) is not null;
    insert into public.tasks (client_id, contact_id, title, assignee_user_id, description)
    values (v_app.client_id, v_ws.primary_contact_id, 'Get missing grant information',
            coalesce((private.grant_workspace_audience(v_ws.id))[1], (p ->> 'checked_by')::uuid),
            case v_items when 0 then 'Open the application to see what is missing: '
                         when 1 then '1 item is missing. Open the application to see it: '
                         else v_items || ' items are missing. Open the application to see them: ' end || v_link)
    returning id into v_task;
    update public.grant_applications a set missing_task_id = v_task where a.id = v_app.id;
  end if;

  -- who is told (spec §9.6): a re-check that changed the decision, once per change
  if v_app.eligibility_decision is not null and v_app.eligibility_decision <> v_new and p ->> 'trigger' <> 'manual' then
    select k.name, o.title into v_company, v_title
    from public.companies k, public.grant_opportunities o
    where k.client_id = v_ws.client_id and k.id = v_ws.company_id and o.id = v_app.opportunity_id;
    perform private.grant_notify(v_app.client_id,
      coalesce(nullif(private.grant_workspace_audience(v_ws.id), '{}'), private.grant_admins(v_app.client_id)),
      left(v_company, 60) || ': ' || left(v_title, 120) || ' is now ' || (v_words ->> v_new) || ' (was '
        || (v_words ->> v_app.eligibility_decision) || '). What changed: '
        || left(coalesce(nullif(btrim(p ->> 'what_changed'), ''), 'the data the check uses'), 100) || '.',
      v_link, 'grant_application_decision:' || v_app.id || ':' || v_id);
  end if;
  return v_id;
end;
$$;

revoke execute on function public.grant_check_save(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.grant_check_save(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- the daily retry

-- As 20261114002000; new: an application whose grant is certainly closed is not queued again, and does not take one of the 500.
create or replace function private.grant_rechecks_retry() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_n int := 0;
begin
  for v in
    select a.id, a.client_id, f.trigger
    from (select (j.payload ->> 'application_id')::bigint as application_id, max(j.created_at) as failed_at,
                 (array_agg(j.payload ->> 'trigger' order by j.created_at desc))[1] as trigger
          from public.grant_jobs j
          where j.kind = 'recheck' and j.status = 'failed' and j.finished_at > now() - interval '2 days'
            and j.payload ->> 'application_id' ~ '^[0-9]{1,18}$'
          group by 1) f
    join public.grant_applications a on a.id = f.application_id
    join public.grant_workspaces w on w.id = a.workspace_id
    join public.clients c on c.id = a.client_id
    where private.grant_stage_open(a.stage) and w.status = 'active' and c.deleted_at is null
      and not exists (select 1 from public.grant_eligibility_checks k where k.application_id = a.id and k.checked_at > f.failed_at)
      and not private.grant_application_closed(a.id) -- T23-c
    order by a.id
    limit 500
  loop
    perform private.grant_recheck_enqueue(v.id, v.client_id,
      case when v.trigger in ('manual', 'fact_change', 'opportunity_change', 'fact_expired', 'review_approved') then v.trigger else 'fact_change' end);
    v_n := v_n + 1;
  end loop;

  for v in
    select f.opportunity_id
    from (select (j.payload ->> 'opportunity_id')::bigint as opportunity_id, max(j.created_at) as failed_at
          from public.grant_jobs j
          where j.kind = 'recheck' and j.status = 'failed' and j.client_id is null and j.finished_at > now() - interval '2 days'
            and j.payload ->> 'opportunity_id' ~ '^[0-9]{1,18}$'
          group by 1) f
    where exists (select 1 from public.grant_opportunities o where o.id = f.opportunity_id)
      and not exists (select 1 from public.grant_jobs d where d.kind = 'recheck' and d.dedupe_key = 'recheck:' || f.opportunity_id
                        and d.status <> 'failed' and d.created_at > f.failed_at)
    order by f.opportunity_id
    limit 500
  loop
    perform private.grant_job_enqueue('recheck', jsonb_build_object('opportunity_id', v.opportunity_id), null, 'recheck:' || v.opportunity_id, now());
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function private.grant_rechecks_retry() from public, anon, authenticated, service_role;
