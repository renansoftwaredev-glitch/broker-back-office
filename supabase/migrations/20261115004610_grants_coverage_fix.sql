-- Grant intelligence Phase 3 Task 46 fix round 1 (task-46-review.md; rulings T46-a, T46-b). 20261115004600 is unchanged.
--  * I-1 and M-9: public.grant_coverage_sources (from 004600) carries its whole body with two changes, the same security setting, an empty search
--    path, its revokes and its grant. A connector source (official_api, open_data, bulk_file or licensed_feed) that is available and whose last
--    successful sync is within 72 hours (STALE_API_HOURS, the window grantStatus gives API data) is checked automatically: it is left out of
--    Manual and Failing, so the report reads it as Watched (Known - Manual - Failing). An approved source that is not available (failing, or
--    unavailable: a key not set, no licence) counts as Failing, since nobody checks it. Manual is every other known source.
--  * T46-b: public.grant_coverage_default_states(p_agency_id), the states the report shows while the agency has named none: the confirmed state
--    of each of its grant customers (an active workspace of a client that is not deleted), the fact still in force (not expired, not
--    superseded). State codes only, no customer, to any owner, admin or staff member of that agency; anyone else gets an empty list.

create or replace function public.grant_coverage_sources(p_state text)
returns table (coverage text, known int, manual int, failing int)
language sql stable security definer set search_path = ''
as $$
  select s.coverage, count(*)::int,
         (count(*) filter (where s.status = 'available'
                             and not (s.retrieval in ('official_api', 'open_data', 'bulk_file', 'licensed_feed')
                                      and coalesce(s.last_success_at > now() - interval '72 hours', false))))::int,
         (count(*) filter (where s.status <> 'available'))::int
  from public.grant_sources s
  where (select private.is_any_agency_member()) and s.jurisdiction = p_state and s.coverage is not null and s.approved_at is not null
  group by s.coverage
  order by s.coverage;
$$;
revoke execute on function public.grant_coverage_sources(text) from public, anon, service_role;
grant execute on function public.grant_coverage_sources(text) to authenticated;

create function public.grant_coverage_default_states(p_agency_id bigint) returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(distinct f.value #>> '{}' order by f.value #>> '{}'), '{}')
  from public.grant_facts f
  join public.grant_workspaces w on w.id = f.workspace_id and w.status = 'active'
  join public.clients c on c.id = w.client_id and c.agency_id = p_agency_id and c.deleted_at is null
  where p_agency_id in (select private.agency_ids_with_role(array['owner', 'admin', 'staff']))
    and f.field_key = 'state' and f.state = 'confirmed' and (f.valid_until is null or f.valid_until >= current_date)
    and not exists (select 1 from public.grant_facts n where n.workspace_id = f.workspace_id and n.supersedes_id = f.id)
    and (f.value #>> '{}') ~ '^[A-Z]{2}$';
$$;
revoke execute on function public.grant_coverage_default_states(bigint) from public, anon, service_role;
grant execute on function public.grant_coverage_default_states(bigint) to authenticated;
