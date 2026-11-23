-- Grant intelligence Phase 3 Task 35 fix round 1 (task-35-review.md I-2; ruling T35-a). The function re-created here carries its full body
-- from 20261124000103_grants_profile_assembly.sql with only the change named in its comment, its security settings, revoke and grant.
--  * A strategy brief stopped at the monthly AI limit records its cap_reached run as before (spec §6.7), but the run's writer sends no
--    "Research on <grant> paused" notice for it: grant_brief_fail('cap_reached') already tells the requester, the owners and the admins in
--    the brief's own words and with its next step (T29-b), and the research notice would name the wrong work and take the grant's one
--    research notice of the day.

-- As 20261124000103_grants_profile_assembly.sql; new (fix round 1 of Task 35, I-2): no research-paused notice for a run of the workflow
-- strategy_brief. Same grants.
create or replace function public.grant_research_run_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_client bigint := (p ->> 'client_id')::bigint;
  v_key text := 'grant_research:' || coalesce(p ->> 'opportunity_id', 'none') || ':cap_reached';
  v_title text;
begin
  if jsonb_typeof(p -> 'cost_microcents') is distinct from 'number' then
    raise exception 'A research run records its cost as a number.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_opportunities o join public.clients c on c.id = v_client
             where o.id = (p ->> 'opportunity_id')::bigint and o.owner_agency_id is not null and o.owner_agency_id <> c.agency_id) then
    raise exception 'A research run cannot name another agency''s private grant.' using errcode = '22023';
  end if;
  insert into public.grant_research_runs (client_id, workspace_id, workflow, step, prompt_version, source_hash, opportunity_id, application_id,
                                          brief_id, model, input_tokens, output_tokens, cost_microcents, outcome, error_code,
                                          dropped_unsupported, dropped_unclear)
  values (v_client, (p ->> 'workspace_id')::bigint, p ->> 'workflow', p ->> 'step', p ->> 'prompt_version', p ->> 'source_hash',
          (p ->> 'opportunity_id')::bigint, (p ->> 'application_id')::bigint, (p ->> 'brief_id')::bigint, p ->> 'model',
          coalesce((p ->> 'input_tokens')::bigint, 0), coalesce((p ->> 'output_tokens')::bigint, 0), (p ->> 'cost_microcents')::bigint,
          p ->> 'outcome', p ->> 'error_code', coalesce((p ->> 'dropped_unsupported')::int, 0), coalesce((p ->> 'dropped_unclear')::int, 0))
  returning id into v_id;

  if p ->> 'outcome' = 'cap_reached' and p ->> 'workflow' is distinct from 'strategy_brief' and not exists (
       select 1 from public.notifications n join public.clients c on c.id = n.client_id
       where n.client_id = v_client and n.engine_key like v_key || ':%'
         and (n.last_at at time zone c.timezone)::date = (now() at time zone c.timezone)::date) then
    select left(btrim(o.title), 120) into v_title from public.grant_opportunities o where o.id = (p ->> 'opportunity_id')::bigint;
    perform private.grant_notify(v_client, private.grant_admins(v_client),
      'Research on ' || coalesce(v_title, 'a grant') || ' paused: '
        || case when jsonb_typeof(p -> 'reserve_microcents') = 'number' and (p ->> 'reserve_microcents')::numeric > 0
             then 'its next step may use up to $' || to_char(ceil((p ->> 'reserve_microcents')::numeric / 1000000) / 100, 'FM999,999,990.00')
                  || ' of AI, which would pass this client account''s monthly AI limit.'
             else 'this client account has reached its monthly AI limit.' end
        || ' Raise the limit, then start the research again.',
      '/clients/' || v_client || '/settings/connections', v_key);
  end if;
  return v_id;
end;
$$;
revoke execute on function public.grant_research_run_add(jsonb) from public, anon, authenticated;
grant execute on function public.grant_research_run_add(jsonb) to service_role;
