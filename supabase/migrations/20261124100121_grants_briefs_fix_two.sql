-- Grant intelligence Phase 3 Task 29 fix round 2 (task-29-rereview.md; ruling T29-b). The function re-created here carries its full body from
-- 20261124100120 with only the change named in its comment, its security settings, revoke and grant.
--  * N-1: only a strategy-brief run names a brief. grant_research_runs_brief_id_fkey is (workspace_id, brief_id), which a run with no
--    workspace (every public step's) never checks, so the check stands in for it there.
--  * N-2: grant_brief_fail tells the client's owners and admins of every failure, as well as the requester.

alter table public.grant_research_runs
  add constraint grant_research_runs_brief_check check (brief_id is null or workflow = 'strategy_brief');

-- I-2: a building brief that cannot be built ends failed, with why: inputs_changed (its inputs changed between calls), cap_reached (the
-- monthly AI limit), save_refused (the save was refused) or job_failed (its job ran out of tries). Its requester is told it could not be
-- built and what to do next, and so are the client's owners and admins (spec §15.1: "on failure or cap"). The next grant_brief_request
-- starts a new version. 22023 for another code or a brief that is not building.
-- As 20261124100120; new (fix round 2, ruling T29-b N-2): the owners and admins are told of every failure, not only the AI limit.
create or replace function public.grant_brief_fail(p_brief_id bigint, p_code text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_brief public.grant_strategy_briefs;
begin
  if coalesce(p_code, '') not in ('inputs_changed', 'cap_reached', 'save_refused', 'job_failed') then
    raise exception 'A brief fails with inputs_changed, cap_reached, save_refused or job_failed.' using errcode = '22023';
  end if;
  select b.* into v_brief from public.grant_strategy_briefs b where b.id = p_brief_id for update;
  if not found or v_brief.status <> 'building' then
    raise exception 'Only a brief being built can fail.' using errcode = '22023';
  end if;
  update public.grant_strategy_briefs b set status = 'failed', fail_code = p_code where b.id = v_brief.id;
  perform private.grant_notify(v_brief.client_id,
    array[v_brief.requested_by] || private.grant_admins(v_brief.client_id),
    'The strategy brief for ' || (select left(btrim(o.title), 150) from public.grant_opportunities o where o.id = v_brief.opportunity_id)
      || ' could not be built' || case p_code
        when 'cap_reached' then '. This client account has reached its monthly AI limit. An owner or admin can raise it in Settings.'
        when 'inputs_changed' then ': its facts or research changed while it was being built. Ask for it again.'
        else '. Ask for it again.' end,
    '/clients/' || v_brief.client_id || '/grants/applications/' || v_brief.application_id || '/strategy', 'grant_brief_failed:' || v_brief.id);
end;
$$;
revoke execute on function public.grant_brief_fail(bigint, text) from public, anon, authenticated;
grant execute on function public.grant_brief_fail(bigint, text) to service_role;
