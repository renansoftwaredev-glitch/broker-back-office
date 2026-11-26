-- Phase 5 bridges B4 and B6, fix round 5 (task-b456-fix-5-brief.md, ruling 1; review-fix4.md I-A, m-G), after 20261125004700.
--  * I-A: whether a source still lists a grant is each record's own fact. grant_opportunities.source_seen_at: when the newest SAM.gov or California
--    sync run that listed the record's source id started (an id read apart from the strict parse, so also a listing that then failed to parse or that
--    the database refused), set only through public.grant_opportunities_seen, the service role's, once a page. grant_sources.last_run_started_at: when
--    the source's last successful run started, which the two syncs record with that success (null: a run before this round, which marked nothing).
--    grant_sources.last_run_skipped (20261125004700) keeps its name and now counts only the listings whose id that run could not read, as any of them
--    might be any record.
--  * public.grant_record_reads (from 20261125004700), dropped and created again since what it returns changes. Changed lines: `gone` for SAM.gov and the
--    portal, the last successful run started after the record was last read, did not list it and had no listing without an id; `unread` in place of
--    `missed` and `source_skipped`, that run listed it but it was not saved, or had listings without an id. Its other lines are as they were.

alter table public.grant_opportunities add column source_seen_at timestamptz;
comment on column public.grant_opportunities.source_seen_at is
  'when the newest SAM.gov or California sync run that listed this record''s source id started (grant_opportunities_seen); null: never listed so';
alter table public.grant_sources add column last_run_started_at timestamptz;
comment on column public.grant_sources.last_run_started_at is
  'when its last successful run started, recorded with that success by the SAM.gov and California syncs; null: not recorded';
grant update (last_run_started_at) on public.grant_sources to service_role;
comment on column public.grant_sources.last_run_skipped is
  'listings whose source id its last successful run could not read (any of them might be any record), recorded with that success; null: not counted';

-- Marks p_source_key's records whose source id a page listed as seen by the run that started at p_seen_at (each sync's own time, so every page of a
-- run marks the same instant). Found by grant_opportunities_source_key (source_key, source_id); an older run never moves the mark back, and a row
-- already marked by this run is not written again (a page read twice). The service role's only.
create function public.grant_opportunities_seen(p_source_key text, p_source_ids text[], p_seen_at timestamptz) returns void
language sql security definer set search_path = ''
as $$
  update public.grant_opportunities o set source_seen_at = p_seen_at
  where o.source_key = p_source_key and o.source_id = any (p_source_ids) and (o.source_seen_at is null or o.source_seen_at < p_seen_at);
$$;
revoke execute on function public.grant_opportunities_seen(text, text[], timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.grant_opportunities_seen(text, text[], timestamptz) to service_role;

drop function public.grant_record_reads(bigint[]);

-- For each of p_application_ids the caller reaches (grant_workspace_ids), what reads its grant's record again: `read_after`, when a detail read that
-- waits or runs is asked (null: none); `asked_at`, when the newest detail read was asked for, whatever became of it (queueDetailFetch asks at most once a
-- day); `gone`, its source no longer gives it: Grants.gov answered a detail read so after it last gave the record (source_missing_at), or the last
-- successful run of SAM.gov or the portal started after the record was last read (so it would have saved it), did not list it (source_seen_at before
-- that start, or never) and read every listing's id (last_run_skipped 0); `unread`, such a run listed it but it was not saved (its listing could not be
-- read or was refused), or did not list it but had listings without an id; neither while that run's start is not recorded; `source_reading` and
-- `source_read_at` as 20261125004600; `caller_admin`, the caller is an owner or admin of its client. Nothing for an application the caller does not reach.
create function public.grant_record_reads(p_application_ids bigint[])
returns table (application_id bigint, read_after timestamptz, asked_at timestamptz, gone boolean, unread boolean,
               source_reading boolean, source_read_at timestamptz, caller_admin boolean)
language sql stable security definer set search_path = ''
as $$
  select a.id,
         (select min(j.run_after) from public.grant_jobs j where j.dedupe_key = 'fetch_detail:' || o.id and j.status in ('queued', 'running')),
         (select max(j.created_at) from public.grant_jobs j where j.dedupe_key = 'fetch_detail:' || o.id),
         case when o.source_key = 'grants_gov' then coalesce(o.source_missing_at > o.retrieved_at, false)
              when o.source_key in ('sam_listings', 'ca_grants_portal')
                then coalesce(src.last_run_started_at > o.retrieved_at and src.last_run_skipped = 0, false)
                     and not coalesce(o.source_seen_at >= src.last_run_started_at, false)
              else false end,
         o.source_key in ('sam_listings', 'ca_grants_portal')
           and coalesce(src.last_run_started_at > o.retrieved_at and (o.source_seen_at >= src.last_run_started_at or src.last_run_skipped > 0), false),
         case when o.source_key in ('grants_gov', 'sam_listings', 'ca_grants_portal')
           then coalesce(private.grant_source_usable(src.key) and src.status = 'available' and src.last_success_at > now() - interval '26 hours', false) end,
         case when o.source_key in ('grants_gov', 'sam_listings', 'ca_grants_portal') then src.last_success_at end,
         private.is_client_admin(a.client_id)
  from public.grant_applications a
  join public.grant_opportunities o on o.id = a.opportunity_id
  left join public.grant_sources src on src.key = o.source_key
  where a.id = any (p_application_ids) and a.workspace_id in (select private.grant_workspace_ids());
$$;
revoke execute on function public.grant_record_reads(bigint[]) from public, anon, authenticated, service_role;
grant execute on function public.grant_record_reads(bigint[]) to authenticated;
