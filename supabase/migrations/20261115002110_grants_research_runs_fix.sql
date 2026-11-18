-- Grant intelligence Phase 3 Task 21 fix round 1 (ruling T21-a):
--  1. a run's application belongs to the run's own workspace: composite key (workspace_id, application_id), as grant_ai_runs does for its document
--     (the plain key stays; a public run has no workspace, so MATCH SIMPLE leaves it unchecked)
--  2. grant_research_run_add refuses a missing or non-numeric cost (22023) instead of recording a free run
--  3. grant_research_run_add refuses a run whose grant is another agency's private grant (22023): the select policy would hide it from the
--     paying admin and the meter would under-count. The rule is the policy's, applied to the client's agency.

alter table public.grant_research_runs add constraint grant_research_runs_workspace_application_fkey
  foreign key (workspace_id, application_id) references public.grant_applications (workspace_id, id);
create index grant_research_runs_workspace_application_idx on public.grant_research_runs (workspace_id, application_id);

-- As 20261115002100_grants_research_runs.sql, with the two refusals; same grants.
create or replace function public.grant_research_run_add(p jsonb) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if jsonb_typeof(p -> 'cost_microcents') is distinct from 'number' then
    raise exception 'A research run records its cost as a number.' using errcode = '22023';
  end if;
  if exists (select 1 from public.grant_opportunities o join public.clients c on c.id = (p ->> 'client_id')::bigint
             where o.id = (p ->> 'opportunity_id')::bigint and o.owner_agency_id is not null and o.owner_agency_id <> c.agency_id) then
    raise exception 'A research run cannot name another agency''s private grant.' using errcode = '22023';
  end if;
  insert into public.grant_research_runs (client_id, workspace_id, workflow, step, prompt_version, source_hash, opportunity_id, application_id,
                                          brief_id, model, input_tokens, output_tokens, cost_microcents, outcome, error_code,
                                          dropped_unsupported, dropped_unclear)
  values ((p ->> 'client_id')::bigint, (p ->> 'workspace_id')::bigint, p ->> 'workflow', p ->> 'step', p ->> 'prompt_version', p ->> 'source_hash',
          (p ->> 'opportunity_id')::bigint, (p ->> 'application_id')::bigint, (p ->> 'brief_id')::bigint, p ->> 'model',
          coalesce((p ->> 'input_tokens')::bigint, 0), coalesce((p ->> 'output_tokens')::bigint, 0), (p ->> 'cost_microcents')::bigint,
          p ->> 'outcome', p ->> 'error_code', coalesce((p ->> 'dropped_unsupported')::int, 0), coalesce((p ->> 'dropped_unclear')::int, 0))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.grant_research_run_add(jsonb) from public, anon, authenticated;
grant execute on function public.grant_research_run_add(jsonb) to service_role;
