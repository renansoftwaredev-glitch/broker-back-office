-- Grant intelligence Phase 3 Task 46 fix round 2 (ruling T46-c). 20261124100152 is unchanged.
--  * public.grant_coverage_default_states (from 004610) carries its whole body with one change, the same security setting, an empty search path,
--    its revokes and its grant: a workspace counts only when the caller reads it (private.grant_workspace_ids(), the grant workspaces' own read
--    rule), so owners and admins get the states of every active customer of the agency and staff only those of the workspaces they are assigned to.

create or replace function public.grant_coverage_default_states(p_agency_id bigint) returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(distinct f.value #>> '{}' order by f.value #>> '{}'), '{}')
  from public.grant_facts f
  join public.grant_workspaces w on w.id = f.workspace_id and w.status = 'active'
  join public.clients c on c.id = w.client_id and c.agency_id = p_agency_id and c.deleted_at is null
  where p_agency_id in (select private.agency_ids_with_role(array['owner', 'admin', 'staff']))
    and w.id in (select private.grant_workspace_ids())
    and f.field_key = 'state' and f.state = 'confirmed' and (f.valid_until is null or f.valid_until >= current_date)
    and not exists (select 1 from public.grant_facts n where n.workspace_id = f.workspace_id and n.supersedes_id = f.id)
    and (f.value #>> '{}') ~ '^[A-Z]{2}$';
$$;
revoke execute on function public.grant_coverage_default_states(bigint) from public, anon, service_role;
grant execute on function public.grant_coverage_default_states(bigint) to authenticated;
