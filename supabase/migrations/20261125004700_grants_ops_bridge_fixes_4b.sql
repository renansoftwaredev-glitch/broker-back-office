-- Phase 5 bridges B4 and B6, fix round 4, after 20261125004600 (review-fix3.md I-1, m-2, m-4).
--  * I-1: grant_sources.last_run_skipped, how many listings the source's last successful run read but did not save (its connector could not read them, or
--    the database refused them), which the SAM.gov and California syncs record with that success (sources.ts setSourceState); null: not counted.
--  * public.grant_record_reads (from 20261125004600), dropped and created again since what it returns grows. Changed lines: `gone` for SAM.gov and the
--    portal also needs that whole run to have saved every listing; new `missed` (such a run did not give the record, but it did not save every listing, or
--    did not count them) with `source_skipped`, its count; new `caller_admin`, whether the caller is an owner or admin of the application's client, who
--    alone open the Review and Sources pages (m-4). Its other lines are as they were.
--  * m-2: grant_jobs_dedupe_key_created_idx (20261125004500) is the same index as grant_jobs_dedupe_created_idx (20261124100016): dropped.

alter table public.grant_sources add column last_run_skipped int check (last_run_skipped >= 0);
comment on column public.grant_sources.last_run_skipped is
  'listings its last successful run read but did not save (could not read, or the database refused), recorded with that success; null: not counted';
grant update (last_run_skipped) on public.grant_sources to service_role;

drop index if exists public.grant_jobs_dedupe_key_created_idx;

drop function public.grant_record_reads(bigint[]);

-- For each of p_application_ids the caller reaches (grant_workspace_ids), what reads its grant's record again: `read_after`, when a detail read that
-- waits or runs is asked (null: none); `asked_at`, when the newest detail read was asked for, whatever became of it (queueDetailFetch asks at most once a
-- day); `gone`, its source no longer gives it: Grants.gov answered a detail read so after it last gave the record (source_missing_at), or a source whose
-- daily sync reads every listing whole (SAM.gov, the California Grants Portal) finished a run more than a day after the record was last read (a run
-- takes less than a day, so that run started after the read and did not give the record) and saved every listing it read (last_run_skipped 0);
-- `missed`, such a run did not give it but did not save every listing, or did not count them, with how many (`source_skipped`), so whether the source
-- still lists it is not known; `source_reading` and `source_read_at` as 20261125004600; `caller_admin`, the caller is an owner or admin of its client.
-- Nothing for an application the caller does not reach.
create function public.grant_record_reads(p_application_ids bigint[])
returns table (application_id bigint, read_after timestamptz, asked_at timestamptz, gone boolean, missed boolean, source_skipped int,
               source_reading boolean, source_read_at timestamptz, caller_admin boolean)
language sql stable security definer set search_path = ''
as $$
  select a.id,
         (select min(j.run_after) from public.grant_jobs j where j.dedupe_key = 'fetch_detail:' || o.id and j.status in ('queued', 'running')),
         (select max(j.created_at) from public.grant_jobs j where j.dedupe_key = 'fetch_detail:' || o.id),
         case when o.source_key = 'grants_gov' then coalesce(o.source_missing_at > o.retrieved_at, false)
              when o.source_key in ('sam_listings', 'ca_grants_portal')
                then coalesce(src.last_success_at > o.retrieved_at + interval '1 day' and src.last_run_skipped = 0, false)
              else false end,
         o.source_key in ('sam_listings', 'ca_grants_portal') and coalesce(src.last_success_at > o.retrieved_at + interval '1 day', false)
           and src.last_run_skipped is distinct from 0,
         case when o.source_key in ('sam_listings', 'ca_grants_portal') then src.last_run_skipped end,
         case when o.source_key in ('grants_gov', 'sam_listings', 'ca_grants_portal')
           then coalesce(private.grant_source_usable(src.key) and src.status = 'available' and src.last_success_at > now() - interval '26 hours', false) end,
         case when o.source_key in ('grants_gov', 'sam_listings', 'ca_grants_portal') then src.last_success_at end,
         private.is_client_admin(a.client_id)
  from public.grant_applications a
  join public.grant_opportunities o on o.id = a.opportunity_id
  left join public.grant_sources src on src.key = o.source_key
  where a.id = any (p_application_ids) and a.workspace_id in (select private.grant_workspace_ids());
$$;
revoke execute on function public.grant_record_reads(bigint[]) from public, anon, service_role;
grant execute on function public.grant_record_reads(bigint[]) to authenticated;
