-- Grant intelligence Phase 3 Task 23 (spec §6.7, §14): a research run stopped at the monthly AI limit tells the client account's owners and
-- admins, inside the run's writer (notices are sent in SQL). The words name the grant and, when the job gives it (p.reserve_microcents, not
-- stored), the most the next step may cost; dollar figures are for owners and admins only, and the link is the existing limit setting
-- (aiLimitWords' Raise limit). One notice a grant and person: a second stop updates it (private.grant_notify's key).

-- As 20261115002110_grants_research_runs_fix.sql, plus the notice; same grants.
create or replace function public.grant_research_run_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_client bigint := (p ->> 'client_id')::bigint;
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

  if p ->> 'outcome' = 'cap_reached' then
    select o.title into v_title from public.grant_opportunities o where o.id = (p ->> 'opportunity_id')::bigint;
    perform private.grant_notify(v_client, private.grant_admins(v_client),
      'Research on ' || coalesce(v_title, 'a grant') || ' paused: '
        || case when jsonb_typeof(p -> 'reserve_microcents') = 'number' and (p ->> 'reserve_microcents')::numeric > 0
             then 'its next step may use up to $' || to_char(ceil((p ->> 'reserve_microcents')::numeric / 1000000) / 100, 'FM999,999,990.00')
                  || ' of AI, which would pass this client account''s monthly AI limit.'
             else 'this client account has reached its monthly AI limit.' end
        || ' An owner or admin can raise it in Settings.',
      '/clients/' || v_client || '/settings/connections',
      'grant_research:' || coalesce(p ->> 'opportunity_id', 'none') || ':cap_reached');
  end if;
  return v_id;
end;
$$;
revoke execute on function public.grant_research_run_add(jsonb) from public, anon, authenticated;
grant execute on function public.grant_research_run_add(jsonb) to service_role;
