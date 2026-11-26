-- Phase 5 bridges B4 and B6, fix round 4 (task-b456-fix-4-brief.md, ruling 1).
--  * public.grant_record_reads (from 20261125004500), dropped and created again since what it returns grows: also `source_reading`, whether the record's
--    source is read now (on, and its last run succeeded within about a day), and `source_read_at`, its last successful run, from what grant_sources already
--    stores (each sync's setSourceState and the terms approval), which only owners and admins read themselves. Its other lines are as they were.

drop function public.grant_record_reads(bigint[]);

-- As 20261125004500; new: `source_reading` and `source_read_at` for a record of a source a daily sync reads (Grants.gov, SAM.gov, the California Grants
-- Portal), null for any other: on (private.grant_source_usable: the portal's terms approved; SAM.gov's key is its sync's, which records "Key not set" as
-- unavailable), its last run finished with success (status 'available', which only a successful run records) and that within 26 hours (a daily run
-- starts at a fixed time and records its success when it ends, so a day and some margin for the run itself).
create function public.grant_record_reads(p_application_ids bigint[])
returns table (application_id bigint, read_after timestamptz, asked_at timestamptz, gone boolean, source_reading boolean, source_read_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select a.id,
         (select min(j.run_after) from public.grant_jobs j where j.dedupe_key = 'fetch_detail:' || o.id and j.status in ('queued', 'running')),
         (select max(j.created_at) from public.grant_jobs j where j.dedupe_key = 'fetch_detail:' || o.id),
         case when o.source_key = 'grants_gov' then coalesce(o.source_missing_at > o.retrieved_at, false)
              when o.source_key in ('sam_listings', 'ca_grants_portal')
                then coalesce((select s.last_success_at > o.retrieved_at + interval '1 day' from public.grant_sources s where s.key = o.source_key), false)
              else false end,
         case when o.source_key in ('grants_gov', 'sam_listings', 'ca_grants_portal')
           then coalesce(private.grant_source_usable(src.key) and src.status = 'available' and src.last_success_at > now() - interval '26 hours', false) end,
         case when o.source_key in ('grants_gov', 'sam_listings', 'ca_grants_portal') then src.last_success_at end
  from public.grant_applications a
  join public.grant_opportunities o on o.id = a.opportunity_id
  left join public.grant_sources src on src.key = o.source_key
  where a.id = any (p_application_ids) and a.workspace_id in (select private.grant_workspace_ids());
$$;
revoke execute on function public.grant_record_reads(bigint[]) from public, anon, service_role;
grant execute on function public.grant_record_reads(bigint[]) to authenticated;
