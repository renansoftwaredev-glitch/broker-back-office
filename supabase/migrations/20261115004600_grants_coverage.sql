-- Grant intelligence Phase 3 Task 46 (spec §12.5; task-46-carries.md carries 1 and 4): the coverage report's source counts. Nothing is stored:
-- the report (src/lib/grants/discovery/coverage.ts) is computed on each view.
--  * public.grant_coverage_sources(p_state): for each kind of program (grant_sources.coverage) with an approved source registered for the state,
--    Known (approved sources), Manual (known sources checked by people) and Failing (known sources whose last check failed). Every known source
--    is exactly one of Watched, Manual or Failing, so the report reads Watched as Known - Manual - Failing. Watched pages come with 3D-2 (Tasks 49
--    and 50, ruling 3D-order): until then no source is watched, so every known source that is not failing is Manual.
--  * Counts only: no URL, no error text, no source key. Any agency member (after the second factor) gets them; staff still cannot read
--    grant_sources (its select policy is owners' and admins'); anyone else gets no row.

create function public.grant_coverage_sources(p_state text)
returns table (coverage text, known int, manual int, failing int)
language sql stable security definer set search_path = ''
as $$
  select s.coverage, count(*)::int, (count(*) filter (where s.status <> 'failing'))::int, (count(*) filter (where s.status = 'failing'))::int
  from public.grant_sources s
  where (select private.is_any_agency_member()) and s.jurisdiction = p_state and s.coverage is not null and s.approved_at is not null
  group by s.coverage
  order by s.coverage;
$$;
revoke execute on function public.grant_coverage_sources(text) from public, anon, service_role;
grant execute on function public.grant_coverage_sources(text) to authenticated;
